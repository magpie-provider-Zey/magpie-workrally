import { PATHS } from "./config.mjs"
import { SERVER, clientVersion, provider } from "./manifest.mjs"

export const ERROR_TEXT = Object.freeze({
  signInMissing: "所有账号已退出登录，请重新登录",
  signInExpired: "所有账号已退出登录，请重新登录",
  invalidRequest: `${provider.name} 请求参数不正确`,
  networkFailed: `${provider.name} 网络连接失败`,
  browserMissing: "没有找到 Chromium 内核浏览器，请先安装 Chrome、Edge 或其它 Chromium 浏览器",
  unsupportedEndpoint: `${provider.name} 插件不支持该接口`,
})

const SIGN_IN_PATTERN =
  /登录失效|登录已失效|请重新登录|重新登录|未登录|未认证|登录态|token\s*(?:已)?过期|令牌.*过期|invalid\s+token|token\s+expired/iu
const QUOTA_PATTERN =
  /积分不足|余额不足|额度不足|额度已用尽|用量耗尽|积分已用完|请先增购|欠费|insufficient[_\s-]?(?:quota|credits?|balance)|quota[_\s-]?exceeded/iu
const RATE_LIMIT_PATTERN = /请求过于频繁|限流|rate[_\s-]?limit|too\s+many\s+requests/iu
const PERMISSION_PATTERN = /permission[_\s-]?(?:error|denied)|forbidden/iu
const NOT_FOUND_PATTERN = /not[_\s-]?found/iu
const JSON_BODY_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"])

export class RallyError extends Error {
  constructor(
    message,
    {
      status = 502,
      code = "",
      signIn = "",
      body = "",
      upstreamStatus = 0,
      rawBody = "",
      contentType = "",
      retryAfter = "",
      passthrough = false,
    } = {},
  ) {
    super(message)
    this.name = "RallyError"
    this.status = status
    this.code = code
    this.signIn = signIn
    this.body = body
    this.upstreamStatus = upstreamStatus
    this.rawBody = rawBody
    this.contentType = contentType
    this.retryAfter = retryAfter
    this.passthrough = passthrough
  }
}

export function sanitizeText(text, max = 400) {
  const cleaned = String(text ?? "")
    .replace(/eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}/g, "[token]")
    .replace(/\s+/g, " ")
    .trim()
  return cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned
}

export function parseObjectOrNull(text) {
  if (typeof text !== "string") return null
  try {
    const value = JSON.parse(text)
    return value && typeof value === "object" ? value : null
  } catch {
    return null
  }
}

export function parseObject(text) {
  return parseObjectOrNull(text) ?? {}
}

function accessCookie(access) {
  const text = String(access ?? "").trim()
  if (!text.startsWith("{")) return text
  try {
    const parsed = JSON.parse(text)
    return String(parsed?.cookie ?? parsed?.key ?? "").trim()
  } catch {
    return ""
  }
}

function normalizeCookie(text) {
  const entries = []
  for (const part of String(text ?? "").split(/[;\r\n]+/)) {
    const pair = part.trim().replace(/^cookie\s*:\s*/i, "")
    const separator = pair.indexOf("=")
    if (separator <= 0) continue
    const name = pair.slice(0, separator).trim()
    const value = pair.slice(separator + 1).trim()
    if (!name) continue
    const existing = entries.findIndex(([key]) => key === name)
    if (existing >= 0) entries.splice(existing, 1)
    entries.push([name, value])
  }
  return entries.map(([name, value]) => `${name}=${value}`).join("; ")
}

export function cookieHeader(auth) {
  const direct = auth?.cookie ?? auth?.key
  if (typeof direct === "string" && direct.trim()) return normalizeCookie(direct)
  const fromAccess = accessCookie(auth?.access)
  return fromAccess ? normalizeCookie(fromAccess) : ""
}

export function baseHeaders(auth) {
  const headers = {
    accept: "application/json",
    Channel: "desktop",
    "X-Client-Version": clientVersion(),
  }
  const cookie = cookieHeader(auth)
  if (cookie) headers.Cookie = cookie
  return headers
}

function mergeHeaders(base, extra) {
  const merged = new Map()
  for (const [key, value] of Object.entries(base ?? {})) {
    if (value === undefined || value === null) continue
    merged.set(key.toLowerCase(), [key, String(value)])
  }
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (value === undefined || value === null) continue
    merged.set(key.toLowerCase(), [key, String(value)])
  }
  return Object.fromEntries(merged.values())
}

function withJsonContentType(headers) {
  if (Object.keys(headers).some((key) => key.toLowerCase() === "content-type")) return headers
  return { ...headers, "content-type": "application/json" }
}

function resolveUrl(path, baseURL) {
  const target = String(path ?? "")
  if (/^https?:\/\//i.test(target)) return target
  const base = String(baseURL ?? SERVER).replace(/\/+$/, "")
  return `${base}${target.startsWith("/") ? "" : "/"}${target}`
}

export async function request({ auth, path, method = "POST", body, headers, signal, baseURL } = {}) {
  const verb = String(method ?? "POST").toUpperCase()
  const init = { method: verb, headers: mergeHeaders(baseHeaders(auth), headers), signal }
  if (body !== undefined && body !== null && JSON_BODY_METHODS.has(verb)) {
    init.body = typeof body === "string" ? body : JSON.stringify(body)
    init.headers = withJsonContentType(init.headers)
  }
  try {
    return await fetch(resolveUrl(path, baseURL), init)
  } catch (error) {
    if (error?.name === "AbortError") throw error
    throw new RallyError(`${ERROR_TEXT.networkFailed}：${sanitizeText(error?.message ?? error)}`, {
      status: 502,
      code: "network_error",
    })
  }
}

function failureMessage(payload, fallback) {
  const candidates = [payload?.error?.message, payload?.msg, payload?.message, payload?.error?.msg, payload?.detail]
  for (const candidate of candidates) {
    const text = String(candidate ?? "").trim()
    if (text) return text
  }
  return String(fallback ?? "")
}

function payloadCode(payload) {
  for (const value of [payload?.error?.code, payload?.code, payload?.retCode]) {
    if (value === undefined || value === null || value === "") continue
    if (typeof value === "number" && Number.isFinite(value)) return value
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return undefined
}

function payloadType(payload) {
  const value = payload?.error?.type ?? payload?.type
  return typeof value === "string" ? value.trim() : ""
}

function hasSignInEvidence(code, type, message) {
  if (Number(code) === 401) return true
  if (/authentication_error|unauthorized/iu.test(String(type))) return true
  return SIGN_IN_PATTERN.test(String(message || ""))
}

function businessStatusOf(code, type, message) {
  const numeric = Number(code)
  if (numeric === 401) return 401
  if (numeric === 402) return 402
  if (numeric === 403) return 403
  if (numeric === 404) return 404
  if (numeric === 429) return 429
  if (numeric === 400) return 400
  const signal = `${type} ${message}`
  if (SIGN_IN_PATTERN.test(signal) || /authentication_error|unauthorized/iu.test(signal)) return 401
  if (QUOTA_PATTERN.test(signal)) return 402
  if (RATE_LIMIT_PATTERN.test(signal)) return 429
  if (PERMISSION_PATTERN.test(signal)) return 403
  if (NOT_FOUND_PATTERN.test(signal)) return 404
  return 502
}

export function failureFromResponse(response, payload, rawText) {
  const status = Number(response?.status) || 0
  const message = failureMessage(payload, rawText)
  const code = payloadCode(payload)
  const type = payloadType(payload)
  if (status >= 400) {
    const signIn =
      status === 402 ? "kept" : status === 401 && hasSignInEvidence(code, type, message) ? "expired" : ""
    const hasRaw = rawText !== undefined
    return new RallyError(message, {
      status,
      code: code ?? String(status),
      signIn,
      body: message,
      ...(hasRaw
        ? {
            upstreamStatus: status,
            rawBody: String(rawText),
            contentType: response?.headers?.get?.("content-type") || "",
            retryAfter: response?.headers?.get?.("retry-after") || "",
            passthrough: true,
          }
        : { retryAfter: response?.headers?.get?.("retry-after") || "" }),
    })
  }
  const mappedStatus = businessStatusOf(code, type, message)
  const signIn = mappedStatus === 401 ? "expired" : mappedStatus === 402 ? "kept" : ""
  return new RallyError(message, {
    status: mappedStatus,
    code: code ?? String(mappedStatus),
    signIn,
    body: message,
    retryAfter: response?.headers?.get?.("retry-after") || "",
  })
}

export function businessFailureOf(response, payload, rawText) {
  if (!payload || typeof payload !== "object") return null
  const code = payloadCode(payload)
  if (code !== undefined) {
    if (Number(code) === 0) return null
    if (typeof code === "string" && code === "0") return null
    return failureFromResponse(response, payload, rawText)
  }
  const value = payload.error
  return value && typeof value === "object" && (value.message || value.msg || value.type)
    ? failureFromResponse(response, payload, rawText)
    : null
}

export async function trpc({ auth, service, method, body, signal, baseURL } = {}) {
  const response = await request({
    auth,
    baseURL,
    path: `${PATHS.trpcPrefix}/${service}/${method}`,
    body: body ?? {},
    signal,
  })
  const text = await response.text()
  const payload = parseObjectOrNull(text)
  if (!response.ok) throw failureFromResponse(response, payload, text)
  if (!payload) throw new RallyError(text || "上游返回空响应", { status: 502, code: "invalid_body" })
  const failure = businessFailureOf(response, payload, text)
  if (failure) throw failure
  return payload.response ?? {}
}

function errorType(status) {
  if (status === 401) return "authentication_error"
  if (status === 400 || status === 403 || status === 404) return "invalid_request_error"
  if (status === 402) return "insufficient_quota"
  if (status === 429) return "rate_limit_error"
  return "upstream_error"
}

function jsonResponse(value, status, headers) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  })
}

export function errorResponse(error) {
  if (error?.passthrough) {
    const status = error.upstreamStatus || error.status
    const headers = new Headers()
    if (error.contentType) headers.set("content-type", error.contentType)
    if (error.retryAfter) headers.set("retry-after", error.retryAfter)
    if (status === 402) headers.set("X-Magpie-Sign-In", "kept")
    else if (status === 401 && error.signIn === "expired") headers.set("X-Magpie-Sign-In", "expired")
    return new Response(error.rawBody ?? "", { status, headers })
  }
  const declared = Number(error?.status)
  const status = Number.isInteger(declared) && declared >= 400 && declared <= 599 ? declared : 502
  const headers = {}
  if (status === 402) headers["X-Magpie-Sign-In"] = "kept"
  else if (status === 401 && error?.signIn === "expired") headers["X-Magpie-Sign-In"] = "expired"
  if (status === 429 && error?.retryAfter) headers["retry-after"] = error.retryAfter
  const message = String(error?.message ?? "").trim() ? String(error.message) : String(error?.body ?? "")
  return jsonResponse(
    { error: { message, type: errorType(status), code: String(error?.code ?? "") } },
    status,
    headers,
  )
}
