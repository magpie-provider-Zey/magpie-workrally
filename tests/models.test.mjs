import test, { afterEach } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

import { CAPABILITIES, PATHS } from "../src/config.mjs"
import { listModels, _internal as modelsInternal } from "../src/models.mjs"
import { modelNameOfPublic, publicModelIdOf, registerModel } from "../src/model-ids.mjs"

const DESKTOP_CATALOG = readFileSync(new URL("./fixtures/desktop-models.raw.json", import.meta.url), "utf8")
const TASK_CATALOG = readFileSync(new URL("./fixtures/task-models.response.json", import.meta.url), "utf8")

const FELL_BACK_WHY = Symbol.for("magpie.fellBackWhy")

const originalFetch = globalThis.fetch
let restoreFetch = null

const AUTH = { cookie: "koa:sess=a; zaccesstoken=b" }

function jsonResponse(text) {
  return new Response(text, { status: 200, headers: { "content-type": "application/json; charset=utf-8" } })
}

function stubCatalog({ task, desktop = DESKTOP_CATALOG }) {
  const routes = {
    "GET /api/wuji/desktopModels": () => jsonResponse(desktop),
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

test("可读 id 直接当名称；<1M 带 K 上下文 tag，>=1M 归一为 1M；不可读 id 无名称时不露 raw id", async () => {
  stubCatalog({ task: jsonResponse(TASK_CATALOG) })
  const models = Object.values(await listModels({ auth: AUTH }))
  for (const model of models) assert.ok(model.name.trim().length > 0, `${model.id} 名称为空`)
  const chatModels = models.filter((model) => model.api.url === PATHS.chatCompletions)
  assert.equal(chatModels.length, 8)
  for (const model of chatModels) {
    if (model.free === true) {
      assert.equal("rate" in model, false, `${model.id} 是免费模型，不应带 rate`)
    } else {
      assert.equal(typeof model.rate, "number", `${model.id} 非免费聊天模型应有 rate`)
    }
    if (model.limit.context >= 1_000_000) {
      assert.equal(model.limit.context, 1_000_000, `${model.id} 满 1M 应统一写 1,000,000`)
      assert.equal("tag" in model, false, `${model.id} 满 1M 且无其他 tag 时不应带 tag`)
    } else {
      assert.equal(model.tag, `${Math.round(model.limit.context / 1000)}K`, `${model.id} 不满 1M 应带 K 值 tag`)
    }
  }
  const doubao = models.find((model) => model.id === "doubao-seed-2-0-lite")
  assert.equal(doubao.limit.context, 256000)
  assert.equal(doubao.tag, "256K")
  const miniMax = models.find((model) => model.id === "MiniMax-M4")
  assert.equal(miniMax.name, "MiniMax-M4")
  assert.equal(miniMax.limit.context, 1_000_000)
  assert.equal(miniMax.rate, 0.08)
  assert.equal("tag" in miniMax, false)
  assert.deepEqual(models.filter((model) => String(model.tag ?? "").includes("未命名")).map((model) => model.id), [])

  const opaqueRaw = "kqu2ixwuz3"
  const opaque = modelsInternal.chatModelEntry({ id: opaqueRaw, contextLength: 1000, maxOutputTokens: 100 })
  assert.equal(opaque.id.includes(opaqueRaw), false, "公开 id 不得包含 raw id")
  assert.equal(opaque.name.includes(opaqueRaw), false, "名称不得包含 raw id")
  assert.match(opaque.name, /^Unnamed Model /)
  assert.equal(opaque.tag, "1K · 未命名")
  assert.equal("rate" in opaque, false)

  const readable = modelsInternal.chatModelEntry({
    id: "Seedream-5.5",
    name: "Seedream-5.5",
    contextLength: 1000,
    maxOutputTokens: 100,
  })
  assert.equal(readable.name, "Seedream-5.5")
  assert.equal(readable.tag, "1K")
  assert.equal("rate" in readable, false)

  const readableWithBonus = modelsInternal.chatModelEntry({ id: "可读-3", contextLength: 1000, maxOutputTokens: 100 })
  assert.equal(readableWithBonus.name, "可读-3")
  assert.equal(readableWithBonus.tag, "1K")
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

test("输出上限取上游目录 maxOutputTokens，不用实测截断值覆盖", async () => {
  stubCatalog({ task: jsonResponse(TASK_CATALOG) })
  const models = await listModels({ auth: AUTH })
  const expected = {
    "hy4-flash": 64000,
    hy4: 64000,
    "deepseek-v4.1-flash-1214": 128000,
    "doubao-seed-2-0-lite": 128000,
    "glm-5.3-flash": 128000,
    "glm-5.3": 128000,
    "minimax-m3": 128000,
    "MiniMax-M4": 60000,
  }
  for (const [id, output] of Object.entries(expected)) {
    assert.equal(models[id].limit.output, output, `${id} 输出上限应与目录一致`)
  }
  assert.equal(models["doubao-seed-2-0-lite"].api.id, "doubao-seed-2-0-lite-260428")
})

test("聊天模型按 inputPricePerM 输出倍率，不输出 cost；免费模型仍带上下文 K tag", async () => {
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
  assert.equal(priced.tag, "8K", "有倍率但不满 1M 的聊天模型仍带上下文 K tag")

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
  assert.equal(freeModel.tag, "8K", "免费模型不满 1M 时同样带上下文 K tag")
  assert.equal("cost" in freeModel, false)
  assert.equal("rate" in freeModel, false)

  const freeMillion = modelsInternal.chatModelEntry({ id: "free-million-model", contextLength: 1_048_576, maxOutputTokens: 1000, inputPricePerM: 0 })
  assert.equal(freeMillion.free, true)
  assert.equal(freeMillion.limit.context, 1_000_000)
  assert.equal("tag" in freeMillion, false, "满 1M 的免费模型不带上下文 tag")

  const freeUnmeasured = modelsInternal.chatModelEntry({ id: "free-unmeasured-model", inputPricePerM: 0 })
  assert.equal(freeUnmeasured.free, true)
  assert.equal(freeUnmeasured.tag, modelsInternal.unmeasuredLimitTag, "缺上下文时不伪造 K tag，保留限额未实测")
  assert.equal("rate" in freeUnmeasured, false)
})

test("上下文满 1M 归一为 1,000,000；不满 1M 保留真实值并按宿主公式 Math.round(context/1000)+K 生成 tag，已有 tag 合并且不超过 16 字", () => {
  const cases = [
    [259_000, "259K"],
    [259_500, "260K"],
    [400_000, "400K"],
    [116_000, "116K"],
    [40_000, "40K"],
    [256_000, "256K"],
    [262_144, "262K"],
  ]
  for (const [context, tag] of cases) {
    const entry = modelsInternal.chatModelEntry({ id: `ctx-${context}`, web_show_name: `模型 ${context}`, contextLength: context, maxOutputTokens: 1000 })
    assert.equal(entry.limit.context, context)
    assert.equal(entry.tag, tag)
  }
  for (const context of [1_000_000, 1_048_576, 2_000_000]) {
    const entry = modelsInternal.chatModelEntry({ id: `ctx-${context}`, web_show_name: `模型 ${context}`, contextLength: context, maxOutputTokens: 1000 })
    assert.equal(entry.limit.context, 1_000_000, `${context} 应归一为 1,000,000`)
    assert.equal("tag" in entry, false, `${context} 满 1M 不应带上下文 tag`)
  }

  const mergedUnnamed = modelsInternal.chatModelEntry({ id: "kqu2ixwuz3", contextLength: 400_000, maxOutputTokens: 1000 })
  assert.equal(mergedUnnamed.tag, "400K · 未命名")
  assert.ok(mergedUnnamed.tag.length <= 16)

  const mergedUnmeasured = modelsInternal.chatModelEntry({ id: "merged-unmeasured-model", contextLength: 400_000 })
  assert.equal(mergedUnmeasured.limit.output, 4096)
  assert.equal(mergedUnmeasured.tag, "400K · 限额未实测")
  assert.ok(mergedUnmeasured.tag.length <= 16)

  const missingContext = modelsInternal.chatModelEntry({ id: "missing-context-model", maxOutputTokens: 1000 })
  assert.equal(missingContext.limit.context, 32000)
  assert.equal(missingContext.limit.output, 1000)
  assert.equal(missingContext.tag, modelsInternal.unmeasuredLimitTag, "缺上下文不得伪造 32K tag")

  const millionMissingOutput = modelsInternal.chatModelEntry({ id: "million-missing-output", contextLength: 1_048_576 })
  assert.equal(millionMissingOutput.limit.context, 1_000_000)
  assert.equal(millionMissingOutput.tag, modelsInternal.unmeasuredLimitTag)

  const unnamedUnmeasured = modelsInternal.chatModelEntry({ id: "wq7y2k9m4p" })
  assert.equal(unnamedUnmeasured.tag, "未命名 · 限额未实测")
  assert.ok(unnamedUnmeasured.tag.length <= 16)
})

test("K tag 按宿主公式四舍五入：999999 显示 1000K（与宿主 Math.round(context/1000)+K 一致）", () => {
  for (const [context, tag] of [
    [999_999, "1000K"],
    [999_499, "999K"],
    [999_500, "1000K"],
    [999_000, "999K"],
    [999, "1K"],
    [500, "1K"],
    [512, "1K"],
    [499, "0K"],
    [100, "0K"],
    [1, "0K"],
  ]) {
    const entry = modelsInternal.chatModelEntry({
      id: `boundary-${context}`,
      web_show_name: `边界模型 ${context}`,
      contextLength: context,
      maxOutputTokens: 1000,
    })
    assert.equal(entry.limit.context, context)
    assert.equal(entry.tag, tag, `context=${context} 的 K tag 应为 ${tag}`)
    assert.equal(entry.tag, modelsInternal.contextTagOf(context), "tag 必须与 contextTagOf 一致")
  }
})

test("composeTag 按 code point 截断到 16 字，绝不切出孤立代理对", () => {
  const loneSurrogate = (text) => {
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index)
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = text.charCodeAt(index + 1)
        if (!(next >= 0xdc00 && next <= 0xdfff)) return true
        index += 1
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        return true
      }
    }
    return false
  }
  const emoji = "😀"

  const exact = emoji.repeat(16)
  const kept = modelsInternal.composeTag([exact])
  assert.equal(kept, exact)
  assert.equal([...kept].length, 16)
  assert.equal(loneSurrogate(kept), false)

  const clipped = modelsInternal.composeTag([emoji.repeat(20)])
  assert.equal(clipped, emoji.repeat(16))
  assert.equal([...clipped].length, 16)
  assert.equal(loneSurrogate(clipped), false)

  // Old slice(0, 16) would cut inside the emoji at code unit 16.
  const mixedInput = `${"a".repeat(14)}${emoji}bc`
  const mixed = modelsInternal.composeTag([mixedInput])
  assert.equal(mixed, `${"a".repeat(14)}${emoji}b`)
  assert.equal([...mixed].length, 16)
  assert.equal(loneSurrogate(mixed), false)

  const compact = modelsInternal.composeTag(["400K", emoji.repeat(11)])
  assert.equal(compact, `400K·${emoji.repeat(11)}`)
  assert.equal([...compact].length, 16)
  assert.equal(loneSurrogate(compact), false)

  const merged = modelsInternal.composeTag(["未命名", emoji.repeat(14)])
  assert.equal(merged, `未命名·${emoji.repeat(12)}`)
  assert.equal([...merged].length, 16)
  assert.equal(loneSurrogate(merged), false)

  const withLone = modelsInternal.composeTag([`bad\uD800tag`, emoji.repeat(20)])
  assert.equal(loneSurrogate(withLone), false, "输入中的孤立代理也不得出现在输出")
  assert.ok([...withLone].length <= 16)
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
  assert.equal(onlyContext.tag, "128K · 限额未实测")

  const measured = modelsInternal.chatModelEntry({ id: "hy4", contextLength: 1000, maxOutputTokens: 100 })
  assert.deepEqual(measured.limit, { context: 1000, output: 100 })
  assert.equal(measured.tag, "1K")

  const measuredPriced = modelsInternal.chatModelEntry({ id: "hy4", contextLength: 1000, maxOutputTokens: 100, inputPricePerM: 3 })
  assert.equal(measuredPriced.rate, 0.05)
  assert.equal(measuredPriced.tag, "1K")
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
  const expectedTags = {
    "text-embedding-ada-002": "8K",
    "bge-large-zh": "1K",
    "text-embedding-3-small": "8K",
  }
  for (const model of embeddings) {
    assert.equal(model.capabilities.output.text, false, `${model.id} 不得声明文本输出`)
    assert.equal(model.api.url, "/v1/embeddings", `${model.id} 必须走 /v1/embeddings`)
    assert.equal(model.limit.context > 0, true, `${model.id} 缺 context`)
    assert.equal(model.limit.output > 0, true, `${model.id} 缺 output`)
    assert.equal(model.tag, expectedTags[model.id], `${model.id} 不满 1M 应带 K 值上下文 tag`)
  }
})

test("名称不截断：目录描述整段保留，不在句号处截断，并补齐公开 id 字母数字", () => {
  const alnumOf = (value) => String(value).toLowerCase().replace(/[^0-9a-z]/g, "")
  const longName = "支持超长上下文的对话模型。第二句说明它也能处理图片，且名称不得截断。"
  const entry = modelsInternal.chatModelEntry({
    id: "long-name-model",
    web_show_name: longName,
    contextLength: 128000,
    maxOutputTokens: 4096,
  })
  assert.ok(entry.name.startsWith(longName), "名称不得截断")
  assert.ok(alnumOf(entry.name).includes(alnumOf(entry.id)), "显示名须含公开 id 字母数字")
  const fromDescription = modelsInternal.chatModelEntry({
    id: "described-model",
    描述: "第一句名称。第二句补充说明，必须原样保留。",
    contextLength: 128000,
    maxOutputTokens: 4096,
  })
  assert.ok(fromDescription.name.startsWith("第一句名称。第二句补充说明，必须原样保留。"))
  assert.ok(alnumOf(fromDescription.name).includes(alnumOf(fromDescription.id)))
  const singleSentence = modelsInternal.chatModelEntry({
    id: "single-sentence-model",
    描述: "只有一句描述",
    contextLength: 128000,
    maxOutputTokens: 4096,
  })
  assert.ok(singleSentence.name.startsWith("只有一句描述"))
  assert.ok(alnumOf(singleSentence.name).includes(alnumOf(singleSentence.id)))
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

function desktopPayload(rows) {
  return JSON.stringify({ code: 0, msg: "ok", data: rows })
}

function taskPayload(rows) {
  return JSON.stringify({ retCode: 0, error: { code: 0, message: "" }, response: { head: null, models: rows } })
}

const BASE_CHAT_ROW = { id: "filter-chat", name: "Filter Chat", contextLength: 400000, maxOutputTokens: 1000, inputPricePerM: 1 }

test("聊天目录过滤 auto 与行级禁用项；过滤为空时也不回升禁用项与 auto，直接按空目录报错", async () => {
  const rows = [
    { ...BASE_CHAT_ROW, id: "auto", name: "Auto" },
    { ...BASE_CHAT_ROW, id: "visible-chat", name: "Visible Chat", is_enable: true },
    { ...BASE_CHAT_ROW, id: "disabled-chat", name: "Disabled Chat", disabled: true },
    { ...BASE_CHAT_ROW, id: "hidden-chat", name: "Hidden Chat", visible: false },
    { ...BASE_CHAT_ROW, id: "offline-chat", name: "Offline Chat", status: "offline" },
  ]
  stubCatalog({ task: jsonResponse(TASK_CATALOG), desktop: desktopPayload(rows) })
  const models = await listModels({ auth: AUTH })
  const chatIds = Object.values(models)
    .filter((model) => model.api.url === PATHS.chatCompletions)
    .map((model) => model.id)
    .sort()
  assert.deepEqual(chatIds, ["visible-chat"])
  assert.equal(models.auto, undefined)

  for (const emptyRows of [
    [{ ...BASE_CHAT_ROW, id: "only-disabled", name: "Only Disabled", is_enable: false }],
    [{ ...BASE_CHAT_ROW, id: "auto", name: "Auto" }],
    [
      { ...BASE_CHAT_ROW, id: "auto", name: "Auto" },
      { ...BASE_CHAT_ROW, id: "disabled-chat", name: "Disabled Chat", disabled: true },
    ],
  ]) {
    stubCatalog({ task: jsonResponse(TASK_CATALOG), desktop: desktopPayload(emptyRows) })
    await assert.rejects(
      () => listModels({ auth: AUTH }),
      (error) => error?.status === 502 && error?.code === "empty_catalog" && /模型目录为空/.test(error?.message ?? ""),
      "过滤为空不得回放显式禁用项或 auto 伪模型",
    )
  }
})

test("任务目录过滤行级禁用项，空过滤不回放禁用项；tags.is_free 映射 free", async () => {
  const image = CAPABILITIES.image[0]
  const rows = [
    { id: "task-free-111", name: "Free Image", capabilities: [image], tags: { is_free: true } },
    { id: "task-off-222", name: "Disabled Image", capabilities: [image], tags: { is_free: false }, is_enable: false },
  ]
  stubCatalog({
    task: jsonResponse(taskPayload(rows)),
    desktop: desktopPayload([{ ...BASE_CHAT_ROW, id: "chat-one", name: "Chat One" }]),
  })
  const models = await listModels({ auth: AUTH })
  assert.ok(models["free-image"])
  assert.equal(models["free-image"].free, true)
  assert.equal(models["disabled-image"], undefined)

  stubCatalog({
    task: jsonResponse(taskPayload([{ ...rows[1], id: "task-only-off", name: "Only Off" }])),
    desktop: desktopPayload([{ ...BASE_CHAT_ROW, id: "chat-two", name: "Chat Two" }]),
  })
  const fallback = await listModels({ auth: AUTH })
  assert.equal(fallback["only-off"], undefined, "任务目录过滤为空时不得回放显式禁用项")
  assert.equal(Object.keys(fallback).length, 4, "只剩聊天 1 条与嵌入 3 条")
  assert.equal(fallback[FELL_BACK_WHY], "任务模型目录获取失败，仅显示聊天与嵌入模型")
})

test("公开 id 冲突用序号后缀，不带 raw id 片段；重名条目名称同步带序号", () => {
  const first = modelsInternal.taskModelEntry({ id: "dupraw111aaa", name: "Duplicate Test Model", capabilities: [CAPABILITIES.image[0]] })
  const second = modelsInternal.taskModelEntry({ id: "dupraw222bbb", name: "Duplicate Test Model", capabilities: [CAPABILITIES.image[0]] })
  assert.equal(first.id, "duplicate-test-model")
  assert.equal(second.id, "duplicate-test-model-2")
  assert.equal(first.name, "Duplicate Test Model")
  assert.equal(second.name, "Duplicate Test Model 2")
  assert.equal(second.id.includes("222bbb"), false, "冲突后缀不得来自 raw id")
  const map = modelsInternal.modelsById([first, second])
  assert.equal(Object.keys(map).length, 2)
  assert.equal(map["duplicate-test-model-2"], second)

  const slugOne = registerModel("zzraw444ccc", "collision-test-slug", "Collision Test")
  const slugTwo = registerModel("zzraw555ddd", "collision-test-slug", "Collision Test")
  assert.equal(slugOne, "collision-test-slug")
  assert.equal(slugTwo, "collision-test-slug-2")
  assert.equal(publicModelIdOf("zzraw555ddd"), "collision-test-slug-2")
})

test("先注册 unnamed id 后拿到显示名会刷新公开 id 与名称，name/id 一致且含公开 id 字母数字", () => {
  const alnum = (value) => String(value).toLowerCase().replace(/[^0-9a-z]/g, "")
  const rawOpaque = "kqu2ixwuz9"
  const first = modelsInternal.chatModelEntry({ id: rawOpaque, contextLength: 400_000, maxOutputTokens: 1000 })
  assert.match(first.tag, /未命名/)
  assert.equal(first.id.includes(rawOpaque), false)
  assert.equal(publicModelIdOf(rawOpaque), first.id)

  const refreshed = modelsInternal.chatModelEntry({
    id: rawOpaque,
    web_show_name: "Refreshed Chat Model",
    contextLength: 400_000,
    maxOutputTokens: 1000,
  })
  assert.equal(refreshed.id, "refreshed-chat-model")
  assert.equal(refreshed.name, "Refreshed Chat Model")
  assert.notEqual(refreshed.id, first.id)
  assert.equal(refreshed.tag, "400K")
  assert.equal(publicModelIdOf(rawOpaque), refreshed.id)
  assert.equal(modelNameOfPublic(refreshed.id), refreshed.name)
  assert.ok(alnum(refreshed.name).includes(alnum(refreshed.id)))

  const rawDirect = "refreshdirect01"
  assert.equal(registerModel(rawDirect, "unnamed-model-abc123", "Unnamed Model abc123"), "unnamed-model-abc123")
  const direct = registerModel(rawDirect, "unnamed-model-abc123", "Real Display")
  assert.equal(direct, "real-display")
  assert.equal(publicModelIdOf(rawDirect), "real-display")
  assert.equal(modelNameOfPublic("real-display"), "Real Display")
  assert.ok(alnum(modelNameOfPublic("real-display")).includes(alnum(direct)))
  assert.equal(modelNameOfPublic("unnamed-model-abc123"), "", "刷新后旧 unnamed 名称应删除")
  assert.equal(publicModelIdOf("unnamed-model-abc123"), "unnamed-model-abc123", "旧 unnamed 别名不应再指向 raw")

  const rawCollision = "refreshcollide1"
  registerModel(rawCollision, "unnamed-model-xyz789", "Unnamed Model xyz789")
  const collided = registerModel(rawCollision, "real-display", "Real Display")
  assert.equal(collided, "real-display-2")
  assert.equal(modelNameOfPublic(collided), "Real Display 2")
  assert.ok(alnum(modelNameOfPublic(collided)).includes(alnum(collided)))
  assert.equal(publicModelIdOf(rawCollision), collided)
  assert.equal(modelNameOfPublic("unnamed-model-xyz789"), "", "冲突刷新后旧 unnamed 名称应删除")
})

test("同进程先注册 Unicode 名称再 chatModelEntry：公开 id 与名称保持同步一致", () => {
  const alnum = (value) => String(value).toLowerCase().replace(/[^0-9a-z]/g, "")
  const raw = "unicodeorder77"
  const task = modelsInternal.taskModelEntry({
    id: raw,
    name: "贝宝-7",
    capabilities: [CAPABILITIES.image[0]],
  })
  assert.equal(task.id, "贝宝-7")
  assert.equal(task.name, "贝宝-7")

  const chat = modelsInternal.chatModelEntry({
    id: raw,
    web_show_name: "贝宝-7",
    contextLength: 400_000,
    maxOutputTokens: 1000,
  })
  assert.equal(chat.id, task.id)
  assert.equal(chat.name, task.name)
  assert.equal(chat.name.includes(raw), false)
  assert.ok(alnum(chat.name).includes(alnum(chat.id)))
  assert.equal(publicModelIdOf(raw), chat.id)
  assert.equal(modelNameOfPublic(chat.id), chat.name)

  const refreshed = modelsInternal.chatModelEntry({
    id: raw,
    contextLength: 400_000,
    maxOutputTokens: 1000,
  })
  assert.equal(publicModelIdOf(raw), refreshed.id)
  assert.equal(modelNameOfPublic(refreshed.id), refreshed.name)
  assert.ok(alnum(refreshed.name).includes(alnum(refreshed.id)))
  assert.equal(refreshed.name.includes(raw), false)
  assert.equal(refreshed.id.includes(raw), false)
})

test("registerModel 刷新已有非占位映射时同步新 name/id 并清理旧别名", () => {
  const alnum = (value) => String(value).toLowerCase().replace(/[^0-9a-z]/g, "")
  const raw = "renameopaque77"
  const first = modelsInternal.chatModelEntry({
    id: raw,
    web_show_name: "Old Model",
    contextLength: 1000,
    maxOutputTokens: 100,
  })
  assert.equal(first.id, "old-model")
  assert.equal(first.name, "Old Model")

  const renamed = modelsInternal.chatModelEntry({
    id: raw,
    web_show_name: "New Model",
    contextLength: 1000,
    maxOutputTokens: 100,
  })
  assert.equal(renamed.id, "new-model")
  assert.equal(renamed.name, "New Model")
  assert.equal(publicModelIdOf(raw), "new-model")
  assert.equal(modelNameOfPublic("new-model"), "New Model")
  assert.equal(modelNameOfPublic("old-model"), "", "改名后旧公开 id 名称应删除")
  assert.equal(publicModelIdOf("old-model"), "old-model", "改名后旧公开 id 不应再指向 raw")
  assert.ok(alnum(renamed.name).includes(alnum(renamed.id)))

  const direct = registerModel("renameopaque78", "direct-old-id", "Direct Old")
  assert.equal(direct, "direct-old-id")
  assert.equal(modelNameOfPublic(direct), "Direct Old direct-old-id")
  const directRenamed = registerModel("renameopaque78", "direct-new-id", "Direct New")
  assert.equal(directRenamed, "direct-new-id")
  assert.equal(modelNameOfPublic(directRenamed), "Direct New direct-new-id")
  assert.equal(modelNameOfPublic("direct-old-id"), "")
  assert.equal(publicModelIdOf("renameopaque78"), "direct-new-id")
})

test("首次新建时名称不匹配也会补齐公开 id 字母数字，id/name 一致", () => {
  const alnum = (value) => String(value).toLowerCase().replace(/[^0-9a-z]/g, "")
  const id = registerModel("firstmismatch77", "first-public-slug", "Fancy Display")
  assert.equal(id, "first-public-slug")
  assert.equal(modelNameOfPublic(id), "Fancy Display first-public-slug")
  assert.ok(alnum(modelNameOfPublic(id)).includes(alnum(id)))

  const entry = modelsInternal.chatModelEntry({
    id: "first-mismatch-model",
    web_show_name: "展示名",
    contextLength: 1000,
    maxOutputTokens: 100,
  })
  assert.equal(entry.id, "first-mismatch-model")
  assert.ok(entry.name.startsWith("展示名"))
  assert.ok(alnum(entry.name).includes(alnum(entry.id)))
  assert.equal(modelNameOfPublic(entry.id), entry.name)
})

test("布尔字段大小写与空白稳健：supportsReasoning/supportsImages/supportsTools/is_free", () => {
  for (const value of ["TRUE", "True", " true ", "1", " 1 ", 1, true]) {
    const entry = modelsInternal.chatModelEntry({
      id: "case-flags-model",
      web_show_name: "Case Flags",
      contextLength: 1000,
      maxOutputTokens: 100,
      supportsReasoning: value,
      reasoning_effort: { options: ["low", "high"] },
      supportsImages: value,
      supportsTools: value,
    })
    assert.deepEqual(Object.keys(entry.variants ?? {}), ["low", "high"], `supportsReasoning=${JSON.stringify(value)}`)
    assert.equal(entry.capabilities.reasoning, true, `supportsReasoning=${JSON.stringify(value)}`)
    assert.equal(entry.capabilities.input.image, true, `supportsImages=${JSON.stringify(value)}`)
    assert.deepEqual(entry.modalities.input, ["text", "image"], `supportsImages=${JSON.stringify(value)}`)
    assert.equal(entry.toolcall, true, `supportsTools=${JSON.stringify(value)}`)
    assert.equal(entry.tool_call, true, `supportsTools=${JSON.stringify(value)}`)
    assert.equal(entry.capabilities.toolcall, true, `supportsTools=${JSON.stringify(value)}`)

    const task = modelsInternal.taskModelEntry({
      id: `case-free-${String(value).replace(/\s+/g, "_")}`,
      name: "Case Free",
      capabilities: [CAPABILITIES.image[0]],
      tags: { is_free: value },
    })
    assert.equal(task.free, true, `is_free=${JSON.stringify(value)}`)
  }

  const off = modelsInternal.chatModelEntry({
    id: "case-flags-off",
    web_show_name: "Case Flags Off",
    contextLength: 1000,
    maxOutputTokens: 100,
    supportsReasoning: "FALSE",
    supportsImages: "False",
    supportsTools: "0",
  })
  assert.equal("variants" in off, false)
  assert.equal(off.capabilities.input.image, false)
  assert.equal(off.toolcall, false)
  const taskOff = modelsInternal.taskModelEntry({
    id: "case-free-off",
    name: "Case Free Off",
    capabilities: [CAPABILITIES.image[0]],
    tags: { is_free: "False" },
  })
  assert.equal("free" in taskOff, false)

  assert.equal(modelsInternal.rowUnavailable({ is_enable: "FALSE" }), true)
  assert.equal(modelsInternal.rowUnavailable({ is_enable: "TRUE" }), false)
  assert.equal(modelsInternal.rowUnavailable({ disabled: " true " }), true)
  assert.equal(modelsInternal.rowUnavailable({ disabled: "False" }), false)
})

test("全部条目：显示名含公开 id 字母数字，公开 id 与名称不含 raw id", async () => {
  stubCatalog({ task: jsonResponse(TASK_CATALOG) })
  const models = Object.values(await listModels({ auth: AUTH }))
  const alnum = (value) => String(value).toLowerCase().replace(/[^0-9a-z]/g, "")
  for (const model of models) {
    assert.ok(alnum(model.name).includes(alnum(model.id)), `${model.id} 显示名「${model.name}」未包含公开 id 字母数字`)
    if (model.apiId && model.apiId !== model.id) {
      assert.equal(model.id.includes(model.apiId), false, `${model.id} 公开 id 含 raw id ${model.apiId}`)
      assert.equal(model.name.includes(model.apiId), false, `${model.id} 名称含 raw id ${model.apiId}`)
    }
  }
})

test("四个名称字段全空时不用 version_name 兜底，按未命名处理", () => {
  const opaque = modelsInternal.chatModelEntry({ id: "versname99ab", version_name: "should-not-be-used", contextLength: 1000, maxOutputTokens: 100 })
  assert.match(opaque.tag, /未命名/)
  assert.equal(opaque.name.includes("should-not-be-used"), false)
  assert.equal(opaque.id.includes("versname99ab"), false)

  const readable = modelsInternal.chatModelEntry({ id: "可读名称-9", version_name: "should-not-be-used", contextLength: 1000, maxOutputTokens: 100 })
  assert.equal(readable.name, "可读名称-9")
})
