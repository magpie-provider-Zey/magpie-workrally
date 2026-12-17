import { readFileSync } from "node:fs"

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
const providers = manifest.magpie?.providers
const providerKey = providers && typeof providers === "object" ? Object.keys(providers)[0] : ""
if (!providerKey) throw new Error("package.json 缺少 magpie.providers，插件无法启动")

export const provider = providers[providerKey]

function requiredText(value, name) {
  const text = String(value ?? "").trim()
  if (!text) throw new Error(`package.json magpie.providers.${providerKey}.${name} 不能为空，插件无法启动`)
  return text
}

export const SERVER = requiredText(provider.api, "api").replace(/\/+$/, "")

export function clientVersion() {
  return requiredText(provider.clientVersion, "clientVersion")
}

export function cookieHost(source = provider) {
  return new URL(source.api ?? SERVER).host
}

export function providerId() {
  return requiredText(provider.id, "id")
}

export function clientDirectory(source = provider) {
  const explicit = String(source?.clientDirectory ?? "").trim()
  if (explicit) return explicit
  return requiredText(source?.name, "name")
}
