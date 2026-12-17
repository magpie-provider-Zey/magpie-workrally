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
  const givenPublic = String(publicId ?? "").trim()
  const nextName = cleanName(name)
  if (!raw) return ""
  const existingPublic = rawToPublic.get(raw)
  if (!givenPublic) return existingPublic ?? ""

  const existingName = rawToName.get(raw) ?? ""
  const desiredName = nextName || existingName
  const desiredPublic = resolveDesiredPublicId(givenPublic, nextName)

  if (!existingPublic) {
    const unique = uniquePublicId(raw, desiredPublic)
    const displayName = displayNameFor(desiredName, desiredPublic, unique)
    registerRaw(raw, unique, displayName)
    return unique
  }

  if (desiredPublic === existingPublic) {
    const displayName = ensureNameContainsPublicId(desiredName, existingPublic)
    if (displayName !== existingName || publicToRaw.get(existingPublic) !== raw) {
      remember(raw, existingPublic, displayName)
    }
    return existingPublic
  }

  const unique = uniquePublicId(raw, desiredPublic)
  const displayName = displayNameFor(desiredName, desiredPublic, unique)
  forgetPublic(existingPublic, raw)
  remember(raw, unique, displayName)
  return unique
}

const UNNAMED_PUBLIC_ID = /^unnamed-model-/i
const UNNAMED_NAME = /^Unnamed Model /i

function cleanName(name) {
  return typeof name === "string" ? name.trim() : ""
}

function isPlaceholderPublicId(publicId) {
  return UNNAMED_PUBLIC_ID.test(String(publicId ?? "").trim())
}

function isPlaceholderName(name) {
  const value = cleanName(name)
  return !value || UNNAMED_NAME.test(value)
}

function resolveDesiredPublicId(givenPublic, nextName) {
  if (isPlaceholderPublicId(givenPublic) && nextName && !isPlaceholderName(nextName)) {
    return slugifyModelName(nextName) || givenPublic
  }
  return givenPublic
}

function uniquePublicId(raw, pub) {
  let next = pub
  let counter = 2
  while (isPublicTakenByOther(raw, next)) {
    next = `${pub}-${counter}`
    counter += 1
  }
  return next
}

function isPublicTakenByOther(raw, pub) {
  const owner = publicToRaw.get(pub)
  return Boolean(owner && owner !== raw)
}

function alnum(value) {
  return String(value ?? "").toLowerCase().replace(/[^0-9a-z]/g, "")
}

function ensureNameContainsPublicId(name, publicId) {
  const text = cleanName(name)
  const id = String(publicId ?? "").trim()
  const publicAlnum = alnum(id)
  if (!publicAlnum) return text || id
  if (alnum(text).includes(publicAlnum)) return text
  return text ? `${text} ${id}` : id
}

function displayNameFor(desiredName, desiredPublic, unique) {
  const baseName =
    unique !== desiredPublic && desiredName
      ? `${desiredName} ${unique.slice(desiredPublic.length + 1)}`
      : desiredName
  return ensureNameContainsPublicId(baseName, unique)
}

function forgetPublic(publicId, raw) {
  const id = String(publicId ?? "")
  if (!id) return
  if (publicToRaw.get(id) === raw) {
    publicToRaw.delete(id)
    publicToName.delete(id)
  }
  const lower = id.toLowerCase()
  if (lowerPublicToRaw.get(lower) === raw) lowerPublicToRaw.delete(lower)
}

function registerRaw(raw, pub, name) {
  const existingRaw = publicToRaw.get(pub)
  if (existingRaw && existingRaw !== raw) return false
  remember(raw, pub, name)
  return true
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

export function resetModelIdRegistry() {
  rawToPublic.clear()
  publicToRaw.clear()
  publicToName.clear()
  rawToName.clear()
  lowerRawToRaw.clear()
  lowerPublicToRaw.clear()
  for (const [rawId, info] of Object.entries(CHAT_PUBLIC_MODELS)) remember(rawId, info.id, info.name)
}
