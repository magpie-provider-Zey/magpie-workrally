import test, { afterEach } from "node:test"
import assert from "node:assert/strict"

import plugin from "../index.mjs"
import { businessFailureOf, failureFromResponse, errorResponse, trpc } from "../src/http.mjs"

const originalFetch = globalThis.fetch
let restoreFetch = null

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  })
}

function stubFetch(handler) {
  globalThis.fetch = async (input, init = {}) => handler(new Request(input, init))
  restoreFetch = () => {
    globalThis.fetch = originalFetch
  }
  return restoreFetch
}

function stubRoutes(routes) {
  return stubFetch(async (request) => {
    const url = new URL(request.url)
    const key = `${request.method} ${url.pathname}`
    const route = routes[key] ?? routes[`* ${url.pathname}`]
    if (!route) throw new Error(`未预期的请求：${key}`)
    return route(request)
  })
}

function mappedStatus(response, payload) {
  const mapped = errorResponse(failureFromResponse(response, payload))
  return { status: mapped.status, error: mapped.headers.get("x-magpie-sign-in") }
}

afterEach(() => {
  restoreFetch?.()
  restoreFetch = null
})

test("HTTP 200 信封 code 401 映射为 401 expired", async () => {
  const payload = { code: 401, msg: "登录失效，请重新登录！" }
  const response = jsonResponse(payload, 200)
  const result = mappedStatus(response, payload)
  assert.equal(result.status, 401)
  assert.equal(result.error, "expired")
})

test("HTTP 402 与 insufficient_quota 映射为 402 kept", async () => {
  const payload = { error: { message: "企业积分余额不足，请联系管理员充值", type: "insufficient_quota", code: "2011" } }
  const response = jsonResponse(payload, 402)
  const result = mappedStatus(response, payload)
  assert.equal(result.status, 402)
  assert.equal(result.error, "kept")
})

test("HTTP 200 信封 code 402 也算额度不足", async () => {
  const payload = { code: 402, msg: "积分不足" }
  const result = mappedStatus(jsonResponse(payload, 200), payload)
  assert.equal(result.status, 402)
  assert.equal(result.error, "kept")
})

test("403 文案原样返回", async () => {
  const payload = { code: "403", msg: "当前登录IP不支持该应用" }
  const mapped = errorResponse(failureFromResponse(jsonResponse(payload, 403), payload))
  assert.equal(mapped.status, 403)
  assert.equal((await mapped.json()).error.message, "当前登录IP不支持该应用")
})

test("429 原样返回", async () => {
  const payload = { msg: "请求过于频繁" }
  const mapped = errorResponse(failureFromResponse(jsonResponse(payload, 429), payload))
  assert.equal(mapped.status, 429)
  assert.equal((await mapped.json()).error.message, "请求过于频繁")
})

test("500 原样返回", async () => {
  const payload = { msg: "上游服务异常" }
  const mapped = errorResponse(failureFromResponse(jsonResponse(payload, 500), payload))
  assert.equal(mapped.status, 500)
  assert.equal((await mapped.json()).error.message, "上游服务异常")
})

test("HTTP 200 且 code 0 不算错误", async () => {
  stubRoutes({
    "POST /zenstudio/api/trpc/Billing/GetBalance": () => jsonResponse({ retCode: 0, error: { code: 0, message: "" }, response: { balance: 7 } }),
  })
  const result = await trpc({ auth: { cookie: "koa:sess=a; zaccesstoken=b" }, service: "Billing", method: "GetBalance" })
  assert.equal(result.balance, 7)
})

test("插件 fetch 对 200 且 code 0 的响应原样放行", async () => {
  stubRoutes({
    "POST /zenstudio/api/ping": () => jsonResponse({ code: 0, ack: 1 }),
  })
  const hooks = plugin.server()
  const account = { cookie: "koa:sess=a; zaccesstoken=b" }
  const loader = await hooks.auth.loader(async () => account)
  const response = await loader.fetch("https://workrally.qq.com/zenstudio/api/ping", { method: "POST", body: "{}" })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { code: 0, ack: 1 })
})

test("200 + 未知业务错误码转 502 并保留原文", () => {
  const payload = { traceId: "t", code: -1, message: "Connection refused executing POST http://venus/x", data: null }
  const mapped = errorResponse(businessFailureOf({ status: 200 }, payload))
  assert.equal(mapped.status, 502)
})

test("200 + 字符串业务码按语义转码", async () => {
  const quota = errorResponse(businessFailureOf({ status: 200 }, { code: "insufficient_quota", msg: "积分不足" }))
  assert.equal(quota.status, 402)
  assert.equal(quota.headers.get("x-magpie-sign-in"), "kept")
  const signIn = errorResponse(businessFailureOf({ status: 200 }, { code: "401", msg: "登录失效" }))
  assert.equal(signIn.status, 401)
  assert.equal(signIn.headers.get("x-magpie-sign-in"), "expired")
  const notFound = errorResponse(businessFailureOf({ status: 200 }, { code: 404, msg: "任务不存在" }))
  assert.equal(notFound.status, 404)
  const limited = errorResponse(businessFailureOf({ status: 200 }, { code: 429, msg: "请求过于频繁" }))
  assert.equal(limited.status, 429)
})

test("200 + error.message 无 code 时按 502", () => {
  const mapped = errorResponse(businessFailureOf({ status: 200 }, { error: { message: "对象不可用" } }))
  assert.equal(mapped.status, 502)
})

test("成功信封不误判为业务错误", () => {
  assert.equal(businessFailureOf({ status: 200 }, { retCode: 0, error: { code: 0, message: "" }, response: {} }), null)
  assert.equal(businessFailureOf({ status: 200 }, { code: 0, ack: 1 }), null)
  assert.equal(businessFailureOf({ status: 200 }, { results: [] }), null)
})

async function sendChatResponse(status, body, headers = {}) {
  restoreFetch?.()
  stubFetch(async () => new Response(body, { status, headers }))
  const hooks = plugin.server()
  const loader = await hooks.auth.loader(async () => ({ cookie: "koa:sess=a; zaccesstoken=b" }))
  return loader.fetch("https://workrally.qq.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "hy4", messages: [{ role: "user", content: "你好" }] }),
  })
}

test("非 2xx 原样透传状态与正文，401 只在有登录失效证据时写 expired", async () => {
  const bare = await sendChatResponse(401, "denied", { "content-type": "text/plain" })
  assert.equal(bare.status, 401)
  assert.equal(bare.headers.get("x-magpie-sign-in"), null)
  assert.equal(await bare.text(), "denied")

  const evidenceBody = JSON.stringify({ code: "401", msg: "登录失效，请重新登录！" })
  const expired = await sendChatResponse(401, evidenceBody, { "content-type": "application/json" })
  assert.equal(expired.status, 401)
  assert.equal(expired.headers.get("x-magpie-sign-in"), "expired")
  assert.equal(await expired.text(), evidenceBody)

  const quotaBody = JSON.stringify({ error: { message: "企业积分余额不足，请联系管理员充值", type: "insufficient_quota" } })
  const quota = await sendChatResponse(402, quotaBody, { "content-type": "application/json" })
  assert.equal(quota.status, 402)
  assert.equal(quota.headers.get("x-magpie-sign-in"), "kept")
  assert.equal(await quota.text(), quotaBody)

  const forbidden = await sendChatResponse(403, "forbidden", { "content-type": "text/plain" })
  assert.equal(forbidden.status, 403)
  assert.equal(forbidden.headers.get("x-magpie-sign-in"), null)
  assert.equal(await forbidden.text(), "forbidden")

  const missing = await sendChatResponse(404, "not found", { "content-type": "text/plain" })
  assert.equal(missing.status, 404)
  assert.equal(await missing.text(), "not found")

  const limitedBody = JSON.stringify({ msg: "请求过于频繁" })
  const limited = await sendChatResponse(429, limitedBody, {
    "content-type": "application/json",
    "retry-after": "19",
  })
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get("retry-after"), "19")
  assert.equal(await limited.text(), limitedBody)

  for (const status of [500, 503, 504]) {
    const html = `<html>${status}</html>`
    const serverError = await sendChatResponse(status, html, { "content-type": "text/html" })
    assert.equal(serverError.status, status)
    assert.equal(serverError.headers.get("content-type"), "text/html")
    assert.equal(await serverError.text(), html)
  }
})

test("未知模型原样交给上游，非 2xx 透传上游原文", async () => {
  restoreFetch?.()
  let sentBody = null
  stubFetch(async (request) => {
    sentBody = await request.text()
    return new Response(JSON.stringify({ code: -1, message: "不支持的模型: unknown-model" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    })
  })
  const hooks = plugin.server()
  const loader = await hooks.auth.loader(async () => ({ cookie: "koa:sess=a; zaccesstoken=b" }))
  const response = await loader.fetch("https://workrally.qq.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "unknown-model", messages: [{ role: "user", content: "你好" }] }),
  })
  assert.equal(JSON.parse(sentBody).model, "unknown-model")
  assert.equal(response.status, 400)
  assert.equal((await response.json()).message, "不支持的模型: unknown-model")
})

test("HTTP 200 聊天业务错误按语义映射并保留上游 message", async () => {
  const body = JSON.stringify({ code: 402, msg: "积分不足 请充值" })
  restoreFetch?.()
  stubFetch(async () => new Response(body, { status: 200, headers: { "content-type": "application/json" } }))
  const hooks = plugin.server()
  const loader = await hooks.auth.loader(async () => ({ cookie: "koa:sess=a; zaccesstoken=b" }))
  const response = await loader.fetch("https://workrally.qq.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "hy4", messages: [{ role: "user", content: "你好" }] }),
  })
  assert.equal(response.status, 402)
  assert.equal(response.headers.get("x-magpie-sign-in"), "kept")
  assert.equal((await response.json()).error.message, "积分不足 请充值")
})
