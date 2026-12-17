import { PATHS } from "./config.mjs"
import { RallyError, businessFailureOf, errorResponse, failureFromResponse, parseObject, request } from "./http.mjs"
import { DEFAULT_EMBEDDING_MODEL } from "./models.mjs"
import { apiModelIdOf, equivalentEchoModelSet, publicModelIdOf } from "./model-ids.mjs"

const LIST_OBJECT = "list"
const EMBEDDING_OBJECT = "embedding"

function invalidRequest(message) {
  return new RallyError(message, { status: 400, code: "invalid_request" })
}

function embeddingInputOf(input) {
  if (typeof input === "string" && input.trim()) return input
  const validArray = Array.isArray(input) && input.length > 0 && input.every((value) => typeof value === "string" && value.trim())
  if (validArray) return input
  throw invalidRequest("embeddings 需要 input 字符串或非空字符串数组")
}

function embeddingVectorOf(row, position) {
  const vector = row?.embedding
  if (!Array.isArray(vector) || vector.length === 0) {
    throw new RallyError(`embeddings 上游返回的第 ${position} 条没有向量`, { status: 502, code: "invalid_embedding" })
  }
  if (!vector.every((value) => Number.isFinite(Number(value)))) {
    throw new RallyError(`embeddings 上游返回的第 ${position} 条向量含非数字`, { status: 502, code: "invalid_embedding" })
  }
  return vector.map(Number)
}

function embeddingDataOf(payload) {
  const rows = Array.isArray(payload?.data) ? payload.data : []
  if (rows.length === 0) throw new RallyError("embeddings 上游返回空数据", { status: 502, code: "empty_embeddings" })
  return rows.map((row, position) => ({
    object: EMBEDDING_OBJECT,
    index: Number.isInteger(row?.index) ? row.index : position,
    embedding: embeddingVectorOf(row, position),
  }))
}

function embeddingUsageOf(payload) {
  const prompt = Number(payload?.usage?.prompt_tokens)
  const total = Number(payload?.usage?.total_tokens)
  if (!Number.isFinite(prompt) && !Number.isFinite(total)) return null
  const promptTokens = Number.isFinite(prompt) ? prompt : total
  const totalTokens = Number.isFinite(total) ? total : prompt
  return { prompt_tokens: promptTokens, total_tokens: totalTokens }
}

function embeddingModelOf(payload, requested) {
  const publicRequested = publicModelIdOf(requested)
  const upstream = typeof payload?.model === "string" ? payload.model.trim() : ""
  if (!upstream || upstream === "default") return publicRequested
  if (equivalentEchoModelSet(publicRequested).has(upstream.toLowerCase())) return publicRequested
  return upstream
}

export async function embeddings({ auth, body, signal }) {
  let input
  let requestedModel
  let model
  try {
    requestedModel = String(body?.model ?? "").trim() || DEFAULT_EMBEDDING_MODEL
    model = apiModelIdOf(requestedModel)
    input = embeddingInputOf(body?.input)
  } catch (error) {
    return errorResponse(error)
  }
  let response
  try {
    response = await request({ auth, path: PATHS.embeddingsUpstream, method: "POST", body: { model, input }, signal })
  } catch (error) {
    if (signal?.aborted) throw error
    return errorResponse(error)
  }
  const text = await response.text().catch(() => "")
  const payload = parseObject(text)
  if (!response.ok) return errorResponse(failureFromResponse(response, payload, text))
  const failure = businessFailureOf(response, payload, text)
  if (failure) return errorResponse(failure)
  try {
    const result = { object: LIST_OBJECT, data: embeddingDataOf(payload), model: embeddingModelOf(payload, requestedModel) }
    const usage = embeddingUsageOf(payload)
    if (usage) result.usage = usage
    return Response.json(result)
  } catch (error) {
    return errorResponse(error)
  }
}

function rerankRowsOf(payload) {
  if (Array.isArray(payload?.results)) return payload.results
  if (Array.isArray(payload?.data)) return payload.data
  if (Array.isArray(payload?.data?.results)) return payload.data.results
  return []
}

function rerankResultOf(row, position) {
  const index = Number.isInteger(row?.index) ? row.index : position
  const score = Number(row?.relevance_score ?? row?.score)
  if (!Number.isFinite(score)) {
    throw new RallyError(`rerank 上游返回的第 ${position} 条没有 relevance_score`, { status: 502, code: "invalid_rerank" })
  }
  return { index, relevance_score: score }
}

export async function rerank({ auth, body, signal }) {
  let query
  let documents
  try {
    query = String(body?.query ?? "").trim()
    if (!query) throw invalidRequest("rerank 需要非空 query")
    const candidates = Array.isArray(body?.documents) ? body.documents : []
    documents = candidates.filter((value) => typeof value === "string" && value.trim())
    if (documents.length === 0 || documents.length !== candidates.length) {
      throw invalidRequest("rerank 需要非空 documents 字符串数组")
    }
  } catch (error) {
    return errorResponse(error)
  }
  let response
  try {
    response = await request({ auth, path: PATHS.rerankUpstream, method: "POST", body: { query, documents }, signal })
  } catch (error) {
    if (signal?.aborted) throw error
    return errorResponse(error)
  }
  const text = await response.text().catch(() => "")
  const payload = parseObject(text)
  if (!response.ok) return errorResponse(failureFromResponse(response, payload, text))
  const failure = businessFailureOf(response, payload, text)
  if (failure) return errorResponse(failure)
  try {
    const rows = rerankRowsOf(payload)
    if (rows.length === 0) throw new RallyError("rerank 上游返回空结果", { status: 502, code: "empty_rerank" })
    return Response.json({ results: rows.map(rerankResultOf) })
  } catch (error) {
    return errorResponse(error)
  }
}

export const _internal = {
  embeddingInputOf,
  embeddingDataOf,
  embeddingUsageOf,
  embeddingModelOf,
  rerankRowsOf,
  rerankResultOf,
}
