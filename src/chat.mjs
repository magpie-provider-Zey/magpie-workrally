import { randomBytes } from "node:crypto"
import { PATHS } from "./config.mjs"
import { SERVER } from "./manifest.mjs"
import { baseHeaders, businessFailureOf, errorResponse, failureFromResponse, parseObject, request } from "./http.mjs"
import { rewriteModelResponse } from "./echo-model.mjs"
import { apiModelIdOf, publicModelIdOf } from "./model-ids.mjs"

const CHAT_COMPLETION_PATH = PATHS.chatCompletions
export const EFFORT_HEADER = "x-magpie-effort"
const EFFORT_PATTERN = /^[a-z]{3,16}$/

function randomHex(byteLength) {
  return randomBytes(byteLength).toString("hex")
}

function threadIdOf(body) {
  const raw = body?.session_id ?? body?.run_id
  const value = typeof raw === "string" ? raw.split("-failover-")[0].trim() : ""
  return value || randomHex(16)
}

function withUsageOption(body) {
  if (!body || typeof body !== "object" || body.stream !== true) return body
  const options = body.stream_options && typeof body.stream_options === "object" ? body.stream_options : {}
  return { ...body, stream_options: { ...options, include_usage: true } }
}

function withReasoningEffort(body, effort) {
  if (!body || typeof body !== "object" || body.reasoning_effort) return body
  const value = typeof effort === "string" ? effort.trim().toLowerCase() : ""
  if (!EFFORT_PATTERN.test(value)) return body
  return { ...body, reasoning_effort: value }
}

function withUpstreamModel(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body
  if (typeof body.model !== "string" || !body.model.trim()) return body
  const upstream = apiModelIdOf(body.model)
  return upstream === body.model ? body : { ...body, model: upstream }
}

function chatHeaders(auth, threadId) {
  return {
    ...baseHeaders(auth),
    "Content-Type": "application/json",
    Authorization: "Bearer rally-proxy",
    "Venus-Session-Id": threadId,
    traceparent: `00-${randomHex(16)}-${randomHex(8)}-01`,
  }
}

function isBusinessFailure(payload) {
  return Boolean(businessFailureOf({ status: 200 }, payload))
}

function cleanedHeaders(response) {
  const headers = new Headers(response.headers)
  headers.delete("x-workrally-upstream-model")
  headers.delete("x-upstream-model")
  headers.delete("content-length")
  headers.delete("content-encoding")
  headers.delete("transfer-encoding")
  return headers
}

function passthroughResponse(response) {
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: cleanedHeaders(response),
  })
}

export async function chat({ auth, body, effort, signal }) {
  const threadId = threadIdOf(body)
  const publicModel = publicModelIdOf(body?.model)
  let upstream
  try {
    upstream = await request({
      auth,
      path: CHAT_COMPLETION_PATH,
      method: "POST",
      body: withUsageOption(withReasoningEffort(withUpstreamModel(body), effort)),
      headers: chatHeaders(auth, threadId),
      baseURL: SERVER,
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    return errorResponse(error)
  }
  if (!upstream.ok) {
    const text = await upstream.text().catch(() => "")
    const payload = parseObject(text)
    return errorResponse(failureFromResponse(upstream, payload, text))
  }
  const contentType = upstream.headers.get("content-type") || ""
  if (!contentType.includes("text/event-stream")) {
    const text = await upstream.clone().text().catch(() => "")
    const payload = parseObject(text)
    const failure = businessFailureOf(upstream, payload, text)
    if (failure) return errorResponse(failure)
  }
  if (!publicModel) return passthroughResponse(upstream)
  const headers = new Headers(upstream.headers)
  headers.delete("x-workrally-upstream-model")
  headers.delete("x-upstream-model")
  const cleaned = new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  })
  const wantsStream = contentType.includes("text/event-stream")
  if (wantsStream || contentType.includes("json")) {
    return rewriteModelResponse(cleaned, publicModel, { wantsStream })
  }
  return passthroughResponse(upstream)
}

export const _internal = {
  upstreamUrl: `${SERVER}${CHAT_COMPLETION_PATH}`,
  upstreamPath: CHAT_COMPLETION_PATH,
  effortHeader: EFFORT_HEADER,
  threadIdOf,
  withUsageOption,
  withReasoningEffort,
  withUpstreamModel,
  chatHeaders,
  isBusinessFailure,
  passthroughResponse,
}
