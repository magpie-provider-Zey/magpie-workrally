import { CAPABILITIES, PATHS } from "./config.mjs"
import { SERVER } from "./manifest.mjs"
import { RallyError, failureFromResponse, request, trpc } from "./http.mjs"
import { CHAT_PUBLIC_MODELS, TASK_NAME_OVERRIDES, registerModel, slugifyModelName } from "./model-ids.mjs"

const OPENAI_COMPATIBLE = "@ai-sdk/openai-compatible"
const UNNAMED_TAG = "未命名"
const UNMEASURED_LIMIT_TAG = "限额未实测"
const CREDIT_RATE_DIVISOR = 66.66
const MIN_CREDIT_RATE = 0.01
const CONSERVATIVE_LIMIT = Object.freeze({ context: 32000, output: 4096 })
const REASONING_EFFORTS = Object.freeze(["minimal", "low", "medium", "high", "xhigh", "max"])
const TASK_MODEL_SERVICE = "TaskTrafficOrchestrator"
const TASK_MODEL_METHOD = "GetTaskModelList"

const EMBEDDING_MODELS = Object.freeze([
  Object.freeze({ id: "text-embedding-ada-002", context: 8191 }),
  Object.freeze({ id: "bge-large-zh", context: 512 }),
  Object.freeze({ id: "text-embedding-3-small", context: 8191 }),
])

export const DEFAULT_EMBEDDING_MODEL = "text-embedding-ada-002"

const MEASURED_OUTPUT_TOKENS = Object.freeze({
  "hy4-flash": 19499,
  hy4: 64000,
  "deepseek-v4.1-flash-official": 128000,
  "doubao-seed-2-0-lite-260428": 33115,
  "glm-5.3-flash-external": 107888,
  "glm-5.3-external": 32000,
  "minimax-m3-external": 128000,
  "MiniMax-M4": 60000,
})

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
  return value === true || value === 1 || value === "true" || value === "1"
}

const BARE_TOKEN_ID = /^[0-9a-z]+$/
const DIGIT_ONLY_ID = /^\d+$/
const READABLE_ID_MARKER = /[-_.\sA-Z\u3400-\u9fff\uf900-\ufaff]/
const BARE_TOKEN_MIN_LENGTH = 6

function isOpaqueId(value) {
  const text = String(value ?? "").trim()
  if (!text || READABLE_ID_MARKER.test(text)) return false
  if (!BARE_TOKEN_ID.test(text)) return false
  return DIGIT_ONLY_ID.test(text) || text.length >= BARE_TOKEN_MIN_LENGTH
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
  return isOpaqueId(id) ? { name: id, tag: UNNAMED_TAG } : { name: id }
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

function chatModelEntry(row) {
  const rawId = String(row?.id ?? "").trim()
  if (!rawId) return null
  const listedContext = positiveInteger(row?.contextLength)
  const listedOutput = MEASURED_OUTPUT_TOKENS[rawId] ?? positiveInteger(row?.maxOutputTokens)
  const vision = MEASURED_VISION[rawId] ?? toBooleanFlag(row?.supportsImages)
  const { name: rawName, tag } = modelNameOf(row, rawId)
  const mapped = CHAT_PUBLIC_MODELS[rawId]
  const id = mapped?.id ?? rawId
  const name = mapped?.name ?? rawName
  registerModel(rawId, id, name)
  const priceMark = priceMarkOf(row)
  const efforts = reasoningEffortsOf(row)
  const toolcall = toBooleanFlag(row?.supportsTools)
  const entry = {
    id,
    apiId: rawId,
    name,
    api: { id: rawId, url: PATHS.chatCompletions, npm: OPENAI_COMPATIBLE },
    limit: {
      context: listedContext || CONSERVATIVE_LIMIT.context,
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
  if (tag) {
    entry.tag = tag
  } else if (!priceMark.free) {
    const unmeasuredLimit = !listedContext || !listedOutput
    if (unmeasuredLimit) entry.tag = UNMEASURED_LIMIT_TAG
  }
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
  registerModel(model.id, model.id, model.id)
  return {
    id: model.id,
    apiId: model.id,
    name: model.id,
    api: { id: model.id, url: PATHS.embeddingsHost, npm: OPENAI_COMPATIBLE },
    limit: { context: model.context, output: 1 },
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
}

function embeddingModels() {
  return EMBEDDING_MODELS.map(embeddingModelEntry)
}

function audioModelEntry(id, name, apiId = id) {
  registerModel(apiId, id, name)
  return {
    id,
    apiId,
    name,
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

function taskModelEntry(row) {
  const rawId = String(row?.id ?? "").trim()
  if (!rawId) return null
  const capabilities = capabilityNumbersOf(row)
  const isImage = hasCapability(capabilities, CAPABILITIES.image)
  const isVideo = hasCapability(capabilities, CAPABILITIES.video)
  const isSpeech = hasCapability(capabilities, CAPABILITIES.speech)
  if (!isImage && !isVideo && !isSpeech) return null
  const { name: rawName, tag } = modelNameOf(row, rawId)
  const name = TASK_NAME_OVERRIDES[rawId] ?? rawName
  const slug = slugifyModelName(name)
  const id = slug || rawId
  registerModel(rawId, id, name)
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
  const entries = rows.map(chatModelEntry).filter(Boolean)
  if (entries.length === 0) throw new RallyError("模型目录为空", { status: 502, code: "empty_catalog" })
  return entries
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
  const entries = taskModelRows(payload).map(taskModelEntry).filter(Boolean)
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
  chatModelsPath: PATHS.chatModels,
  taskModelCapabilities: CAPABILITIES.taskCatalog,
  speechCapabilities: CAPABILITIES.speech,
  reasoningEfforts: [...REASONING_EFFORTS],
  conservativeLimit: CONSERVATIVE_LIMIT,
  unnamedTag: UNNAMED_TAG,
  unmeasuredLimitTag: UNMEASURED_LIMIT_TAG,
  creditRateDivisor: CREDIT_RATE_DIVISOR,
  minCreditRate: MIN_CREDIT_RATE,
  measuredOutputTokens: MEASURED_OUTPUT_TOKENS,
  measuredVision: MEASURED_VISION,
}
