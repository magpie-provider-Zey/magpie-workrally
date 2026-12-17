import { CAPABILITIES, PATHS } from "./config.mjs"
import { SERVER } from "./manifest.mjs"
import { RallyError, failureFromResponse, request, trpc } from "./http.mjs"
import { CHAT_PUBLIC_MODELS, TASK_NAME_OVERRIDES, modelNameOfPublic, registerModel, slugifyModelName } from "./model-ids.mjs"

const OPENAI_COMPATIBLE = "@ai-sdk/openai-compatible"
const UNNAMED_TAG = "未命名"
const UNMEASURED_LIMIT_TAG = "限额未实测"
const CREDIT_RATE_DIVISOR = 66.66
const MIN_CREDIT_RATE = 0.01
const CONSERVATIVE_LIMIT = Object.freeze({ context: 32000, output: 4096 })
const CONTEXT_MILLION = 1_000_000
const MAX_TAG_LENGTH = 16
const TAG_SEPARATOR = " · "
const COMPACT_TAG_SEPARATOR = "·"
const REASONING_EFFORTS = Object.freeze(["minimal", "low", "medium", "high", "xhigh", "max"])
const TASK_MODEL_SERVICE = "TaskTrafficOrchestrator"
const TASK_MODEL_METHOD = "GetTaskModelList"
const CHAT_PSEUDO_IDS = new Set(["auto"])
const UNAVAILABLE_STATUSES = new Set(["disabled", "unavailable", "offline", "hidden", "deprecated"])

const EMBEDDING_MODELS = Object.freeze([
  Object.freeze({ id: "text-embedding-ada-002", context: 8191 }),
  Object.freeze({ id: "bge-large-zh", context: 512 }),
  Object.freeze({ id: "text-embedding-3-small", context: 8191 }),
])

export const DEFAULT_EMBEDDING_MODEL = "text-embedding-ada-002"

const MEASURED_VISION = Object.freeze({
  "hy4-flash": true,
  hy4: true,
  "deepseek-v4.1-flash-official": true,
  "doubao-seed-2-0-lite-260428": true,
  "glm-5.3-flash-external": true,
  "glm-5.3-external": false,
  "minimax-m3-external": false,
  "MiniMax-M4": true,
})

function positiveInteger(value) {
  const number = Number(value)
  return Number.isInteger(number) && number > 0 ? number : 0
}

function toBooleanFlag(value) {
  if (value === true || value === 1) return true
  if (typeof value === "string") {
    const text = value.trim().toLowerCase()
    return text === "true" || text === "1"
  }
  return false
}

function flagIsFalse(value) {
  if (value === false || value === 0) return true
  if (typeof value === "string") {
    const text = value.trim().toLowerCase()
    return text === "false" || text === "0"
  }
  return false
}

function flagIsTrue(value) {
  return toBooleanFlag(value)
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key)
}

function rowUnavailable(row) {
  if (!row || typeof row !== "object") return false
  for (const key of ["is_enable", "is_enabled", "enabled", "enable", "is_available", "available", "is_visible", "visible"]) {
    if (hasOwn(row, key) && flagIsFalse(row[key])) return true
  }
  for (const key of ["disabled", "is_disabled", "is_disable", "hidden", "is_hidden"]) {
    if (hasOwn(row, key) && flagIsTrue(row[key])) return true
  }
  const status = typeof row.status === "string" ? row.status.trim().toLowerCase() : ""
  return status !== "" && UNAVAILABLE_STATUSES.has(status)
}

const BARE_TOKEN_ID = /^[0-9a-z]+$/
const DIGIT_ONLY_ID = /^\d+$/
const READABLE_ID_MARKER = /[-_.\sA-Z\u3400-\u9fff\uf900-\ufaff]/
const BARE_TOKEN_MIN_LENGTH = 6

export function isOpaqueId(value) {
  const text = String(value ?? "").trim()
  if (!text || READABLE_ID_MARKER.test(text)) return false
  if (!BARE_TOKEN_ID.test(text)) return false
  return DIGIT_ONLY_ID.test(text) || text.length >= BARE_TOKEN_MIN_LENGTH
}

function shortHash(text) {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(36).padStart(6, "0").slice(-6)
}

function unnamedIdentityOf(rawId) {
  const token = shortHash(String(rawId ?? "").trim())
  return { id: `unnamed-model-${token}`, name: `Unnamed Model ${token}` }
}

function modelNameOf(row, id) {
  const description = [row?.描述, row?.describe, row?.description]
    .find((value) => typeof value === "string" && value.trim())
  const candidates = [
    row?.web_show_name,
    row?.name,
    row?.en_name,
    typeof description === "string" ? description.trim() : "",
    row?.version_name,
  ]
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue
    const value = candidate.trim()
    if (!value) continue
    if (value === id && isOpaqueId(id)) continue
    return { name: value }
  }
  if (isOpaqueId(id)) {
    const fallback = unnamedIdentityOf(id)
    return { name: fallback.name, tag: UNNAMED_TAG, publicId: fallback.id }
  }
  return { name: id }
}

function priceMarkOf(row) {
  const inputPrice = row?.inputPricePerM
  if (inputPrice === null || inputPrice === undefined || inputPrice === "") return {}
  const price = Number(inputPrice)
  if (!Number.isFinite(price) || price < 0) return {}
  if (price === 0) return { free: true }
  return { rate: Number(Math.max(price / CREDIT_RATE_DIVISOR, MIN_CREDIT_RATE).toFixed(2)) }
}

function reasoningEffortsOf(row) {
  if (!toBooleanFlag(row?.supportsReasoning)) return []
  const options = row?.reasoning_effort?.options
  if (!Array.isArray(options)) return []
  const efforts = []
  for (const option of options) {
    const effort = typeof option === "string" ? option.trim().toLowerCase() : ""
    if (!REASONING_EFFORTS.includes(effort) || efforts.includes(effort)) continue
    efforts.push(effort)
  }
  return efforts
}

function contextTagOf(context) {
  const value = Number(context)
  if (!Number.isFinite(value) || value <= 0) return ""
  // Host formula: Math.round(context / 1000) + "K"; 999999 rounds to 1000K.
  return `${Math.round(value / 1000)}K`
}

function wellFormedText(value) {
  const text = String(value ?? "")
  return typeof text.toWellFormed === "function" ? text.toWellFormed() : text
}

function codePointLength(text) {
  return Array.from(text).length
}

function composeTag(parts) {
  const unique = []
  for (const part of parts) {
    const value = typeof part === "string" ? wellFormedText(part).trim() : ""
    if (!value || unique.includes(value)) continue
    unique.push(value)
  }
  if (unique.length === 0) return ""
  const spaced = unique.join(TAG_SEPARATOR)
  if (codePointLength(spaced) <= MAX_TAG_LENGTH) return spaced
  const compact = unique.join(COMPACT_TAG_SEPARATOR)
  if (codePointLength(compact) <= MAX_TAG_LENGTH) return compact
  // Truncate by code point: Array.from keeps surrogate pairs whole.
  const separator = Array.from(COMPACT_TAG_SEPARATOR)
  let result = []
  for (const part of unique) {
    const points = Array.from(part)
    if (result.length === 0) {
      result = points.slice(0, MAX_TAG_LENGTH)
      continue
    }
    const remaining = MAX_TAG_LENGTH - result.length - separator.length
    if (remaining <= 0) break
    result = result.concat(separator, points.slice(0, remaining))
  }
  return result.join("")
}

function normalizedContextLimit(listedContext) {
  if (!listedContext) return CONSERVATIVE_LIMIT.context
  return listedContext >= CONTEXT_MILLION ? CONTEXT_MILLION : listedContext
}

function chatModelEntry(row) {
  const rawId = String(row?.id ?? "").trim()
  if (!rawId) return null
  const listedContext = positiveInteger(row?.contextLength)
  const listedOutput = positiveInteger(row?.maxOutputTokens)
  const vision = MEASURED_VISION[rawId] ?? toBooleanFlag(row?.supportsImages)
  const { name: rawName, tag: initialNameTag } = modelNameOf(row, rawId)
  const mapped = CHAT_PUBLIC_MODELS[rawId]
  let name = mapped?.name ?? rawName
  let nameTag = initialNameTag
  let desiredId = mapped?.id
  if (!desiredId) {
    if (isOpaqueId(rawId)) {
      let slug = slugifyModelName(name)
      if (!slug) {
        const fallback = unnamedIdentityOf(rawId)
        name = fallback.name
        slug = fallback.id
        nameTag = UNNAMED_TAG
      }
      desiredId = slug
    } else {
      desiredId = rawId
    }
  }
  const id = registerModel(rawId, desiredId, name) || desiredId
  name = modelNameOfPublic(id) || name
  const priceMark = priceMarkOf(row)
  const efforts = reasoningEffortsOf(row)
  const toolcall = toBooleanFlag(row?.supportsTools)
  const contextTag = listedContext > 0 && listedContext < CONTEXT_MILLION ? contextTagOf(listedContext) : ""
  const unmeasuredTag = !listedContext || !listedOutput ? UNMEASURED_LIMIT_TAG : ""
  const tag = composeTag([contextTag, nameTag, unmeasuredTag])
  const entry = {
    id,
    apiId: rawId,
    name,
    api: { id: rawId, url: PATHS.chatCompletions, npm: OPENAI_COMPATIBLE },
    limit: {
      context: normalizedContextLimit(listedContext),
      output: listedOutput || CONSERVATIVE_LIMIT.output,
    },
    reasoning: efforts.length > 0,
    tool_call: toolcall,
    toolcall,
    modalities: { input: ["text", ...(vision ? ["image"] : [])], output: ["text"] },
    capabilities: {
      reasoning: efforts.length > 0,
      toolcall,
      input: { text: true, image: vision, audio: false, video: false, pdf: false },
      output: { text: true, image: false, audio: false, video: false, pdf: false },
    },
    ...priceMark,
  }
  if (efforts.length > 0) entry.variants = Object.fromEntries(efforts.map((effort) => [effort, {}]))
  if (tag) entry.tag = tag
  return entry
}

function capabilityNumbersOf(row) {
  if (!Array.isArray(row?.capabilities)) return []
  return row.capabilities.map(Number).filter((value) => Number.isFinite(value))
}

function hasCapability(capabilities, group) {
  return capabilities.some((value) => group.includes(value))
}

function embeddingModelEntry(model) {
  const id = registerModel(model.id, model.id, model.id) || model.id
  const name = modelNameOfPublic(id) || model.id
  const listedContext = positiveInteger(model.context)
  const contextTag = listedContext > 0 && listedContext < CONTEXT_MILLION ? contextTagOf(listedContext) : ""
  const tag = composeTag([contextTag])
  const entry = {
    id,
    apiId: model.id,
    name,
    api: { id: model.id, url: PATHS.embeddingsHost, npm: OPENAI_COMPATIBLE },
    limit: { context: normalizedContextLimit(listedContext), output: 1 },
    reasoning: false,
    tool_call: false,
    toolcall: false,
    modalities: { input: ["text"], output: [] },
    capabilities: {
      reasoning: false,
      toolcall: false,
      input: { text: true, image: false, audio: false, video: false, pdf: false },
      output: { text: false, image: false, audio: false, video: false, pdf: false, embedding: true },
    },
  }
  if (tag) entry.tag = tag
  return entry
}

function embeddingModels() {
  return EMBEDDING_MODELS.map(embeddingModelEntry)
}

function audioModelEntry(id, name, apiId = id) {
  const publicId = registerModel(apiId, id, name) || id
  const resolvedName = modelNameOfPublic(publicId) || name
  return {
    id: publicId,
    apiId,
    name: resolvedName,
    api: { id: apiId, url: PATHS.audioSpeech, npm: OPENAI_COMPATIBLE },
    reasoning: false,
    tool_call: false,
    toolcall: false,
    capabilities: {
      reasoning: false,
      toolcall: false,
      input: { text: true, image: false, audio: false, video: false, pdf: false },
      output: { text: false, image: false, audio: true, video: false, pdf: false },
    },
    modalities: { input: ["text"], output: ["audio"] },
  }
}

export function taskModelEntry(row) {
  const rawId = String(row?.id ?? "").trim()
  if (!rawId) return null
  const capabilities = capabilityNumbersOf(row)
  const isImage = hasCapability(capabilities, CAPABILITIES.image)
  const isVideo = hasCapability(capabilities, CAPABILITIES.video)
  const isSpeech = hasCapability(capabilities, CAPABILITIES.speech)
  if (!isImage && !isVideo && !isSpeech) return null
  const { name: rawName, tag } = modelNameOf(row, rawId)
  let name = TASK_NAME_OVERRIDES[rawId] ?? rawName
  let slug = slugifyModelName(name)
  if (!slug) {
    const fallback = unnamedIdentityOf(rawId)
    name = fallback.name
    slug = fallback.id
  }
  const desiredId = slug || rawId
  const id = registerModel(rawId, desiredId, name) || desiredId
  name = modelNameOfPublic(id) || name
  const input = { text: true, image: false, audio: false, video: false, pdf: false }
  const entry = isImage
    ? {
        id,
        apiId: rawId,
        name,
        api: { id: rawId, url: PATHS.imageGenerations, npm: OPENAI_COMPATIBLE },
        reasoning: false,
        tool_call: false,
        toolcall: false,
        capabilities: {
          reasoning: false,
          toolcall: false,
          input,
          output: { text: false, image: true, audio: false, video: false, pdf: false },
        },
        modalities: { input: ["text"], output: ["image"] },
      }
    : isVideo
      ? {
          id,
          apiId: rawId,
          name,
          api: { id: rawId, url: PATHS.videos, npm: OPENAI_COMPATIBLE },
          reasoning: false,
          tool_call: false,
          toolcall: false,
          capabilities: {
            reasoning: false,
            toolcall: false,
            input,
            output: { text: false, image: false, audio: false, video: true, pdf: false },
          },
          modalities: { input: ["text"], output: ["video"] },
        }
      : audioModelEntry(id, name, rawId)
  if (tag) entry.tag = tag
  if (toBooleanFlag(row?.tags?.is_free)) entry.free = true
  return entry
}

function parseJson(text) {
  try {
    return JSON.parse(String(text ?? ""))
  } catch {
    return null
  }
}

async function fetchChatModels({ auth, signal }) {
  const response = await request({ auth, path: PATHS.chatModels, method: "GET", baseURL: SERVER, signal })
  const text = await response.text().catch(() => "")
  const payload = parseJson(text)
  if (!response.ok) throw failureFromResponse(response, payload, text)
  const code = Number(payload?.code ?? 0)
  if (Number.isFinite(code) && code !== 0) throw failureFromResponse(response, payload, text)
  const rows = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : []
  const entries = rows.filter(listableChatRow).map(chatModelEntry).filter(Boolean)
  if (entries.length === 0) throw new RallyError("模型目录为空", { status: 502, code: "empty_catalog" })
  return entries
}

// Explicitly disabled/unavailable rows and the `auto` pseudo-model are hard
// exclusions. The upstream catalog is already account-scoped, and these rows
// carry no plan/account gate in this provider, so an empty filtered list must
// stay empty instead of falling back to disabled or pseudo entries.
function listableChatRow(row) {
  const rawId = String(row?.id ?? "").trim()
  if (!rawId) return false
  if (CHAT_PSEUDO_IDS.has(rawId.toLowerCase())) return false
  return !rowUnavailable(row)
}

function listableTaskRow(row) {
  return !rowUnavailable(row)
}

function taskModelRows(payload) {
  const response = payload?.response && typeof payload.response === "object" ? payload.response : payload
  return Array.isArray(response?.models) ? response.models : []
}

async function fetchTaskModels({ auth, signal }) {
  const payload = await trpc({
    auth,
    service: TASK_MODEL_SERVICE,
    method: TASK_MODEL_METHOD,
    body: { model_capabilities: CAPABILITIES.taskCatalog },
    signal,
  })
  const rows = taskModelRows(payload)
  const entries = rows.filter(listableTaskRow).map(taskModelEntry).filter(Boolean)
  if (entries.length === 0) throw new RallyError("任务模型目录为空", { status: 502, code: "empty_catalog" })
  return entries
}

function modelsById(models) {
  return Object.fromEntries(models.map((model) => [model.id, model]))
}

export async function listModels({ auth, signal }) {
  const [chatResult, taskResult] = await Promise.allSettled([
    fetchChatModels({ auth, signal }),
    fetchTaskModels({ auth, signal }),
  ])
  if (chatResult.status === "rejected") throw chatResult.reason
  const embeddings = embeddingModels()
  if (taskResult.status === "fulfilled") {
    return modelsById([...chatResult.value, ...taskResult.value, ...embeddings])
  }
  if (signal?.aborted) throw taskResult.reason
  const models = modelsById([...chatResult.value, ...embeddings])
  models[Symbol.for("magpie.fellBack")] = true
  models[Symbol.for("magpie.fellBackWhy")] = "任务模型目录获取失败，仅显示聊天与嵌入模型"
  return models
}

export const _internal = {
  chatModelEntry,
  taskModelEntry,
  audioModelEntry,
  embeddingModelEntry,
  embeddingModels,
  isOpaqueId,
  modelNameOf,
  modelsById,
  reasoningEffortsOf,
  composeTag,
  contextTagOf,
  normalizedContextLimit,
  rowUnavailable,
  listableChatRow,
  listableTaskRow,
  unnamedIdentityOf,
  chatModelsPath: PATHS.chatModels,
  taskModelCapabilities: CAPABILITIES.taskCatalog,
  speechCapabilities: CAPABILITIES.speech,
  reasoningEfforts: [...REASONING_EFFORTS],
  conservativeLimit: CONSERVATIVE_LIMIT,
  unnamedTag: UNNAMED_TAG,
  unmeasuredLimitTag: UNMEASURED_LIMIT_TAG,
  creditRateDivisor: CREDIT_RATE_DIVISOR,
  minCreditRate: MIN_CREDIT_RATE,
  contextMillion: CONTEXT_MILLION,
  maxTagLength: MAX_TAG_LENGTH,
  measuredVision: MEASURED_VISION,
}
