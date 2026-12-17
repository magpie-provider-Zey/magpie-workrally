import { CAPABILITIES, PATHS } from "./config.mjs"
import { RallyError, businessFailureOf, errorResponse, failureFromResponse, parseObjectOrNull, request, trpc } from "./http.mjs"
import { SERVER, provider } from "./manifest.mjs"
import { apiModelIdOf, publicModelIdOf } from "./model-ids.mjs"
import { taskModelEntry } from "./models.mjs"

const POLL_FIRST_DELAY_MS = 2_000
const POLL_BACKOFF_FACTOR = 2
const POLL_MAX_DELAY_MS = 10_000

const TASK_MODEL_APP_ID = String(provider.appId ?? provider.id)
const TASK_SERVICE = "TaskGateway"
const MODEL_CATALOG_SERVICE = "TaskTrafficOrchestrator"
const PRICING_SERVICE = "Billing"
const ASSET_SERVICE = "TvShortSeries"

const TEXT_TO_IMAGE_MODE = 301
const IMAGE_TO_VIDEO_MODE = 302
const FRAMES_TO_VIDEO_MODE = 303
const REFERENCE_TO_VIDEO_MODE = 304
const TEXT_TO_IMAGE_TEMPLATE = "text_to_image"
const IMAGE_TO_VIDEO_TEMPLATE = "image_to_video"
const REFERENCE_TO_VIDEO_TEMPLATE = "reference_to_video"
const TEXT_TO_AUDIO_TEMPLATE = "text_to_audio"

const AUDIO_CAPABILITIES = CAPABILITIES.audioCatalog
const SPEECH_CAPABILITIES = CAPABILITIES.speech
const AUDIO_CONFIG_FIELD_MAP = {
  audio_format: "format",
  audio_sample_rate: "sample_rate",
  audio_speech_rate: "speech_rate",
  audio_pitch_rate: "pitch_rate",
  audio_loudness_rate: "loudness_rate",
}
const NUMERIC_AUDIO_CONFIG_KEYS = new Set(["sample_rate", "speech_rate", "pitch_rate", "loudness_rate"])
const SPEECH_FORMAT_ALIASES = { opus: "ogg_opus" }
const SPEECH_CONTENT_TYPES = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  opus: "audio/ogg",
  aac: "audio/aac",
  flac: "audio/flac",
  pcm: "audio/pcm",
}
const DEFAULT_SPEECH_FORMAT = "mp3"
const DEFAULT_SPEECH_CONTENT_TYPE = "audio/mpeg"

const DEFAULT_RESOLUTION = 4
const DEFAULT_IMAGE_DIMENSIONS = { width: 1024, height: 1024 }
const DEFAULT_VIDEO_DIMENSIONS = { width: 1280, height: 720 }
const DEFAULT_VIDEO_DURATION = 5
const MAX_IMAGE_COUNT = 10
const SUBMIT_SOURCE = "desktop-toolbox-canvas"
const SUBMIT_SOURCE_FALLBACK = "desktop"

const FINISHED_STATES = new Set(["state_finished", "success", "succeeded", "finished"])
const FAILED_STATES = new Set(["state_failed", "failed", "failure", "cancelled", "canceled"])
const QUEUED_STATES = new Set(["state_pre_process", "state_in_queue"])
const TASK_NOT_FOUND_CODE = "200006"
const RESOLUTION_BY_TIER = { "1K": 4, "1.5K": 5, "2K": 5, "3K": 6, "4K": 6 }

const videoTaskRegistry = new Map()
const VIDEO_TASK_REGISTRY_LIMIT = 500

function jsonObjectOf(text) {
  if (typeof text !== "string" || !text.trim()) return null
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === "object" ? parsed : null
  } catch {
    return null
  }
}

function objectOf(value) {
  if (typeof value === "string") return jsonObjectOf(value)
  return value && typeof value === "object" ? value : null
}

function messageOf(error) {
  if (typeof error === "string") return error.trim()
  if (error && typeof error.message === "string") return error.message.trim()
  return ""
}

function failureOf(message, status, code) {
  return new RallyError(message, { status, code })
}

function upstreamErrorResponse(error) {
  const message = messageOf(error)
  const code = error?.code != null ? String(error.code) : ""
  if (error instanceof RallyError) return errorResponse(error)
  return errorResponse(failureOf(message || code || String(error?.name ?? ""), 502, code || "upstream_error"))
}

function isTaskMissing(error) {
  return error?.code != null && String(error.code) === TASK_NOT_FOUND_CODE
}

function videoNotFoundResponse() {
  return jsonBodyResponse(404, { code: "not_found", message: "video not found", type: "not_found_error" })
}

function videoNotReadyResponse() {
  return jsonBodyResponse(409, { code: "not_ready", message: "the video isn't ready", type: "invalid_request_error" })
}

function jsonBodyResponse(status, error) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  })
}

function taskStateKind(task) {
  const state = String(task?.business_state ?? "")
  if (FINISHED_STATES.has(state)) return "finished"
  if (FAILED_STATES.has(state)) return "failed"
  if (QUEUED_STATES.has(state)) return "queued"
  return "running"
}

function hasErrorCode(task) {
  const code = task?.error_code
  if (code == null) return false
  const text = String(code).trim()
  return text !== "" && text !== "0"
}

function taskClassification(task) {
  return hasErrorCode(task) ? "failed" : taskStateKind(task)
}

function taskErrorMessage(task) {
  for (const candidate of [task?.error_message, task?.error_code, task?.business_state]) {
    if (candidate === undefined || candidate === null) continue
    const text = String(candidate).trim()
    if (text) return text
  }
  return ""
}

function progressPercent(task) {
  const raw = Number(task?.run_info?.progress)
  if (!Number.isFinite(raw)) return 0
  return Math.min(100, Math.max(0, Math.round(raw * 100)))
}

function httpUrlOf(value) {
  return /^https?:\/\//i.test(String(value ?? "")) ? String(value) : ""
}

function taskOutputOf(task) {
  const raw = typeof task?.task_output === "string" ? jsonObjectOf(task.task_output) : task?.task_output
  const output = raw && typeof raw === "object" ? raw : {}
  const artifacts = (Array.isArray(output.artifacts) ? output.artifacts : [])
    .map((entry) => {
      if (typeof entry === "string") return entry.trim()
      if (entry && typeof entry === "object") return String(entry.asset_id ?? entry.id ?? "").trim()
      return ""
    })
    .filter(Boolean)
  const outputs = (Array.isArray(output.outputs) ? output.outputs : [])
    .map((entry) => {
      if (typeof entry === "string") return entry.trim()
      if (entry && typeof entry === "object") return String(entry.url ?? entry.download_url ?? "").trim()
      return ""
    })
    .filter(Boolean)
  return { artifacts, outputs }
}

function waitBeforeNextPoll(milliseconds, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const finish = () => {
      clearTimeout(timer)
      signal?.removeEventListener?.("abort", finish)
      resolve()
    }
    const timer = setTimeout(finish, milliseconds)
    signal?.addEventListener?.("abort", finish, { once: true })
  })
}

function taskObjectOf(value) {
  const payload = objectOf(value)
  if (!payload) return null
  if (payload.task && typeof payload.task === "object") return payload.task
  return payload
}

function taskSnapshotOf(task) {
  if (!task) return null
  const hasState = typeof task.business_state === "string" && task.business_state.trim()
  return hasState || task.error_code != null || task.task_output != null ? task : null
}

async function readTask({ auth, id, signal }) {
  const data = await trpc({ auth, service: TASK_SERVICE, method: "GetTask", body: { task_id: id }, signal })
  return taskObjectOf(data)
}

async function loadTaskModels({ auth, capabilities, signal }) {
  try {
    const body =
      capabilities.length === 1
        ? { model_capability: capabilities[0], app_id: TASK_MODEL_APP_ID }
        : { model_capabilities: capabilities, app_id: TASK_MODEL_APP_ID }
    const payload = objectOf(
      await trpc({ auth, service: MODEL_CATALOG_SERVICE, method: "GetTaskModelList", body, signal }),
    )
    return Array.isArray(payload?.models) ? payload.models : []
  } catch {
    return []
  }
}

function enabledQualityOptions(modelEntry) {
  const raw = modelEntry?.options?.quality_options
  return (Array.isArray(raw) ? raw : [])
    .filter((option) => option && option.is_enable !== false)
    .map((option) => ({
      name: String(option.name ?? "").replace(/\s+/g, "").toUpperCase(),
      value: Number(option.enum_value),
    }))
    .filter((option) => Number.isFinite(option.value) && option.value > 0)
}

function resolutionTier(width, height) {
  const longestEdge = Math.max(width, height)
  if (longestEdge <= 1_280) return "1K"
  if (longestEdge <= 1_792) return "1.5K"
  if (longestEdge <= 2_560) return "2K"
  if (longestEdge <= 3_584) return "3K"
  return "4K"
}

function resolutionFor(modelEntry, width, height) {
  const options = enabledQualityOptions(modelEntry)
  if (options.length === 0) return DEFAULT_RESOLUTION
  const tier = resolutionTier(width, height)
  const named = options.find((option) => option.name === tier)
  if (named) return named.value
  const preferred = RESOLUTION_BY_TIER[tier] ?? DEFAULT_RESOLUTION
  if (options.some((option) => option.value === preferred)) return preferred
  return options.reduce((closest, option) =>
    Math.abs(option.value - preferred) < Math.abs(closest.value - preferred) ? option : closest,
  ).value
}

function dimensionsOf(size, fallback) {
  const match = /(\d+)\s*[x×*]\s*(\d+)/i.exec(String(size ?? ""))
  if (match) {
    const width = Number(match[1])
    const height = Number(match[2])
    if (width > 0 && height > 0) return { width: Math.round(width), height: Math.round(height) }
  }
  return { ...fallback }
}

async function resolveProjectId({ auth, signal }) {
  try {
    const response = await request({ auth, path: PATHS.user, method: "GET", baseURL: SERVER, signal })
    const payload =
      response instanceof Response
        ? response.ok
          ? objectOf(await response.text())
          : null
        : objectOf(response)
    const projectId = payload?.userInfo?.corp?.id
    return projectId == null ? "" : String(projectId).trim()
  } catch (error) {
    if (signal?.aborted) throw error
    return ""
  }
}

function submitSourceOf(projectId) {
  return projectId ? SUBMIT_SOURCE : SUBMIT_SOURCE_FALLBACK
}

async function quoteTask({ auth, graphInput, batchSize, signal }) {
  const context = batchSize > 1 ? { ...graphInput, batch_size: batchSize } : graphInput
  const body = { mode: 1, items: [{ tx_type: "task", biz_type: "solo", context: JSON.stringify(context) }] }
  const response = await request({
    auth,
    path: `${PATHS.trpcPrefix}/${PRICING_SERVICE}/Pricing`,
    body,
    signal,
  })
  const text = await response.text()
  const envelope = parseObjectOrNull(text)
  if (!response.ok) throw failureFromResponse(response, envelope, text)
  if (!envelope) throw new RallyError(text || "上游返回空响应", { status: 502, code: "invalid_body" })
  const failure = businessFailureOf(response, envelope, text)
  if (failure) throw failure
  const payload = objectOf(envelope.response ?? {})
  const results = Array.isArray(payload?.results)
    ? payload.results
    : Array.isArray(payload?.result)
      ? payload.result
      : Array.isArray(payload?.items)
        ? payload.items
        : []
  const overallOk = payload?.overall_ok !== false && payload?.overallOk !== false
  const messageCandidate = [
    payload?.message,
    payload?.msg,
    payload?.error?.message,
    envelope?.message,
    envelope?.msg,
    envelope?.error?.message,
  ].find((value) => typeof value === "string" && value.trim())
  return { overallOk, results, message: messageCandidate ? messageCandidate.trim() : text }
}

function quoteBlocked(quote) {
  if (!quote.overallOk) return true
  return quote.results.length > 0 && quote.results.every((item) => item?.ok === false)
}

async function submitBatch({ auth, projectId, graphInput, graphTemplate, batchSize, signal }) {
  const body = {
    project_id: projectId,
    source: submitSourceOf(projectId),
    graph_input: JSON.stringify(graphInput),
    graph_template: graphTemplate,
    batch_size: batchSize,
    passthrough: "{}",
    referrers: [],
    asset_name: "",
  }
  const payload = objectOf(await trpc({ auth, service: TASK_SERVICE, method: "BatchSubmitTask", body, signal }))
  const tasks = Array.isArray(payload?.tasks)
    ? payload.tasks
    : Array.isArray(payload?.task)
      ? payload.task
      : payload?.task
        ? [payload.task]
        : []
  const taskIds = tasks
    .map((task) => String(typeof task === "string" ? task : (task?.task_id ?? task?.id ?? "")).trim())
    .filter(Boolean)
  if (taskIds.length === 0) {
    throw failureOf(`提交失败：上游未返回 task_id（template=${graphTemplate}）`, 502, "upstream_error")
  }
  return taskIds
}

async function fetchAssets({ auth, assetIds, signal }) {
  const uniqueIds = [...new Set(assetIds.filter(Boolean))]
  const assetsById = new Map()
  if (uniqueIds.length === 0) return assetsById
  try {
    const payload = objectOf(
      await trpc({
        auth,
        service: ASSET_SERVICE,
        method: "GetPersonAssets",
        body: { asset_ids: uniqueIds },
        signal,
      }),
    )
    for (const asset of Array.isArray(payload?.assets) ? payload.assets : []) {
      const id = String(asset?.id ?? asset?.asset_id ?? "").trim()
      if (!id) continue
      const details = asset?.asset_details && typeof asset.asset_details === "object" ? asset.asset_details : {}
      const url = [details.download_url, details.url, asset?.url]
        .map((value) => String(value ?? "").trim())
        .find((value) => httpUrlOf(value) || value.startsWith("//"))
      if (!url) continue
      assetsById.set(id, { url: url.startsWith("//") ? `https:${url}` : url })
    }
  } catch (error) {
    if (signal?.aborted) throw error
  }
  return assetsById
}

async function collectTaskOutcomes({ auth, taskIds, signal }) {
  const outcomes = new Map()
  const unresolved = new Set(taskIds)
  let delay = POLL_FIRST_DELAY_MS
  while (unresolved.size > 0 && !signal?.aborted) {
    await waitBeforeNextPoll(delay, signal)
    if (signal?.aborted) break
    for (const taskId of [...unresolved]) {
      let task
      try {
        task = await readTask({ auth, id: taskId, signal })
      } catch (error) {
        if (signal?.aborted) return { outcomes, unresolved }
        if (isTaskMissing(error)) {
          outcomes.set(taskId, { status: "failed", error: "任务不存在" })
          unresolved.delete(taskId)
          continue
        }
        throw error
      }
      const kind = task ? taskClassification(task) : "running"
      if (kind === "finished") {
        outcomes.set(taskId, { status: "finished", output: taskOutputOf(task) })
        unresolved.delete(taskId)
      } else if (kind === "failed") {
        outcomes.set(taskId, { status: "failed", error: taskErrorMessage(task) })
        unresolved.delete(taskId)
      }
    }
    delay = Math.min(Math.round(delay * POLL_BACKOFF_FACTOR), POLL_MAX_DELAY_MS)
  }
  return { outcomes, unresolved }
}

function imageUrlOf(value) {
  if (typeof value === "string") return value.trim()
  if (value && typeof value === "object") {
    if (typeof value.url === "string") return value.url.trim()
    if (typeof value.image_url === "string") return value.image_url.trim()
    if (typeof value.image_url?.url === "string") return value.image_url.url.trim()
  }
  return ""
}

function framesOf(body) {
  const images = [body?.input_reference, body?.last_frame].map(imageUrlOf).filter(Boolean)
  const total = images.length
  return images.map((url, index) => ({ url, frame_index: { current_frame: index + 1, total_frames: total } }))
}

function referenceImagesOf(body) {
  const raw = body?.reference_images
  const list = Array.isArray(raw) ? raw : raw == null ? [] : [raw]
  return list.map(imageUrlOf).filter(Boolean)
}

function normalizedVideoSeconds(value) {
  const seconds = Math.round(Number(value))
  return Number.isFinite(seconds) && seconds >= 1 ? seconds : DEFAULT_VIDEO_DURATION
}

function rememberVideoTask(id, info) {
  videoTaskRegistry.delete(id)
  videoTaskRegistry.set(id, info)
  if (videoTaskRegistry.size > VIDEO_TASK_REGISTRY_LIMIT) {
    const oldestId = videoTaskRegistry.keys().next().value
    videoTaskRegistry.delete(oldestId)
  }
}

function taskTimestampOf(task) {
  const candidates = [
    task?.create_time,
    task?.created_at,
    task?.create_at,
    task?.start_time,
    task?.run_info?.start_time,
  ]
  for (const candidate of candidates) {
    const value = Number(candidate)
    if (Number.isFinite(value) && value > 0) return Math.round(value / (value > 1e12 ? 1000 : 1))
  }
  return Math.floor(Date.now() / 1000)
}

function durationOf(task) {
  const value = Number(task?.duration ?? task?.seconds)
  return Number.isFinite(value) && value > 0 ? value : undefined
}

function sizeOf(task) {
  const width = Number(task?.width)
  const height = Number(task?.height)
  return Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0 ? `${width}x${height}` : undefined
}

export async function generateImages({ auth, body, signal }) {
  const requestedModel = String(body?.model ?? "").trim()
  const model = apiModelIdOf(requestedModel)
  const prompt = String(body?.prompt ?? "").trim()
  if (!prompt) {
    return errorResponse(failureOf("图片生成需要非空的 prompt", 400, "invalid_request"))
  }
  const count = Math.max(1, Math.min(MAX_IMAGE_COUNT, Math.round(Number(body?.n)) || 1))
  const { width, height } = dimensionsOf(body?.size, DEFAULT_IMAGE_DIMENSIONS)
  const created = Math.floor(Date.now() / 1000)
  try {
    const models = await loadTaskModels({ auth, capabilities: CAPABILITIES.image, signal })
    const resolution = resolutionFor(models.find((entry) => entry?.id === model), width, height)
    const graphInput = {
      model,
      positive_prompt: prompt,
      width,
      height,
      resolution,
      mode: TEXT_TO_IMAGE_MODE,
      param_adaptive: true,
    }
    const projectId = await resolveProjectId({ auth, signal })
    let quote
    try {
      quote = await quoteTask({ auth, graphInput, batchSize: count, signal })
    } catch (error) {
      if (signal?.aborted) throw error
      return upstreamErrorResponse(error)
    }
    if (quoteBlocked(quote)) {
      return errorResponse(failureOf(quote.message || "quote rejected", 402, "insufficient_quota"))
    }
    const taskIds = await submitBatch({
      auth,
      projectId,
      graphInput,
      graphTemplate: TEXT_TO_IMAGE_TEMPLATE,
      batchSize: count,
      signal,
    })
    const { outcomes } = await collectTaskOutcomes({ auth, taskIds, signal })
    const assetIds = [...outcomes.values()]
      .filter((outcome) => outcome.status === "finished")
      .flatMap((outcome) => outcome.output.artifacts)
    const assets = await fetchAssets({ auth, assetIds, signal })
    const imageUrls = []
    let failureReason = ""
    for (const taskId of taskIds) {
      const outcome = outcomes.get(taskId)
      if (!outcome) {
        failureReason ||= "上游未返回该张结果"
        continue
      }
      if (outcome.status === "failed") {
        failureReason ||= outcome.error || "任务失败"
        continue
      }
      const directUrls = outcome.output.outputs.filter((value) => httpUrlOf(value))
      const assetUrls = outcome.output.artifacts.map((assetId) => assets.get(assetId)?.url).filter(Boolean)
      const urls = [...new Set([...directUrls, ...assetUrls])]
      if (urls.length === 0) {
        failureReason ||= "上游未返回产物地址"
        continue
      }
      imageUrls.push(...urls)
    }
    if (failureReason) return imageFailureResponse(failureReason)
    return Response.json({ created, data: imageUrls.slice(0, count).map((url) => ({ url })) })
  } catch (error) {
    return upstreamErrorResponse(error)
  }
}

function imageFailureResponse(reason) {
  return jsonBodyResponse(502, { message: `图片生成失败：${reason}`, type: "api_error" })
}

function videoModeOf({ referenceImages, frames }) {
  if (referenceImages.length > 0) {
    return { mode: REFERENCE_TO_VIDEO_MODE, template: REFERENCE_TO_VIDEO_TEMPLATE }
  }
  if (frames.length >= 2) return { mode: FRAMES_TO_VIDEO_MODE, template: IMAGE_TO_VIDEO_TEMPLATE }
  return { mode: IMAGE_TO_VIDEO_MODE, template: IMAGE_TO_VIDEO_TEMPLATE }
}

export async function createVideo({ auth, body, signal }) {
  const requestedModel = String(body?.model ?? "").trim()
  const publicModel = publicModelIdOf(requestedModel)
  const model = apiModelIdOf(requestedModel)
  const prompt = String(body?.prompt ?? "").trim()
  const seconds = normalizedVideoSeconds(body?.seconds)
  const { width, height } = dimensionsOf(body?.size, DEFAULT_VIDEO_DIMENSIONS)
  const frames = framesOf(body)
  const referenceImages = referenceImagesOf(body)
  if (!prompt && frames.length === 0 && referenceImages.length === 0) {
    return errorResponse(failureOf("视频生成需要 prompt、首帧或参考图", 400, "invalid_request"))
  }
  try {
    const models = await loadTaskModels({ auth, capabilities: CAPABILITIES.video, signal })
    const resolution = resolutionFor(models.find((entry) => entry?.id === model), width, height)
    const { mode, template } = videoModeOf({ referenceImages, frames })
    const graphInput = {
      model,
      positive_prompt: prompt,
      width,
      height,
      resolution,
      duration: seconds,
      enable_sound: body?.enable_sound !== false,
      mode,
      param_adaptive: true,
      ...(mode === REFERENCE_TO_VIDEO_MODE ? { ref_images: referenceImages } : { frames }),
    }
    const projectId = await resolveProjectId({ auth, signal })
    const taskIds = await submitBatch({ auth, projectId, graphInput, graphTemplate: template, batchSize: 1, signal })
    const id = taskIds[0]
    const createdAt = Math.floor(Date.now() / 1000)
    const size = `${width}x${height}`
    rememberVideoTask(id, { createdAt, model: publicModel, seconds, size })
    return Response.json({ id, object: "video", created_at: createdAt, status: "queued", progress: 0, model: publicModel, seconds, size })
  } catch (error) {
    return upstreamErrorResponse(error)
  }
}

async function readTaskModelInfo({ auth, id, signal }) {
  const payload = objectOf(
    await trpc({ auth, service: MODEL_CATALOG_SERVICE, method: "GetTaskModelInfo", body: { ids: [id] }, signal }),
  )
  const entry = payload?.models?.[id]
  const info = entry?.model_info ?? entry
  return info && typeof info === "object" ? info : null
}

function audioFieldsOf(source) {
  const fields = Array.isArray(source?.options?.fields) ? source.options.fields : []
  return fields
    .map((field) => ({
      field: String(field?.field ?? "").trim(),
      default_value: field?.default_value == null ? "" : String(field.default_value),
      value: field?.value == null ? "" : String(field.value),
      value_type: String(field?.value_type ?? "").trim(),
    }))
    .filter((field) => field.field)
}

function numberListOf(value) {
  return Array.isArray(value) ? value.map(Number).filter((entry) => Number.isFinite(entry)) : []
}

async function loadAudioModel({ auth, id, signal }) {
  const payload = objectOf(
    await trpc({
      auth,
      service: MODEL_CATALOG_SERVICE,
      method: "GetTaskModelList",
      body: { model_capabilities: AUDIO_CAPABILITIES, app_id: TASK_MODEL_APP_ID },
      signal,
    }),
  )
  const rows = Array.isArray(payload?.models) ? payload.models : []
  const row = rows.find((entry) => String(entry?.id ?? "").trim() === id)
  if (!row) return null
  let info = null
  try {
    info = await readTaskModelInfo({ auth, id, signal })
  } catch (error) {
    if (signal?.aborted) throw error
  }
  const rowFields = audioFieldsOf(row)
  const capabilities = numberListOf(row?.capabilities)
  return {
    fields: rowFields.length > 0 ? rowFields : audioFieldsOf(info),
    capabilities: capabilities.length > 0 ? capabilities : numberListOf(info?.capabilities),
  }
}

function voiceFieldOf(fields) {
  return fields.find((field) => field.field === "voice" && field.value_type === "json") ?? null
}

function voiceKeysOf(field) {
  const payload = jsonObjectOf(field?.value ?? "")
  const list = Array.isArray(payload?.list) ? payload.list : []
  return list.map((item) => String(item?.key ?? "").trim()).filter(Boolean)
}

function clampToRange(value, specification) {
  const [rawMin, rawMax] = String(specification ?? "").split(",").map(Number)
  if (!Number.isFinite(value)) return undefined
  if (!Number.isFinite(rawMin) || !Number.isFinite(rawMax)) return value
  const min = Math.min(rawMin, rawMax)
  const max = Math.max(rawMin, rawMax)
  return Math.min(Math.max(value, min), max)
}

function audioConfigOf(fields, { format, speed }) {
  const config = {}
  for (const field of fields) {
    const key = AUDIO_CONFIG_FIELD_MAP[field.field]
    if (!key) continue
    if (key === "format") {
      if (format) config.format = format
      continue
    }
    if (key === "speech_rate" && speed !== undefined) {
      const speechRate = clampToRange(Math.round((speed - 1) * 100), field.value_type === "range" ? field.value : "")
      if (speechRate !== undefined) config.speech_rate = speechRate
      continue
    }
    if (NUMERIC_AUDIO_CONFIG_KEYS.has(key)) {
      const number = Number(field.default_value)
      if (Number.isFinite(number)) config[key] = number
      continue
    }
    if (field.default_value) config[key] = field.default_value
  }
  return config
}

function normalizeSpeechFormat(value) {
  const format = String(value ?? "").trim().toLowerCase()
  return format || DEFAULT_SPEECH_FORMAT
}

function speechSpeedOf(value) {
  const speed = Number(value)
  return Number.isFinite(speed) && speed > 0 ? speed : undefined
}

function resolveVoice(requested, voiceField, voiceKeys) {
  const voice = String(requested ?? "").trim()
  if (voice) return voice
  const fallback = String(voiceField?.default_value ?? "").trim()
  return fallback || voiceKeys[0] || ""
}

async function speechAudioUrlOf({ auth, output, signal }) {
  const direct = output.outputs.find((value) => httpUrlOf(value))
  if (direct) return direct
  if (output.artifacts.length === 0) return ""
  const assets = await fetchAssets({ auth, assetIds: output.artifacts, signal })
  return [...assets.values()].map((asset) => asset.url).find((value) => httpUrlOf(value)) ?? ""
}

export async function speech({ auth, body, signal }) {
  const requestedModel = String(body?.model ?? "").trim()
  const model = apiModelIdOf(requestedModel)
  const input = String(body?.input ?? "").trim()
  if (!model) return errorResponse(failureOf("语音合成需要 model", 400, "invalid_request"))
  if (!input) return errorResponse(failureOf("语音合成需要非空的 input", 400, "invalid_request"))
  const format = normalizeSpeechFormat(body?.response_format)
  try {
    const audioModel = await loadAudioModel({ auth, id: model, signal })
    if (audioModel && !audioModel.capabilities.some((value) => SPEECH_CAPABILITIES.includes(value))) {
      return errorResponse(
        failureOf(`音频模型 ${model} 不是 OpenAI TTS 形状，暂不支持 /v1/audio/speech`, 400, "invalid_request"),
      )
    }
    const fields = audioModel?.fields ?? []
    const voiceField = voiceFieldOf(fields)
    const voiceKeys = voiceKeysOf(voiceField)
    const voice = resolveVoice(body?.voice, voiceField, voiceKeys)
    if (audioModel && !voice) return errorResponse(failureOf(`语音模型 ${model} 没有可用音色`, 400, "invalid_request"))
    if (voice && voiceKeys.length > 0 && !voiceKeys.includes(voice)) {
      return errorResponse(
        failureOf(`voice「${voice}」不在模型可选音色内；可选：${voiceKeys.slice(0, 10).join("、")}`, 400, "invalid_request"),
      )
    }
    const audioConfig = audioConfigOf(fields, {
      format: SPEECH_FORMAT_ALIASES[format] ?? format,
      speed: speechSpeedOf(body?.speed),
    })
    const graphInput = {
      model,
      positive_prompt: input,
      ...(Object.keys(audioConfig).length > 0 ? { audio_config: audioConfig } : {}),
      ...(voice ? { extra_params: { voice_setting: JSON.stringify({ voice_id: voice }) } } : {}),
    }
    const projectId = await resolveProjectId({ auth, signal })
    let quote
    try {
      quote = await quoteTask({ auth, graphInput, batchSize: 1, signal })
    } catch (error) {
      if (signal?.aborted) throw error
      return upstreamErrorResponse(error)
    }
    if (quoteBlocked(quote)) {
      return errorResponse(failureOf(quote.message || "quote rejected", 402, "insufficient_quota"))
    }
    const taskIds = await submitBatch({
      auth,
      projectId,
      graphInput,
      graphTemplate: TEXT_TO_AUDIO_TEMPLATE,
      batchSize: 1,
      signal,
    })
    const { outcomes } = await collectTaskOutcomes({ auth, taskIds, signal })
    const outcome = outcomes.get(taskIds[0])
    if (!outcome) return errorResponse(failureOf("上游未返回语音任务结果", 502, "upstream_error"))
    if (outcome.status === "failed") {
      return errorResponse(failureOf(`语音生成失败：${outcome.error}`, 502, "upstream_error"))
    }
    const audioUrl = await speechAudioUrlOf({ auth, output: outcome.output, signal })
    if (!audioUrl) return errorResponse(failureOf("上游未返回音频地址", 502, "upstream_error"))
    let upstream
    try {
      upstream = await fetch(audioUrl, { signal })
    } catch (error) {
      return errorResponse(failureOf(`音频下载失败：${messageOf(error) || "网络错误"}`, 502, "upstream_error"))
    }
    if (!upstream.ok) {
      const text = await upstream.text().catch(() => "")
      return errorResponse(failureFromResponse(upstream, parseObjectOrNull(text), text))
    }
    const headers = new Headers()
    headers.set("content-type", SPEECH_CONTENT_TYPES[format] ?? DEFAULT_SPEECH_CONTENT_TYPE)
    const contentLength = upstream.headers.get("content-length")
    if (contentLength) headers.set("content-length", contentLength)
    return new Response(upstream.body, { status: 200, headers })
  } catch (error) {
    return upstreamErrorResponse(error)
  }
}

async function resolveVideoModel({ auth, rawModel, signal }) {
  const value = String(rawModel ?? "").trim()
  if (!value) return ""
  const mapped = publicModelIdOf(value)
  if (mapped && mapped !== value) return mapped
  const rows = await loadTaskModels({ auth, capabilities: CAPABILITIES.video, signal })
  const entries = rows.map(taskModelEntry).filter(Boolean)
  const matched = entries.find((entry) => entry.apiId === value || entry.id === value)
  return matched ? matched.id : ""
}

export async function getVideo({ auth, id, signal }) {
  const taskId = String(id ?? "").trim()
  if (!taskId) return videoNotFoundResponse()
  let task
  try {
    task = await readTask({ auth, id: taskId, signal })
  } catch (error) {
    if (isTaskMissing(error)) return videoNotFoundResponse()
    return upstreamErrorResponse(error)
  }
  const snapshot = taskSnapshotOf(task)
  if (!snapshot) return videoNotFoundResponse()
  let recorded = videoTaskRegistry.get(taskId)
  if (!recorded) {
    recorded = { createdAt: taskTimestampOf(snapshot) }
    rememberVideoTask(taskId, recorded)
  }
  if (!recorded.model) {
    const resolved = await resolveVideoModel({ auth, rawModel: snapshot?.model, signal })
    if (resolved) recorded.model = resolved
  }
  const kind = taskClassification(snapshot)
  const status = kind === "finished" ? "completed" : kind === "failed" ? "failed" : kind === "queued" ? "queued" : "in_progress"
  const output = taskOutputOf(snapshot)
  const contentUrl = output.outputs.find((value) => httpUrlOf(value)) ?? ""
  const video = {
    id: taskId,
    object: "video",
    created_at: recorded.createdAt,
    status,
    progress: status === "completed" ? 100 : progressPercent(snapshot),
    model: recorded.model ?? "",
    seconds: recorded.seconds ?? durationOf(snapshot),
    size: recorded.size ?? sizeOf(snapshot),
  }
  if (kind === "failed") {
    video.error = { code: String(snapshot?.error_code ?? ""), message: taskErrorMessage(snapshot) }
  }
  if (contentUrl) video.content_url = contentUrl
  return Response.json(video)
}

export async function videoContent({ auth, id, signal }) {
  const taskId = String(id ?? "").trim()
  if (!taskId) return videoNotFoundResponse()
  let task
  try {
    task = await readTask({ auth, id: taskId, signal })
  } catch (error) {
    if (isTaskMissing(error)) return videoNotFoundResponse()
    return upstreamErrorResponse(error)
  }
  if (!task) return videoNotFoundResponse()
  const snapshot = taskSnapshotOf(task)
  if (!snapshot) return videoNotFoundResponse()
  if (taskClassification(snapshot) !== "finished") return videoNotReadyResponse()
  const output = taskOutputOf(snapshot)
  let url = output.outputs.find((value) => httpUrlOf(value)) ?? ""
  if (!url) {
    const assets = await fetchAssets({ auth, assetIds: output.artifacts, signal })
    url = [...assets.values()]
      .map((asset) => asset.url)
      .find((value) => httpUrlOf(value)) ?? ""
  }
  if (!url) return errorResponse(failureOf("上游未返回视频地址", 502, "upstream_error"))
  let upstream
  try {
    upstream = await fetch(url, { signal })
  } catch (error) {
    return errorResponse(failureOf(`视频下载失败：${messageOf(error) || "网络错误"}`, 502, "upstream_error"))
  }
  if (!upstream.ok) {
    const text = await upstream.text().catch(() => "")
    return errorResponse(failureFromResponse(upstream, parseObjectOrNull(text), text))
  }
  const headers = new Headers()
  headers.set("content-type", upstream.headers.get("content-type") || "video/mp4")
  const contentLength = upstream.headers.get("content-length")
  if (contentLength) headers.set("content-length", contentLength)
  return new Response(upstream.body, { status: 200, headers })
}
