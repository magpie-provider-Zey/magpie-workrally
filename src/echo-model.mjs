import { publicModelIdOf } from "./model-ids.mjs"
import { transformSseStream } from "./sse.mjs"

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const ECHO_HEADERS = ["x-workrally-upstream-model", "x-upstream-model"]
const SNIFF_LIMIT = 64
const SNIFF_DECODE_LIMIT = 512
const SSE_FIELD_NAMES = ["data", "event", "id", "retry"]
// Bound the peek before a response is handed back to the host. SSE and JSON
// bodies that are already complete finish immediately; a stream that never
// closes falls back to a streaming/lazy response instead of hanging chat().
export const SNIFF_TIMEOUT_MS = 100
// After the first sniff times out, wait a little longer before handing back a
// lazy stream: a delayed complete JSON can still be inspected (business errors
// must turn into 401/403 instead of a 200 body) and a delayed SSE is streamed.
export const DEFERRED_WAIT_MS = 250

function echoTarget(requestedModel) {
  const value = publicModelIdOf(requestedModel)
  return typeof value === "string" ? value.trim() : ""
}

export function rewriteModelField(json, requestedModel) {
  if (!json || typeof json !== "object" || Array.isArray(json)) return false
  const echoModel = echoTarget(requestedModel)
  if (!echoModel || typeof json.model !== "string") return false
  if (!json.model.trim()) return false
  if (json.model === echoModel) return false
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

function cleanedHeaders(response, { bodyChanged = false } = {}) {
  const headers = new Headers(response.headers)
  for (const name of ECHO_HEADERS) headers.delete(name)
  if (bodyChanged) {
    headers.delete("content-length")
    headers.delete("content-encoding")
    headers.delete("transfer-encoding")
  }
  return headers
}

function toBytes(value) {
  if (typeof value === "string") return encoder.encode(value)
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  return new Uint8Array(0)
}

function concatBytes(chunks) {
  let total = 0
  for (const chunk of chunks) total += chunk.length
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function abortErrorOf(signal) {
  return signal?.reason ?? new DOMException("The operation was aborted.", "AbortError")
}

// Single-reader pump: a peek may time out while reader.read() stays pending,
// so the pending promise is kept and reused by the streaming response instead
// of issuing a second read that would drop the first chunk.
function createReaderPump(reader, signal) {
  let pending = null

  function read(timeoutMs = 0) {
    if (signal?.aborted) return Promise.reject(abortErrorOf(signal))
    if (!pending) pending = reader.read()
    const current = pending
    if (!(timeoutMs > 0)) {
      return current.then(
        (result) => {
          pending = null
          return { timedOut: false, done: result.done, value: result.value }
        },
        (error) => {
          pending = null
          throw error
        },
      )
    }
    return new Promise((resolve, reject) => {
      let settled = false
      let timer = null
      const cleanup = () => {
        if (timer !== null) clearTimeout(timer)
        signal?.removeEventListener?.("abort", onAbort)
      }
      const onAbort = () => {
        if (settled) return
        settled = true
        cleanup()
        reject(abortErrorOf(signal))
      }
      timer = setTimeout(() => {
        if (settled) return
        settled = true
        cleanup()
        resolve({ timedOut: true })
      }, timeoutMs)
      signal?.addEventListener?.("abort", onAbort, { once: true })
      current.then(
        (result) => {
          if (settled) return
          settled = true
          cleanup()
          pending = null
          resolve({ timedOut: false, done: result.done, value: result.value })
        },
        (error) => {
          if (settled) return
          settled = true
          cleanup()
          pending = null
          reject(error)
        },
      )
    })
  }

  return {
    read,
    cancel(reason) {
      if (pending) {
        pending.catch(() => {})
        pending = null
      }
      return Promise.resolve(reader.cancel(reason)).catch(() => {})
    },
  }
}

function prefixedStream(prefix, pump) {
  return new ReadableStream({
    start(controller) {
      if (prefix.length > 0) controller.enqueue(prefix)
    },
    async pull(controller) {
      const { done, value } = await pump.read(0)
      if (done) {
        controller.close()
        return
      }
      const bytes = toBytes(value)
      if (bytes.length > 0) controller.enqueue(bytes)
    },
    cancel(reason) {
      return pump.cancel(reason)
    },
  })
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

function looksLikeSseDataPayload(payload) {
  const value = payload.trimStart()
  if (!value) return false
  if (value === "[DONE]") return true
  if (!value.startsWith("{")) return false
  const afterBrace = value.slice(1).trimStart()
  if (!afterBrace) return true
  if (!afterBrace.startsWith('"') && !afterBrace.startsWith("}")) return false
  if (!value.includes("}")) return true
  try {
    JSON.parse(value)
    return true
  } catch {
    return !value.trimEnd().endsWith("}")
  }
}

// Classify the buffered prefix without relying on content-type:
//   json  -> JSON object body
//   sse   -> SSE `data:` frame carrying a JSON object or [DONE]
//   text  -> ordinary plain text (including `data:` / `:` starting text)
//   ""    -> not decided yet (partial prefix; keep waiting)
function sniffKind(bytes) {
  const text = stripBom(decoder.decode(bytes.subarray(0, SNIFF_DECODE_LIMIT)))
  const trimmed = text.trimStart()
  if (!trimmed) return ""
  if (trimmed.startsWith("{")) {
    const afterBrace = trimmed.slice(1).trimStart()
    if (!afterBrace || afterBrace.startsWith('"') || afterBrace.startsWith("}")) return "json"
    return "text"
  }
  const lines = trimmed.split(/\r?\n/)
  const first = lines[0]
  if (/^data:/.test(first)) {
    const payload = first.slice(5).trimStart()
    if (!payload) return ""
    return looksLikeSseDataPayload(payload) ? "sse" : "text"
  }
  if (first === "data") return ""
  const isSseField = SSE_FIELD_NAMES.some((field) => first === field || first.startsWith(`${field}:`))
  if (isSseField || first.startsWith(":")) {
    // Comment/event lines may precede a JSON data frame in a real SSE stream;
    // wait for the data frame, otherwise this is ordinary plain text.
    for (let index = 1; index < lines.length; index += 1) {
      const line = lines[index]
      if (!/^data:/.test(line)) continue
      const payload = line.slice(5).trimStart()
      if (!payload) continue
      return looksLikeSseDataPayload(payload) ? "sse" : "text"
    }
    return ""
  }
  if (SSE_FIELD_NAMES.some((field) => field.startsWith(first))) return ""
  return "text"
}

function settledKind(bytes) {
  const kind = sniffKind(bytes)
  if (kind) return kind
  const text = stripBom(decoder.decode(bytes.subarray(0, SNIFF_DECODE_LIMIT))).trim()
  return text ? "text" : ""
}

async function readSniff(pump, timeoutMs) {
  const chunks = []
  let total = 0
  const deadline = timeoutMs > 0 ? Date.now() + timeoutMs : 0
  while (true) {
    const waitMs = deadline > 0 ? Math.max(deadline - Date.now(), 1) : 0
    const result = await pump.read(waitMs)
    if (result.timedOut) {
      const prefix = concatBytes(chunks)
      const kind = settledKind(prefix)
      return { kind: kind || (prefix.length > 0 ? "text" : ""), prefix, timedOut: true }
    }
    if (result.done) {
      const prefix = concatBytes(chunks)
      return { kind: settledKind(prefix) || "text", prefix, timedOut: false }
    }
    const bytes = toBytes(result.value)
    if (bytes.length === 0) continue
    chunks.push(bytes)
    total += bytes.length
    const combined = concatBytes(chunks)
    const kind = sniffKind(combined)
    if (kind) return { kind, prefix: combined, timedOut: false }
    if (total >= SNIFF_LIMIT) return { kind: settledKind(combined) || "text", prefix: combined, timedOut: false }
  }
}

function parseJsonObjectText(text) {
  if (typeof text !== "string") return null
  const trimmed = text.trim()
  if (!trimmed.startsWith("{")) return null
  try {
    const value = JSON.parse(text)
    return value && typeof value === "object" && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

function endsWithJsonClose(bytes) {
  for (let index = bytes.length - 1; index >= 0; index -= 1) {
    const byte = bytes[index]
    if (byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09) continue
    return byte === 0x7d || byte === 0x5d
  }
  return false
}

function finalizeJsonResponse(response, text, echoModel, inspectJson) {
  if (typeof inspectJson === "function") {
    const override = inspectJson(text)
    if (override) return override
  }
  const next = echoModel ? rewriteJsonText(text, echoModel) : text
  return new Response(next, {
    status: response.status,
    statusText: response.statusText,
    headers: cleanedHeaders(response, { bodyChanged: true }),
  })
}

function sseStreamResponse(response, prefix, pump, echoModel) {
  const body = prefixedStream(prefix, pump)
  const headers = cleanedHeaders(response, { bodyChanged: true })
  if (!echoModel) {
    return new Response(body, { status: response.status, statusText: response.statusText, headers })
  }
  return new Response(
    transformSseStream(body, (payload) => rewriteSsePayload(payload, echoModel), { ensureDone: false }),
    { status: response.status, statusText: response.statusText, headers },
  )
}

function plainStreamResponse(response, prefix, pump) {
  return new Response(prefixedStream(prefix, pump), {
    status: response.status,
    statusText: response.statusText,
    headers: cleanedHeaders(response, { bodyChanged: true }),
  })
}

async function deferredRewriteResponse(
  response,
  pump,
  initialChunks,
  echoModel,
  { inspectJson = null, waitMs = DEFERRED_WAIT_MS, sniffTimeoutMs = SNIFF_TIMEOUT_MS } = {},
) {
  const collected = initialChunks.slice()
  const deadline = Date.now() + Math.max(0, Number(waitMs) || 0)
  while (true) {
    if (collected.length > 0) {
      const combined = concatBytes(collected)
      const kind = sniffKind(combined)
      if (kind === "sse") return sseStreamResponse(response, combined, pump, echoModel)
      if (kind === "text") return plainStreamResponse(response, combined, pump)
      if (kind === "json") {
        const text = decoder.decode(combined)
        if (parseJsonObjectText(text) !== null) {
          await pump.cancel()
          return finalizeJsonResponse(response, text, echoModel, inspectJson)
        }
      }
    }
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    const result = await pump.read(remaining)
    if (result.timedOut) break
    if (result.done) {
      const text = decoder.decode(concatBytes(collected))
      return finalizeJsonResponse(response, text, echoModel, inspectJson)
    }
    const bytes = toBytes(result.value)
    if (bytes.length > 0) collected.push(bytes)
  }
  const combined = concatBytes(collected)
  const kind = sniffKind(combined)
  if (kind === "sse") return sseStreamResponse(response, combined, pump, echoModel)
  if (kind === "text") return plainStreamResponse(response, combined, pump)
  return deferredStreamResponse(response, pump, collected, echoModel, inspectJson, sniffTimeoutMs)
}

function deferredStreamResponse(response, pump, initialChunks, echoModel, inspectJson, sniffTimeoutMs = SNIFF_TIMEOUT_MS) {
  let stage = "sniff"
  let accumulated = initialChunks.slice()
  let pipelineReader = null

  function openSsePipeline(prefix) {
    const source = prefixedStream(prefix, pump)
    const transformed = echoModel
      ? transformSseStream(source, (payload) => rewriteSsePayload(payload, echoModel), { ensureDone: false })
      : source
    pipelineReader = transformed.getReader()
    stage = "pipeline"
  }

  async function finishJson(controller) {
    const text = decoder.decode(concatBytes(accumulated))
    await pump.cancel()
    if (stage === "closed") return
    let next = echoModel ? rewriteJsonText(text, echoModel) : text
    if (typeof inspectJson === "function") {
      const override = inspectJson(text)
      if (override) next = await override.text().catch(() => next)
    }
    if (stage === "closed") return
    const bytes = encoder.encode(next)
    if (bytes.length > 0) controller.enqueue(bytes)
    controller.close()
    stage = "closed"
  }

  const body = new ReadableStream({
    async pull(controller) {
      while (true) {
        if (stage === "closed") return
        if (stage === "pipeline") {
          const { done, value } = await pipelineReader.read()
          if (stage === "closed") return
          if (done) {
            controller.close()
            stage = "closed"
            return
          }
          const bytes = toBytes(value)
          if (bytes.length > 0) controller.enqueue(bytes)
          return
        }
        if (stage === "json") {
          const current = decoder.decode(concatBytes(accumulated))
          if (parseJsonObjectText(current) !== null) {
            await finishJson(controller)
            return
          }
          let result
          try {
            result = await pump.read(0)
          } catch (error) {
            controller.error(error)
            stage = "closed"
            return
          }
          if (stage === "closed") return
          if (result.done) {
            await finishJson(controller)
            return
          }
          const bytes = toBytes(result.value)
          if (bytes.length > 0) accumulated.push(bytes)
          continue
        }
        if (stage === "pass") {
          if (accumulated.length > 0) {
            const bytes = concatBytes(accumulated)
            accumulated = []
            if (bytes.length > 0) controller.enqueue(bytes)
            return
          }
          let result
          try {
            result = await pump.read(0)
          } catch (error) {
            controller.error(error)
            stage = "closed"
            return
          }
          if (stage === "closed") return
          if (result.done) {
            controller.close()
            stage = "closed"
            return
          }
          const bytes = toBytes(result.value)
          if (bytes.length > 0) controller.enqueue(bytes)
          return
        }
        const combined = concatBytes(accumulated)
        const kind = sniffKind(combined)
        if (kind === "sse") {
          accumulated = []
          openSsePipeline(combined)
          continue
        }
        if (kind === "json") {
          stage = "json"
          continue
        }
        if (kind === "text") {
          stage = "pass"
          continue
        }
        let result
        try {
          // Empty prefix: wait for the first chunk (a delayed JSON/SSE body is
          // still possible). Buffered undecided bytes: give them one sniff
          // window, then pass through as plain text instead of waiting for
          // 64 bytes or stream close.
          result = await pump.read(combined.length > 0 ? sniffTimeoutMs : 0)
        } catch (error) {
          controller.error(error)
          stage = "closed"
          return
        }
        if (stage === "closed") return
        if (result.timedOut) {
          stage = "pass"
          continue
        }
        if (result.done) {
          if (combined.length > 0) controller.enqueue(combined)
          controller.close()
          stage = "closed"
          return
        }
        const bytes = toBytes(result.value)
        if (bytes.length > 0) accumulated.push(bytes)
      }
    },
    cancel(reason) {
      stage = "closed"
      if (pipelineReader) return pipelineReader.cancel(reason).catch(() => {})
      return pump.cancel(reason)
    },
  })
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: cleanedHeaders(response, { bodyChanged: true }),
  })
}

export async function rewriteModelResponse(
  response,
  requestedModel,
  {
    wantsStream = false,
    signal = null,
    sniffTimeoutMs = SNIFF_TIMEOUT_MS,
    deferredWaitMs = DEFERRED_WAIT_MS,
    inspectJson = null,
  } = {},
) {
  if (!response) return response
  const echoModel = echoTarget(requestedModel)
  if (!response.body) {
    return new Response(null, {
      status: response.status,
      statusText: response.statusText,
      headers: cleanedHeaders(response),
    })
  }
  const pump = createReaderPump(response.body.getReader(), signal)
  const sniff = await readSniff(pump, sniffTimeoutMs)

  if (sniff.kind === "sse") return sseStreamResponse(response, sniff.prefix, pump, echoModel)
  if (sniff.kind === "text") return plainStreamResponse(response, sniff.prefix, pump)

  const collected = sniff.prefix.length > 0 ? [sniff.prefix] : []
  if (sniff.kind !== "json") {
    // Empty or whitespace-only prefix: keep the short deferred window so a
    // delayed complete JSON/business error can still reach inspectJson.
    return deferredRewriteResponse(response, pump, collected, echoModel, {
      inspectJson,
      waitMs: deferredWaitMs,
      sniffTimeoutMs,
    })
  }

  const firstText = decoder.decode(concatBytes(collected))
  if (parseJsonObjectText(firstText) !== null) {
    pump.cancel().catch(() => {})
    return finalizeJsonResponse(response, firstText, echoModel, inspectJson)
  }

  while (true) {
    const result = await pump.read(sniffTimeoutMs)
    if (result.timedOut) {
      return deferredRewriteResponse(response, pump, collected, echoModel, {
        inspectJson,
        waitMs: deferredWaitMs,
        sniffTimeoutMs,
      })
    }
    if (result.done) break
    const bytes = toBytes(result.value)
    if (bytes.length === 0) continue
    collected.push(bytes)
    if (endsWithJsonClose(bytes)) {
      const text = decoder.decode(concatBytes(collected))
      if (parseJsonObjectText(text) !== null) {
        pump.cancel().catch(() => {})
        return finalizeJsonResponse(response, text, echoModel, inspectJson)
      }
    }
  }
  const text = decoder.decode(concatBytes(collected))
  return finalizeJsonResponse(response, text, echoModel, inspectJson)
}

export const _internal = {
  SNIFF_TIMEOUT_MS,
  DEFERRED_WAIT_MS,
  parseJsonObjectText,
  endsWithJsonClose,
}
