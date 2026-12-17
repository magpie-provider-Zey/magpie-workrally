import test, { afterEach } from "node:test"
import assert from "node:assert/strict"

import { embeddings, rerank } from "../src/retrieval.mjs"

const originalFetch = globalThis.fetch
let captured = null
let restoreFetch = null

const AUTH = { cookie: "koa:sess=a; zaccesstoken=b" }

function stubFetch(responder) {
  globalThis.fetch = async (input, init = {}) => {
    const request = new Request(input, init)
    captured = { url: new URL(request.url), method: request.method, body: await request.text() }
    return responder(captured)
  }
  restoreFetch = () => {
    globalThis.fetch = originalFetch
  }
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json; charset=utf-8" } })
}

afterEach(() => {
  restoreFetch?.()
  restoreFetch = null
  captured = null
})

test("embeddings 入参 {model,input} 原样转上游，响应转成 list 形状", async () => {
  stubFetch(() =>
    jsonResponse({
      object: "list",
      data: [{ object: "embedding", index: 0, embedding: [0.1, 0.2] }],
      model: "text-embedding-ada-002",
      usage: { prompt_tokens: 2, total_tokens: 2 },
      venusMarker: "x",
    }),
  )
  const response = await embeddings({ auth: AUTH, body: { model: "text-embedding-ada-002", input: "hello" } })
  assert.equal(response.status, 200)
  assert.equal(captured.url.pathname, "/api/embeddingproxy/embeddings")
  assert.deepEqual(JSON.parse(captured.body), { model: "text-embedding-ada-002", input: "hello" })
  assert.deepEqual(await response.json(), {
    object: "list",
    data: [{ object: "embedding", index: 0, embedding: [0.1, 0.2] }],
    model: "text-embedding-ada-002",
    usage: { prompt_tokens: 2, total_tokens: 2 },
  })
})

test("embeddings 批量 input 数组原样透传，缺少 model 时用默认 ada-002", async () => {
  stubFetch(() => jsonResponse({ object: "list", data: [{ index: 0, embedding: [1] }, { index: 1, embedding: [2] }], model: "text-embedding-ada-002", usage: { prompt_tokens: 3, total_tokens: 3 } }))
  const response = await embeddings({ auth: AUTH, body: { input: ["one", "two"] } })
  const sent = JSON.parse(captured.body)
  assert.equal(sent.model, "text-embedding-ada-002")
  assert.deepEqual(sent.input, ["one", "two"])
  const payload = await response.json()
  assert.equal(payload.data.length, 2)
  assert.deepEqual(payload.data.map((row) => row.index), [0, 1])
})

test("embeddings 上游 object 为 embedding 时归一成 list，model 回显公开模型 id", async () => {
  stubFetch(() => jsonResponse({ object: "embedding", data: [{ object: "embedding", index: 0, embedding: [0.5] }], model: "default", usage: { prompt_tokens: 4, total_tokens: 4 } }))
  const payload = await (await embeddings({ auth: AUTH, body: { model: "bge-large-zh", input: "你好" } })).json()
  assert.equal(payload.object, "list")
  assert.equal(payload.model, "bge-large-zh")
})

test("embeddings 上游返回未知 raw model 时仍回显请求的公开模型 id", async () => {
  for (const upstreamModel of ["some-upstream-raw-model", "text-embedding-3-large", "BGE-LARGE-ZH"]) {
    stubFetch(() =>
      jsonResponse({
        object: "list",
        data: [{ object: "embedding", index: 0, embedding: [0.25] }],
        model: upstreamModel,
        usage: { prompt_tokens: 1, total_tokens: 1 },
      }),
    )
    const payload = await (await embeddings({ auth: AUTH, body: { model: "text-embedding-3-small", input: "x" } })).json()
    assert.equal(payload.model, "text-embedding-3-small", `上游 ${upstreamModel} 不得透传`)
  }

  stubFetch(() =>
    jsonResponse({ object: "list", data: [{ object: "embedding", index: 0, embedding: [0.5] }], model: "default", usage: { prompt_tokens: 1, total_tokens: 1 } }),
  )
  const prefixed = await (await embeddings({ auth: AUTH, body: { model: "workrally/bge-large-zh", input: "x" } })).json()
  assert.equal(prefixed.model, "bge-large-zh")
})

test("embeddings 缺少可用 input 返回 400，不发上游请求", async () => {
  stubFetch(() => jsonResponse({}))
  for (const input of [undefined, null, "", [], [1, 2], [""]]) {
    const response = await embeddings({ auth: AUTH, body: { model: "text-embedding-ada-002", input } })
    assert.equal(response.status, 400, `input=${JSON.stringify(input)}`)
  }
  assert.equal(captured, null, "参数错误不应发上游请求")
})

test("embeddings 上游返回空数据或非法向量按 502", async () => {
  stubFetch(() => jsonResponse({ object: "list", data: [] }))
  assert.equal((await embeddings({ auth: AUTH, body: { input: "x" } })).status, 502)
  restoreFetch?.()
  stubFetch(() => jsonResponse({ object: "list", data: [{ index: 0, embedding: ["a"] }] }))
  assert.equal((await embeddings({ auth: AUTH, body: { input: "x" } })).status, 502)
})

test("embeddings 上游 HTTP 402 转 402 kept", async () => {
  stubFetch(() => jsonResponse({ error: { message: "积分不足", type: "insufficient_quota" } }, 402))
  const response = await embeddings({ auth: AUTH, body: { input: "x" } })
  assert.equal(response.status, 402)
  assert.equal(response.headers.get("x-magpie-sign-in"), "kept")
})

test("rerank 入参只发 query 与 documents，不带 model", async () => {
  stubFetch(() => jsonResponse({ results: [{ index: 1, relevance_score: 0.9 }, { index: 0, relevance_score: 0.1 }] }))
  const response = await rerank({ auth: AUTH, body: { model: "ignored", query: "苹果", documents: ["香蕉", "苹果"] } })
  assert.equal(response.status, 200)
  assert.equal(captured.url.pathname, "/api/embeddingproxy/rerank")
  assert.deepEqual(JSON.parse(captured.body), { query: "苹果", documents: ["香蕉", "苹果"] })
  assert.deepEqual(await response.json(), { results: [{ index: 1, relevance_score: 0.9 }, { index: 0, relevance_score: 0.1 }] })
})

test("rerank 缺少 query 或 documents 返回 400", async () => {
  stubFetch(() => jsonResponse({}))
  assert.equal((await rerank({ auth: AUTH, body: { query: "", documents: ["a"] } })).status, 400)
  assert.equal((await rerank({ auth: AUTH, body: { query: "q", documents: [] } })).status, 400)
  assert.equal(captured, null)
})

test("rerank 上游 200 业务错误按语义转 502 并附原文", async () => {
  stubFetch(() => jsonResponse({ traceId: "t", code: -1, message: "Connection refused (Connection refused) executing POST http://venus.serving.venus-skill-reranker-workrally/v1/rerank", data: null }))
  const response = await rerank({ auth: AUTH, body: { query: "q", documents: ["a"] } })
  assert.equal(response.status, 502)
  const payload = await response.json()
  assert.match(payload.error.message, /Connection refused/)
  assert.equal(payload.error.type, "upstream_error")
})

test("rerank 上游空结果按 502", async () => {
  stubFetch(() => jsonResponse({ results: [] }))
  assert.equal((await rerank({ auth: AUTH, body: { query: "q", documents: ["a"] } })).status, 502)
})
