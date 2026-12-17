import { equivalentEchoModelSet, publicModelIdOf } from "./model-ids.mjs"
import { transformSseStream } from "./sse.mjs"

export function rewriteModelField(json, requestedModel) {
  if (!json || typeof json !== "object" || Array.isArray(json)) return false
  const echoModel = publicModelIdOf(requestedModel)
  if (!echoModel || typeof json.model !== "string") return false
  const value = json.model.trim()
  if (!value || value === echoModel) return false
  if (!equivalentEchoModelSet(echoModel).has(value.toLowerCase())) return false
  json.model = echoModel
  return true
}

export function rewriteJsonText(text, requestedModel) {
  if (typeof text !== "string" || !text.trim()) return text
  if (!text.trimStart().startsWith("{")) return text
  let json
  try {
    json = JSON.parse(text)
  } catch {
    return text
  }
  if (!rewriteModelField(json, requestedModel)) return text
  return JSON.stringify(json)
}

export function rewriteSsePayload(payloadText, requestedModel) {
  if (typeof payloadText !== "string") return payloadText
  const trimmed = payloadText.trim()
  if (!trimmed || trimmed === "[DONE]" || !trimmed.startsWith("{")) return payloadText
  let json
  try {
    json = JSON.parse(trimmed)
  } catch {
    return payloadText
  }
  if (!rewriteModelField(json, requestedModel)) return payloadText
  return JSON.stringify(json)
}

export async function rewriteModelResponse(response, requestedModel, { wantsStream = false } = {}) {
  if (!response || !response.body) return response
  const echoModel = publicModelIdOf(requestedModel)
  if (!echoModel) return response
  const contentType = String(response.headers.get("content-type") ?? "")
  const looksSse = /event-stream/i.test(contentType) || (wantsStream && !/json/i.test(contentType))
  const looksJson = !looksSse && /json/i.test(contentType)
  if (!looksSse && !looksJson) return response

  if (looksSse) {
    const headers = new Headers(response.headers)
    headers.delete("content-length")
    headers.delete("content-encoding")
    headers.delete("transfer-encoding")
    return new Response(
      transformSseStream(response.body, (payload) => rewriteSsePayload(payload, echoModel), { ensureDone: false }),
      { status: response.status, statusText: response.statusText, headers },
    )
  }

  const text = await response.text()
  const next = rewriteJsonText(text, echoModel)
  if (next === text) {
    return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers })
  }
  const headers = new Headers(response.headers)
  headers.delete("content-length")
  headers.delete("content-encoding")
  headers.delete("transfer-encoding")
  return new Response(next, { status: response.status, statusText: response.statusText, headers })
}
