import { homedir } from "node:os"
import { join } from "node:path"
import { PATHS } from "./src/config.mjs"
import { EFFORT_HEADER, chat } from "./src/chat.mjs"
import { accountCooldownKey, createCooldownGate } from "./src/cooldown.mjs"
import { EXPORT_ACTION, EXPORT_ACTION_ID, exportAccounts } from "./src/export-accounts.mjs"
import { ERROR_TEXT, RallyError, baseHeaders, businessFailureOf, cookieHeader, errorResponse, failureFromResponse, parseObjectOrNull, request, sanitizeText } from "./src/http.mjs"
import { importAccounts, methods } from "./src/login.mjs"
import { SERVER, provider, providerId } from "./src/manifest.mjs"
import { listModels } from "./src/models.mjs"
import { usage } from "./src/quota.mjs"
import { embeddings, rerank } from "./src/retrieval.mjs"
import { createVideo, generateImages, getVideo, speech, videoContent } from "./src/tasks.mjs"

const PROVIDER_ID = providerId()

function pluginAuthPathOf(env) {
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "magpie", "plugin-auth.json")
}

async function readJsonBody(incoming) {
  const text = await incoming.text()
  if (!text.trim()) return null
  try {
    const value = JSON.parse(text)
    return value && typeof value === "object" ? value : null
  } catch {
    throw new RallyError(ERROR_TEXT.invalidRequest, { status: 400, code: "invalid_json" })
  }
}

function videoIdOf(pathname, suffix) {
  const match = new RegExp(`/videos/([^/]+)${suffix}$`).exec(pathname)
  return match ? decodeURIComponent(match[1]) : ""
}

function mappedEnvelope(response, text) {
  return businessFailureOf(response, parseObjectOrNull(text), text)
}

function unsupportedImagesEditsResponse() {
  return Response.json(
    { error: { message: "本插件不支持图片编辑（/v1/images/edits）", type: "invalid_request_error" } },
    { status: 400 },
  )
}

function unsupportedEndpointResponse(method, pathname) {
  return Response.json(
    { error: { message: `本插件不提供该接口：${method} ${pathname}`, type: "invalid_request_error" } },
    { status: 400 },
  )
}

async function dispatchFetch(incoming, auth) {
  const url = new URL(incoming.url)
  if (url.pathname.endsWith(PATHS.imageEdits)) return unsupportedImagesEditsResponse()
  if (!cookieHeader(auth)) {
    return errorResponse(new RallyError(ERROR_TEXT.signInMissing, { status: 401, code: "401", signIn: "expired" }))
  }
  const verb = String(incoming.method ?? "POST").toUpperCase()
  const signal = incoming.signal

  if (url.pathname.endsWith("/chat/completions")) {
    return chat({
      auth,
      body: await readJsonBody(incoming),
      effort: incoming.headers.get(EFFORT_HEADER),
      signal,
    })
  }
  if (url.pathname.endsWith("/embeddings")) return embeddings({ auth, body: await readJsonBody(incoming), signal })
  if (url.pathname.endsWith("/rerank")) return rerank({ auth, body: await readJsonBody(incoming), signal })
  if (url.pathname.endsWith("/images/generations")) return generateImages({ auth, body: await readJsonBody(incoming), signal })
  if (url.pathname.endsWith("/audio/speech")) return speech({ auth, body: await readJsonBody(incoming), signal })
  if (url.pathname.endsWith("/videos")) return createVideo({ auth, body: await readJsonBody(incoming), signal })

  const contentId = videoIdOf(url.pathname, "/content")
  if (contentId) return videoContent({ auth, id: contentId, signal })

  const videoId = videoIdOf(url.pathname, "")
  if (videoId) return getVideo({ auth, id: videoId, signal })

  if (!PATHS.forwardable.some((prefix) => url.pathname.startsWith(prefix))) {
    return unsupportedEndpointResponse(verb, url.pathname)
  }

  const body = verb === "GET" || verb === "HEAD" ? undefined : await incoming.text().catch(() => "")
  const response = await request({
    auth,
    path: `${url.pathname}${url.search}`,
    method: verb,
    body: body || undefined,
    headers: { "content-type": incoming.headers.get("content-type") ?? undefined },
    signal,
  })
  const text = await response.text()
  if (!response.ok) throw failureFromResponse(response, parseObjectOrNull(text), text)
  const mapped = mappedEnvelope(response, text)
  if (mapped) throw mapped
  return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers })
}

export function server() {
  const pluginAuthPath = pluginAuthPathOf(process.env)
  const withExportAction = (result) => ({ ...result, actions: [EXPORT_ACTION] })
  const cooldownGate = createCooldownGate()

  const auth = {
    provider: PROVIDER_ID,
    methods: [...methods],
    importFrom: "选择 magpie 导出的账号 JSON，或粘贴 Cookie 串",
    importFroms: {
      en: "Choose the accounts JSON magpie exported, or paste a cookie string",
      zh: "选择 magpie 导出的账号 JSON，或粘贴 Cookie 串",
    },

    async import(texts, { signal } = {}) {
      try {
        return await importAccounts(texts, { signal })
      } catch (error) {
        return [{ type: "failed", error: sanitizeText(error?.message ?? error, 500) }]
      }
    },

    async loader(getAuth) {
      const account = await Promise.resolve().then(() => getAuth()).catch(() => null)
      return {
        baseURL: SERVER,
        apiKey: "",
        headers: baseHeaders(account),
        fetch(input, init = {}) {
          const incoming = input instanceof Request ? input : new Request(input, init)
          const key = accountCooldownKey(account)
          const waitMs = cooldownGate.remaining(key)
          if (waitMs > 0) {
            const seconds = Math.max(1, Math.ceil(waitMs / 1000))
            return Promise.resolve(errorResponse(new RallyError(
              `请求过于频繁，请约 ${seconds} 秒后重试`,
              { status: 429, code: "rate_limited", retryAfter: String(seconds) },
            )))
          }
          return dispatchFetch(incoming, account)
            .then((response) => {
              cooldownGate.observe(key, response)
              return response
            })
            .catch((error) => {
              if (error?.name === "AbortError") throw error
              return errorResponse(error)
            })
        },
      }
    },

    async usage(getAuth, _provider, usageOptions = {}) {
      const account = await Promise.resolve().then(() => getAuth()).catch(() => null)
      if (!cookieHeader(account)) {
        return withExportAction({ error: ERROR_TEXT.signInMissing, windows: [], signIn: "expired" })
      }
      try {
        const result = await usage({ auth: account, signal: usageOptions?.signal })
        return withExportAction(result)
      } catch (error) {
        const upstreamMessage = typeof error?.message === "string" && error.message.trim() ? error.message : ""
        if (error?.signIn === "expired") {
          return withExportAction({ error: upstreamMessage || ERROR_TEXT.signInExpired, windows: [], signIn: "expired" })
        }
        return withExportAction({ error: upstreamMessage || sanitizeText(error?.message ?? error), windows: [] })
      }
    },

    async action(_getAuth, _provider, { id } = {}) {
      if (id !== EXPORT_ACTION_ID) return { message: `未知动作：${String(id ?? "")}` }
      try {
        return await exportAccounts({ pluginAuthPath })
      } catch (error) {
        return { message: `导出失败：${sanitizeText(error?.message ?? error, 300)}` }
      }
    },
  }

  return {
    config(cfg) {
      cfg.provider ??= {}
      const existing = cfg.provider[PROVIDER_ID] ?? {}
      cfg.provider[PROVIDER_ID] = {
        ...existing,
        name: existing.name ?? provider.name,
        api: existing.api ?? provider.api,
        website: existing.website || provider.website,
      }
    },

    auth,

    provider: {
      id: PROVIDER_ID,
      async models(_provider, { auth: account } = {}) {
        return listModels({ auth: account, signal: undefined })
      },
    },
  }
}

export default { id: PROVIDER_ID, server }
