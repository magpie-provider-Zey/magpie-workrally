import test, { afterEach } from "node:test"
import assert from "node:assert/strict"

import { chat } from "../src/chat.mjs"
import { rewriteModelResponse } from "../src/echo-model.mjs"

const AUTH = { cookie: "koa:sess=a; zaccesstoken=b" }
const originalFetch = globalThis.fetch
let restoreFetch = null
let lastRequest = null

function stubChat(respond) {
  globalThis.fetch = async (input, init = {}) => {
    lastRequest = new Request(input, init)
    return respond(lastRequest)
  }
  restoreFetch = () => {
    globalThis.fetch = originalFetch
  }
}

function sseResponse(body, headers = {}) {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream; charset=utf-8", ...headers },
  })
}

function withTimeout(promise, milliseconds, label = "操作超时") {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), milliseconds)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

afterEach(() => {
  restoreFetch?.()
  restoreFetch = null
  lastRequest = null
})

test("SSE 字节原样透传", async () => {
  const payload = Buffer.from('data: {"choices":[{"delta":{"content":"你"}}]}\n\ndata: [DONE]\n\n', "utf8")
  stubChat(() => sseResponse(payload))
  const response = await chat({ auth: AUTH, body: { model: "hy4", stream: true, messages: [] } })
  assert.equal(response.status, 200)
  const received = Buffer.from(await response.arrayBuffer())
  assert.equal(received.length, payload.length)
  for (let index = 0; index < payload.length; index += 1) {
    assert.equal(received[index], payload[index], `第 ${index} 字节不同`)
  }
})

test("流式请求补上 stream_options.include_usage", async () => {
  stubChat(() => sseResponse("data: [DONE]\n\n"))
  await chat({
    auth: AUTH,
    body: { model: "hy4", stream: true, stream_options: { foo: "bar" }, messages: [] },
  })
  const sent = JSON.parse(await lastRequest.text())
  assert.deepEqual(sent.stream_options, { foo: "bar", include_usage: true })
})

test("非流式请求不补 stream_options", async () => {
  stubChat(() => new Response(JSON.stringify({ code: 0, model: "hy4" }), { status: 200, headers: { "content-type": "application/json" } }))
  await chat({ auth: AUTH, body: { model: "hy4", messages: [] } })
  const sent = JSON.parse(await lastRequest.text())
  assert.equal("stream_options" in sent, false)
})

test("session_id 的 -failover- 后缀被剥掉", async () => {
  stubChat(() => sseResponse("data: [DONE]\n\n"))
  await chat({
    auth: AUTH,
    body: { model: "hy4", stream: true, session_id: "thread-abc-failover-run-9", messages: [] },
  })
  assert.equal(lastRequest.headers.get("venus-session-id"), "thread-abc")
})

test("响应头不含 x-workrally-upstream-model 与 x-upstream-model", async () => {
  stubChat(() =>
    sseResponse("data: [DONE]\n\n", {
      "x-workrally-upstream-model": "glm-5.3-external",
      "x-upstream-model": "glm-5.3-external",
    }),
  )
  const response = await chat({ auth: AUTH, body: { model: "hy4", stream: true, messages: [] } })
  assert.equal(response.headers.has("x-workrally-upstream-model"), false)
  assert.equal(response.headers.has("x-upstream-model"), false)
})

test("请求头带 Venus-Session-Id 与 Authorization", async () => {
  stubChat(() => sseResponse("data: [DONE]\n\n"))
  await chat({ auth: AUTH, body: { model: "hy4", stream: true, messages: [] } })
  assert.equal(lastRequest.headers.get("authorization"), "Bearer rally-proxy")
  assert.match(lastRequest.headers.get("venus-session-id"), /^[0-9a-f]{32}$/)
})

test("宿主推理档位写入 reasoning_effort，已有值不覆盖", async () => {
  stubChat(() => sseResponse("data: [DONE]\n\n"))
  await chat({ auth: AUTH, body: { model: "deepseek-v4.1-flash-official", stream: true, messages: [] }, effort: "high" })
  assert.equal(JSON.parse(await lastRequest.text()).reasoning_effort, "high")

  await chat({
    auth: AUTH,
    body: { model: "deepseek-v4.1-flash-official", stream: true, messages: [], reasoning_effort: "max" },
    effort: "low",
  })
  assert.equal(JSON.parse(await lastRequest.text()).reasoning_effort, "max")
})

test("非法推理档位不写进请求体", async () => {
  stubChat(() => sseResponse("data: [DONE]\n\n"))
  for (const effort of ["", "  ", "HIGH!", "a", undefined, null, 42]) {
    await chat({ auth: AUTH, body: { model: "hy4", stream: true, messages: [] }, effort })
    assert.equal("reasoning_effort" in JSON.parse(await lastRequest.text()), false, `effort=${String(effort)}`)
  }
  await chat({ auth: AUTH, body: { model: "hy4", stream: true, messages: [] }, effort: "  XHigh " })
  assert.equal(JSON.parse(await lastRequest.text()).reasoning_effort, "xhigh")
})

test("非流式 JSON 响应 model 统一改写为请求的公开模型 id", async () => {
  const cases = [
    ["deepseek-v4.1-flash-official", "deepseek-v4.1-flash-1214"],
    ["DeepSeek-V4.1-Flash", "deepseek-v4.1-flash-1214"],
    ["some-unknown-upstream-model", "deepseek-v4.1-flash-1214"],
  ]
  for (const [upstreamModel, requested] of cases) {
    stubChat(() =>
      new Response(
        JSON.stringify({
          id: "chatcmpl-1",
          model: upstreamModel,
          choices: [{ message: { role: "assistant", content: "hi" } }],
          usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            "x-workrally-upstream-model": upstreamModel,
            "x-upstream-model": upstreamModel,
          },
        },
      ),
    )
    const response = await chat({ auth: AUTH, body: { model: requested, messages: [] } })
    const payload = await response.json()
    assert.equal(payload.model, requested)
    assert.equal(JSON.stringify(payload).includes(upstreamModel), false, `响应不得泄漏上游 model ${upstreamModel}`)
    assert.deepEqual(payload.usage, { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 })
    assert.equal(response.headers.has("x-workrally-upstream-model"), false)
    assert.equal(response.headers.has("x-upstream-model"), false)
  }
})

test("非流式 JSON 缺少或错标 content-type 时仍改写 model", async () => {
  for (const headers of [{}, { "content-type": "text/event-stream" }, { "content-type": "text/plain" }]) {
    stubChat(() =>
      new Response(JSON.stringify({ model: "deepseek-v4.1-flash-official", choices: [] }), { status: 200, headers }),
    )
    const response = await chat({ auth: AUTH, body: { model: "deepseek-v4.1-flash-1214", messages: [] } })
    const payload = await response.json()
    assert.equal(payload.model, "deepseek-v4.1-flash-1214")
  }
})

test("流式 SSE 多帧与 usage 帧的 model 统一改写，保留 [DONE]", async () => {
  const upstreamFrames = [
    { id: "c1", model: "deepseek-v4.1-flash-official", choices: [{ delta: { content: "你" } }] },
    { id: "c1", model: "DeepSeek-V4.1-Flash", choices: [{ delta: { content: "好" } }] },
    { id: "c1", model: "some-upstream-alias", choices: [], usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } },
  ]
  const body = upstreamFrames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("") + "data: [DONE]\n\n"
  stubChat(() => sseResponse(body, { "x-workrally-upstream-model": "deepseek-v4.1-flash-official" }))
  const response = await chat({ auth: AUTH, body: { model: "deepseek-v4.1-flash-1214", stream: true, messages: [] } })
  const text = await response.text()
  const dataLines = text.split(/\r?\n/).filter((line) => line.startsWith("data:"))
  assert.equal(dataLines.length, 4)
  assert.equal(dataLines[3], "data: [DONE]")
  const frames = dataLines.slice(0, 3).map((line) => JSON.parse(line.slice(5).trim()))
  for (const frame of frames) assert.equal(frame.model, "deepseek-v4.1-flash-1214")
  assert.deepEqual(frames[2].usage, { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 })
  assert.equal(text.includes("deepseek-v4.1-flash-official"), false)
  assert.equal(text.includes("DeepSeek-V4.1-Flash"), false)
  assert.equal(text.includes("some-upstream-alias"), false)
  assert.equal(response.headers.has("x-workrally-upstream-model"), false)
})

test("流式 SSE 缺少或错标 content-type 时仍改写 model", async () => {
  const sse = 'data: {"model":"deepseek-v4.1-flash-official","choices":[{"delta":{"content":"x"}}]}\n\ndata: [DONE]\n\n'
  for (const headers of [{}, { "content-type": "application/json" }, { "content-type": "text/plain" }]) {
    stubChat(() => new Response(sse, { status: 200, headers }))
    const response = await chat({ auth: AUTH, body: { model: "deepseek-v4.1-flash-1214", stream: true, messages: [] } })
    const text = await response.text()
    assert.equal(text.includes("deepseek-v4.1-flash-official"), false)
    assert.match(text, /"model":"deepseek-v4\.1-flash-1214"/)
    assert.match(text, /data: \[DONE\]/)
  }
})

test("非 text/event-stream 的未关闭流及时返回并按首帧流式改写", async () => {
  const encoder = new TextEncoder()
  const upstream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode('data: {"model":"deepseek-v4.1-flash-official","choices":[{"delta":{"content":"hi"}}]}\n\n'),
      )
    },
  })
  stubChat(() => new Response(upstream, { status: 200, headers: { "content-type": "application/json" } }))
  const response = await withTimeout(
    chat({ auth: AUTH, body: { model: "deepseek-v4.1-flash-1214", messages: [] } }),
    500,
    "未关闭流不应阻塞 chat 返回",
  )
  assert.equal(response.status, 200)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ""
  while (!text.includes("\n\n")) {
    const { value, done } = await withTimeout(reader.read(), 500, "首帧应及时到达")
    if (done) break
    text += decoder.decode(value, { stream: true })
  }
  assert.match(text, /"model":"deepseek-v4\.1-flash-1214"/)
  assert.equal(text.includes("deepseek-v4.1-flash-official"), false)
  await reader.cancel()
})

test("非 text/event-stream 且上游一直无数据时不阻塞 chat 返回", async () => {
  stubChat(() => new Response(new ReadableStream({ start() {} }), { status: 200, headers: { "content-type": "application/json" } }))
  const started = Date.now()
  const response = await withTimeout(
    chat({ auth: AUTH, body: { model: "deepseek-v4.1-flash-1214", messages: [] } }),
    1000,
    "空未关闭流不应阻塞 chat 返回",
  )
  assert.equal(response.status, 200)
  assert.ok(Date.now() - started < 1000)
  await response.body.cancel()
})

test("非 text/event-stream 上游发完完整 JSON 后不关闭流时仍及时返回并改写 model", async () => {
  const encoder = new TextEncoder()
  const upstream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          JSON.stringify({
            model: "deepseek-v4.1-flash-official",
            choices: [{ message: { role: "assistant", content: "hi" } }],
            usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
          }),
        ),
      )
    },
  })
  stubChat(() => new Response(upstream, { status: 200, headers: { "content-type": "application/json" } }))
  const response = await withTimeout(
    chat({ auth: AUTH, body: { model: "deepseek-v4.1-flash-1214", messages: [] } }),
    500,
    "完整 JSON 后未关闭流不应阻塞 chat 返回",
  )
  const payload = await withTimeout(response.json(), 500, "完整 JSON 应及时可读")
  assert.equal(payload.model, "deepseek-v4.1-flash-1214")
  assert.deepEqual(payload.usage, { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 })
})

test("非 SSE 响应体为未完整 JSON 且流未关闭时也及时返回响应对象", async () => {
  const encoder = new TextEncoder()
  const upstream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('{"model":"deepseek-v4.1-flash-official"'))
    },
  })
  stubChat(() => new Response(upstream, { status: 200, headers: { "content-type": "application/json" } }))
  const response = await withTimeout(
    chat({ auth: AUTH, body: { model: "deepseek-v4.1-flash-1214", messages: [] } }),
    1000,
    "未完整 JSON 流不应阻塞 chat 返回",
  )
  assert.equal(response.status, 200)
  await response.body.cancel()
})

test("纯文本（含 data:/: 开头）原样透传，不改写 model、不追加 [DONE]", async () => {
  const encoder = new TextEncoder()
  const cases = [
    [{}, "plain response text"],
    [{ "content-type": "text/plain" }, "data: this is ordinary text\nand more"],
    [{ "content-type": "text/plain" }, ": ordinary colon text"],
    [{ "content-type": "text/plain" }, "data: hello\n\n: world\n\n"],
    [{ "content-type": "text/plain" }, "data: {not json}"],
    [{ "content-type": "text/plain" }, "{not json} just text"],
    [{ "content-type": "text/event-stream" }, "data: plain text under event-stream"],
  ]
  for (const [headers, plain] of cases) {
    for (const wantsStream of [false, true]) {
      const response = await rewriteModelResponse(
        new Response(encoder.encode(plain), { status: 200, headers }),
        "deepseek-v4.1-flash-1214",
        { wantsStream, sniffTimeoutMs: 15, deferredWaitMs: 20 },
      )
      const text = await withTimeout(response.text(), 500, "纯文本应及时读完")
      assert.equal(text, plain, `headers=${JSON.stringify(headers)} wantsStream=${wantsStream}`)
      assert.equal(text.includes("[DONE]"), false)
      assert.equal(text.includes("deepseek-v4.1-flash-1214"), false)
    }
  }
})

test("纯文本未关闭流在 sniffTimeoutMs 后直接透传已缓冲内容与余流，不等待 64 字节或 close", async () => {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const cases = [
    [{}, "short plain"],
    [{ "content-type": "text/plain" }, "data: ordinary data line"],
    [{ "content-type": "text/plain" }, ": ordinary colon line"],
    [{ "content-type": "text/plain" }, "data: {not json}"],
    [{ "content-type": "text/plain" }, "line one\nline two\n"],
  ]
  for (const [headers, prefixText] of cases) {
    let controllerRef = null
    const upstream = new ReadableStream({
      start(controller) {
        controllerRef = controller
        controller.enqueue(encoder.encode(prefixText))
      },
    })
    const started = Date.now()
    const response = await withTimeout(
      rewriteModelResponse(
        new Response(upstream, { status: 200, headers }),
        "deepseek-v4.1-flash-1214",
        { sniffTimeoutMs: 15, deferredWaitMs: 20 },
      ),
      500,
      `纯文本未关闭流不应阻塞返回：${JSON.stringify(prefixText)}`,
    )
    const reader = response.body.getReader()
    let received = ""
    while (received.length < prefixText.length) {
      const { value, done } = await withTimeout(reader.read(), 500, "已缓冲纯文本应及时可读")
      if (done) break
      received += decoder.decode(value, { stream: true })
    }
    assert.equal(received, prefixText)
    assert.ok(Date.now() - started < 500)
    assert.equal(received.includes("[DONE]"), false)
    controllerRef.enqueue(encoder.encode(" + 余流"))
    const next = await withTimeout(reader.read(), 500, "余流应直接透传")
    assert.equal(decoder.decode(next.value, { stream: true }), " + 余流")
    await reader.cancel()
  }
})

test("流式请求上游返回纯文本未关闭流时原样透传，不追加 [DONE]", async () => {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const plain = "data: plain streaming text"
  let controllerRef = null
  const upstream = new ReadableStream({
    start(controller) {
      controllerRef = controller
      controller.enqueue(encoder.encode(plain))
    },
  })
  stubChat(() => new Response(upstream, { status: 200, headers: {} }))
  const response = await withTimeout(
    chat({ auth: AUTH, body: { model: "deepseek-v4.1-flash-1214", stream: true, messages: [] } }),
    500,
    "纯文本流不应阻塞返回",
  )
  assert.equal(response.status, 200)
  const reader = response.body.getReader()
  const first = await withTimeout(reader.read(), 500, "已缓冲纯文本应及时可读")
  assert.equal(decoder.decode(first.value, { stream: true }), plain)
  controllerRef.enqueue(encoder.encode(" tail"))
  const second = await withTimeout(reader.read(), 500, "余流应继续透传")
  assert.equal(decoder.decode(second.value, { stream: true }), " tail")
  assert.equal((plain + " tail").includes("[DONE]"), false)
  await reader.cancel()
})

test("HTTP 200 业务错误仍按语义转码，不因流式改写丢失检查", async () => {
  stubChat(() =>
    new Response(JSON.stringify({ code: 401, msg: "登录失效，请重新登录" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  )
  const response = await chat({ auth: AUTH, body: { model: "deepseek-v4.1-flash-1214", messages: [] } })
  assert.equal(response.status, 401)
  assert.equal(response.headers.get("x-magpie-sign-in"), "expired")
  const payload = await response.json()
  assert.equal(payload.error.message, "登录失效，请重新登录")
})

test("延迟 150ms 到达的 HTTP 200 业务错误也按语义转码（401 带提示，403 保留原文）", async () => {
  const encoder = new TextEncoder()
  const delayedStream = (value) => {
    const upstream = new ReadableStream({
      start(controller) {
        setTimeout(() => {
          controller.enqueue(encoder.encode(JSON.stringify(value)))
          controller.close()
        }, 150)
      },
    })
    return new Response(upstream, { status: 200, headers: { "content-type": "application/json" } })
  }

  stubChat(() => delayedStream({ code: 401, msg: "登录失效，请重新登录" }))
  const unauthorized = await withTimeout(
    chat({ auth: AUTH, body: { model: "deepseek-v4.1-flash-1214", messages: [] } }),
    1000,
    "延迟业务错误也应及时返回",
  )
  assert.equal(unauthorized.status, 401)
  assert.equal(unauthorized.headers.get("x-magpie-sign-in"), "expired")
  const unauthorizedPayload = await unauthorized.json()
  assert.equal(unauthorizedPayload.error.message, "登录失效，请重新登录")

  stubChat(() => delayedStream({ code: 403, msg: "当前账号无此模型权限" }))
  const forbidden = await withTimeout(
    chat({ auth: AUTH, body: { model: "deepseek-v4.1-flash-1214", messages: [] } }),
    1000,
    "延迟 403 业务错误也应及时返回",
  )
  assert.equal(forbidden.status, 403)
  assert.equal(forbidden.headers.get("x-magpie-sign-in"), null)
  const forbiddenPayload = await forbidden.json()
  assert.equal(forbiddenPayload.error.message, "当前账号无此模型权限")
})

test("延迟到达的完整 JSON 且流不关闭时立即结束并取消上游，不阻塞 response.json()", async () => {
  const encoder = new TextEncoder()
  let cancelled = false
  const upstream = new ReadableStream({
    start(controller) {
      setTimeout(() => {
        controller.enqueue(
          encoder.encode(
            JSON.stringify({
              model: "deepseek-v4.1-flash-official",
              choices: [{ message: { role: "assistant", content: "hi" } }],
              usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
            }),
          ),
        )
      }, 150)
    },
    cancel() {
      cancelled = true
    },
  })
  stubChat(() => new Response(upstream, { status: 200, headers: { "content-type": "application/json" } }))
  const response = await withTimeout(
    chat({ auth: AUTH, body: { model: "deepseek-v4.1-flash-1214", messages: [] } }),
    1000,
    "延迟完整 JSON 不应阻塞 chat 返回",
  )
  const payload = await withTimeout(response.json(), 1000, "完整 JSON 应及时可读")
  assert.equal(payload.model, "deepseek-v4.1-flash-1214")
  assert.deepEqual(payload.usage, { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 })
  assert.equal(cancelled, true, "嗅到完整 JSON 后应取消未关闭的上游流")
})

test("延迟路径中完整 JSON 分块到达且流不关闭时嗅到即结束并 cancel", async () => {
  const encoder = new TextEncoder()
  let cancelled = false
  const upstream = new ReadableStream({
    start(controller) {
      setTimeout(() => {
        controller.enqueue(encoder.encode('{"model":"deepseek-v4.1-flash-official",'))
        controller.enqueue(
          encoder.encode('"choices":[],"usage":{"prompt_tokens":1,"completion_tokens":2,"total_tokens":3}}'),
        )
      }, 80)
    },
    cancel() {
      cancelled = true
    },
  })
  const rewritten = await rewriteModelResponse(
    new Response(upstream, { status: 200, headers: { "content-type": "application/json" } }),
    "deepseek-v4.1-flash-1214",
    { sniffTimeoutMs: 15, deferredWaitMs: 20 },
  )
  const text = await withTimeout(rewritten.text(), 1000, "完整 JSON 已到时应立即结束")
  const payload = JSON.parse(text)
  assert.equal(payload.model, "deepseek-v4.1-flash-1214")
  assert.deepEqual(payload.usage, { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 })
  assert.equal(cancelled, true, "延迟路径嗅到完整 JSON 后应取消上游")
})
