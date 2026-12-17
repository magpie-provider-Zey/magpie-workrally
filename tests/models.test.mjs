import test, { afterEach } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

import { CAPABILITIES, PATHS } from "../src/config.mjs"
import { listModels, _internal as modelsInternal } from "../src/models.mjs"

const DESKTOP_CATALOG = readFileSync(new URL("./fixtures/desktop-models.raw.json", import.meta.url), "utf8")
const TASK_CATALOG = readFileSync(new URL("./fixtures/task-models.response.json", import.meta.url), "utf8")

const FELL_BACK_WHY = Symbol.for("magpie.fellBackWhy")

const originalFetch = globalThis.fetch
let restoreFetch = null

const AUTH = { cookie: "koa:sess=a; zaccesstoken=b" }

function jsonResponse(text) {
  return new Response(text, { status: 200, headers: { "content-type": "application/json; charset=utf-8" } })
}

function stubCatalog({ task }) {
  const routes = {
    "GET /api/wuji/desktopModels": () => jsonResponse(DESKTOP_CATALOG),
    "POST /zenstudio/api/trpc/TaskTrafficOrchestrator/GetTaskModelList": () => task,
  }
  globalThis.fetch = async (input, init = {}) => {
    const request = new Request(input, init)
    const key = `${request.method} ${new URL(request.url).pathname}`
    const route = routes[key]
    if (!route) throw new Error(`未预期的请求：${key}`)
    return route()
  }
  restoreFetch = () => {
    globalThis.fetch = originalFetch
  }
}

afterEach(() => {
  restoreFetch?.()
  restoreFetch = null
})

test("模型目录是以真实 id 为键的对象，键不含下标", async () => {
  stubCatalog({ task: jsonResponse(TASK_CATALOG) })
  const models = await listModels({ auth: AUTH })
  assert.equal(Array.isArray(models), false)
  const keys = Object.keys(models)
  assert.equal(keys.length, 67)
  for (const key of keys) {
    assert.equal(models[key].id, key, `键 ${key} 与条目 id ${models[key].id} 不一致`)
    assert.equal(/^\d+$/.test(key), false, `键不应是纯数字下标：${key}`)
  }
  assert.equal(models["hy4-flash"].api.id, "hy4-flash")
  const imageBaobao = Object.values(models).find((model) => model.apiId === "ttrqp3crkr")
  assert.ok(imageBaobao, "ttrqp3crkr 任务模型应出现在目录")
  assert.equal(imageBaobao.id, "贝宝-1")
  assert.equal(imageBaobao.api.id, "ttrqp3crkr")
  assert.equal(models["deepseek-v4.1-flash-1214"].api.id, "deepseek-v4.1-flash-official")
})

test("目录总数 67，图像 24，视频 30，TTS 2，嵌入 3，不含音色克隆与音乐条目", async () => {
  stubCatalog({ task: jsonResponse(TASK_CATALOG) })
  const models = Object.values(await listModels({ auth: AUTH }))
  assert.equal(models.length, 67)
  assert.equal(models.filter((model) => model.capabilities.output.image === true).length, 24)
  assert.equal(models.filter((model) => model.capabilities.output.video === true).length, 30)
  const audio = models.filter((model) => model.capabilities.output.audio === true)
  assert.deepEqual(audio.map((model) => model.id).sort(), ["minimax-2.8-hd", "minimax-2.8-turbo"])
  assert.deepEqual(audio.map((model) => model.api.id).sort(), ["p9n5s51633", "zquqqkc036"])
  assert.equal(models.filter((model) => "disabled" in model).length, 0)
  assert.equal(models.filter((model) => "attachment" in model.capabilities).length, 0, "capabilities 不得带无依据的 attachment 字段")
  for (const id of ["nt9j5tt6jl", "2wty8lhla4", "qzqubc4q6c", "vr03vp8kpk", "gz53r6xcxu", "jtj5xffx6s"]) {
    assert.equal(models.some((model) => model.id === id), false, `能力 14/15 的 ${id} 不应列出`)
  }
})

test("可读 id 直接当名称，非免费聊天模型带倍率；不可读 id 无名称时才带未命名 tag", async () => {
  stubCatalog({ task: jsonResponse(TASK_CATALOG) })
  const models = Object.values(await listModels({ auth: AUTH }))
  for (const model of models) assert.ok(model.name.trim().length > 0, `${model.id} 名称为空`)
  const chatModels = models.filter((model) => model.api.url === PATHS.chatCompletions)
  assert.equal(chatModels.length, 8)
  for (const model of chatModels) {
    if (model.free === true) {
      assert.equal("tag" in model, false, `${model.id} 是免费模型，不应带 tag`)
      assert.equal("rate" in model, false, `${model.id} 是免费模型，不应带 rate`)
      continue
    }
    if (modelsInternal.isOpaqueId(model.id) && model.name === model.id) {
      assert.equal(model.tag, modelsInternal.unnamedTag, `${model.id} 不可读 id 无名称时应带未命名 tag`)
      continue
    }
    assert.equal(typeof model.rate, "number", `${model.id} 非免费聊天模型应有 rate`)
    assert.equal("tag" in model, false, `${model.id} 有倍率时不应带 tag`)
  }
  const miniMax = models.find((model) => model.id === "MiniMax-M4")
  assert.equal(miniMax.name, "MiniMax-M4")
  assert.equal(miniMax.rate, 0.08)
  assert.equal("tag" in miniMax, false)
  assert.deepEqual(models.filter((model) => model.tag === "未命名").map((model) => model.id), [])

  const opaque = modelsInternal.chatModelEntry({ id: "kqu2ixwuz3", contextLength: 1000, maxOutputTokens: 100 })
  assert.equal(opaque.name, "kqu2ixwuz3")
  assert.equal(opaque.tag, "未命名")
  assert.equal("rate" in opaque, false)

  const readable = modelsInternal.chatModelEntry({
    id: "Seedream-5.5",
    name: "Seedream-5.5",
    contextLength: 1000,
    maxOutputTokens: 100,
  })
  assert.equal(readable.name, "Seedream-5.5")
  assert.equal("tag" in readable, false)
  assert.equal("rate" in readable, false)

  const readableWithBonus = modelsInternal.chatModelEntry({ id: "贝宝-3", contextLength: 1000, maxOutputTokens: 100 })
  assert.equal(readableWithBonus.name, "贝宝-3")
  assert.equal("tag" in readableWithBonus, false)
  assert.equal("rate" in readableWithBonus, false)
})

test("图像模型 output.image 为 true 且不带 limit", async () => {
  stubCatalog({ task: jsonResponse(TASK_CATALOG) })
  const models = Object.values(await listModels({ auth: AUTH }))
  const images = models.filter((model) => model.capabilities.output.image === true)
  assert.ok(images.length > 0)
  for (const model of images) {
    assert.equal("limit" in model, false, `${model.id} 不应有 limit`)
    assert.equal(model.api.url, "/v1/images/generations")
  }
})

test("视频模型 output.video 为 true", async () => {
  stubCatalog({ task: jsonResponse(TASK_CATALOG) })
  const models = Object.values(await listModels({ auth: AUTH }))
  const videos = models.filter((model) => model.capabilities.output.video === true)
  assert.ok(videos.length > 0)
  for (const model of videos) {
    assert.equal(model.api.url, "/v1/videos")
    assert.equal(modelsInternal.isOpaqueId(model.name), false, `${model.id} 视频名称不应是 hash id`)
  }
  const rallyVideoEdit = videos.find((model) => model.apiId === "6cdvjhqm6e")
  assert.ok(rallyVideoEdit)
  assert.equal(rallyVideoEdit.name, "Rally-Video-Edit-2.0")
  assert.equal(rallyVideoEdit.id, "rally-video-edit-2.0")
})

test("TTS 条目走 /v1/audio/speech 且无 limit；能力 14/15 条目不出现", async () => {
  stubCatalog({ task: jsonResponse(TASK_CATALOG) })
  const models = await listModels({ auth: AUTH })
  for (const id of ["minimax-2.8-hd", "minimax-2.8-turbo"]) {
    const entry = models[id]
    assert.ok(entry, `缺少 TTS 条目 ${id}`)
    assert.equal(entry.capabilities.output.audio, true)
    assert.deepEqual(entry.modalities.output, ["audio"])
    assert.equal(entry.api.url, "/v1/audio/speech")
    assert.equal("limit" in entry, false)
    assert.equal("disabled" in entry, false)
  }
  for (const id of ["nt9j5tt6jl", "gz53r6xcxu", "jtj5xffx6s", "2wty8lhla4", "qzqubc4q6c", "vr03vp8kpk"]) {
    assert.equal(models[id], undefined, `能力 14/15 的 ${id} 不应出现`)
  }
})

test("聊天与任务目录并行请求", async () => {
  let calls = 0
  let bothStarted = false
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  globalThis.fetch = async (input, init = {}) => {
    const req = new Request(input, init)
    calls += 1
    if (calls === 2) bothStarted = true
    await gate
    if (req.url.includes("/api/wuji/desktopModels")) return jsonResponse(DESKTOP_CATALOG)
    if (req.url.includes("/TaskTrafficOrchestrator/GetTaskModelList")) return jsonResponse(TASK_CATALOG)
    throw new Error(`未预期的请求：${req.url}`)
  }
  restoreFetch = () => {
    globalThis.fetch = originalFetch
  }
  const pending = listModels({ auth: AUTH })
  await Promise.race([pending, new Promise((resolve) => setTimeout(resolve, 50))])
  assert.equal(bothStarted, true, "两个目录请求必须同时发出")
  release()
  const models = await pending
  assert.equal(Object.keys(models).length, 67)
})

test("聊天模型视觉按实测覆盖", async () => {
  stubCatalog({ task: jsonResponse(TASK_CATALOG) })
  const models = await listModels({ auth: AUTH })
  assert.equal(Object.keys(models).length, 67)
  assert.equal(models["hy4"].capabilities.input.image, true)
  assert.equal(models["minimax-m3"].capabilities.input.image, false)
  assert.ok(models["hy4"].limit.context > 0)
})

test("doubao 输出上限取实测 33115", async () => {
  stubCatalog({ task: jsonResponse(TASK_CATALOG) })
  const models = await listModels({ auth: AUTH })
  assert.equal(models["doubao-seed-2-0-lite"].limit.output, 33115)
  assert.equal(models["doubao-seed-2-0-lite"].api.id, "doubao-seed-2-0-lite-260428")
})

test("聊天模型按 inputPricePerM 输出倍率，不输出 cost；免费模型只带 free", async () => {
  stubCatalog({ task: jsonResponse(TASK_CATALOG) })
  const models = await listModels({ auth: AUTH })
  const expectedRates = {
    "hy4-flash": 0.01,
    hy4: 0.05,
    "deepseek-v4.1-flash-1214": 0.03,
    "MiniMax-M4": 0.08,
  }
  for (const [id, rate] of Object.entries(expectedRates)) {
    const model = models[id]
    assert.equal("cost" in model, false, `${id} 不应有 cost`)
    assert.equal(model.rate, rate, `${id} 倍率应为 ${rate}`)
    assert.equal("free" in model, false, `${id} 不应有 free`)
  }

  const priced = modelsInternal.chatModelEntry({
    id: "priced-chat-model",
    contextLength: 8000,
    maxOutputTokens: 1000,
    inputPricePerM: 2.5,
    outputPricePerM: 9,
  })
  assert.equal("cost" in priced, false, "非零输入价不得出现 cost")
  assert.equal(priced.rate, 0.04, "2.5 积分/百万输入 token 应显示 0.04 倍")
  assert.equal("free" in priced, false, "非零输入价不得出现 free")
  assert.equal("tag" in priced, false, "有倍率的聊天模型不写 tag")

  for (const [inputPricePerM, expectedRate] of [
    [2, 0.03],
    [0.8, 0.01],
    [5, 0.08],
  ]) {
    const entry = modelsInternal.chatModelEntry({ id: `rate-${inputPricePerM}`, contextLength: 8000, maxOutputTokens: 1000, inputPricePerM })
    assert.equal(entry.rate, expectedRate, `${inputPricePerM} 积分/百万输入 token 应显示 ${expectedRate} 倍`)
  }

  const freeModel = modelsInternal.chatModelEntry({ id: "free-chat-model", contextLength: 8000, maxOutputTokens: 1000, inputPricePerM: 0 })
  assert.equal(freeModel.free, true)
  assert.equal("tag" in freeModel, false, "免费模型不写 tag")
  assert.equal("cost" in freeModel, false)
  assert.equal("rate" in freeModel, false)

  const freeUnmeasured = modelsInternal.chatModelEntry({ id: "free-unmeasured-model", inputPricePerM: 0 })
  assert.equal(freeUnmeasured.free, true)
  assert.equal("tag" in freeUnmeasured, false, "免费模型即使缺限额也不写 tag")
  assert.equal("rate" in freeUnmeasured, false)
})

test("推理档位取目录 reasoning_effort.options，reasoning 只在与档位一致时为 true", async () => {
  stubCatalog({ task: jsonResponse(TASK_CATALOG) })
  const models = await listModels({ auth: AUTH })
  assert.deepEqual(models["deepseek-v4.1-flash-1214"].variants, { low: {}, high: {}, max: {} })
  assert.equal(models["deepseek-v4.1-flash-1214"].capabilities.reasoning, true)
  assert.deepEqual(Object.keys(models["glm-5.3-flash"].variants), ["max", "high", "low"])
  assert.deepEqual(Object.keys(models["glm-5.3"].variants), ["max", "high", "low"])
  for (const id of ["hy4-flash", "hy4", "doubao-seed-2-0-lite", "minimax-m3", "MiniMax-M4"]) {
    assert.equal("variants" in models[id], false, `${id} 目录未给档位，不应有 variants`)
    assert.equal(models[id].capabilities.reasoning, false, `${id} 无档位时 reasoning 应为 false`)
  }
  const withOptions = Object.values(models).filter((model) => model.variants !== undefined)
  assert.equal(withOptions.length, 3)
  const expectedBySource = {
    "deepseek-v4.1-flash-1214": ["low", "high", "max"],
    "glm-5.3-flash": ["max", "high", "low"],
    "glm-5.3": ["max", "high", "low"],
  }
  for (const model of withOptions) {
    assert.deepEqual(Object.keys(model.variants), expectedBySource[model.id], `${model.id} 的档位与目录顺序不一致`)
  }
  const emptyOptions = modelsInternal.chatModelEntry({
    id: "no-effort-model",
    supportsReasoning: 1,
    reasoning_effort: { options: [] },
    contextLength: 8000,
    maxOutputTokens: 1000,
  })
  assert.equal("variants" in emptyOptions, false)
  assert.equal(emptyOptions.capabilities.reasoning, false)

  const nonReasoning = modelsInternal.chatModelEntry({
    id: "plain-model",
    supportsReasoning: 0,
    reasoning_effort: { options: ["low", "high"] },
    contextLength: 8000,
    maxOutputTokens: 1000,
  })
  assert.equal("variants" in nonReasoning, false)
  assert.equal(nonReasoning.capabilities.reasoning, false)

  const deduped = modelsInternal.chatModelEntry({
    id: "dedupe-model",
    supportsReasoning: 1,
    reasoning_effort: { options: ["high", "HIGH", "bogus", "low"] },
    contextLength: 8000,
    maxOutputTokens: 1000,
  })
  assert.deepEqual(Object.keys(deduped.variants), ["high", "low"])
})

test("聊天模型缺限额时给保守值并标限额未实测，不再产出 disabled", () => {
  const entry = modelsInternal.chatModelEntry({ id: "unmeasured-limit-model", web_show_name: "无限额模型" })
  assert.deepEqual(entry.limit, { context: 32000, output: 4096 })
  assert.equal(entry.tag, modelsInternal.unmeasuredLimitTag)
  assert.equal("disabled" in entry, false)

  const onlyContext = modelsInternal.chatModelEntry({ id: "only-context-model", contextLength: 128000 })
  assert.deepEqual(onlyContext.limit, { context: 128000, output: 4096 })
  assert.equal(onlyContext.tag, modelsInternal.unmeasuredLimitTag)

  const measured = modelsInternal.chatModelEntry({ id: "hy4", contextLength: 1000, maxOutputTokens: 100 })
  assert.deepEqual(measured.limit, { context: 1000, output: 64000 })
  assert.equal("tag" in measured, false)

  const measuredPriced = modelsInternal.chatModelEntry({ id: "hy4", contextLength: 1000, maxOutputTokens: 100, inputPricePerM: 3 })
  assert.equal(measuredPriced.rate, 0.05)
  assert.equal("tag" in measuredPriced, false)
})

test("任务目录失败时回退 11 条（8 聊天 + 3 嵌入）并标注原因", async () => {
  stubCatalog({ task: new Response("", { status: 500 }) })
  const models = await listModels({ auth: AUTH })
  assert.equal(Array.isArray(models), false)
  assert.equal(Object.keys(models).length, 11)
  assert.equal(models[FELL_BACK_WHY], "任务模型目录获取失败，仅显示聊天与嵌入模型")
})

test("能力码与端点路径唯一来源是 src/config.mjs", () => {
  const read = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8")
  const config = read("../src/config.mjs")
  assert.match(config, /export const CAPABILITIES/)
  assert.match(config, /export const PATHS/)
  for (const relative of ["../src/models.mjs", "../src/tasks.mjs", "../tests/models.test.mjs", "../tests/properties.test.mjs", "../scripts/check.mjs"]) {
    const text = read(relative)
    assert.equal(text.includes('from "./config.mjs"') || text.includes('from "../src/config.mjs"'), true, `${relative} 未从 config 读取能力码`)
    assert.equal(/const\s+\w*CAPABILITIES\s*=\s*\[/.test(text), false, `${relative} 自建能力码数组`)
  }
  assert.deepEqual(CAPABILITIES.taskCatalog, [1, 2, 4, 5, 6, 16, 19, 101, 12, 106])
  assert.equal(PATHS.embeddingsUpstream, "/api/embeddingproxy/embeddings")
  assert.equal(PATHS.rerankUpstream, "/api/embeddingproxy/rerank")
})

test("嵌入模型 3 条：output.embedding 为 true、output.text 为 false、走 /v1/embeddings", async () => {
  stubCatalog({ task: jsonResponse(TASK_CATALOG) })
  const models = await listModels({ auth: AUTH })
  const embeddings = Object.values(models).filter((model) => model.capabilities.output.embedding === true)
  assert.deepEqual(embeddings.map((model) => model.id).sort(), ["bge-large-zh", "text-embedding-3-small", "text-embedding-ada-002"])
  for (const model of embeddings) {
    assert.equal(model.capabilities.output.text, false, `${model.id} 不得声明文本输出`)
    assert.equal(model.api.url, "/v1/embeddings", `${model.id} 必须走 /v1/embeddings`)
    assert.equal(model.limit.context > 0, true, `${model.id} 缺 context`)
    assert.equal(model.limit.output > 0, true, `${model.id} 缺 output`)
  }
})

test("名称不截断：目录描述整段保留，不在句号处截断", () => {
  const longName = "支持超长上下文的对话模型。第二句说明它也能处理图片，且名称不得截断。"
  const entry = modelsInternal.chatModelEntry({
    id: "long-name-model",
    web_show_name: longName,
    contextLength: 128000,
    maxOutputTokens: 4096,
  })
  assert.equal(entry.name, longName)
  const fromDescription = modelsInternal.chatModelEntry({
    id: "described-model",
    描述: "第一句名称。第二句补充说明，必须原样保留。",
    contextLength: 128000,
    maxOutputTokens: 4096,
  })
  assert.equal(fromDescription.name, "第一句名称。第二句补充说明，必须原样保留。")
  const singleSentence = modelsInternal.chatModelEntry({
    id: "single-sentence-model",
    描述: "只有一句描述",
    contextLength: 128000,
    maxOutputTokens: 4096,
  })
  assert.equal(singleSentence.name, "只有一句描述")
})

test("全部模型条目补齐 tool_call、toolcall、modalities 与五模态布尔字段", async () => {
  stubCatalog({ task: jsonResponse(TASK_CATALOG) })
  const models = await listModels({ auth: AUTH })
  const modalityKeys = ["text", "image", "audio", "video", "pdf"]
  for (const entry of Object.values(models)) {
    assert.equal(typeof entry.tool_call, "boolean", `${entry.id} 缺 tool_call`)
    assert.equal(typeof entry.toolcall, "boolean", `${entry.id} 缺 toolcall`)
    assert.equal(entry.capabilities.toolcall, entry.toolcall, `${entry.id} capabilities.toolcall 不一致`)
    assert.ok(Array.isArray(entry.modalities?.input), `${entry.id} 缺 modalities.input`)
    assert.ok(Array.isArray(entry.modalities?.output), `${entry.id} 缺 modalities.output`)
    for (const key of modalityKeys) {
      assert.equal(typeof entry.capabilities.input[key], "boolean", `${entry.id} 缺 input.${key}`)
      assert.equal(typeof entry.capabilities.output[key], "boolean", `${entry.id} 缺 output.${key}`)
    }
  }
  assert.equal(models["hy4"].tool_call, true)
  assert.equal(models["hy4"].toolcall, true)
  assert.equal(models["hy4"].capabilities.toolcall, true)
  assert.deepEqual(models["hy4"].modalities.input, ["text", "image"])
})
