import test, { afterEach } from "node:test"
import assert from "node:assert/strict"

import { chat } from "../src/chat.mjs"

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

test("响应头不含 x-workrally-upstream-model", async () => {
  stubChat(() => sseResponse("data: [DONE]\n\n", { "x-upstream-model": "glm-5.3-external" }))
  const response = await chat({ auth: AUTH, body: { model: "hy4", stream: true, messages: [] } })
  assert.equal(response.headers.has("x-workrally-upstream-model"), false)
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
