import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const PACKAGE_PATH = new URL("../package.json", import.meta.url)
const pkg = JSON.parse(readFileSync(PACKAGE_PATH, "utf8"))
const magpie = pkg.magpie ?? {}
const provider = magpie.providers?.workrally
const MEGABYTE = 1024 * 1024

function byteLength(value) {
  return Buffer.byteLength(String(value ?? ""), "utf8")
}

test("package.json 可解析且是 ESM 包", () => {
  assert.equal(typeof pkg, "object")
  assert.equal(pkg.type, "module")
  assert.match(String(pkg.version), /^\d+\.\d+\.\d+/)
})

test("magpie.providers.workrally 元数据齐全", () => {
  assert.ok(provider, "缺少 magpie.providers.workrally")
  for (const field of ["id", "name", "website", "api", "icon"]) {
    assert.equal(typeof provider[field], "string", `${field} 必须是字符串`)
    assert.ok(provider[field].trim().length > 0, `${field} 不能为空`)
  }
  assert.equal(provider.id, "workrally")
  assert.equal(provider.website.startsWith("https://"), true)
  assert.equal(provider.api.startsWith("https://"), true)
})

test("icon 是 data URI 且不超过 1MB", () => {
  for (const [label, icon] of [
    ["magpie.icon", magpie.icon],
    ["providers.workrally.icon", provider.icon],
  ]) {
    assert.equal(String(icon).startsWith("data:image/"), true, `${label} 不是 data:image/`)
    assert.ok(byteLength(icon) <= MEGABYTE, `${label} 超过 1MB：${byteLength(icon)}`)
  }
})

test("systemPrompt 只说用户可改，不留 firstLine 死键", () => {
  assert.equal("firstLine" in provider.systemPrompt, false, "用户可改时不应写 firstLine")
  assert.equal("firstLine" in magpie, false)
  assert.equal(provider.systemPrompt.source, "用户可改，未设置；%USERPROFILE%\\.workrally\\agents\\personal\\PERSONA.md；客户端「个性化 → 人设描述」可编辑")
})

test("没有 maxConcurrency 与 carries", () => {
  assert.equal(magpie.maxConcurrency, undefined)
  assert.equal(magpie.carries, undefined)
})
