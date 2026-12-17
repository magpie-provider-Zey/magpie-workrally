import test, { afterEach } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

import plugin from "../index.mjs"

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
const provider = pkg.magpie.providers.workrally
const originalFetch = globalThis.fetch
let restoreFetch = null

const ACCOUNT = { cookie: "koa:sess=a; zaccesstoken=b" }

function stubFetch(handler) {
  globalThis.fetch = async (input, init = {}) => handler(new Request(input, init))
  restoreFetch = () => {
    globalThis.fetch = originalFetch
  }
}

afterEach(() => {
  restoreFetch?.()
  restoreFetch = null
})

test("默认导出 id 是 workrally", () => {
  assert.equal(plugin.id, "workrally")
})

test("默认导出 server 是函数", () => {
  assert.equal(typeof plugin.server, "function")
})

test("config 写入 cfg.provider.workrally.website", () => {
  const hooks = plugin.server()
  const cfg = {}
  hooks.config(cfg)
  assert.equal(cfg.provider?.workrally?.website, provider.website)
  assert.equal(cfg.provider.workrally.name, provider.name)
  assert.equal(cfg.provider.workrally.api, provider.api)
})

test("server 返回宿主钩子且顶层没有 fetch", () => {
  const hooks = plugin.server()
  for (const key of ["config", "auth", "provider"]) {
    assert.ok(hooks[key] !== undefined, `缺少钩子 ${key}`)
  }
  assert.equal("fetch" in hooks, false, "顶层不应再有 fetch 钩子")
  assert.equal(typeof hooks.auth.loader, "function")
  assert.equal(typeof hooks.auth.import, "function")
  assert.equal(typeof hooks.auth.usage, "function")
  assert.equal(typeof hooks.provider.models, "function")
})

test("auth.loader 返回的对象带 fetch", async () => {
  const hooks = plugin.server()
  const loaded = await hooks.auth.loader(async () => ACCOUNT)
  assert.equal(typeof loaded.fetch, "function")
  assert.equal(loaded.baseURL, provider.api)
  assert.equal(loaded.apiKey, "")
})

test("auth.usage 把套餐字段原样交给宿主", async () => {
  stubFetch((request) => {
    const route = `${request.method} ${new URL(request.url).pathname}`
    const response = {}
    if (route === "POST /zenstudio/api/trpc/Member/GetMember") Object.assign(response, { data: { member_level: "member_free", members: [], corp_type: 11, corp_cert_status: 0 } })
    if (route === "POST /zenstudio/api/trpc/Billing/GetCorpTotalQuota") Object.assign(response, { info: { total_quota: -1 } })
    if (route === "POST /zenstudio/api/trpc/Billing/GetBalance") Object.assign(response, { balance: "0" })
    if (route === "POST /zenstudio/api/trpc/Billing/GetCorpQuotaMode") Object.assign(response, { info: { quota_enabled: false } })
    if (route === "POST /zenstudio/api/trpc/Billing/Pricing") Object.assign(response, { overall_ok: true, results: [] })
    return new Response(JSON.stringify({ retCode: 0, error: { code: 0, message: "" }, response }), {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    })
  })
  const hooks = plugin.server()
  const result = await hooks.auth.usage(async () => ACCOUNT)
  assert.equal(result.plan, "免费版")
  assert.deepEqual(result.windows.map((window) => window.name), ["积分"])
})

test("/v1/images/edits 返回 400 且不发上游请求", async () => {
  const calls = []
  stubFetch(() => {
    calls.push(1)
    throw new Error("不应向上游发请求")
  })
  const hooks = plugin.server()
  const loader = await hooks.auth.loader(async () => ACCOUNT)
  const response = await loader.fetch("https://workrally.qq.com/v1/images/edits", { method: "POST", body: "{}" })
  assert.equal(response.status, 400)
  const payload = await response.json()
  assert.equal(payload.error.type, "invalid_request_error")
  assert.match(payload.error.message, /图片编辑/)
  assert.equal(calls.length, 0)
})

test("/v1/audio/speech 路由到 speech()", async () => {
  const calls = []
  stubFetch(() => {
    calls.push(1)
    throw new Error("不应向上游发请求")
  })
  const hooks = plugin.server()
  const loader = await hooks.auth.loader(async () => ACCOUNT)
  const response = await loader.fetch("https://workrally.qq.com/v1/audio/speech", { method: "POST", body: "{}" })
  assert.equal(response.status, 400)
  assert.equal((await response.json()).error.message, "语音合成需要 model")
  assert.equal(calls.length, 0)
})

test("/v1/embeddings 路由到嵌入通道并返回 list 形状", async () => {
  const paths = []
  stubFetch(async (request) => {
    paths.push(new URL(request.url).pathname)
    return new Response(
      JSON.stringify({ object: "list", data: [{ object: "embedding", index: 0, embedding: [0.1] }], model: "text-embedding-ada-002", usage: { prompt_tokens: 1, total_tokens: 1 } }),
      { status: 200, headers: { "content-type": "application/json" } },
    )
  })
  const hooks = plugin.server()
  const loader = await hooks.auth.loader(async () => ACCOUNT)
  const response = await loader.fetch("https://workrally.qq.com/v1/embeddings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "text-embedding-ada-002", input: "你好" }),
  })
  assert.equal(response.status, 200)
  assert.deepEqual(paths, ["/api/embeddingproxy/embeddings"])
  const payload = await response.json()
  assert.equal(payload.object, "list")
  assert.equal(payload.data[0].index, 0)
})

test("/v1/rerank 路由到重排序通道并返回 results", async () => {
  const paths = []
  stubFetch(async (request) => {
    paths.push(new URL(request.url).pathname)
    return new Response(JSON.stringify({ results: [{ index: 0, relevance_score: 0.8 }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  })
  const hooks = plugin.server()
  const loader = await hooks.auth.loader(async () => ACCOUNT)
  const response = await loader.fetch("https://workrally.qq.com/v1/rerank", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "any", query: "苹果", documents: ["苹果是水果"] }),
  })
  assert.equal(response.status, 200)
  assert.deepEqual(paths, ["/api/embeddingproxy/rerank"])
  assert.deepEqual(await response.json(), { results: [{ index: 0, relevance_score: 0.8 }] })
})

test("没有账号时嵌入请求返回 401 与固定文案", async () => {
  stubFetch(() => {
    throw new Error("不应向上游发请求")
  })
  const hooks = plugin.server()
  const loader = await hooks.auth.loader(async () => null)
  const response = await loader.fetch("https://workrally.qq.com/v1/embeddings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ input: "你好" }),
  })
  assert.equal(response.status, 401)
  const payload = await response.json()
  assert.equal(payload.error.message, "所有账号已退出登录，请重新登录")
  assert.equal(response.headers.get("x-magpie-sign-in"), "expired")
})

test("转发路径的 200 业务错误码转成 502 并附原文", async () => {
  stubFetch(async () =>
    new Response(JSON.stringify({ code: 500123, msg: "内部服务异常" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  )
  const hooks = plugin.server()
  const loader = await hooks.auth.loader(async () => ACCOUNT)
  const response = await loader.fetch("https://workrally.qq.com/zenstudio/api/ping", { method: "POST", body: "{}" })
  assert.equal(response.status, 502)
  const payload = await response.json()
  assert.equal(payload.error.message, "内部服务异常")
})

test("x-magpie-effort 头写入聊天请求的 reasoning_effort", async () => {
  let sentBody = null
  stubFetch(async (request) => {
    sentBody = await request.text()
    return new Response("data: [DONE]\n\n", { status: 200, headers: { "content-type": "text/event-stream" } })
  })
  const hooks = plugin.server()
  const loader = await hooks.auth.loader(async () => ACCOUNT)
  const response = await loader.fetch("https://workrally.qq.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", "x-magpie-effort": "high" },
    body: JSON.stringify({ model: "deepseek-v4.1-flash-official", stream: true, messages: [] }),
  })
  assert.equal(response.status, 200)
  assert.equal(JSON.parse(sentBody).reasoning_effort, "high")
})

test("白名单前缀转发上游，其它路径返回 400", async () => {
  const forwarded = []
  stubFetch((request) => {
    forwarded.push(new URL(request.url).pathname)
    return new Response(JSON.stringify({ ok: 1 }), { status: 200, headers: { "content-type": "application/json" } })
  })
  const hooks = plugin.server()
  const loader = await hooks.auth.loader(async () => ACCOUNT)
  for (const pathname of ["/api/llmproxy/ping", "/zenstudio/api/ping", "/zenvfx/api/ping"]) {
    const response = await loader.fetch(`https://workrally.qq.com${pathname}`, { method: "POST", body: "{}" })
    assert.equal(response.status, 200, `${pathname} 应转发`)
  }
  assert.deepEqual(forwarded, ["/api/llmproxy/ping", "/zenstudio/api/ping", "/zenvfx/api/ping"])

  const blocked = await loader.fetch("https://workrally.qq.com/api/other/ping", { method: "POST", body: "{}" })
  assert.equal(blocked.status, 400)
  const payload = await blocked.json()
  assert.equal(payload.error.message, "本插件不提供该接口：POST /api/other/ping")
  assert.equal(payload.error.type, "invalid_request_error")
  assert.equal(forwarded.length, 3, "未放行路径不应发上游请求")
})
