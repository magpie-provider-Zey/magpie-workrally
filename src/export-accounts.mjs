import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { providerId } from "./manifest.mjs"

export const EXPORT_ACTION_ID = "export-accounts"

export const EXPORT_ACTION = Object.freeze({
  id: EXPORT_ACTION_ID,
  label: "导出账号",
  labels: { en: "Export accounts", zh: "导出账号" },
  confirm: "导出包含有效登录凭据，确认导出？",
  confirms: { en: "The file holds working sign-in credentials. Export it?", zh: "导出包含有效登录凭据，确认导出？" },
})

const CREDENTIAL_HINT = "（含有效登录凭据，请妥善保管）"

function timestamp(now) {
  const date = new Date(now)
  const pad = (value) => String(value).padStart(2, "0")
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function belongsTo(provider, key) {
  return key === provider || key.startsWith(`${provider}#`)
}

export async function exportAccounts({ pluginAuthPath, now = Date.now(), downloadDirectory = join(homedir(), "Downloads") } = {}) {
  const provider = providerId()
  if (!pluginAuthPath) return { message: "导出失败：没有定位到账号库 plugin-auth.json" }
  if (!existsSync(pluginAuthPath)) return { message: `没有找到账号库：${pluginAuthPath}` }

  let store
  try {
    store = JSON.parse(readFileSync(pluginAuthPath, "utf8"))
  } catch (error) {
    return { message: `导出失败：账号库无法解析（${pluginAuthPath}）` }
  }
  if (!store || typeof store !== "object") return { message: `没有可导出的账号` }

  const accounts = {}
  let skippedExpired = 0
  for (const [key, value] of Object.entries(store)) {
    if (!belongsTo(provider, key) || !value || typeof value !== "object") continue
    if (value.signIn === "expired") {
      skippedExpired += 1
      continue
    }
    accounts[String(value.uid || value.accountId || key)] = value
  }
  const skipNote = skippedExpired > 0 ? `，跳过 ${skippedExpired} 个已失效账号` : ""
  const count = Object.keys(accounts).length
  if (count === 0) return { message: `没有可导出的 ${provider} 账号${skipNote}` }

  const file = join(downloadDirectory, `magpie-${provider}-accounts-${timestamp(now)}.json`)
  try {
    mkdirSync(downloadDirectory, { recursive: true })
    writeFileSync(file, `${JSON.stringify({ [provider]: accounts }, null, 2)}\n`, { mode: 0o600 })
    chmodSync(file, 0o600)
  } catch (error) {
    return { message: `导出失败：${String(error?.message ?? error).slice(0, 240)}` }
  }
  return { message: `已导出 ${count} 个账号到 ${file}${CREDENTIAL_HINT}${skipNote}` }
}
