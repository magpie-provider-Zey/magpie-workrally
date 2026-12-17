import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { _internal, awaitLogin, importAccounts, importFromLocal, methods } from "../src/login.mjs"
import { clientDirectory, provider } from "../src/manifest.mjs"

const BROWSER_NAME_PATTERN = /chrome|chromium|edge|quark|夸克|360|safari/i
const ACCOUNT_FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/account.raw.json", import.meta.url), "utf8"))

test("登录方式有两项且顺序固定", () => {
  assert.equal(methods.length, 2)
  assert.deepEqual(
    methods.map((method) => method.label),
    ["浏览器登录", "从本机导入"],
  )
})

test("登录 label 不含浏览器名", () => {
  for (const method of methods) {
    assert.equal(BROWSER_NAME_PATTERN.test(method.label), false, `label 含浏览器名：${method.label}`)
  }
})

test("浏览器登录在前且本机导入是 api 方式", () => {
  assert.equal(methods[0].type, "oauth")
  assert.equal(typeof methods[0].authorize, "function")
  assert.equal(methods[1].type, "api")
})

test("本机导入无输入框，keyless 且带 authorize", () => {
  const method = methods[1]
  assert.equal(method.keyless, true)
  assert.equal("placeholder" in method, false, "本机导入不应要求粘贴")
  assert.equal(typeof method.authorize, "function")
  assert.equal(method.labels.en, "Import from this computer")
})

test("本机导入 authorize 返回单个结果对象，不是数组", async () => {
  const fakeAccount = { type: "success", cookie: "koa:sess=a; zaccesstoken=b", accountId: "甲", uid: "u:c", corpId: "c", name: "甲" }
  let receivedSignal
  const injected = _internal.createLoginMethods({
    importLocal: async ({ signal } = {}) => {
      receivedSignal = signal
      return fakeAccount
    },
  })
  const controller = new AbortController()
  const result = await injected[1].authorize([], { signal: controller.signal })
  assert.equal(Array.isArray(result), false)
  assert.deepEqual(result, fakeAccount)
  assert.equal(receivedSignal, controller.signal)
})

test("本机导入 authorize 捕获异常返回 failed 对象", async () => {
  const injected = _internal.createLoginMethods({
    importLocal: async () => {
      throw new Error("读取失败")
    },
  })
  const result = await injected[1].authorize([], {})
  assert.equal(Array.isArray(result), false)
  assert.equal(result.type, "failed")
  assert.equal(result.error, "读取失败")
})

test("本机导入用清单 clientDirectory 拼目录，不用显示名", async () => {
  const sandbox = mkdtempSync(join(tmpdir(), "magpie-workrally-test-"))
  try {
    const result = await importFromLocal({ platform: "win32", env: { APPDATA: sandbox }, homeDirectory: sandbox })
    assert.equal(Array.isArray(result), false)
    assert.equal(result.type, "failed")
    assert.equal(result.error.includes(join(sandbox, "WorkRally")), true, result.error)
  } finally {
    rmSync(sandbox, { recursive: true, force: true })
  }
})

test("clientDirectory 返回 WorkRally 且与 provider.name 解耦", () => {
  assert.equal(clientDirectory(), "WorkRally")
  assert.equal(provider.clientDirectory, "WorkRally")
  assert.equal(clientDirectory({ name: "改名后的显示名", clientDirectory: "WorkRally" }), "WorkRally")
  assert.equal(clientDirectory({ name: "改名后的显示名" }), "改名后的显示名")
  assert.throws(() => clientDirectory({}), /name/)
})

function withImmediateTimers(run) {
  const originalSetTimeout = globalThis.setTimeout
  globalThis.setTimeout = (callback) => {
    queueMicrotask(callback)
    return 0
  }
  return run().finally(() => {
    globalThis.setTimeout = originalSetTimeout
  })
}

test("awaitLogin 连续 3 次读到 0 个页面判定窗口已关闭", async () => {
  let probes = 0
  const result = await withImmediateTimers(() =>
    awaitLogin({
      port: 1,
      probe: async () => {
        probes += 1
        return { reachable: true, pageCount: 0 }
      },
    }),
  )
  assert.equal(result.account, undefined)
  assert.equal(result.error, "登录窗口已关闭，请重新登录")
  assert.equal(probes, 3)
})

test("awaitLogin 连续 2 次空页面后恢复有页面则不判定关闭", async () => {
  const pageCounts = [0, 0, 1]
  const controller = new AbortController()
  let probes = 0
  const result = await withImmediateTimers(() =>
    awaitLogin({
      port: 1,
      signal: controller.signal,
      probe: async () => {
        const pageCount = pageCounts[probes] ?? 1
        probes += 1
        if (probes === pageCounts.length) controller.abort()
        return { reachable: true, pageCount }
      },
    }),
  )
  assert.equal(probes, 3)
  assert.notEqual(result.error, "登录窗口已关闭，请重新登录")
})

function withStubFetch(handler, run) {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input, init = {}) => handler(new Request(input, init))
  return run().finally(() => {
    globalThis.fetch = originalFetch
  })
}

test("auth.import 接受 Cookie 串返回数组", async () => {
  const results = await withStubFetch(
    () => new Response(JSON.stringify({ code: 401 }), { status: 401 }),
    () => importAccounts(["koa:sess=a; zaccesstoken=b", "koa:sess=c; zaccesstoken=d"]),
  )
  assert.equal(Array.isArray(results), true)
  assert.equal(results.length, 2)
  assert.equal(results[0].type, "failed")
})

test("auth.import 接受导出账号 JSON 返回数组", async () => {
  const exported = JSON.stringify({ [provider.id]: { "u1:c1": { cookie: "koa:sess=a; zaccesstoken=b" } } })
  const results = await withStubFetch(
    () =>
      new Response(
        JSON.stringify({ code: 0, userInfo: { self: { id: "u1", name: "甲" }, corp: { id: "c1", name: "企业" } } }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    () => importAccounts([exported]),
  )
  assert.equal(Array.isArray(results), true)
  assert.equal(results.length, 1)
  assert.equal(results[0].type, "success")
  assert.equal(results[0].accountId, "甲")
  assert.equal(results[0].uid, "u1:c1")
})

function withUserResponse(payload, run) {
  return withStubFetch(
    () => new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } }),
    run,
  )
}

test("账号卡片用昵称，uid 是账号 id:企业 id", async () => {
  const [account] = await withUserResponse(ACCOUNT_FIXTURE, () => importAccounts(["koa:sess=a; zaccesstoken=b"]))
  assert.equal(account.type, "success")
  assert.equal(account.accountId, "baijiu")
  assert.equal(account.name, "baijiu")
  assert.equal(account.corpId, "3wmxy08kjt7tku6h5ne47pg")
  assert.equal(account.uid, "01em80qfviehwsohoben39q:3wmxy08kjt7tku6h5ne47pg")
  assert.equal(account.uid.includes(":"), true)
  assert.notEqual(account.accountId, account.uid)
})

test("昵称缺失时 accountId 取稳定 id 前 8 位，不是完整 uid:corpId", async () => {
  const payload = {
    code: 0,
    userInfo: { corp: { id: "corpidentifier", self: { id: "memberidentifier", name: "" }, name: "" } },
  }
  const [account] = await withUserResponse(payload, () => importAccounts(["koa:sess=a; zaccesstoken=b"]))
  assert.equal(account.accountId, "memberid")
  assert.equal(account.accountId.length, 8)
  assert.equal(account.uid, "memberidentifier:corpidentifier")
})

test("昵称优先级：corp.self.name 先于顶层 self.name 与 profile.nickname", async () => {
  const payload = {
    code: 0,
    userInfo: {
      corp: { id: "c1", name: "企业名", self: { id: "u1", name: "企业成员名" } },
      self: { name: "顶层用户名" },
      profile: { nickname: "个人昵称" },
    },
  }
  const [account] = await withUserResponse(payload, () => importAccounts(["koa:sess=a; zaccesstoken=b"]))
  assert.equal(account.accountId, "企业成员名")
  assert.equal(account.uid, "u1:c1")
})

const LOCKED_COOKIE_DATABASE = "C:\\ProgramData\\WorkRally\\Network\\Cookies"

function busyError() {
  return Object.assign(new Error("EBUSY: resource busy or locked, open"), { code: "EBUSY" })
}

function cookieRowsOf(name) {
  return [{ host_key: "workrally.qq.com", name, encrypted_hex: "763130", value: "" }]
}

test("原库被客户端占用（EBUSY）时直读后续方式取到数据，不做复制", async () => {
  let copied = false
  const values = await _internal.readCookieValues({
    cookieDatabase: LOCKED_COOKIE_DATABASE,
    decryptValue: () => "session-value",
    readers: [
      { id: "bun:sqlite", label: "bun:sqlite 只读打开", query: async () => { throw busyError() } },
      { id: "node:sqlite", label: "node:sqlite 只读打开", query: async () => cookieRowsOf("koa:sess") },
      { id: "sqlite3", label: "sqlite3 命令行只读查询", query: async () => { throw busyError() } },
    ],
    copyDatabase: () => {
      copied = true
      throw busyError()
    },
  })
  assert.equal(copied, false)
  assert.equal(values.get("koa:sess"), "session-value")
})

test("所有直读方式都 EBUSY 时用内存复制副本读到数据，并删除临时目录", async () => {
  const temporaryDirectory = mkdtempSync(join(tmpdir(), "magpie-workrally-copy-"))
  const copiedDatabase = join(temporaryDirectory, "Cookies")
  const readers = [
    {
      id: "bun:sqlite",
      label: "bun:sqlite 只读打开",
      query: async (file) => {
        if (file !== copiedDatabase) throw busyError()
        return cookieRowsOf("koa:sess")
      },
    },
    {
      id: "node:sqlite",
      label: "node:sqlite 只读打开",
      query: async (file) => {
        if (file !== copiedDatabase) throw busyError()
        return cookieRowsOf("koa:sess")
      },
    },
    { id: "sqlite3", label: "sqlite3 命令行只读查询", query: async () => { throw busyError() } },
  ]
  const values = await _internal.readCookieValues({
    cookieDatabase: LOCKED_COOKIE_DATABASE,
    decryptValue: () => "copied-value",
    readers,
    copyDatabase: (file) => {
      assert.equal(file, LOCKED_COOKIE_DATABASE)
      return temporaryDirectory
    },
  })
  assert.equal(values.get("koa:sess"), "copied-value")
  assert.equal(existsSync(temporaryDirectory), false)
})

test("四种读取方式全失败时报错含路径被占用与已尝试方式，并重试 2 次", async () => {
  let attempts = 0
  const waits = []
  await assert.rejects(
    () =>
      _internal.readCookieValues({
        cookieDatabase: LOCKED_COOKIE_DATABASE,
        decryptValue: () => "unused",
        readers: [
          { id: "bun:sqlite", label: "bun:sqlite 只读打开", query: async () => { attempts += 1; throw busyError() } },
          { id: "node:sqlite", label: "node:sqlite 只读打开", query: async () => { throw busyError() } },
          { id: "sqlite3", label: "sqlite3 命令行只读查询", query: async () => { throw busyError() } },
        ],
        copyDatabase: () => {
          throw busyError()
        },
        wait: async (milliseconds) => {
          waits.push(milliseconds)
        },
      }),
    (error) => {
      assert.equal(error.code, "sqlite_locked")
      assert.equal(error.message.includes(`${LOCKED_COOKIE_DATABASE} 被客户端占用，请关闭后重试`), true, error.message)
      for (const label of ["bun:sqlite 只读打开", "node:sqlite 只读打开", "sqlite3 命令行只读查询", "内存复制副本"]) {
        assert.equal(error.message.includes(label), true, `缺少 ${label}：${error.message}`)
      }
      assert.equal(error.message.includes("EBUSY"), true, error.message)
      return true
    },
  )
  assert.equal(attempts, 3, "首次 + 重试 2 次")
  assert.deepEqual(waits, [300, 300], "重试间隔 300ms")
})

test("客户端占用文件时重试 2 次后读到数据", async () => {
  let attempts = 0
  const values = await _internal.readCookieValues({
    cookieDatabase: LOCKED_COOKIE_DATABASE,
    decryptValue: () => "session-value",
    readers: [
      {
        id: "bun:sqlite",
        label: "bun:sqlite 只读打开",
        query: async () => {
          attempts += 1
          if (attempts < 3) throw busyError()
          return cookieRowsOf("koa:sess")
        },
      },
    ],
    copyDatabase: () => {
      throw busyError()
    },
    wait: async () => {},
  })
  assert.equal(attempts, 3)
  assert.equal(values.get("koa:sess"), "session-value")
})

test("多账号导入并发上限 8", async () => {
  const cookies = Array.from({ length: 24 }, (_, index) => `koa:sess=s${index}; zaccesstoken=t${index}`)
  let inFlight = 0
  let peak = 0
  await withStubFetch(
    async () => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight -= 1
      return new Response(
        JSON.stringify({ code: 0, userInfo: { self: { id: "u", name: "甲" }, corp: { id: "c", name: "企业" } } }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    },
    async () => {
      const results = await importAccounts(cookies)
      assert.equal(results.length, 24)
      assert.equal(results.every((result) => result.type === "success"), true)
    },
  )
  assert.ok(peak <= 8, `并发峰值 ${peak} 超过 8`)
  assert.ok(peak > 1, `并发峰值 ${peak}，仍是串行`)
})
