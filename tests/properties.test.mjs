import test, { afterEach } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

import { CAPABILITIES } from "../src/config.mjs"
import { _internal as modelsInternal } from "../src/models.mjs"
import { _internal as quotaInternal } from "../src/quota.mjs"
import { failureFromResponse, errorResponse } from "../src/http.mjs"
import { chat } from "../src/chat.mjs"

const CASE_COUNT = 600
const TASKS_SOURCE_URL = new URL("../src/tasks.mjs", import.meta.url)
const TASK_CATALOG = JSON.parse(readFileSync(new URL("./fixtures/task-models.response.json", import.meta.url), "utf8"))
const DESKTOP_CATALOG = JSON.parse(readFileSync(new URL("./fixtures/desktop-models.raw.json", import.meta.url), "utf8"))

const IMAGE_CAPABILITIES = CAPABILITIES.image
const VIDEO_CAPABILITIES = CAPABILITIES.video
const SPEECH_CAPABILITIES = CAPABILITIES.speech
const ORIGINAL_FETCH = globalThis.fetch

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH
})

function makeRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomInteger(random, min, max) {
  return min + Math.floor(random() * (max - min + 1))
}

function pick(random, values) {
  return values[randomInteger(random, 0, values.length - 1)]
}

function randomBytes(random, maxLength = 240) {
  const length = randomInteger(random, 0, maxLength)
  const bytes = Buffer.alloc(length)
  for (let index = 0; index < length; index += 1) bytes[index] = randomInteger(random, 0, 255)
  return bytes
}

async function loadTasksInternals() {
  const source = readFileSync(TASKS_SOURCE_URL, "utf8")
  const sourceDirectory = new URL("./", TASKS_SOURCE_URL)
  const transformed =
    source.replace(/from\s+"(\.\/[^"]+)"/g, (_, specifier) => `from "${new URL(specifier, sourceDirectory).href}"`) +
    "\nexport { collectTaskOutcomes, dimensionsOf }\n"
  return import(`data:text/javascript;base64,${Buffer.from(transformed).toString("base64")}`)
}

const tasksInternals = await loadTasksInternals()

function tagPartsOf(tag) {
  return String(tag ?? "")
    .replace(/ · /g, "·")
    .split("·")
    .filter(Boolean)
}

function isValidEntryTag(entry) {
  if (!("tag" in entry)) return true
  if (typeof entry.tag !== "string" || entry.tag.length === 0 || [...entry.tag].length > modelsInternal.maxTagLength) return false
  const parts = tagPartsOf(entry.tag)
  if (parts.length === 0) return false
  const rest = /^\d+K$/.test(parts[0]) ? parts.slice(1) : parts
  if (parts.length === 1 && rest.length === 0) return true
  return rest.length > 0 && rest.every((part) => part === modelsInternal.unnamedTag || part === modelsInternal.unmeasuredLimitTag)
}

function envelope(response) {
  return new Response(JSON.stringify({ retCode: 0, error: { code: 0, message: "" }, response }), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  })
}

function randomPayload(random) {
  const code = pick(random, [
    undefined,
    null,
    0,
    401,
    402,
    403,
    429,
    "401",
    "402",
    "403",
    "insufficient_quota",
    "quota_exceeded",
    randomInteger(random, -10, 600),
  ])
  const message = pick(random, ["", "登录失效，请重新登录！", "积分不足", "当前登录IP不支持该应用", "上游返回错误", "  含 空格  "])
  switch (randomInteger(random, 0, 5)) {
    case 0:
      return {}
    case 1:
      return code === undefined ? {} : { code }
    case 2:
      return { msg: message }
    case 3:
      return { error: { code, message } }
    case 4:
      return { code, msg: message }
    default:
      return { retCode: code, message }
  }
}

test("错误映射是全函数且幂等", async () => {
  const random = makeRandom(20261211)
  for (let index = 0; index < CASE_COUNT; index += 1) {
    const status = randomInteger(random, 100, 599)
    const payload = randomPayload(random)
    const first = errorResponse(failureFromResponse({ status }, payload))
    const second = errorResponse(failureFromResponse({ status }, payload))
    assert.ok(Number.isInteger(first.status), `case ${index}: 状态码必须是整数`)
    assert.ok(first.status >= 400 && first.status <= 599, `case ${index}: 状态码越界 ${first.status}`)
    assert.equal(second.status, first.status, `case ${index}: 状态码不幂等`)
    assert.equal(await second.text(), await first.text(), `case ${index}: 错误体不幂等`)
  }
})

test("SSE 透传是逐字节恒等", async () => {
  const originalFetch = globalThis.fetch
  let nextBody = Buffer.alloc(0)
  globalThis.fetch = async () => new Response(nextBody, { status: 200, headers: { "content-type": "text/event-stream" } })
  try {
    const random = makeRandom(7001)
    for (let index = 0; index < CASE_COUNT; index += 1) {
      nextBody = randomBytes(random)
      const response = await chat({ auth: { cookie: "a=b" }, body: { model: "hy4", stream: true, messages: [] } })
      const received = Buffer.from(await response.arrayBuffer())
      assert.equal(received.length, nextBody.length, `case ${index}: 长度不同`)
      assert.equal(Buffer.compare(received, nextBody), 0, `case ${index}: 字节不同`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("size 解析与 width/height 互逆", () => {
  const random = makeRandom(424242)
  for (let index = 0; index < CASE_COUNT; index += 1) {
    const width = randomInteger(random, 32, 4096)
    const height = randomInteger(random, 32, 4096)
    const parsed = tasksInternals.dimensionsOf(`${width}x${height}`, { width: 1, height: 1 })
    assert.equal(parsed.width, width, `case ${index}: width`)
    assert.equal(parsed.height, height, `case ${index}: height`)
    assert.equal(`${parsed.width}x${parsed.height}`, `${width}x${height}`, `case ${index}: 拼回原串`)
  }
})

test("轮询退避单调不减且封顶 10000", async () => {
  const originalFetch = globalThis.fetch
  const originalSetTimeout = globalThis.setTimeout
  const originalClearTimeout = globalThis.clearTimeout
  const delays = []
  globalThis.setTimeout = (callback, milliseconds) => {
    delays.push(milliseconds)
    queueMicrotask(callback)
    return 0
  }
  globalThis.clearTimeout = () => {}
  try {
    const random = makeRandom(99991)
    for (let index = 0; index < CASE_COUNT; index += 1) {
      const pollCount = randomInteger(random, 1, 25)
      let reads = 0
      delays.length = 0
      globalThis.fetch = async () => {
        reads += 1
        const state = reads < pollCount ? "state_in_queue" : "state_finished"
        return envelope({ task: { business_state: state } })
      }
      const { unresolved } = await tasksInternals.collectTaskOutcomes({ auth: {}, taskIds: ["task"], signal: undefined })
      assert.equal(unresolved.size, 0, `case ${index}: 轮询未结束`)
      assert.equal(delays.length, pollCount, `case ${index}: 退避次数`)
      assert.equal(delays[0], 2000, `case ${index}: 首次退避`)
      for (let step = 1; step < delays.length; step += 1) {
        assert.ok(delays[step] <= 10000, `case ${index}: 超过封顶 ${delays[step]}`)
        assert.ok(delays[step] >= delays[step - 1], `case ${index}: 退避减小`)
        assert.equal(delays[step], Math.min(delays[step - 1] * 2, 10000), `case ${index}: 退避不按两倍增长`)
      }
    }
  } finally {
    globalThis.fetch = originalFetch
    globalThis.setTimeout = originalSetTimeout
    globalThis.clearTimeout = originalClearTimeout
  }
})

test("模型构造总数守恒，每条恰好一个主输出类型", () => {
  const random = makeRandom(31337)
  const taskRows = TASK_CATALOG.response.models
  const chatRows = DESKTOP_CATALOG.data
  const chatEntries = chatRows.map(modelsInternal.chatModelEntry).filter(Boolean)
  assert.equal(chatEntries.length, 8)

  const categoryOf = (row) => {
    const capabilities = (row.capabilities ?? []).map(Number)
    if (capabilities.some((value) => IMAGE_CAPABILITIES.includes(value))) return "image"
    if (capabilities.some((value) => VIDEO_CAPABILITIES.includes(value))) return "video"
    if (capabilities.some((value) => SPEECH_CAPABILITIES.includes(value))) return "speech"
    return null
  }

  for (let index = 0; index < CASE_COUNT; index += 1) {
    const taskSubset = taskRows.filter(() => random() < 0.6)
    const expected = { image: 0, video: 0, speech: 0 }
    for (const row of taskSubset) {
      const category = categoryOf(row)
      if (category) expected[category] += 1
    }

    const taskEntries = taskSubset.map(modelsInternal.taskModelEntry).filter(Boolean)
    assert.equal(taskEntries.length, expected.image + expected.video + expected.speech, `case ${index}: 任务条目数不守恒`)

    const output = [...chatEntries, ...taskEntries]
    assert.equal(
      output.length,
      8 + expected.image + expected.video + expected.speech,
      `case ${index}: 总条数不守恒`,
    )
    assert.equal(
      output.filter((entry) => entry.capabilities.output.image === true).length,
      expected.image,
      `case ${index}: 图像条数不守恒`,
    )
    assert.equal(
      output.filter((entry) => entry.capabilities.output.video === true).length,
      expected.video,
      `case ${index}: 视频条数不守恒`,
    )
    assert.equal(
      output.filter((entry) => entry.capabilities.output.audio === true).length,
      expected.speech,
      `case ${index}: 音频条数不守恒`,
    )

    for (const entry of output) {
      const primaryOutputs = Object.entries(entry.capabilities.output)
        .filter(([, enabled]) => enabled === true)
        .map(([kind]) => kind)
      assert.equal(primaryOutputs.length, 1, `case ${index}: ${entry.id} 主输出类型不唯一：${primaryOutputs.join("、")}`)
      assert.ok(entry.name.trim().length > 0, `case ${index}: ${entry.id} 名称为空`)
      if ("tag" in entry) {
        assert.ok(isValidEntryTag(entry), `case ${index}: ${entry.id} 出现未知 tag：${entry.tag}`)
        const parts = tagPartsOf(entry.tag)
        if (parts.includes(modelsInternal.unnamedTag)) {
          assert.notEqual(entry.name, entry.apiId, `case ${index}: ${entry.id} 未命名条目名称直接使用 raw id`)
          assert.notEqual(entry.id, entry.apiId, `case ${index}: ${entry.id} 未命名条目公开 id 直接使用 raw id`)
          if (String(entry.apiId ?? "").length >= 6) {
            assert.equal(entry.name.includes(entry.apiId), false, `case ${index}: ${entry.id} 未命名条目名称泄漏 raw id`)
            assert.equal(entry.id.includes(entry.apiId), false, `case ${index}: ${entry.id} 未命名条目公开 id 泄漏 raw id`)
          }
        }
      }
    }
  }
})

test("名称永远非空：不可读 id 无候选时带未命名 tag 且不露 raw id；其余带上下文 K tag", () => {
  const random = makeRandom(24680)
  const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789-_."
  const HEX_ALPHABET = "0123456789abcdefABCDEF"
  const randomWordId = () => {
    let id = pick(random, "abcdefghijklmnopqrstuvwxyz")
    const length = randomInteger(random, 0, 15)
    for (let index = 0; index < length; index += 1) id += pick(random, ALPHABET)
    return id
  }
  const randomHexId = () => {
    const length = randomInteger(random, 6, 12)
    let id = ""
    for (let index = 0; index < length; index += 1) id += pick(random, HEX_ALPHABET)
    return id
  }
  const randomDigitId = () => {
    const length = randomInteger(random, 1, 9)
    let id = ""
    for (let index = 0; index < length; index += 1) id += pick(random, "0123456789")
    return id
  }
  const randomId = () => pick(random, [randomWordId, randomHexId, randomDigitId])()

  for (let index = 0; index < CASE_COUNT; index += 1) {
    const id = randomId()
    const nameChoices = [undefined, null, "", "   ", id, `${id} `, "显示名", "  显示名  ", "第一句。第二句"]
    const row = {
      id,
      web_show_name: pick(random, nameChoices),
      name: pick(random, nameChoices),
      en_name: pick(random, nameChoices),
      描述: pick(random, nameChoices),
      contextLength: 1000,
      maxOutputTokens: 100,
    }
    const entry = modelsInternal.chatModelEntry(row)
    const rawId = id.trim()
    const candidates = [row.web_show_name, row.name, row.en_name, row.描述]
      .filter((value) => typeof value === "string" && value.trim())
      .map((value) => value.trim())
    const hasName = candidates.some((value) => !(value === rawId && modelsInternal.isOpaqueId(rawId)))
    const unnamed = modelsInternal.isOpaqueId(rawId) && !hasName
    assert.ok(entry.name.trim().length > 0, `case ${index}: 名称为空`)
    assert.equal(entry.tag, unnamed ? "1K · 未命名" : "1K", `case ${index}: ${id} 的 tag 与判据不一致（名称 ${entry.name}）`)
    if (unnamed) {
      assert.notEqual(entry.name, rawId, `case ${index}: ${rawId} 未命名条目名称直接使用 raw id`)
      assert.notEqual(entry.id, rawId, `case ${index}: ${rawId} 未命名条目公开 id 直接使用 raw id`)
      if (rawId.length >= 6) {
        assert.equal(entry.name.includes(rawId), false, `case ${index}: ${rawId} 未命名条目名称泄漏 raw id`)
        assert.equal(entry.id.includes(rawId), false, `case ${index}: ${rawId} 未命名条目公开 id 泄漏 raw id`)
      }
      assert.match(entry.name, /^Unnamed Model /)
    }
  }
})

test("模型映射的键恒等于条目真实 id，且不出现数组下标键", () => {
  const random = makeRandom(90210)
  const SUFFIX_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789-_."
  const randomId = () => {
    let id = pick(random, "abcdefghijklmnopqrstuvwxyz")
    const length = randomInteger(random, 0, 23)
    for (let index = 0; index < length; index += 1) id += pick(random, SUFFIX_ALPHABET)
    return id
  }

  for (let index = 0; index < CASE_COUNT; index += 1) {
    const ids = new Set()
    const size = randomInteger(random, 1, 40)
    while (ids.size < size) ids.add(randomId())
    const entries = [...ids].map((id) => ({ id, name: id }))
    const map = modelsInternal.modelsById(entries)
    assert.equal(Object.keys(map).length, entries.length, `case ${index}: 条数不守恒`)
    for (const [key, value] of Object.entries(map)) {
      assert.equal(key, value.id, `case ${index}: 键 ${key} 与条目 id ${value.id} 不一致`)
      assert.equal(/^\d+$/.test(key), false, `case ${index}: 出现下标键 ${key}`)
    }
  }
})

test("每条聊天模型 limit 恒为正，variants 与目录档位一致，倍率按 inputPricePerM 计算", () => {
  const random = makeRandom(515151)
  const PRICES = [undefined, null, "", 0, 0.01, 0.5, 2, 8, -1, "3", "abc", Number.NaN]
  const CONTEXTS = [undefined, null, 0, -1, 1, 512, 1000, 256000, 999999, 1000000, 1048576, "128000"]
  const OUTPUTS = [undefined, null, 0, 100, 33115, 128000, "60000"]
  const EFFORT_OPTIONS = [
    undefined,
    null,
    {},
    { options: [] },
    { options: ["low", "HIGH", "bogus"] },
    { options: ["low", "high"] },
    { options: ["max", "high", "low"] },
    { options: ["minimal", "low", "medium", "high", "xhigh", "max"] },
    { options: "high" },
  ]

  const priceOf = (value) => {
    if (value === null || value === undefined || value === "") return null
    const number = Number(value)
    return Number.isFinite(number) && number >= 0 ? number : null
  }
  const positiveOf = (value) => {
    const number = Number(value)
    return Number.isInteger(number) && number > 0 ? number : 0
  }

  for (let index = 0; index < CASE_COUNT; index += 1) {
    const row = {
      id: `model-${randomInteger(random, 0, 9999)}`,
      contextLength: pick(random, CONTEXTS),
      maxOutputTokens: pick(random, OUTPUTS),
      supportsReasoning: pick(random, [0, 1, "1", true, false]),
      reasoning_effort: pick(random, EFFORT_OPTIONS),
      inputPricePerM: pick(random, PRICES),
    }
    const entry = modelsInternal.chatModelEntry(row)
    assert.equal("disabled" in entry, false, `case ${index}: 仍输出 disabled`)
    assert.ok(entry.limit.context > 0 && entry.limit.output > 0, `case ${index}: limit 非正`)

    const price = priceOf(row.inputPricePerM)
    assert.equal("free" in entry, price === 0, `case ${index}: free 与价格不一致`)
    assert.equal("cost" in entry, false, `case ${index}: 不应输出 cost`)
    if (price !== null && price > 0) {
      const expectedRate = Number(Math.max(price / modelsInternal.creditRateDivisor, modelsInternal.minCreditRate).toFixed(2))
      assert.equal(entry.rate, expectedRate, `case ${index}: 倍率与公式不一致（价格 ${price}）`)
      assert.ok(entry.rate >= modelsInternal.minCreditRate && entry.rate <= 10, `case ${index}: 倍率越界 ${entry.rate}`)
      assert.equal(entry.rate, Number(entry.rate.toFixed(2)), `case ${index}: 倍率超过两位小数`)
    } else {
      assert.equal("rate" in entry, false, `case ${index}: 无正价格不应输出 rate`)
    }

    const efforts = modelsInternal.reasoningEffortsOf(row)
    assert.deepEqual(Object.keys(entry.variants ?? {}), efforts, `case ${index}: variants 与目录档位不一致`)
    assert.equal(entry.capabilities.reasoning, efforts.length > 0, `case ${index}: reasoning 与档位不一致`)
    for (const effort of Object.keys(entry.variants ?? {})) {
      assert.ok(modelsInternal.reasoningEfforts.includes(effort), `case ${index}: 未知档位 ${effort}`)
    }

    const context = positiveOf(row.contextLength)
    const output = positiveOf(row.maxOutputTokens)
    const expectedContext = context === 0 ? 32000 : context >= 1_000_000 ? 1_000_000 : context
    assert.equal(entry.limit.context, expectedContext, `case ${index}: context 归一不一致`)
    assert.equal(entry.limit.output, output || 4096, `case ${index}: output 与目录不一致`)
    const expectedParts = []
    if (context > 0 && context < 1_000_000) expectedParts.push(`${Math.round(context / 1000)}K`)
    if (context === 0 || output === 0) expectedParts.push(modelsInternal.unmeasuredLimitTag)
    if (expectedParts.length === 0) {
      assert.equal("tag" in entry, false, `case ${index}: 无需 tag 时不应带 tag`)
    } else {
      assert.equal(entry.tag, expectedParts.join(" · "), `case ${index}: tag 与上下文/限额不一致`)
      assert.ok([...entry.tag].length <= modelsInternal.maxTagLength, `case ${index}: tag 超过 16 字`)
    }
  }
})

test("额度窗口七行判定：至多一个窗口，余额与总量互斥，画条必须同时有 amount 与 limit", () => {
  const random = makeRandom(0x51a7b1)
  const totals = [-1, 0, undefined, null, 1, 40, 100, 5000, 120000, "100", "-1", "", "1.2k"]
  const balanceValues = [undefined, null, "", 0, 0.5, 1, 120, 12345.6, "88", "0", "$12.40", Number.NaN]
  const quotaEnabledValues = [undefined, true, false, "false"]
  const usedValues = [undefined, 0, 10, 40]
  const remainingValues = [undefined, 0, 70]
  const displays = new Set([
    quotaInternal.missingDisplay,
    "已用尽",
    "无可用额度",
    "未设上限",
  ])
  for (let index = 0; index < CASE_COUNT; index += 1) {
    const totalQuota = pick(random, totals)
    const balanceValue = pick(random, balanceValues)
    const quotaEnabled = pick(random, quotaEnabledValues)
    const quotaInfo = {
      ...(totalQuota === undefined ? {} : { total_quota: totalQuota }),
      used_amount: pick(random, usedValues),
      remaining_quota: pick(random, remainingValues),
    }
    const balancePayload = { credit_balances: [{ name: "积分", balance: balanceValue }] }
    const windows = quotaInternal.quotaWindowsOf({
      balance: quotaInternal.creditBalanceOf(balancePayload),
      balanceText: quotaInternal.balanceTextOf(balancePayload),
      quotaInfo,
      quotaEnabled,
    })
    assert.ok(windows.length <= 1, `case ${index}: 出现多个同单位窗口`)
    for (const window of windows) {
      assert.equal(window.name, "积分", `case ${index}: 窗口名不是渠道原文`)
      assert.equal(window.unit, "积分", `case ${index}: 窗口单位不是渠道原文`)
      assert.equal("span" in window, false, `case ${index}: 不应输出 span`)
      const hasBalance = "balance" in window
      const hasLimit = "limit" in window
      const hasDisplay = "display" in window
      assert.equal(hasBalance && hasLimit, false, `case ${index}: 余额与总量同时出现`)
      assert.equal(hasDisplay && (hasBalance || hasLimit), false, `case ${index}: 文字窗口带数值`)
      if (hasBalance) {
        assert.ok(Number.isFinite(window.balance), `case ${index}: 余额非有限数`)
        assert.equal(typeof window.balanceText, "string", `case ${index}: 余额窗口缺 balanceText`)
        assert.ok(window.balanceText.trim() !== "", `case ${index}: balanceText 为空`)
        assert.equal(/剩余|积分/.test(window.balanceText), false, `case ${index}: balanceText 复述了 name 或前缀`)
        if (Number.isInteger(window.balance)) {
          assert.equal(window.balanceText, String(window.balance), `case ${index}: 整数余额 balanceText 带小数`)
        }
      }
      if (hasLimit) {
        assert.ok(window.limit > 0, `case ${index}: 画条窗口 limit 非正`)
        assert.ok(Number.isFinite(window.amount), `case ${index}: 画条窗口缺 amount`)
        assert.ok(window.amount >= 0, `case ${index}: 画条窗口 amount 为负`)
        assert.ok(window.used >= 0, `case ${index}: used 为负`)
      }
      if (hasDisplay) assert.ok(displays.has(window.display), `case ${index}: 未知 display ${window.display}`)
    }
  }
})

test("每日免费积分不变量：池互斥、窗口不同名、余额字段存在就出余额窗口（含 0）", () => {
  const random = makeRandom(0x7f31c2)
  const totalAmounts = [undefined, null, "", "0", "-1", "1", "100", "1.2k", 100]
  const usedAmounts = [undefined, null, "", "0", "2", "130", 2]
  const modes = ["credit", "quota", undefined]
  const cycles = ["day", "month", undefined]
  const balances = [null, 0, 0.5, 120, 12345.6]
  for (let index = 0; index < CASE_COUNT; index += 1) {
    const items = [
      {
        mode: pick(random, modes),
        cycle: pick(random, cycles),
        amount: pick(random, totalAmounts),
        used: pick(random, usedAmounts),
      },
    ]
    const now = Date.parse("2026-12-21T09:07:00+08:00")
    const freeWindow = quotaInternal.freeQuotaWindowOf(items, now)
    const balance = pick(random, balances)
    const windows = quotaInternal.quotaWindowsWithFree({
      freeWindow,
      balance,
      balanceText: "",
      quotaInfo: {},
      quotaEnabled: true,
    })
    assert.ok(windows.length <= 2, `case ${index}: 出现超过两个窗口`)
    const names = windows.map((window) => window.name)
    assert.equal(new Set(names).size, names.length, `case ${index}: 窗口同名 ${JSON.stringify(names)}`)
    assert.ok(names.every((name) => !name.includes("day-free")), `case ${index}: 窗口名含 day-free`)
    const freeWindows = windows.filter((window) => window.name === quotaInternal.freeQuotaWindowName)
    assert.ok(freeWindows.length <= 1, `case ${index}: 出现多个每日免费积分窗口`)
    assert.ok(windows.every((window) => !("pool" in window)), `case ${index}: 窗口不应带 pool`)
    if (freeWindows.length === 0) {
      assert.equal(freeWindow, null, `case ${index}: 免费窗口缺失却出现免费窗口`)
      continue
    }
    const balanceWindows = windows.filter((window) => "balance" in window)
    assert.ok(balanceWindows.length <= 1, `case ${index}: 出现多个余额窗口`)
    const free = freeWindows[0]
    assert.equal(free.name, quotaInternal.freeQuotaWindowName, `case ${index}: 免费窗口名不对`)
    assert.equal(free.unit, "积分", `case ${index}: 免费窗口单位不对`)
    assert.equal("display" in free, false, `case ${index}: 免费窗口带了 display`)
    assert.equal("balance" in free, false, `case ${index}: 免费窗口带了 balance`)
    assert.ok(Number.isFinite(free.amount) && free.amount >= 0, `case ${index}: 免费窗口 amount 非法`)
    assert.ok(Number.isFinite(free.limit) && free.limit > 0, `case ${index}: 免费窗口 limit 非正`)
    assert.ok(Number.isFinite(free.used) && free.used >= 0, `case ${index}: 免费窗口 used 非法`)
    assert.equal(free.used, Math.round((free.amount / free.limit) * 10000) / 100, `case ${index}: 免费窗口百分比不对`)
    assert.equal(free.resetsAt, "2026-12-21T16:00:00.000Z", `case ${index}: 免费窗口重置时间不对`)
    assert.ok(Date.parse(free.resetsAt) > now, `case ${index}: 免费窗口重置时间不在未来`)
    assert.equal("span" in free, false, `case ${index}: 免费窗口不应输出 span`)
    const expectedFree = items[0].mode === "credit"
    assert.equal(free.free === true, expectedFree, `case ${index}: free 标记与上游 mode 不一致`)
    if (expectedFree) assert.equal(free.free, true, `case ${index}: free 应为 true`)
    const hasBalance = balance !== null
    assert.equal(
      balanceWindows.length,
      hasBalance ? 1 : 0,
      `case ${index}: 余额窗口数与余额不一致`,
    )
    if (hasBalance) {
      assert.equal(balanceWindows[0].balance, balance, `case ${index}: 余额窗口数值不对`)
      assert.equal(balanceWindows[0].unit, "积分", `case ${index}: 余额窗口单位不对`)
      assert.equal(balanceWindows[0].aside === true, balance <= 0, `case ${index}: 零余额窗口应为 aside，正余额不应为 aside`)
      assert.equal("free" in balanceWindows[0], false, `case ${index}: 余额窗口带 free`)
      assert.equal("limit" in balanceWindows[0], false, `case ${index}: 余额窗口带 limit`)
    }
  }
})

test("额度归一永不返回 NaN：任意字符串要么有限数要么缺失", () => {
  const random = makeRandom(778899)
  const alphabet = "0123456789.,$¥  kmKMabc-+eE"
  for (let index = 0; index < CASE_COUNT; index += 1) {
    const length = randomInteger(random, 0, 12)
    let text = ""
    for (let position = 0; position < length; position += 1) text += pick(random, alphabet.split(""))
    const value = quotaInternal.normalizeAmount(text)
    assert.ok(value === null || Number.isFinite(value), `case ${index}: 归一结果 ${value}`)
  }
})
