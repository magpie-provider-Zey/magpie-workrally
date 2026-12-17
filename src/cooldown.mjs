// Per-account 429 cooldown keyed by an opaque hash, never raw credentials.

import { createHash } from "node:crypto"

export const DEFAULT_COOLDOWN_MS = 60_000
export const MAX_COOLDOWN_MS = 30 * 60_000

function clampCooldown(ms) {
  const value = Number(ms)
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(value, MAX_COOLDOWN_MS)
}

function headerValue(headers, name) {
  if (!headers) return null
  if (typeof headers.get === "function") return headers.get(name)
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) return value
  }
  return null
}

export function accountCooldownKey(auth) {
  const text = [auth?.cookie, auth?.key, auth?.access]
    .map((value) => String(value ?? ""))
    .join("\u0000")
  if (!text.trim()) return ""
  return createHash("sha256").update(text).digest("hex").slice(0, 32)
}

export function parseRetryAfterMs(headers, { fallbackMs = DEFAULT_COOLDOWN_MS, nowMs = Date.now() } = {}) {
  const millis = headerValue(headers, "retry-after-ms")
  if (millis !== null && millis !== undefined && String(millis).trim()) {
    const parsed = Number(millis)
    if (Number.isFinite(parsed) && parsed >= 0) return clampCooldown(parsed)
  }
  const raw = headerValue(headers, "retry-after")
  if (raw !== null && raw !== undefined && String(raw).trim()) {
    const text = String(raw).trim()
    if (/^\d+(?:\.\d+)?$/.test(text)) return clampCooldown(Number(text) * 1000)
    const date = Date.parse(text)
    if (Number.isFinite(date)) return clampCooldown(date - nowMs)
  }
  return clampCooldown(fallbackMs)
}

export function createCooldownGate({ now = Date.now, defaultMs = DEFAULT_COOLDOWN_MS } = {}) {
  const entries = new Map()

  const remaining = (key) => {
    const until = entries.get(key) ?? 0
    const left = until - now()
    if (left <= 0) {
      if (entries.has(key)) entries.delete(key)
      return 0
    }
    return left
  }

  return {
    remaining,
    remainingSeconds(key) {
      return Math.ceil(remaining(key) / 1000)
    },
    observe(key, response) {
      if (!key || !response) return 0
      const status = Number(response.status) || 0
      if (status === 429) {
        const ms = Math.max(parseRetryAfterMs(response.headers, { fallbackMs: defaultMs, nowMs: now() }), 1000)
        entries.set(key, now() + ms)
        return ms
      }
      if (status >= 200 && status < 400) entries.delete(key)
      return 0
    },
    clear(key) {
      entries.delete(key)
    },
  }
}
