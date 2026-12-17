import test, { afterEach } from "node:test"
import assert from "node:assert/strict"

import { createVideo, generateImages, getVideo, speech, videoContent } from "../src/tasks.mjs"
import { CAPABILITIES } from "../src/config.mjs"

const AUTH = { cookie: "koa:sess=a; zaccesstoken=b" }
const originalFetch = globalThis.fetch
let restoreFetch = null
let calls = []

function envelope(response) {
  return new Response(JSON.stringify({ retCode: 0, error: { code: 0, message: "" }, response }), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  })
}

function jsonResponse(value) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  })
}

function stubRoutes(routes) {
  calls = []
  globalThis.fetch = async (input, init = {}) => {
    const request = new Request(input, init)
    const key = `${request.method} ${new URL(request.url).pathname}`
    calls.push(key)
    const route = routes[key]
    if (!route) throw new Error(`未预期的请求：${key}`)
    return route(request)
  }
  restoreFetch = () => {
    globalThis.fetch = originalFetch
  }
}

function baseRoutes({ tasks, taskResponse, assets = [] }) {
  return {
    "POST /zenstudio/api/trpc/TaskTrafficOrchestrator/GetTaskModelList": () => envelope({ models: [] }),
    "GET /zenstudio/api/user": () => jsonResponse({ code: 0, userInfo: { corp: { id: "corp-1" } } }),
    "POST /zenstudio/api/trpc/Billing/Pricing": () => envelope({ overall_ok: true, results: [{ ok: true }] }),
    "POST /zenstudio/api/trpc/TaskGateway/BatchSubmitTask": () => envelope({ tasks }),
    "POST /zenstudio/api/trpc/TaskGateway/GetTask": taskResponse,
    "POST /zenstudio/api/trpc/TvShortSeries/GetPersonAssets": () => envelope({ assets }),
  }
}

afterEach(() => {
  restoreFetch?.()
  restoreFetch = null
  calls = []
})

test("生图 提交→轮询→取资产 成功链路", async () => {
  stubRoutes(
    baseRoutes({
      tasks: [{ task_id: "t-1" }],
      taskResponse: () =>
        envelope({ task: { business_state: "state_finished", task_output: JSON.stringify({ artifacts: ["asset-1"] }) } }),
      assets: [{ id: "asset-1", asset_details: { download_url: "https://cdn.example/asset-1.png" } }],
    }),
  )
  const response = await generateImages({ auth: AUTH, body: { model: "image-model", prompt: "一只猫", n: 1 } })
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal(typeof payload.created, "number")
  assert.deepEqual(payload.data, [{ url: "https://cdn.example/asset-1.png" }])
  assert.equal("pending" in payload, false)
})

test("单张失败整体返回 502 api_error", async () => {
  stubRoutes(
    baseRoutes({
      tasks: [{ task_id: "t-bad" }, { task_id: "t-ok" }],
      taskResponse: async (request) => {
        const body = JSON.parse(await request.text())
        if (body.task_id === "t-bad") {
          return envelope({ task: { business_state: "state_failed", error_code: "7", error_message: "生成失败" } })
        }
        return envelope({ task: { business_state: "state_finished", task_output: JSON.stringify({ outputs: ["https://cdn.example/ok.png"] }) } })
      },
    }),
  )
  const response = await generateImages({ auth: AUTH, body: { model: "image-model", prompt: "两只猫", n: 2 } })
  assert.equal(response.status, 502)
  const payload = await response.json()
  assert.equal(payload.error.type, "api_error")
  assert.match(payload.error.message, /^图片生成失败：/)
})

test("视频 POST 立即返回 id 与 queued", async () => {
  stubRoutes(baseRoutes({ tasks: [{ task_id: "v-1" }], taskResponse: () => envelope({ task: {} }) }))
  const response = await createVideo({ auth: AUTH, body: { model: "video-model", prompt: "海浪", seconds: 5 } })
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal(payload.id, "v-1")
  assert.equal(payload.status, "queued")
  assert.equal(payload.object, "video")
  assert.equal(calls.includes("POST /zenstudio/api/trpc/TaskGateway/GetTask"), false)
})

function capturingRoutes(captured) {
  return {
    ...baseRoutes({ tasks: [{ task_id: "v-1" }], taskResponse: () => envelope({ task: {} }) }),
    "POST /zenstudio/api/trpc/TaskGateway/BatchSubmitTask": async (request) => {
      captured.push(JSON.parse(await request.text()))
      return envelope({ tasks: [{ task_id: "v-1" }] })
    },
  }
}

test("视频参考图走 reference_to_video + 304", async () => {
  const captured = []
  stubRoutes(capturingRoutes(captured))
  const response = await createVideo({
    auth: AUTH,
    body: { model: "video-model", prompt: "参考", reference_images: ["https://cdn.example/ref.png"] },
  })
  assert.equal(response.status, 200)
  const submitted = captured[0]
  assert.equal(submitted.graph_template, "reference_to_video")
  const graphInput = JSON.parse(submitted.graph_input)
  assert.equal(graphInput.mode, 304)
  assert.deepEqual(graphInput.ref_images, ["https://cdn.example/ref.png"])
  assert.equal(graphInput.enable_sound, true)
})

test("视频首尾帧走 image_to_video + 303", async () => {
  const captured = []
  stubRoutes(capturingRoutes(captured))
  const response = await createVideo({
    auth: AUTH,
    body: {
      model: "video-model",
      prompt: "首尾帧",
      input_reference: "https://cdn.example/first.png",
      last_frame: "https://cdn.example/last.png",
    },
  })
  assert.equal(response.status, 200)
  const submitted = captured[0]
  assert.equal(submitted.graph_template, "image_to_video")
  const graphInput = JSON.parse(submitted.graph_input)
  assert.equal(graphInput.mode, 303)
  assert.equal(graphInput.frames.length, 2)
  assert.deepEqual(graphInput.frames[0].frame_index, { current_frame: 1, total_frames: 2 })
})

test("视频默认走 image_to_video + 302，enable_sound 缺省 true", async () => {
  const captured = []
  stubRoutes(capturingRoutes(captured))
  const response = await createVideo({ auth: AUTH, body: { model: "video-model", prompt: "海浪" } })
  assert.equal(response.status, 200)
  const submitted = captured[0]
  assert.equal(submitted.graph_template, "image_to_video")
  const graphInput = JSON.parse(submitted.graph_input)
  assert.equal(graphInput.mode, 302)
  assert.equal(graphInput.enable_sound, true)

  const muted = []
  stubRoutes(capturingRoutes(muted))
  await createVideo({ auth: AUTH, body: { model: "video-model", prompt: "海浪", enable_sound: false } })
  assert.equal(JSON.parse(muted[0].graph_input).enable_sound, false)
})

test("getVideo 状态映射四种", async () => {
  const states = [
    ["state_finished", "completed"],
    ["state_failed", "failed"],
    ["state_pre_process", "queued"],
    ["state_running", "in_progress"],
  ]
  for (const [state, expected] of states) {
    stubRoutes({
      "POST /zenstudio/api/trpc/TaskGateway/GetTask": () =>
        envelope({ task: { business_state: state, error_code: state === "state_failed" ? "9" : null } }),
    })
    const response = await getVideo({ auth: AUTH, id: `video-${state}` })
    assert.equal(response.status, 200)
    const payload = await response.json()
    assert.equal(payload.status, expected, `${state} 应映射为 ${expected}`)
  }
})

test("videoContent 未完成返回 409", async () => {
  stubRoutes({
    "POST /zenstudio/api/trpc/TaskGateway/GetTask": () => envelope({ task: { business_state: "state_running" } }),
  })
  const response = await videoContent({ auth: AUTH, id: "video-running" })
  assert.equal(response.status, 409)
})

test("任务不存在返回 404", async () => {
  const missing = () =>
    new Response(JSON.stringify({ retCode: 0, error: { code: 200006, message: "任务不存在" }, response: {} }), {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    })
  stubRoutes({ "POST /zenstudio/api/trpc/TaskGateway/GetTask": missing })
  assert.equal((await getVideo({ auth: AUTH, id: "missing" })).status, 404)
  assert.equal((await videoContent({ auth: AUTH, id: "missing" })).status, 404)
})

test("未知音频模型不本地拒绝，交上游询价判定", async () => {
  stubRoutes({
    "POST /zenstudio/api/trpc/TaskTrafficOrchestrator/GetTaskModelList": () => envelope({ models: [] }),
    "GET /zenstudio/api/user": () => jsonResponse({ code: 0, userInfo: { corp: { id: "corp-1" } } }),
    "POST /zenstudio/api/trpc/Billing/Pricing": () => envelope({ overall_ok: false, results: [] }),
  })
  const response = await speech({ auth: AUTH, body: { model: "unknown-audio-model", input: "你好", voice: "default" } })
  assert.equal(response.status, 402)
  assert.equal(response.headers.get("x-magpie-sign-in"), "kept")
})

test("getVideo 缺少创建记录时把 raw 视频模型解析为公开 id，无法解析时不泄漏 raw id", async () => {
  const rawVideoId = "rawvideo123"
  stubRoutes({
    "POST /zenstudio/api/trpc/TaskGateway/GetTask": () =>
      envelope({ task: { business_state: "state_running", model: rawVideoId } }),
    "POST /zenstudio/api/trpc/TaskTrafficOrchestrator/GetTaskModelList": () =>
      envelope({
        models: [
          {
            id: rawVideoId,
            name: "Rally Video Test",
            capabilities: [CAPABILITIES.video[0]],
          },
        ],
      }),
  })
  const resolved = await (await getVideo({ auth: AUTH, id: "video-model-resolve-1" })).json()
  assert.equal(resolved.model, "rally-video-test")

  stubRoutes({
    "POST /zenstudio/api/trpc/TaskGateway/GetTask": () =>
      envelope({ task: { business_state: "state_running", model: "unknownraw999" } }),
    "POST /zenstudio/api/trpc/TaskTrafficOrchestrator/GetTaskModelList": () => envelope({ models: [] }),
  })
  const unresolved = await (await getVideo({ auth: AUTH, id: "video-model-resolve-2" })).json()
  assert.equal(unresolved.model, "")
  assert.equal(JSON.stringify(unresolved).includes("unknownraw999"), false)
})
