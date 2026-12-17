import { readFileSync } from "node:fs"
import { performance } from "node:perf_hooks"

import { chat } from "../src/chat.mjs"
import { listModels } from "../src/models.mjs"
import { usage } from "../src/quota.mjs"

const CHAT_CATALOG = readFileSync(new URL("../tests/fixtures/desktop-models.raw.json", import.meta.url), "utf8")
const TASK_CATALOG = readFileSync(new URL("../tests/fixtures/task-models.response.json", import.meta.url), "utf8")
const AUTH = { cookie: "koa:sess=a; zaccesstoken=b" }
const CHAT_BODY = { model: "hy4-flash", messages: [{ role: "user", content: "hi" }], stream: true }

const originalFetch = globalThis.fetch
let requestStart = 0

function jsonResponse(value) {
  return new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json; charset=utf-8" } })
}

function routeOf(input, init) {
  const request = new Request(input, init)
  const path = new URL(request.url).pathname
  return `${request.method} ${path}`
}

function stubFetch() {
  globalThis.fetch = async (input, init = {}) => {
    requestStart = performance.now()
    const route = routeOf(input, init)
    if (route === "GET /api/wuji/desktopModels") return new Response(CHAT_CATALOG, { status: 200, headers: { "content-type": "application/json" } })
    if (route === "POST /zenstudio/api/trpc/TaskTrafficOrchestrator/GetTaskModelList") return new Response(TASK_CATALOG, { status: 200, headers: { "content-type": "application/json" } })
    if (route === "POST /api/llmproxy/chat/completions") {
      return new Response("data: {\"id\":\"x\",\"choices\":[]}\n\ndata: [DONE]\n\n", { status: 200, headers: { "content-type": "text/event-stream" } })
    }
    if (route === "POST /zenstudio/api/trpc/Billing/GetCorpTotalQuota") return jsonResponse({ response: { info: { total_quota: 1000, used_amount: 100 } } })
    if (route === "POST /zenstudio/api/trpc/Billing/GetBalance") return jsonResponse({ response: { balance: 900 } })
    if (route === "POST /zenstudio/api/trpc/Billing/GetCorpQuotaMode") return jsonResponse({ response: { info: { quota_enabled: true } } })
    throw new Error(`未预期的请求：${route}`)
  }
}

function percentile(samples, ratio) {
  const sorted = [...samples].sort((left, right) => left - right)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))
  return sorted[index]
}

async function measure(times, run) {
  const samples = []
  for (let index = 0; index < times; index += 1) {
    const start = performance.now()
    await run()
    samples.push(performance.now() - start)
  }
  return { times, p50: percentile(samples, 0.5), p95: percentile(samples, 0.95) }
}

function report(name, result) {
  const line = [name.padEnd(28), String(result.times).padStart(6), result.p50.toFixed(3).padStart(10), result.p95.toFixed(3).padStart(10)]
  console.log(line.join("  "))
}

stubFetch()
console.log(["指标".padEnd(26), "次数".padStart(8), "p50(ms)".padStart(10), "p95(ms)".padStart(10)].join("  "))
report("listModels", await measure(50, () => listModels({ auth: AUTH })))
report(
  "chat 到发出请求",
  await measure(100, async () => {
    requestStart = 0
    await chat({ auth: AUTH, body: CHAT_BODY })
    if (!requestStart) throw new Error("chat 未发出请求")
  }),
)
report("usage", await measure(100, () => usage({ auth: AUTH })))
globalThis.fetch = originalFetch
