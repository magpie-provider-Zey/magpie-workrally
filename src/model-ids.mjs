// Public model ids and upstream id aliases for this provider.
//
// The public id is what Magpie shows/routes; api.id stays the vendor's real id.
// Names are chosen so the model id's letters/numbers are inside the display
// name (avoids Magpie printing the raw id next to the title) and duplicate
// names are disambiguated without merging distinct models.

export const CHAT_PUBLIC_MODELS = Object.freeze({
  "deepseek-v4.1-flash-official": Object.freeze({ id: "deepseek-v4.1-flash-1214", name: "DeepSeek V4.1 Flash 1214" }),
  "doubao-seed-2-0-lite-260428": Object.freeze({ id: "doubao-seed-2-0-lite", name: "Doubao-Seed-2.0-lite" }),
  "glm-5.3-flash-external": Object.freeze({ id: "glm-5.3-flash", name: "GLM-5.3-Flash" }),
  "glm-5.3-external": Object.freeze({ id: "glm-5.3", name: "GLM-5.3" }),
  "minimax-m3-external": Object.freeze({ id: "minimax-m3", name: "MiniMax-M3" }),
})

export const TASK_NAME_OVERRIDES = Object.freeze({
  // Three distinct Kling 4.0 entries share the same upstream display name or differ only by hyphens.
  vtn5732pcy: "Kling 4.0",
  hml4viyg9u: "Kling 4.0 长图",
  gg2ngp6g6e: "Kling 4.0 视频",
})

const rawToPublic = new Map()
const publicToRaw = new Map()
const publicToName = new Map()
const rawToName = new Map()
const lowerRawToRaw = new Map()
const lowerPublicToRaw = new Map()

function remember(rawId, publicId, name) {
  rawToPublic.set(rawId, publicId)
  publicToRaw.set(publicId, rawId)
  lowerRawToRaw.set(rawId.toLowerCase(), rawId)
  lowerPublicToRaw.set(publicId.toLowerCase(), rawId)
  if (name) {
    publicToName.set(publicId, name)
    rawToName.set(rawId, name)
  }
}

for (const [rawId, info] of Object.entries(CHAT_PUBLIC_MODELS)) remember(rawId, info.id, info.name)

export function slugifyModelName(name) {
  const text = String(name ?? "").trim().toLowerCase()
  if (!text) return ""
  return text.replace(/[^\p{L}\p{N}.]+/gu, "-").replace(/^-+|-+$/g, "")
}

export function registerModel(rawId, publicId, name) {
  const raw = String(rawId ?? "").trim()
  const pub = String(publicId ?? "").trim()
  if (!raw || !pub) return
  const existingRaw = publicToRaw.get(pub)
  if (existingRaw && existingRaw !== raw) {
    // Never silently merge two distinct models; keep a deterministic suffix.
    const suffix = raw.slice(-6)
    const next = `${pub}-${suffix}`
    registerRaw(raw, next, name)
    return
  }
  registerRaw(raw, pub, name)
}

function registerRaw(raw, pub, name) {
  const existingRaw = publicToRaw.get(pub)
  if (existingRaw && existingRaw !== raw) return
  remember(raw, pub, name)
}

export function hasKnownModel(rawId) {
  const raw = String(rawId ?? "").trim()
  return rawToPublic.has(raw) || publicToRaw.has(raw)
}

export function publicModelIdOf(value) {
  const raw = String(value ?? "").trim().replace(/^workrally\//i, "")
  if (!raw) return ""
  if (publicToRaw.has(raw)) return raw
  if (rawToPublic.has(raw)) return rawToPublic.get(raw)
  const lower = lowerPublicToRaw.get(raw.toLowerCase())
  if (lower) return publicToRaw.get(lower)
  const lowerRaw = lowerRawToRaw.get(raw.toLowerCase())
  if (lowerRaw) return rawToPublic.get(lowerRaw)
  return raw
}

export function apiModelIdOf(value) {
  const raw = String(value ?? "").trim().replace(/^workrally\//i, "")
  if (!raw) return ""
  if (rawToPublic.has(raw)) return raw
  if (publicToRaw.has(raw)) return publicToRaw.get(raw)
  const lowerPub = lowerPublicToRaw.get(raw.toLowerCase())
  if (lowerPub) return lowerPub
  const lowerRaw = lowerRawToRaw.get(raw.toLowerCase())
  if (lowerRaw) return lowerRaw
  return raw
}

export function modelNameOfPublic(publicId) {
  const id = String(publicId ?? "").trim().replace(/^workrally\//i, "")
  return publicToName.get(publicId) ?? publicToName.get(id) ?? ""
}

export function equivalentEchoModelSet(requestedModel) {
  const raw = String(requestedModel ?? "").trim()
  const set = new Set()
  if (!raw) return set
  const add = (value) => {
    const text = String(value ?? "").trim().toLowerCase()
    if (text) set.add(text)
  }
  const publicId = publicModelIdOf(raw)
  const apiId = apiModelIdOf(raw)
  add(raw)
  add(publicId)
  add(apiId)
  add(`workrally/${publicId}`)
  add(`workrally/${apiId}`)
  add(modelNameOfPublic(publicId))
  add(rawToName.get(raw))
  if (chatPublicName(raw, publicId)) add(chatPublicName(raw, publicId))
  return set
}

function chatPublicName(raw, publicId) {
  return CHAT_PUBLIC_MODELS[raw]?.name ?? CHAT_PUBLIC_MODELS[apiModelIdOf(raw)]?.name ?? publicToName.get(publicId) ?? ""
}

export function resetModelIdRegistry() {
  rawToPublic.clear()
  publicToRaw.clear()
  publicToName.clear()
  rawToName.clear()
  lowerRawToRaw.clear()
  lowerPublicToRaw.clear()
  for (const [rawId, info] of Object.entries(CHAT_PUBLIC_MODELS)) remember(rawId, info.id, info.name)
}
