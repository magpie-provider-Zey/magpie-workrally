import { createHash } from "node:crypto"
import { trpc } from "./http.mjs"

const WINDOW_NAME = "积分"
const WINDOW_UNIT = "积分"
const PREFIX_WORD = "剩余"
const KILO = 1024
const MEGA = 1024 * 1024
const SEPARATOR_PATTERN = /[\s,\u00a0\u2009，]/g
const NUMBER_PATTERN = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/

const FREE_QUOTA_WINDOW_NAME = "每日免费积分"
const FREE_QUOTA_SENTINEL_MODEL = "hym2apfiwy"
const FREE_QUOTA_DAY_CYCLE = "day"
const FREE_QUOTA_FREE_MODE = "credit"
const FREE_QUOTA_CACHE_TTL_MS = 60_000
const FREE_QUOTA_CACHE_LIMIT = 200
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const FREE_QUOTA_PRICING_BODY = Object.freeze({
  mode: 1,
  items: Object.freeze([
    Object.freeze({
      tx_type: "task",
      biz_type: "solo",
      context: JSON.stringify({ model: FREE_QUOTA_SENTINEL_MODEL }),
    }),
  ]),
})

const MEMBER_PLAN_NAMES = Object.freeze({
  member_free: "免费版",
  member_basic: "普通会员",
  member_senior: "高级会员",
  member_super: "超级会员",
  member_elite: "至尊会员",
  member_team_free: "免费版",
  member_team_basic: "普通会员",
  member_team_senior: "高级会员",
})

const freeQuotaCache = new Map()

export const DISPLAY = Object.freeze({
  exhausted: "已用尽",
  unavailable: "无可用额度",
  noLimit: "未设上限",
  missing: "未提供额度数据",
})

function readAmount(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? { amount: value, text: String(value) } : null
  }
  if (value === null || value === undefined) return null
  let text = String(value).trim().replace(SEPARATOR_PATTERN, "")
  if (!text) return null
  const multiplier = /k$/i.test(text) ? KILO : /m$/i.test(text) ? MEGA : 1
  text = text.replace(/[km]$/i, "").replace(/^[^\d+-.]+/, "").replace(/[^\d.eE+-]+$/, "")
  if (!NUMBER_PATTERN.test(text)) return null
  const amount = Number(text) * multiplier
  if (!Number.isFinite(amount)) return null
  return { amount, text: multiplier === 1 ? text : String(amount) }
}

export function normalizeAmount(value) {
  const reading = readAmount(value)
  return reading === null ? null : reading.amount
}

function plainDecimalText(text) {
  let plain = text.replace(/^\+/, "")
  plain = plain.replace(/^(-?)0+(?=\d)/, "$1")
  if (plain.startsWith(".")) plain = `0${plain}`
  if (plain.startsWith("-.")) plain = `-0${plain.slice(1)}`
  if (plain.endsWith(".")) plain = plain.slice(0, -1)
  return plain === "" || plain === "-" ? "0" : plain
}

function balanceTextOfReading(reading) {
  return Number.isInteger(reading.amount) ? String(reading.amount) : plainDecimalText(reading.text)
}

function creditItemOf(response) {
  const balances = Array.isArray(response?.credit_balances) ? response.credit_balances : []
  return balances.find((item) => String(item?.name ?? "").includes(WINDOW_UNIT))
}

function balanceReadingOf(response) {
  const credit = creditItemOf(response)
  for (const candidate of [credit?.balance, response?.balance, response?.present_balance]) {
    const reading = readAmount(candidate)
    if (reading !== null) return reading
  }
  return null
}

function stripUnitWords(text) {
  return text.replaceAll(PREFIX_WORD, "").replaceAll(WINDOW_UNIT, "").trim()
}

export function creditBalanceOf(response) {
  const reading = balanceReadingOf(response)
  return reading === null ? null : reading.amount
}

export function balanceTextOf(response) {
  const credit = creditItemOf(response)
  for (const candidate of [credit?.display, response?.display, response?.balance_text]) {
    if (typeof candidate !== "string") continue
    const text = stripUnitWords(candidate)
    if (text) return text
  }
  const reading = balanceReadingOf(response)
  return reading === null ? "" : balanceTextOfReading(reading)
}

function percentOf(used, limit) {
  if (!(limit > 0)) return 0
  return Math.round((used / limit) * 10000) / 100
}

function balanceWindowOf(balance, balanceText) {
  return { name: WINDOW_NAME, balance, balanceText: balanceText || String(balance), unit: WINDOW_UNIT }
}

function textWindowOf(display) {
  return { name: WINDOW_NAME, unit: WINDOW_UNIT, display }
}

function barWindowOf(limit, amount) {
  return {
    name: WINDOW_NAME,
    amount,
    limit,
    used: Math.max(0, percentOf(amount, limit)),
    unit: WINDOW_UNIT,
  }
}

export function quotaWindowsOf({ balance, balanceText = "", quotaInfo, quotaEnabled }) {
  if (balance !== null) return [balanceWindowOf(balance, balanceText)]
  const limit = normalizeAmount(quotaInfo?.total_quota)
  const usedAmount = normalizeAmount(quotaInfo?.used_amount)
  const remainingQuota = normalizeAmount(quotaInfo?.remaining_quota)
  const derivedAmount =
    limit !== null && remainingQuota !== null && limit > 0 ? Math.max(0, limit - remainingQuota) : null
  const amount = usedAmount ?? derivedAmount
  const activeLimit = quotaEnabled === false ? null : limit
  if (activeLimit === null) {
    if (amount === null) return [textWindowOf(DISPLAY.missing)]
    return []
  }
  if (activeLimit > 0) {
    if (amount === null) return []
    return [barWindowOf(activeLimit, amount)]
  }
  if (activeLimit === 0) {
    return [textWindowOf(amount !== null && amount > 0 ? DISPLAY.exhausted : DISPLAY.unavailable)]
  }
  return [textWindowOf(DISPLAY.noLimit)]
}

function freeQuotaItemsOf(pricing) {
  const collected = []
  const results = Array.isArray(pricing?.results) ? pricing.results : []
  for (const result of results) {
    if (Array.isArray(result?.activity_quotas)) collected.push(...result.activity_quotas)
  }
  if (Array.isArray(pricing?.activity_quotas)) collected.push(...pricing.activity_quotas)
  return collected
}

function freeQuotaDayItemOf(items) {
  if (!Array.isArray(items)) return null
  return items.find((item) => item && typeof item === "object" && String(item.cycle ?? "") === FREE_QUOTA_DAY_CYCLE) ?? null
}

/** Next Asia/Shanghai (UTC+8) midnight strictly after `now`, in epoch milliseconds. */
export function nextFreeQuotaResetAt(now = Date.now()) {
  const shifted = now + SHANGHAI_OFFSET_MS
  return (Math.floor(shifted / DAY_MS) + 1) * DAY_MS - SHANGHAI_OFFSET_MS
}

export function freeQuotaWindowOf(items, now = Date.now()) {
  const item = freeQuotaDayItemOf(items)
  if (item === null) return null
  const limit = normalizeAmount(item.amount)
  const amount = normalizeAmount(item.used)
  if (amount === null || limit === null || !(limit > 0)) return null
  const window = {
    name: FREE_QUOTA_WINDOW_NAME,
    amount,
    limit,
    used: percentOf(amount, limit),
    unit: WINDOW_UNIT,
    resetsAt: new Date(nextFreeQuotaResetAt(now)).toISOString(),
  }
  if (String(item.mode ?? "") === FREE_QUOTA_FREE_MODE) window.free = true
  return window
}

export function quotaWindowsWithFree({ freeWindow, balance, balanceText = "", quotaInfo, quotaEnabled }) {
  const base = quotaWindowsOf({ balance, balanceText, quotaInfo, quotaEnabled })
  if (!freeWindow) return base
  if (balance === null) {
    const meaningful = base.filter(
      (window) => window.display !== DISPLAY.missing && window.display !== DISPLAY.noLimit,
    )
    return meaningful.length > 0 ? [freeWindow, ...meaningful] : [freeWindow]
  }
  // A zero/negative paid wallet is a note only: otherwise the host marks the account 100%
  // used and ranks it below credits even while daily free credits are still available.
  const paid = balance <= 0 ? base.map((window) => ({ ...window, aside: true })) : base
  return [freeWindow, ...paid]
}

function freeQuotaCacheKey(auth) {
  const raw = [auth?.cookie, auth?.key, auth?.access].map((value) => String(value ?? "")).join("|")
  return createHash("sha256").update(raw).digest("hex")
}

function cachedFreeQuotaItems(key, now = Date.now()) {
  const entry = freeQuotaCache.get(key)
  if (!entry) return null
  if (now - entry.at >= FREE_QUOTA_CACHE_TTL_MS || now >= nextFreeQuotaResetAt(entry.at)) {
    freeQuotaCache.delete(key)
    return null
  }
  return entry.items
}

function rememberFreeQuotaItems(key, items, now = Date.now()) {
  freeQuotaCache.set(key, { at: now, items })
  while (freeQuotaCache.size > FREE_QUOTA_CACHE_LIMIT) {
    const oldestKey = freeQuotaCache.keys().next().value
    freeQuotaCache.delete(oldestKey)
  }
}

export function resetFreeQuotaCache() {
  freeQuotaCache.clear()
}

async function loadFreeQuotaItems({ auth, signal, now = Date.now() } = {}) {
  const key = freeQuotaCacheKey(auth)
  const cached = cachedFreeQuotaItems(key, now)
  if (cached !== null) return cached
  try {
    const pricing = await trpc({ auth, service: "Billing", method: "Pricing", body: FREE_QUOTA_PRICING_BODY, signal })
    const items = freeQuotaItemsOf(pricing)
    rememberFreeQuotaItems(key, items, now)
    return items
  } catch (error) {
    if (error?.name === "AbortError") throw error
    return []
  }
}

function memberExpiryOf(entry) {
  const endAt = entry?.end_at
  if (typeof endAt === "string") {
    const milliseconds = Date.parse(endAt)
    return Number.isNaN(milliseconds) ? undefined : new Date(milliseconds).toISOString()
  }
  const seconds = Number(endAt?.seconds)
  return seconds > 0 ? new Date(seconds * 1000).toISOString() : undefined
}

export function subscriptionOf(memberPayload) {
  const data = memberPayload?.data
  const plan = MEMBER_PLAN_NAMES[String(data?.member_level ?? "")]
  if (!plan) return {}
  const current = (Array.isArray(data.members) ? data.members : []).find((entry) => entry?.member_level === data.member_level)
  const until = memberExpiryOf(current)
  if (!until) return { plan }
  return { plan, until, renew: current?.auto_renewal === true ? "auto" : "off" }
}

export async function usage({ auth, signal, now = Date.now() } = {}) {
  const [totalResult, balanceResult, modeResult, freeResult, memberResult] = await Promise.allSettled([
    trpc({ auth, service: "Billing", method: "GetCorpTotalQuota", signal }),
    trpc({ auth, service: "Billing", method: "GetBalance", signal }),
    trpc({ auth, service: "Billing", method: "GetCorpQuotaMode", signal }),
    loadFreeQuotaItems({ auth, signal, now }),
    trpc({ auth, service: "Member", method: "GetMember", signal }),
  ])
  if (totalResult.status === "rejected" && balanceResult.status === "rejected" && modeResult.status === "rejected") {
    throw totalResult.reason
  }

  const quotaInfo = totalResult.status === "fulfilled" ? totalResult.value?.info ?? {} : {}
  const modeInfo = modeResult.status === "fulfilled" ? modeResult.value?.info ?? {} : {}
  const balancePayload = balanceResult.status === "fulfilled" ? balanceResult.value : null
  const freeItems = freeResult.status === "fulfilled" ? freeResult.value : []
  const subscription = memberResult.status === "fulfilled" ? subscriptionOf(memberResult.value) : {}
  return {
    ...subscription,
    windows: quotaWindowsWithFree({
      freeWindow: freeQuotaWindowOf(freeItems, now),
      balance: creditBalanceOf(balancePayload),
      balanceText: balanceTextOf(balancePayload),
      quotaInfo,
      quotaEnabled: modeInfo?.quota_enabled,
    }),
  }
}

export const _internal = {
  creditBalanceOf,
  balanceTextOf,
  balanceWindowOf,
  barWindowOf,
  textWindowOf,
  quotaWindowsOf,
  quotaWindowsWithFree,
  freeQuotaWindowOf,
  nextFreeQuotaResetAt,
  resetFreeQuotaCache,
  normalizeAmount,
  missingDisplay: DISPLAY.missing,
  windowName: WINDOW_NAME,
  windowUnit: WINDOW_UNIT,
  freeQuotaWindowName: FREE_QUOTA_WINDOW_NAME,
  subscriptionOf,
  memberPlanNames: MEMBER_PLAN_NAMES,
}
