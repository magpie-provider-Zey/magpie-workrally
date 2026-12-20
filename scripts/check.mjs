import { existsSync, readFileSync, readdirSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { basename, join, relative, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { publicModelIdOf } from "../src/model-ids.mjs"

const ROOT = resolve(process.argv[2] ?? ".")
const failures = []
const checks = []
const notes = []

function expect(condition, label, reason) {
  checks.push({ label, ok: Boolean(condition) })
  if (!condition) failures.push(`${label} ｜ ${reason}`)
}

function note(text) {
  notes.push(text)
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"))
}

function lineHits(text, needle, allow = () => false) {
  const hits = []
  text.split(/\r?\n/).forEach((line, index) => {
    if (!line.includes(needle)) return
    if (allow(line)) return
    hits.push(index + 1)
  })
  return hits
}

const pkgPath = join(ROOT, "package.json")
expect(existsSync(pkgPath), "package.json 存在", "插件必须是 npm 包")
const pkg = existsSync(pkgPath) ? readJson(pkgPath) : {}
const magpie = pkg.magpie ?? {}
const providers = magpie.providers ?? {}
const providerIds = Object.keys(providers)

expect(pkg.type === "module", "type 是 module", "宿主用 import() 加载")
expect(/^\d+\.\d+\.\d+/.test(String(pkg.version ?? "")), "version 是语义化版本", "否则更新检测失效")

expect(typeof magpie.name === "string" && magpie.name.trim().length > 0, "magpie.name 存在", "已安装列表要显示")
expect(Buffer.byteLength(String(magpie.name ?? ""), "utf8") <= 80, "magpie.name ≤ 80 字节", "超出会被截断")
if (providerIds.length === 1) {
  const only = providers[providerIds[0]]
  expect(magpie.name === only.name, "单 provider 时 magpie.name 等于 providers.<id>.name", `清单内不一致：${magpie.name} / ${only.name}`)
}

for (const [label, icon] of [
  ["magpie.icon", magpie.icon],
  ["providers.<id>.icon", providerIds.length === 1 ? providers[providerIds[0]].icon : undefined],
]) {
  if (icon === undefined) continue
  expect(
    String(icon).startsWith("data:image/") || String(icon).startsWith("https://"),
    `${label} 是 data URI 或 https`,
    "其它形式会被丢弃",
  )
  expect(Buffer.byteLength(String(icon), "utf8") <= 1024 * 1024, `${label} ≤ 1MB`, "超限会被丢弃")
}

if (magpie.maxConcurrency !== undefined) {
  const value = magpie.maxConcurrency
  expect(Number.isInteger(value) && value >= 1 && value <= 1000, "magpie.maxConcurrency 是 1–1000 整数", `当前 ${value}`)
}
expect(magpie.carries === undefined, "无已作废的 magpie.carries", "宿主不读这个字段")

expect(providerIds.length > 0, "有 magpie.providers", "渠道元数据唯一来源")
for (const id of providerIds) {
  const provider = providers[id] ?? {}
  expect(typeof provider.name === "string" && provider.name.trim().length > 0, `providers.${id}.name 存在`, "缺显示名")
  expect(String(provider.website ?? "").startsWith("https://"), `providers.${id}.website 以 https:// 开头`, `当前 ${provider.website}`)
  expect(provider.id === id, `providers.${id}.id 与键一致`, "id 要同时用于账号库与路由")
}

const entryPath = join(ROOT, "index.mjs")
let plugin = null
if (existsSync(entryPath)) {
  try {
    plugin = (await import(pathToFileURL(entryPath).href)).default
    expect(Boolean(plugin), "入口有默认导出", "加载不到插件")
    expect(typeof plugin?.server === "function", "默认导出的 server 是函数", "宿主按 server() 装配钩子")
  } catch (error) {
    expect(false, "入口能被 import", String(error?.message ?? error))
  }
} else {
  expect(false, "index.mjs 存在", "入口文件缺失")
}

let hooks = null
if (typeof plugin?.server === "function") {
  try {
    hooks = plugin.server()
    expect(typeof hooks?.config === "function", "server 返回 config 钩子", "官网依赖 config 写入")
    expect(hooks?.fetch === undefined, "server 顶层没有 fetch 钩子", "宿主只用 loader 内的 fetch")
    if (typeof hooks?.auth?.loader === "function") {
      const loaded = await hooks.auth.loader(async () => ({ cookie: "koa:sess=a; zaccesstoken=b" }))
      expect(typeof loaded?.fetch === "function", "auth.loader 返回 fetch", "请求入口在 loader 内")
    } else {
      expect(false, "auth.loader 是函数", "请求入口缺失")
    }
  } catch (error) {
    expect(false, "server() 能在空参数上调用", String(error?.message ?? error))
  }
}

if (hooks?.config) {
  const cfg = {}
  hooks.config(cfg)
  for (const [id, provider] of Object.entries(providers)) {
    expect(cfg.provider?.[id]?.website === provider.website, `config 写入 providers.${id}.website`, `应为 ${provider.website}`)
  }
}

if (hooks?.auth) {
  expect(typeof hooks.auth.provider === "string" && hooks.auth.provider.length > 0, "auth.provider 存在", "账号库按 provider 存")
  expect(providers[hooks.auth.provider] !== undefined, "auth.provider 在清单里", "清单与代码不一致")
  const labels = (hooks.auth.methods ?? []).map((method) => method.label)
  expect(labels.length > 0, "至少一个登录方式", "没有登录入口")
  expect(labels.every((label) => !/夸克|quark|chrome|chromium|edge/i.test(label)), "登录 label 不含浏览器名", `实际：${labels.join("、")}`)
  const browserMethod = (hooks.auth.methods ?? []).find((method) => method.type === "oauth")
  expect(
    typeof browserMethod?.labels?.en === "string" && browserMethod.labels.en.trim().length > 0,
    "浏览器登录带英文 labels",
    "界面按语言取 labels",
  )
  expect(
    typeof hooks.auth.importFroms?.en === "string" && typeof hooks.auth.importFroms?.zh === "string",
    "auth.importFroms 带 en 与 zh",
    "从文件导入的提示按语言显示",
  )
  expect(typeof hooks.auth.import === "function", "实现 auth.import", "多账号导入依赖它")
  if (typeof hooks.auth.import === "function") {
    const originalFetch = globalThis.fetch
    globalThis.fetch = async () => new Response("", { status: 500 })
    try {
      const result = await hooks.auth.import(["koa:sess=a; zaccesstoken=b", "koa:sess=c; zaccesstoken=d"])
      expect(Array.isArray(result) && result.length === 2, "auth.import 多账号返回数组", `实际：${JSON.stringify(result)}`)
    } catch (error) {
      expect(false, "auth.import 多账号返回数组", String(error?.message ?? error))
    } finally {
      globalThis.fetch = originalFetch
    }
  }
}

const sources = []
const walk = (dir) => {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".git", ".agents", "tests", "docs", "scripts"].includes(item.name)) continue
    const full = join(dir, item.name)
    if (item.isDirectory()) walk(full)
    else if (/\.(mjs|js|cjs)$/.test(item.name)) sources.push(full)
  }
}
walk(ROOT)

for (const file of sources) {
  const text = readFileSync(file, "utf8")
  const shortName = basename(file)
  expect(!/(?:[A-Za-z]:[\\/]{1,2}Users[\\/]{1,2})/.test(text), `${shortName} 无硬编码本机用户路径`, "换机器会失败")
  expect(!/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./.test(text), `${shortName} 无硬编码 JWT`, "看起来像真的 token")
  expect(!text.includes("plugin-market.json"), `${shortName} 不写 plugin-market.json 缓存`, "宿主自己维护该文件")
}

const displayNameSurface = [join(ROOT, "index.mjs")]
const sourceDirectory = join(ROOT, "src")
if (existsSync(sourceDirectory)) {
  for (const item of readdirSync(sourceDirectory, { withFileTypes: true })) {
    if (!item.isFile() || !/\.mjs$/.test(item.name) || item.name === "manifest.mjs") continue
    displayNameSurface.push(join(sourceDirectory, item.name))
  }
}

for (const [id, provider] of Object.entries(providers)) {
  const displayName = String(provider.name ?? "").trim()
  if (displayName) {
    for (const file of displayNameSurface) {
      if (!existsSync(file)) continue
      const hits = lineHits(readFileSync(file, "utf8"), displayName)
      expect(
        hits.length === 0,
        `${relative(ROOT, file)} 不写死渠道显示名「${displayName}」`,
        `渠道名只能在清单；命中第 ${hits.join("、")} 行`,
      )
    }
  }
  if (provider.website) {
    for (const file of sources) {
      const text = readFileSync(file, "utf8")
      expect(!text.includes(provider.website), `${basename(file)} 不写死官网`, `官网只能在清单：${provider.website}`)
    }
  }
  expect(String(providers[id].website ?? "").length > 0, `providers.${id}.website 存在`, "官网唯一来源")
}

const httpPath = join(ROOT, "src", "http.mjs")
expect(
  existsSync(httpPath) && readFileSync(httpPath, "utf8").includes("${provider.name}"),
  "错误文案取自清单 provider.name",
  "改渠道名要只改清单",
)

const loginPath = join(ROOT, "src", "login.mjs")
const loginText = existsSync(loginPath) ? readFileSync(loginPath, "utf8") : ""
expect(loginText.includes('from "./browser-runtime.mjs"'), "登录模块调用 src/browser-runtime.mjs", "浏览器逻辑只允许一份")
expect(!/exitCode/.test(loginText), "登录不以启动器退出码判定失败", "按浏览器运行时状态判定")
for (const file of sources) {
  const shortName = basename(file)
  if (shortName === "browser-runtime.mjs") continue
  const text = readFileSync(file, "utf8")
  expect(!text.includes("--remote-debugging-port"), `${shortName} 不自建浏览器调试端口`, "只允许 browser-runtime.mjs 启动浏览器")
  expect(!/\bspawn\s*\(/.test(text), `${shortName} 不直接 spawn 子进程`, "浏览器与工具进程走统一模块")
}

const desktopFixture = join(ROOT, "tests", "fixtures", "desktop-models.raw.json")
const taskFixture = join(ROOT, "tests", "fixtures", "task-models.response.json")
const configModule = await import(pathToFileURL(join(ROOT, "src", "config.mjs")).href)
const capabilityGroups = configModule.CAPABILITIES
const capabilityPaths = configModule.PATHS
expect(capabilityGroups.transcription.length === 0, "转写能力集为空", "任务目录没有 ASR 能力码；宿主无转写模型可列")
for (const [file, label] of [
  ["models.mjs", "模型目录"],
  ["tasks.mjs", "任务通道"],
]) {
  const text = readFileSync(join(ROOT, "src", file), "utf8")
  expect(text.includes('from "./config.mjs"'), `${file} 从 src/config.mjs 读能力与路径`, `${label}不得自建能力码或端点常量`)
}
expect(
  !/const\s+\w*CAPABILITIES\s*=\s*\[/.test(readFileSync(join(ROOT, "src", "models.mjs"), "utf8")),
  "models.mjs 没有本地能力码数组",
  "能力码只能在 src/config.mjs",
)
if (existsSync(desktopFixture) && existsSync(taskFixture)) {
  const modelsModule = await import(pathToFileURL(join(ROOT, "src", "models.mjs")).href)
  const chatRows = readJson(desktopFixture).data
  const taskRows = readJson(taskFixture).response.models
  const chatEntries = chatRows.map(modelsModule._internal.chatModelEntry).filter(Boolean)
  const imageRows = taskRows.filter((row) => (row.capabilities ?? []).map(Number).some((value) => capabilityGroups.image.includes(value)))
  const videoRows = taskRows.filter((row) => {
    const capabilities = (row.capabilities ?? []).map(Number)
    if (capabilities.some((value) => capabilityGroups.image.includes(value))) return false
    return capabilities.some((value) => capabilityGroups.video.includes(value))
  })
  const speechRows = taskRows.filter((row) => {
    const capabilities = (row.capabilities ?? []).map(Number)
    if (capabilities.some((value) => [...capabilityGroups.image, ...capabilityGroups.video].includes(value))) return false
    return capabilities.some((value) => capabilityGroups.speech.includes(value))
  })
  const unlistedAudioRows = taskRows.filter((row) => {
    const capabilities = (row.capabilities ?? []).map(Number)
    return !capabilities.some((value) => capabilityGroups.taskCatalog.includes(value))
  })

  expect(chatEntries.length === 8, "聊天模型 8 条", `实际 ${chatEntries.length}（docs/reverse/workrally/models.md §1.2）`)
  expect(chatEntries.every((entry) => entry.capabilities.toolcall === true), "全部聊天模型 toolcall 为 true", "实测 8/8 工具（acceptance.md 第 8 行）")
  const visionIds = chatEntries.filter((entry) => entry.capabilities.input.image === true).map((entry) => entry.id)
  expect(visionIds.length === 6, "视觉模型 6/8", `实际 ${visionIds.length}：${visionIds.join("、")}（acceptance.md 第 8 行）`)
  expect(visionIds.includes("hy4"), "hy4 视觉为 true", "声明 false、实测 true（acceptance.md 第 8 行）")
  expect(!visionIds.includes("minimax-m3-external"), "minimax-m3-external 视觉为 false", "实测判 false（acceptance.md 第 8 行）")

  expect(imageRows.length === 24, "图像模型 24 条", `实际 ${imageRows.length}（task-models.md §3.1）`)
  expect(videoRows.length === 30, "视频模型 30 条", `实际 ${videoRows.length}（task-models.md §3.2）`)
  expect(speechRows.length === 2, "TTS 模型 2 条", `实际 ${speechRows.length}（task-models.md §3.3）`)
  expect(unlistedAudioRows.length === 6, "能力 14/15 音频条目 6 条不列出", `实际 ${unlistedAudioRows.length}`)
  expect(
    unlistedAudioRows.every((row) => modelsModule._internal.taskModelEntry(row) === null),
    "能力 14/15 不产出条目",
    "音色克隆与音乐生成没有宿主可表示的输出类型",
  )
  const speechEntries = speechRows.map(modelsModule._internal.taskModelEntry).filter(Boolean)
  expect(speechEntries.length === 2, "TTS 产出 2 条条目", `实际 ${speechEntries.length}`)
  expect(speechEntries.every((entry) => entry.capabilities?.output?.audio === true), "TTS 条目 output.audio 为 true", "宿主按能力路由")
  expect(speechEntries.every((entry) => entry.api?.url === capabilityPaths.audioSpeech), "TTS 条目走 /v1/audio/speech", "能力 12/106")

  const embeddingEntries = modelsModule._internal.embeddingModels()
  expect(embeddingEntries.length === 3, "嵌入模型 3 条", `实际 ${embeddingEntries.length}（models.md §2.2、§4）`)
  expect(
    embeddingEntries.every((entry) => entry.capabilities.output.embedding === true && entry.capabilities.output.text === false),
    "嵌入条目 output.embedding 为 true 且 text 为 false",
    "宿主按输出类型路由",
  )
  expect(embeddingEntries.every((entry) => entry.api?.url === capabilityPaths.embeddingsHost), "嵌入条目走 /v1/embeddings", "宿主嵌入端点")

  const expectedTotal = chatEntries.length + imageRows.length + videoRows.length + speechRows.length + embeddingEntries.length
  expect(expectedTotal === 67, "provider.models 总数 67", `实际 ${expectedTotal}（8 聊天 + 24 图像 + 30 视频 + 2 TTS + 3 嵌入）`)

  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input, init = {}) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (path === "/api/wuji/desktopModels") {
      return new Response(readFileSync(desktopFixture, "utf8"), { status: 200, headers: { "content-type": "application/json" } })
    }
    if (path.endsWith("/GetTaskModelList")) {
      return new Response(readFileSync(taskFixture, "utf8"), { status: 200, headers: { "content-type": "application/json" } })
    }
    throw new Error(`未预期的请求：${path}`)
  }
  try {
    const built = await modelsModule.listModels({ auth: { cookie: "koa:sess=a; zaccesstoken=b" } })
    const builtModels = Object.values(built)
    const builtKeys = Object.keys(built)
    const misalignedKeys = builtKeys.filter((key) => built[key].id !== key)
    const indexKeys = builtKeys.filter((key) => /^\d+$/.test(key))
    expect(!Array.isArray(built), "运行时模型目录是以 id 为键的对象", "宿主按 Object.entries 取键，数组下标会顶掉真实 id")
    expect(builtKeys.length === 67, "运行时模型目录 67 条", `实际 ${builtKeys.length}`)
    expect(misalignedKeys.length === 0, "运行时模型键等于条目 id", `不一致：${misalignedKeys.slice(0, 5).join("、")}`)
    expect(indexKeys.length === 0, "运行时模型键不含纯数字下标", `命中：${indexKeys.slice(0, 5).join("、")}`)
    expect(builtModels.filter((entry) => entry.capabilities.output.image === true).length === 24, "运行时图像模型 24 条", "见 task-models.md §3.1")
    expect(builtModels.filter((entry) => entry.capabilities.output.video === true).length === 30, "运行时视频模型 30 条", "见 task-models.md §3.2")
    expect(builtModels.filter((entry) => entry.capabilities.output.audio === true).length === 2, "运行时音频模型 2 条", "见 task-models.md §3.3")
    const embeddingBuilt = builtModels.filter((entry) => entry.capabilities.output.embedding === true)
    expect(embeddingBuilt.length === 3, "运行时嵌入模型 3 条", `实际 ${embeddingBuilt.length}`)
    expect(embeddingBuilt.every((entry) => entry.capabilities.output.text === false), "嵌入模型不声明文本输出", "宿主按 output 路由")
    expect(embeddingBuilt.every((entry) => entry.api?.url === "/v1/embeddings"), "嵌入模型走 /v1/embeddings", "端点路径唯一来源")
    expect(builtModels.every((entry) => !("disabled" in entry)), "运行时模型不带 disabled 字段", "宿主 Model 没有该字段，只过滤 status=deprecated")
    const chatBuilt = builtModels.filter((entry) => entry.capabilities.output.text === true && entry.capabilities.output.image !== true && entry.capabilities.output.video !== true)
    expect(chatBuilt.length === 8, "运行时聊天模型 8 条", `实际 ${chatBuilt.length}`)
    expect(chatBuilt.every((entry) => entry.limit?.context > 0 && entry.limit?.output > 0), "聊天模型 limit 恒为正", "缺限额用保守值，不再标 disabled")
    expect(chatBuilt.every((entry) => !("cost" in entry)), "聊天模型不输出 cost", "目录单价是渠道积分，宿主 cost 按美元/百万 token")
    const rateDivisor = 66.66
    const minRate = 0.01
    const expectedRateById = Object.fromEntries(
      chatRows.map((row) => {
        const price = Number(row?.inputPricePerM)
        const rate = Number.isFinite(price) && price > 0 ? Number(Math.max(price / rateDivisor, minRate).toFixed(2)) : undefined
        return [publicModelIdOf(row.id), rate]
      }),
    )
    const zeroPriceIds = chatRows
      .filter((row) => row?.inputPricePerM !== null && row?.inputPricePerM !== undefined && row?.inputPricePerM !== "")
      .filter((row) => Number(row.inputPricePerM) === 0)
      .map((row) => publicModelIdOf(row.id))
    const freeIds = chatBuilt.filter((entry) => "free" in entry).map((entry) => entry.id)
    expect(
      JSON.stringify(freeIds) === JSON.stringify(zeroPriceIds),
      "free 只来自 inputPricePerM === 0",
      `期望 ${JSON.stringify(zeroPriceIds)}，实际 ${JSON.stringify(freeIds)}`,
    )
    const expectedEfforts = Object.fromEntries(
      chatRows.map((row) => {
        const options = Array.isArray(row?.reasoning_effort?.options) ? row.reasoning_effort.options : []
        const reasoning = row?.supportsReasoning === true || row?.supportsReasoning === 1 || row?.supportsReasoning === "1" || row?.supportsReasoning === "true"
        const whitelist = ["minimal", "low", "medium", "high", "xhigh", "max"]
        const efforts = reasoning ? options.map((value) => String(value).toLowerCase()).filter((value, i, all) => whitelist.includes(value) && all.indexOf(value) === i) : []
        return [publicModelIdOf(row.id), efforts]
      }),
    )
    for (const entry of chatBuilt) {
      const expected = expectedEfforts[entry.id] ?? []
      expect(
        JSON.stringify(Object.keys(entry.variants ?? {})) === JSON.stringify(expected),
        `聊天模型 ${entry.id} 的 variants 与目录档位一致`,
        `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(Object.keys(entry.variants ?? {}))}`,
      )
      expect(
        entry.capabilities.reasoning === (expected.length > 0),
        `聊天模型 ${entry.id} 的 reasoning 与档位一致`,
        `档位 ${expected.length} 个，reasoning=${entry.capabilities.reasoning}`,
      )
    }
    const withVariants = chatBuilt.filter((entry) => entry.variants && Object.keys(entry.variants).length > 0)
    expect(withVariants.length === 3, "3 个聊天模型带推理档位", `实际 ${withVariants.length}（deepseek-v4.1-flash-official / glm-5.3-flash-external / glm-5.3-external）`)
    const unmeasured = modelsModule._internal.chatModelEntry({ id: "no-limit-model" })
    expect(
      unmeasured.limit?.context === 32000 && unmeasured.limit?.output === 4096 && unmeasured.tag === modelsModule._internal.unmeasuredLimitTag,
      "缺限额的聊天模型给保守值并标限额未实测",
      `实际 ${JSON.stringify({ limit: unmeasured.limit, tag: unmeasured.tag })}`,
    )
    const millionCheck = modelsModule._internal.chatModelEntry({ id: "million-check-model", contextLength: 1048576, maxOutputTokens: 1000 })
    expect(
      millionCheck.limit?.context === 1000000 && !("tag" in millionCheck),
      "上下文 >=1,000,000 归一为 1,000,000 且不带上下文 tag",
      `实际 ${JSON.stringify({ limit: millionCheck.limit, tag: millionCheck.tag })}`,
    )
    const belowMillion = modelsModule._internal.chatModelEntry({ id: "below-million-check", contextLength: 400000, maxOutputTokens: 1000 })
    expect(
      belowMillion.limit?.context === 400000 && belowMillion.tag === "400K",
      "上下文 <1M 保留真实值并带 K 值 tag",
      `实际 ${JSON.stringify({ limit: belowMillion.limit, tag: belowMillion.tag })}`,
    )
    const boundaryTag = modelsModule._internal.chatModelEntry({ id: "boundary-tag-check", contextLength: 999999, maxOutputTokens: 1000 })
    expect(
      boundaryTag.limit?.context === 999999 && boundaryTag.tag === "1000K",
      "K tag 按宿主公式 Math.round(context/1000)+K：999999 显示 1000K",
      `实际 ${JSON.stringify({ limit: boundaryTag.limit, tag: boundaryTag.tag })}`,
    )
    const roundTag = modelsModule._internal.chatModelEntry({ id: "round-tag-check", contextLength: 999499, maxOutputTokens: 1000 })
    expect(
      roundTag.limit?.context === 999499 && roundTag.tag === "999K",
      "K tag 按宿主公式四舍五入：999499 显示 999K",
      `实际 ${JSON.stringify({ limit: roundTag.limit, tag: roundTag.tag })}`,
    )
    const tinyTag = modelsModule._internal.chatModelEntry({ id: "tiny-tag-check", contextLength: 512, maxOutputTokens: 1000 })
    expect(
      tinyTag.limit?.context === 512 && tinyTag.tag === "1K",
      "K tag 边界：512 按 Math.round 显示 1K",
      `实际 ${JSON.stringify({ limit: tinyTag.limit, tag: tinyTag.tag })}`,
    )
    const mergedTag = modelsModule._internal.chatModelEntry({ id: "kqu2ixwuz3", contextLength: 400000, maxOutputTokens: 1000 })
    expect(
      mergedTag.tag === "400K · 未命名" && [...mergedTag.tag].length <= 16 && !mergedTag.id.includes("kqu2ixwuz3") && !mergedTag.name.includes("kqu2ixwuz3"),
      "上下文 tag 与未命名合并且不露 raw id",
      `实际 ${JSON.stringify({ id: mergedTag.id, name: mergedTag.name, tag: mergedTag.tag })}`,
    )
    const emojiTag = modelsModule._internal.composeTag([`${"a".repeat(14)}😀bc`])
    const emojiTagOk =
      emojiTag === `${"a".repeat(14)}😀b` &&
      [...emojiTag].length === 16 &&
      !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(emojiTag)
    expect(
      emojiTagOk,
      "composeTag 按 code point 截断到 16 字且不切孤立代理对",
      `实际 ${JSON.stringify(emojiTag)}`,
    )
    const noContext = modelsModule._internal.chatModelEntry({ id: "no-context-check", maxOutputTokens: 1000 })
    expect(
      noContext.limit?.context === 32000 && noContext.tag === modelsModule._internal.unmeasuredLimitTag,
      "缺真实上下文时不伪造 K tag",
      `实际 ${JSON.stringify({ limit: noContext.limit, tag: noContext.tag })}`,
    )
    const tagPartsOf = (tag) =>
      String(tag ?? "")
        .replace(/ · /g, "·")
        .split("·")
        .filter(Boolean)
    const tagGrammarOk = (entry) => {
      if (!("tag" in entry)) return true
      if (typeof entry.tag !== "string" || entry.tag.length === 0 || [...entry.tag].length > modelsModule._internal.maxTagLength) return false
      const parts = tagPartsOf(entry.tag)
      if (parts.length === 0) return false
      const rest = /^\d+K$/.test(parts[0]) ? parts.slice(1) : parts
      if (parts.length === 1 && rest.length === 0) return true
      return rest.length > 0 && rest.every((part) => part === modelsModule._internal.unnamedTag || part === modelsModule._internal.unmeasuredLimitTag)
    }
    const unnamedEntries = builtModels.filter((entry) => tagPartsOf(entry.tag).includes(modelsModule._internal.unnamedTag))
    const unnamedLeaks = unnamedEntries.filter(
      (entry) => entry.name === entry.apiId || entry.id === entry.apiId || entry.name.includes(entry.apiId) || entry.id.includes(entry.apiId),
    )
    expect(
      unnamedLeaks.length === 0,
      "未命名条目的公开 id 与名称不泄漏 raw id",
      `泄漏：${unnamedLeaks.map((entry) => entry.id).slice(0, 5).join("、")}`,
    )
    const rawLeaks = builtModels.filter(
      (entry) => entry.apiId && entry.apiId !== entry.id && (entry.id.includes(entry.apiId) || entry.name.includes(entry.apiId)),
    )
    expect(
      rawLeaks.length === 0,
      "公开 id 与名称不含 raw id",
      `泄漏：${rawLeaks.map((entry) => `${entry.id}<-${entry.apiId}`).slice(0, 5).join("、")}`,
    )
    const alnum = (value) => String(value).toLowerCase().replace(/[^0-9a-z]/g, "")
    const nameMismatches = builtModels.filter((entry) => !alnum(entry.name).includes(alnum(entry.id)))
    expect(
      nameMismatches.length === 0,
      "显示名包含公开 id 字母数字",
      `不一致：${nameMismatches.map((entry) => `${entry.id}≠${entry.name}`).slice(0, 5).join("、")}`,
    )
    expect(
      builtModels.every(tagGrammarOk),
      "模型 tag 仅由上下文 K 值、未命名、限额未实测组合且不超过 16 字",
      `异常：${JSON.stringify(builtModels.filter((entry) => !tagGrammarOk(entry)).map((entry) => [entry.id, entry.tag]).slice(0, 5))}`,
    )
    expect(builtModels.every((entry) => typeof entry.name === "string" && entry.name.trim().length > 0), "运行时每条名称非空", "宿主按 name 显示")
    const chatRowById = Object.fromEntries(chatRows.map((row) => [publicModelIdOf(row.id), row]))
    const contextMismatches = chatBuilt.filter((entry) => {
      const row = chatRowById[entry.id]
      const sourceContext = Number(row?.contextLength)
      const expectedContext = !(Number.isInteger(sourceContext) && sourceContext > 0)
        ? 32000
        : sourceContext >= 1000000
          ? 1000000
          : sourceContext
      return entry.limit?.context !== expectedContext
    })
    expect(
      contextMismatches.length === 0,
      "聊天模型上下文 limit：满 1M 归一为 1,000,000，不满 1M 保留真实值",
      `不一致：${contextMismatches.map((entry) => `${entry.id}=${entry.limit?.context}`).slice(0, 5).join("、")}`,
    )
    const contextTagMismatches = chatBuilt.filter((entry) => {
      const row = chatRowById[entry.id]
      const sourceContext = Number(row?.contextLength)
      if (Number.isInteger(sourceContext) && sourceContext >= 1000000) return "tag" in entry
      if (Number.isInteger(sourceContext) && sourceContext > 0) return entry.tag !== `${Math.round(sourceContext / 1000)}K`
      return !String(entry.tag ?? "").includes(modelsModule._internal.unmeasuredLimitTag)
    })
    expect(
      contextTagMismatches.length === 0,
      "聊天模型上下文 tag：<1M 带 K 值，>=1M 不带上下文 tag",
      `不一致：${contextTagMismatches.map((entry) => `${entry.id}=${entry.tag}`).slice(0, 5).join("、")}`,
    )
    const expectedEmbeddingTags = {
      "text-embedding-ada-002": "8K",
      "bge-large-zh": "1K",
      "text-embedding-3-small": "8K",
    }
    expect(
      embeddingBuilt.every((entry) => entry.tag === expectedEmbeddingTags[entry.id]),
      "嵌入模型不满 1M 带 K 值上下文 tag",
      `实际 ${JSON.stringify(embeddingBuilt.map((entry) => [entry.id, entry.tag]))}`,
    )
    expect(
      modelsModule._internal.rowUnavailable({ is_enable: false }) &&
        modelsModule._internal.rowUnavailable({ disabled: true }) &&
        modelsModule._internal.rowUnavailable({ visible: false }) &&
        !modelsModule._internal.rowUnavailable({ is_enable: true, visible: true }),
      "行级可用性字段可判定",
      "is_enable/disabled/visible 行级字段过滤",
    )
    const rateMismatches = chatBuilt.filter((entry) => (expectedRateById[entry.id] === undefined ? "rate" in entry : entry.rate !== expectedRateById[entry.id]))
    expect(
      rateMismatches.length === 0,
      "聊天模型 rate 按 inputPricePerM / 66.66 计算",
      `不一致：${rateMismatches.map((entry) => `${entry.id}=${entry.rate}≠${expectedRateById[entry.id]}`).slice(0, 5).join("、")}`,
    )
    const nonFreeChat = chatBuilt.filter((entry) => entry.free !== true)
    expect(
      nonFreeChat.every((entry) => typeof entry.rate === "number" && entry.rate >= minRate && entry.rate <= 10),
      "非免费聊天模型有 rate，且 rate 在 0.01–10 之间",
      `实际 ${JSON.stringify(chatBuilt.map((entry) => [entry.id, entry.free === true, entry.rate]))}`,
    )
    expect(
      chatBuilt.every((entry) => entry.free !== true || !("rate" in entry)),
      "免费聊天模型不带 rate",
      `实际 ${JSON.stringify(chatBuilt.filter((entry) => entry.free === true).map((entry) => [entry.id, entry.rate, entry.tag]))}`,
    )
    expect(
      chatBuilt.every((entry) => !String(entry.tag ?? "").includes("积分")),
      "聊天模型 tag 不含积分计费字样",
      `实际 ${JSON.stringify(chatBuilt.filter((entry) => "tag" in entry).map((entry) => [entry.id, entry.tag]))}`,
    )
    expect(
      builtModels.every((entry) => !("attachment" in entry.capabilities)),
      "模型能力不带无依据的 attachment 字段",
      "宿主未声明即不在能力里",
    )
    expect(
      built["MiniMax-M4"]?.name === "MiniMax-M4" &&
        built["MiniMax-M4"]?.rate === 0.08 &&
        built["MiniMax-M4"]?.limit?.context === 1000000 &&
        !built["MiniMax-M4"]?.tag,
      "MiniMax-M4 正常显示名称、满 1M 且带倍率 0.08",
      `实际：${built["MiniMax-M4"]?.name} / ${built["MiniMax-M4"]?.rate} / ${built["MiniMax-M4"]?.limit?.context} / ${built["MiniMax-M4"]?.tag}`,
    )
  } catch (error) {
    expect(false, "运行时模型目录可构建", String(error?.message ?? error))
  } finally {
    globalThis.fetch = originalFetch
  }

  const totalModels = chatEntries.length + imageRows.length + videoRows.length + speechRows.length + embeddingEntries.length
  for (const docName of ["docs/parity.md", "README.md"]) {
    const docPath = join(ROOT, ...docName.split("/"))
    const docText = existsSync(docPath) ? readFileSync(docPath, "utf8") : ""
    expect(
      new RegExp(`共\\s*${totalModels}\\s*条`).test(docText),
      `${docName} 写明模型总数 ${totalModels} 条`,
      "文档与代码不一致",
    )
  }
} else {
  expect(false, "测试 fixture 存在", "缺 tests/fixtures/desktop-models.raw.json 或 task-models.response.json")
}

const quotaPath = join(ROOT, "src", "quota.mjs")
if (existsSync(quotaPath)) {
  const quotaModule = await import(pathToFileURL(quotaPath).href)
  const quotaText = readFileSync(quotaPath, "utf8")
  expect(!quotaText.includes("toLocaleString"), "额度不使用 toLocaleString 伪造显示文本", "有渠道原文用原文，否则纯数字文本")
  const originalFetch = globalThis.fetch
  const quotaEnvelope = (response) =>
    new Response(JSON.stringify({ retCode: 0, error: { code: 0, message: "" }, response }), {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    })
  const stubQuota = (routes) => {
    globalThis.fetch = async (input, init = {}) => {
      const request = new Request(input, init)
      const value = routes[`${request.method} ${new URL(request.url).pathname}`]()
      return value instanceof Response ? value.clone() : value
    }
  }
  const windowsOf = async ({ total, balance, pricing }) => {
    quotaModule._internal.resetFreeQuotaCache()
    stubQuota({
      "POST /zenstudio/api/trpc/Billing/GetCorpTotalQuota": () => quotaEnvelope({ info: total }),
      "POST /zenstudio/api/trpc/Billing/GetBalance": () => quotaEnvelope(balance),
      "POST /zenstudio/api/trpc/Billing/GetCorpQuotaMode": () => quotaEnvelope({ info: { reset_cycle: 3, quota_enabled: true } }),
      "POST /zenstudio/api/trpc/Billing/Pricing": () =>
        pricing === undefined ? new Response("", { status: 500 }) : quotaEnvelope({ overall_ok: true, results: [{ activity_quotas: pricing }] }),
    })
    return (await quotaModule.usage({ auth: { cookie: "a=b" } })).windows
  }
  try {
    const balanced = await windowsOf({ total: { total_quota: -1, used_amount: 0 }, balance: { balance: 0 } })
    expect(
      balanced.length === 1 &&
        balanced[0].balance === 0 &&
        balanced[0].balanceText === "0" &&
        !("limit" in balanced[0]),
      "8.2 第 1 行：余额窗口给数字 0 与 balanceText「0」",
      `实际 ${JSON.stringify(balanced)}`,
    )

    const original = await windowsOf({
      total: { total_quota: -1 },
      balance: { credit_balances: [{ name: "积分", balance: 11852, display: "剩余 11,852 积分" }] },
    })
    expect(
      original[0]?.balanceText === "11,852",
      "8.2 第 1 行：渠道显示文本去掉「剩余」「积分」后原样使用",
      `实际 ${JSON.stringify(original)}`,
    )

    const numericBalance = await windowsOf({
      total: { total_quota: -1 },
      balance: { credit_balances: [{ name: "积分", balance: 11852 }] },
    })
    expect(
      numericBalance[0]?.balanceText === "11852",
      "8.2 第 1 行：无显示文本时 balanceText 为纯数字",
      `实际 ${JSON.stringify(numericBalance)}`,
    )

    const allBalanceWindows = [balanced, original, numericBalance].flat()
    expect(
      allBalanceWindows.every(
        (window) => typeof window.balanceText === "string" && window.balanceText.trim() !== "",
      ),
      "余额窗口恒带非空 balanceText",
      `实际 ${JSON.stringify(allBalanceWindows)}`,
    )
    expect(
      allBalanceWindows.every((window) => !/剩余|积分/.test(window.balanceText)),
      "balanceText 不含「剩余」「积分」字样",
      `实际 ${JSON.stringify(allBalanceWindows)}`,
    )

    const counted = await windowsOf({ total: { total_quota: 100, used_amount: 40 }, balance: {} })
    expect(
      counted[0]?.limit === 100 &&
        counted[0]?.amount === 40 &&
        counted[0]?.used === 40 &&
        !("span" in counted[0]) &&
        !("display" in counted[0]) &&
        !("balance" in counted[0]),
      "8.2 第 2 行：画条给 amount/limit/used，不输出 span 与 display",
      `实际 ${JSON.stringify(counted)}`,
    )

    const exhausted = await windowsOf({ total: { total_quota: 0, used_amount: 40 }, balance: {} })
    expect(exhausted[0]?.display === "已用尽", "8.2 第 3 行：limit=0 且 amount>0 给「已用尽」", `实际 ${JSON.stringify(exhausted)}`)

    const unavailable = await windowsOf({ total: { total_quota: 0 }, balance: {} })
    expect(unavailable[0]?.display === "无可用额度", "8.2 第 4 行：limit=0 无 amount 给「无可用额度」", `实际 ${JSON.stringify(unavailable)}`)

    const unlimited = await windowsOf({ total: { total_quota: -1 }, balance: {} })
    expect(unlimited[0]?.display === "未设上限", "8.2 第 5 行：limit<0 给「未设上限」", `实际 ${JSON.stringify(unlimited)}`)

    const missing = await windowsOf({ total: {}, balance: {} })
    expect(missing[0]?.display === "未提供额度数据", "8.2 第 6 行：全缺失给「未提供额度数据」", `实际 ${JSON.stringify(missing)}`)

    const onlyUsed = await windowsOf({ total: { used_amount: 10 }, balance: {} })
    expect(onlyUsed.length === 0, "8.2 第 7 行：只有 used/amount 时不出窗口", `实际 ${JSON.stringify(onlyUsed)}`)

    const onlyLimit = await windowsOf({ total: { total_quota: 100 }, balance: {} })
    expect(onlyLimit.length === 0, "只有 limit 时不出条", `实际 ${JSON.stringify(onlyLimit)}`)

    const dayQuota = { activity_id: "0dezm3q79n6qfzrp52lyk61", mode: "credit", cycle: "day", amount: "100", used: "2", remaining: "98" }
    const freeOnly = await windowsOf({ total: { total_quota: -1 }, balance: {}, pricing: [dayQuota] })
    expect(
      freeOnly.length === 1 &&
        freeOnly[0].name === "每日免费积分" &&
        freeOnly[0].amount === 2 &&
        freeOnly[0].limit === 100 &&
        freeOnly[0].used === 2 &&
        freeOnly[0].unit === "积分" &&
        !("pool" in freeOnly[0]) &&
        freeOnly[0].free === true &&
        typeof freeOnly[0].resetsAt === "string" &&
        Date.parse(freeOnly[0].resetsAt) > Date.now() &&
        freeOnly[0].resetsAt.endsWith("T16:00:00.000Z") &&
        !freeOnly[0].name.includes("day-free") &&
        !("display" in freeOnly[0]),
      "每日免费积分：day 项出画条窗口，amount=used、limit=amount、带北京时间次日零点 resetsAt、单窗口不设 pool、不带 display",
      `实际 ${JSON.stringify(freeOnly)}`,
    )

    const freeWithZeroBalance = await windowsOf({
      total: { total_quota: -1 },
      balance: { credit_balances: [{ name: "AI积分", balance: "0" }] },
      pricing: [dayQuota],
    })
    expect(
      freeWithZeroBalance.length === 2 &&
        !("pool" in freeWithZeroBalance[0]) &&
        !("pool" in freeWithZeroBalance[1]) &&
        freeWithZeroBalance[1].balance === 0 &&
        freeWithZeroBalance[1].balanceText === "0" &&
        freeWithZeroBalance[1].aside === true,
      "8.2 第 1 行：余额 0 也出余额窗口并标为附注 aside；任何窗口都不带 pool",
      `实际 ${JSON.stringify(freeWithZeroBalance)}`,
    )

    const freeWithBalance = await windowsOf({
      total: { total_quota: -1 },
      balance: { credit_balances: [{ name: "AI积分", balance: "120" }] },
      pricing: [dayQuota],
    })
    expect(
      freeWithBalance.length === 2 &&
        freeWithBalance[0].name === "每日免费积分" &&
        freeWithBalance[0].free === true &&
        freeWithBalance[1].name === "积分" &&
        !("free" in freeWithBalance[1]) &&
        freeWithBalance[1].balance === 120 &&
        !("pool" in freeWithBalance[0]) &&
        !("pool" in freeWithBalance[1]),
      "每日免费积分：两个窗口名分别是「每日免费积分」与「积分」，都不带 pool",
      `实际 ${JSON.stringify(freeWithBalance)}`,
    )

    const freeInvalid = await windowsOf({
      total: { total_quota: 100, used_amount: 40 },
      balance: {},
      pricing: [{ ...dayQuota, amount: "0" }],
    })
    expect(
      freeInvalid.length === 1 && freeInvalid[0].limit === 100 && freeInvalid[0].amount === 40,
      "每日免费积分：amount<=0 时不出该窗口，走原判定",
      `实际 ${JSON.stringify(freeInvalid)}`,
    )

    const freeFailed = await windowsOf({ total: { total_quota: -1 }, balance: { balance: 0 } })
    expect(
      freeFailed.length === 1 && freeFailed[0].balance === 0,
      "每日免费积分：Pricing 失败不影响其余额度",
      `实际 ${JSON.stringify(freeFailed)}`,
    )

    const scaled = quotaModule._internal.normalizeAmount("1.2k")
    expect(scaled === 1.2 * 1024, "8.0 K 后缀按 1024 换算", `实际 ${scaled}`)
    const money = quotaModule._internal.normalizeAmount("$12.40")
    expect(money === 12.4, "8.0 剥货币符号", `实际 ${money}`)
  } catch (error) {
    expect(false, "额度窗口可构建", String(error?.message ?? error))
  } finally {
    globalThis.fetch = originalFetch
  }
} else {
  expect(false, "src/quota.mjs 存在", "额度卡片依赖它")
}

const indexPath = join(ROOT, "index.mjs")
const indexText = existsSync(indexPath) ? readFileSync(indexPath, "utf8") : ""
for (const [label, needle] of [
  ["嵌入端点分派", 'endsWith("/embeddings")'],
  ["重排序端点分派", 'endsWith("/rerank")'],
]) {
  expect(indexText.includes(needle), `index.mjs 有${label}`, "宿主 /v1/embeddings 与 /v1/rerank 需要落到上游通道")
}

const loginSource = existsSync(loginPath) ? loginText : ""
expect(/OCCUPIED_RETRY_TIMES\s*=\s*2/.test(loginSource), "本机导入占用重试 2 次", "客户端占用 Cookie 库后要重试")
expect(/OCCUPIED_RETRY_DELAY_MS\s*=\s*300/.test(loginSource), "占用重试间隔 300ms", "与 skill 6.5 第 10 条一致")
expect(/IMPORT_CONCURRENCY\s*=\s*8/.test(loginSource), "多账号导入并发 8", "串行导入慢且阻塞")
expect(loginSource.includes("被客户端占用，请关闭后重试"), "占用失败文案含路径与关闭提示", "用户要知道关哪个客户端")

const exportPath = join(ROOT, "src", "export-accounts.mjs")
if (existsSync(exportPath)) {
  const { EXPORT_ACTION, EXPORT_ACTION_ID } = await import(pathToFileURL(exportPath).href)
  expect(EXPORT_ACTION?.id === EXPORT_ACTION_ID, "导出动作 id 一致", `实际 ${EXPORT_ACTION?.id}`)
  expect(
    typeof EXPORT_ACTION?.labels?.en === "string" && typeof EXPORT_ACTION?.labels?.zh === "string",
    "导出动作带 en/zh labels",
    "界面按语言取 labels",
  )
  expect(
    typeof EXPORT_ACTION?.confirms?.en === "string" && typeof EXPORT_ACTION?.confirms?.zh === "string",
    "导出动作带 en/zh confirms",
    "确认框按语言显示",
  )
} else {
  expect(false, "src/export-accounts.mjs 存在", "导出账号依赖它")
}

const changelogPath = join(ROOT, "CHANGELOG.md")
if (existsSync(changelogPath)) {
  const sections = readFileSync(changelogPath, "utf8")
    .split(/^## /m)
    .slice(1)
    .filter((section) => section.trim().length > 0)
  expect(sections.length > 0, "CHANGELOG 有版本条目", "至少记录 0.1.0")
  for (const section of sections) {
    const title = section.split(/\r?\n/)[0].trim()
    expect(/验证|node --test|node scripts\/check\.mjs/.test(section), `CHANGELOG ${title} 带验证命令或证据`, "每条结论要有验证")
  }
} else {
  expect(false, "CHANGELOG.md 存在", "交付要写更新记录")
}

const parityPath = join(ROOT, "docs", "parity.md")
expect(existsSync(parityPath), "docs/parity.md 存在", "11 维对齐结论要入库")

try {
  const status = execFileSync("git", ["status", "--short"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
  const untracked = status
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .filter((line) => line.startsWith("??"))
  if (untracked.length > 0) {
    checks.push({ label: "无未跟踪的源码与测试文件（commit 前跳过）", ok: true, skipped: true })
    note(`有 ${untracked.length} 个未跟踪文件，提交前先 git add：${untracked.slice(0, 10).join("、")}`)
  } else {
    checks.push({ label: "无未跟踪的源码与测试文件", ok: true })
  }
} catch {
  checks.push({ label: "git 状态可读（非仓库时跳过）", ok: true, skipped: true })
}

for (const check of checks) console.log(`${check.ok ? (check.skipped ? "○" : "✓") : "✗"} ${check.label}`)
if (notes.length) {
  console.log("\n提示：")
  for (const text of notes) console.log(`  - ${text}`)
}
console.log(`\n通过 ${checks.filter((check) => check.ok).length} · 失败 ${failures.length}`)
if (failures.length) {
  console.log("\n失败明细：")
  for (const failure of failures) console.log(`  - ${failure}`)
  process.exit(1)
}
