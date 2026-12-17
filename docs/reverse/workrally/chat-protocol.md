# WorkRally 0.9.27 桌面端聊天协议结论（纯静态逆向）

证据等级：**[实证]** 直接读到 / **[推断]** 由代码结构推出、未直接见常量 / **[未决]** 查过但没读到。
路径缩写：`main.js` = `asar/.vite/build/main.js`；`kernel` = `asar/node_modules/@tencent/workrally-agent-kernel/dist/index.js`；`RW` = `.vite/renderer/main_window/assets/main-Cn3QhKuG.js`；`CC` = `.vite/build/built-in-apps/cloud-canvas/ui/dist/assets/`。
行:列均指该文件内字符行列。

---

## 1. `POST /api/llmproxy/chat/completions`

| 项 | 结论 | 证据 | 等级 |
|---|---|---|---|
| 地址 | `POST ${SERVER_URL}/api/llmproxy/chat/completions`，`SERVER_URL=https://workrally.qq.com` | `main.js:1708:2348`（`SU=()=>ys.getLlmProxyUrl()`）、`main.js:1708:2375`（`Hrt=()=>\`${SU().replace(/\/$/,"")}/chat/completions\``） | 实证 |
| 调用方 | 主 Agent 的模型传输层 `model.port`：`url:Hrt()`，`fetchImpl:cme(...)` | `main.js:3219:2550`、`main.js:3219:2639` | 实证 |
| 请求头（全量） | `content-type: application/json`；`authorization: Bearer rally-proxy`（占位串，鉴权实际靠 Cookie）；`Channel: desktop`；`X-Client-Version: 0.9.27`；`Venus-Session-Id: <threadId>`（重试加 `-failover-<attempt>-<ts36>`）；`traceparent: 00-<32hex traceId>-<16hex spanId>-01`；`Cookie: <defaultSession 中 server 域 Cookie 串>`；仅第 2 次传输尝试追加 `Connection: close` | `main.js:3219:2603`（Bearer）、`main.js:1711:6783`（`ain="0.9.27"` 后接 `_2={Channel:"desktop","X-Client-Version":ain}`）、`main.js:1880:2538`、`main.js:1880:2634`、`main.js:1880:2830`、`main.js:1880:2977`（Cookie） | 实证 |
| UA / Origin / Referer | 代码不设置任何 UA、Origin、Referer；请求由 undici `fetch` 发出 | 拦截器只写上述头，`main.js:1880:2500-3000`；无 `user-agent` 设置在 llmproxy 路径 | 实证（未设置）/ 推断（实际为 undici 默认 UA，无 Origin/Referer） |
| 请求体顶层（主 Agent，标准 chat） | `model`、`messages`、`stream:true`、`stream_options:{include_usage:true}`、`tools[]`、`tool_choice:"auto"|"none"`、`max_tokens`（可选）、`reasoning_effort`（思考模型且档位非空时） | kernel `dist/index.js:49:749`（`i={model:e.model.modelId,messages:o,stream:!0,stream_options:{include_usage:!0},...}`） | 实证 |
| 请求体附加（`model.port` 追加） | `temperature`（按模型族算）、`max_tokens` 归一（默认 8192）、适配器参数 `thinking_enabled`/`enable_thinking`/`thinking:{type}`/`reasoning_effort`、计费字段 `project_id`/`session_id`/`run_id`/`agent_id`/`agentId`/`source`/`query` | `main.js:3219:1503`（`u.max_tokens=z_(...)`）、`main.js:3219:2183`（`Ghe(p)`）、`main.js:3219:2288`（`Object.assign(u,await rst(...))`）、`main.js:1711:3080`（`Ghe`） | 实证 |
| 请求体规范化（发前 `wcn`） | 依次：不支持 reasoning_effort 的模型删该字段；思考模式强制 `temperature=1` 并删 `top_p`；`*-external` 强制 `temperature=1`；`gpt-5+` 强制 `temperature=1` 且 `max_tokens`→`max_completion_tokens`；Claude 系删 `temperature`；思考模式下 `tool_choice` 的 `required/any/object` 改 `auto`；Gemini 清洗 schema 与 `thought_signature`；`content:null` 修成 `""`/`" "` | `main.js:1879:5154`（`wcn` 管线）、`main.js:1879:3712`（`max_completion_tokens` 改名）、`main.js:1879:1920`（`ccn="skip_thought_signature_validator"`） | 实证 |
| `model` 取值来源 | 等于模型目录项 `apiModelName ?? id`。内置模型 `apiModelName = id`，即与 `desktopModels` 的 `id` 完全相同字符串；自定义模型用 `models.json` 的 `name`。`-external` 后缀原样保留 | `main.js:3219:6`（`LAt`）、`main.js:1880:10843` 区（`buildBuiltinModels` 里 `apiModelName:n.id`）、自定义分支 `apiModelName:o`（`o=n.name??n.id`） | 实证 |
| 响应形态 | SSE：`data: {json}` 行 + 终止 `data: [DONE]`。拦截器只识别 `data:` 与 `[DONE]`，不派发 `event:` 名（其他行原样透传） | `main.js:1873:2033`（`ncn`） | 实证 |
| delta 结构 | `choices[].delta`（或 `message`）：`{role, content, reasoning_content, tool_calls:[{index,id,function:{name,arguments}}]}`；`content` 可为字符串或 `[{type:"text"|"venus_multimodal_url",...}]`；`choices[].finish_reason` | `main.js:1873:888`（`Xst`）、kernel `:39:6242`（`yt`） | 实证 |
| finish_reason | 别名归一：`STOP→stop`、`LENGTH→length`、`CONTENT_FILTER→content_filter`、`TOOL_CALLS→tool_calls`、`FUNCTION_CALL→function_call` | `main.js:1873:768`（`tcn` 表）、kernel `Ry` 同表 | 实证 |
| usage | `usage.prompt_tokens|input_tokens`、`completion_tokens|output_tokens`、`total_tokens`、`prompt_tokens_details.{cached_tokens,cache_read_tokens,cache_creation_tokens}`、`completion_tokens_details.reasoning_tokens`；chunk 根另有 `cost` | kernel `:1:6451`（`Hr`）、`main.js:1873:888`（`Zst` 读 `cost??usage.cost`） | 实证 |
| 错误体 | `{error:{message,code,type,status}}` 或 `{code,msg}` 信封；SSE 内也可出现 `{error:...}`（流中抛错） | kernel `:39:8000`（`y?.error`）、`main.js:1858:1584`（`iB` 读 `error.code/type/message`、`code/msg`） | 实证 |
| 429 语义 | 429 且正文命中 `quota_exceeded|insufficient_quota|insufficient_balance|额度已用尽|额度不足|积分不足|用尽|余额不足|配额不足` → 判 `quota_rejected`，**不重试**（`ame`=429&&vun → 视为非瞬时）；429 但无额度文案（如 `rate_limited`）→ `request_rate_limited`，瞬时重试 | `main.js:1857:26757`（`vun` 正则）、`main.js:1857:27077`（`Gst`） | 实证 |
| 402 语义 | 客户端无 402 专用分支；业务语义由错误码承载（`billing_precheck_failed`/`billing_charge_failed`/`quota_rejected`） | `main.js:1857:28635`（`Sun` 表）、`main.js:1858:1584`（`iB` 的 `billing_error` 分支） | 实证 |
| 401 语义 | 信封 `{"code":"401","msg":"登录失效，请重新登录！"}` → `authentication_failed`；`error.type=authentication_error` 同判 | `main.js:1857:30309`（`Oun/Run` 识别）、`main.js:1858:1584` | 实证 |
| 403 语义 | 信封 `{"code":"403","msg":"当前登录IP不支持该应用"}` → `permission_denied` 且 `error_subreason=enterprise_access_denied`；`error.type=permission_error` 同判 | 同上 | 实证 |
| 其他错误码 | `daily_quota_exceeded`（原文正则：`今日积分额度已用尽（已用 X / 上限 Y），次日 00:00 自动重置；如需提升请联系管理员。`）、`rate_limited`→`请求过于频繁（每 N 秒最多 M 次），请稍后重试。`、`model_unavailable`（`-1` + `当前不允许使用该模型`/`不支持的模型: X`）、`context_length_exceeded`、`too_many_images`、`media_constraint`(code `413101`)、`request_payload_too_large`、`service_unavailable`、`bad_gateway`、`request_timeout`、`request_interrupted`、`connection_error` | `main.js:1858:1584`（`iB` 全流程）、`Sun` 中文映射 `main.js:1857:28635` | 实证 |
| 传输重试 | 总尝试 2（`pz=2`），指数退避基数 350ms；仅对瞬时（`Gst`）错误重试；`-failover` 只改 `Venus-Session-Id` | `main.js:1857:26617`（`pz=2`）、`main.js:1857:27389`（`Tun`） | 实证 |
| gpt-6+ 特例 | `gpt-6-astra|gpt-6.1-sol` 等 `gpt-6+` 把 URL 改写成 `/v1/responses`，请求体改写为 `{model,input,stream,store,prompt_cache_options:{ttl:"30m"},reasoning,max_output_tokens,tools,tool_choice,parallel_tool_calls,...计费字段}`，响应再转回 chat 形状 | `main.js:1858:8357`（`Kst`）、`main.js:1858:8462`（`Qun`）、`Kun`（`:1858:11000` 区）、`Yun`（`:1858:12200` 区） | 实证 |

---

## 2. 会话行为

| 项 | 结论 | 证据 | 等级 |
|---|---|---|---|
| 会话建立 | thread 只建一次（`thread/start`），后续轮次复用；每轮采样是**新的 HTTP POST**，不是长连接 | `main.js:4040:28899`（`Hsr`→`turn/start`） | 实证 |
| 会话 id 字段名 | 请求体 `session_id`；值 = threadId（`HD(threadId)` 剥掉 `-failover-` 与 `:` 后缀）；同批注入 `project_id`、`run_id`、`agent_id`、`agentId`、`source`、`query` | `main.js:3219:2288`（注入点）、`main.js:1711`（`rst` `:1711:6339`、`oin`/`o7` 同段） | 实证 |
| 另两个会话头/字段 | HTTP 头 `Venus-Session-Id` = 同一 threadId；`x-should-retry` 由客户端在合成错误响应上置 `false` | `main.js:1880:2634`、`main.js:1880:157`（`vcn`，`x-should-retry` 在 `:1880:396`） | 实证 |
| 历史传法 | **全量**：每轮把该 thread 的 item 列表整体转成 `messages` 再发；不是增量 | kernel `:49:749`（`messages:o`，`o` 由 `nd(t,...)` 全量转换）、kernel `:48:6870`（`nd`） | 实证 |
| messages 顺序 | `[ {role:"system",content:<prompt>}, ...历史消息, (可选)appendedInstruction 作为 user ]` | kernel `:49:749` | 实证 |
| 上下文裁剪 1：token 预算 | `TokenBudget`：`effectiveWindow = contextWindow - summaryReserve - fixedOverhead(tools)`；`shouldTriggerCompaction`、`getAutoCompactThreshold`（按比例+上限）、`getCompactionTargetTokens`、`microCompact` 分级判定 | `main.js:4346:5000-7600`（`ilr` 类全量方法） | 实证（机制）/ 推断（各比例常量取值，未在同一处读到字面量） |
| 上下文裁剪 2：压缩 | 触顶后走 `thread/compact/start`，产出 `context_compaction` item 覆盖旧 item | `main.js:4040`（`thread/compact/start` 注册）、kernel `:49:1576`（`context_compaction` 项） | 实证 |
| 上下文裁剪 3：请求体字节预算 | 请求体 > 24MB（`25165824`）时，从**最早**的内联图片开始用 `{type:"text",text:"[图片已省略]"}` 替换，直到达标 | kernel `:48:2513`（`Zl`） | 实证 |
| 上下文裁剪 4：旧截图 | 工具返回的截图只保留最新 2 张（`tre=2`），更早的替换为 `[screenshot pruned: superseded by a newer screenshot]`；保留声明记在工具 meta `workrally/imageRetention=latest` | `main.js:3217:2339-2376`、`main.js:3217:2200` 区（`$Vn`） | 实证 |
| 流式中再发消息 | 走 `turn/steer`：要求 `threadId + expectedTurnId + clientUserMessageId`，校验该轮仍 running 且 turnId 匹配、队列里能找到该提交，然后注入当前轮（`YAe(...,!0)`），并记 `pendingSteerId`；同一轮只保留一条 pending steer（新 steer 会先取消旧的） | `main.js:4040:29141`（`zsr`） | 实证 |
| 流式中取消 steer | `turn/steer/cancel`（`threadId + clientUserMessageId`） | `main.js:4040:29946`（`Wsr`） | 实证 |
| 排队 | `thread/queue/add|list|update|delete|reorder|start`；mailbox `_o` 带 `source:"steer"`、`triggersTurn`、`clientUserMessageId` | `main.js:4040:31100` 区（方法注册）、kernel `:31:7013`（`_o`） | 实证 |
| 中断 | `turn/interrupt` → 停旁路、`agent.abort(threadId,"interrupted")`、`cancelRequestsForThread`，返回 `status:"interrupted"` | `main.js:4040:28629`（`qsr`） | 实证 |
| 取消原语 | 传输层是标准 `AbortController`/`AbortSignal`：请求带 `signal`，拦截器检查 `f.signal?.aborted`，首包/读流阶段断流抛 `FetchFailoverError`；无自定义取消协议 | `main.js:1880:2500` 区、`main.js:1857:28209`（`Eun`）、kernel `:34:354` | 实证 |

---

## 3. 附件与图片

| 项 | 结论 | 证据 | 等级 |
|---|---|---|---|
| 图片在 messages 里的形态 | `{"type":"image_url","image_url":{"url":"<url>"}}`（`url` 可为 `data:<mime>;base64,...` 或 https）；不是独立字段 | kernel `:48:5628`（`Zy`）、`main.js:221:775`（`$de`：`source_type:"base64"+mime_type` → `data:` URI） | 实证 |
| 本地图片发送链路 | `mediaPrep.shrinkDataUrl`（sharp 压缩）→ `mediaPrep.upload`（上传云素材，得 `asset://<id>`）→ 发请求前把 `asset://<id>` 解析成真实 https URL；解析失败降级为文本 `[图片已失效]` | `main.js:1269:143`（`_Jt`）、`main.js:3077:4070`（`Dzn` 产出 `asset://`）、`main.js:3217:3690`（`SAt`/`WVn` 解析 `asset://`，缓存 600s/未命中 300s/上限 200 条） | 实证 |
| 素材上传接口 | `POST /zenstudio/api/trpc/ZenvideoUserManager/GetTmpToken` 取 COS 临时凭据（body `{file_name,type,uploader_channel:"anime"}`），再用 COS SDK 直传，返回 `https://<cdn_path>/<key>`；Agent 图片上传带 meta `{channel:"desktop_agent",status:3}` | `main.js:2778:88647`（`GetTmpToken`）、`main.js:3075:41301`（`Myt`：`uploadFile`+`cdn_path`）、`main.js:3075:47733`（`zHn`） | 实证 |
| 是否先上传换 URL | 是：有素材服务时先上传拿 `asset://id` 再解析为 URL；无素材服务（`mediaPrep` 缺省）时直接把入参 URL（含 data URI）放进 `image_url` | `main.js:1269:143`、`main.js:3077:4100`（`Nzn=process.env.AGENT_IMAGE_ASSET_UPLOAD!=="0"`，可关） | 实证 |
| 非图片附件 | 不注入模型：普通文件变文本标记 `[文件: <绝对路径>]`；粘贴文本 `[粘贴文本文件: <路径>]`；视频 `[视频文件路径: <路径>]`（支持视觉时附首帧 `image_url`）；图片另附 `[图片文件路径: <路径>]`。内容由 Agent 用工具读取 | `main.js:1269:434`（`kJt`）、`main.js:1274:12`（`IJt`）、`main.js:1265:128`（`Kie`） | 实证 |
| 模型不支持图片时 | 图片块被丢弃，改注入文本 `当前模型不能看图，这张截图未发送` / `[当前模型不支持图片输入，工具返回的图片未发送…]` | `main.js:1269:143`、kernel `:48:3481`（`zy`）、`:48:3521`（`Ky`） | 实证 |
| 支持的扩展名（附件分类白名单） | 图片 `.jpg .jpeg .png .gif .webp .bmp .svg`；视频 `.mp4 .mov .webm .avi .mkv .m4v`；音频 `.mp3 .wav .aac .m4a .flac .ogg` | `main.js:3075:47812`（`WHn/GHn/VHn`） | 实证 |
| 上传入站大小上限 | 单张图片压缩目标 `x3`；视频/音频按 `Y.MB` 常量门限（`32/100/50/10/50 MB` 一组） | `CC index-DxXhmBBP.js:2`（`32*Y.MB,100*Y.MB,50*Y.MB,10*Y.MB,...50*Y.MB`） | 实证（常量存在）/ 未决（各门限对应哪类媒体未逐一确认） |

---

## 4. thinking / reasoning

| 项 | 结论 | 证据 | 等级 |
|---|---|---|---|
| 流式字段名 | 响应 delta 用 `reasoning_content`（字符串，与 `content` 并列，增量拼接）；数组式 `content` 里等价形态是 `{type:"thinking",thinking:"..."}` | kernel `:39:6200`（`yt`）、`main.js:1873:888`（`Xst` 记 `reasoning_content`） | 实证 |
| 是否流式 | 是，逐 chunk 增量下发，无独立事件名 | 同上 | 实证 |
| 请求侧开关 | `thinking_enabled:true`（Claude/DeepSeek 系）、`enable_thinking:true|false`、`thinking:{type:"enabled"|"disabled"}`、`reasoning_effort:"low"|"medium"|"high"` | `main.js:1711:3080`（`Ghe`）、kernel `:48:1314`（`Ho` 注入 `enable_thinking`/`thinking`） | 实证 |
| 档位来源 | 目录项 `reasoningEfforts`/`defaultReasoningEffort`（`desktopModels.reasoning_effort` 映射）；缺省按模型名正则表（`hy3-preview`、`glm-5-thinking`、`minimax-m2.7`、`kimi-k2` 等） | `main.js:1711:3080`、`main.js:1880:10843` 区（`DKe`/`rM`） | 实证 |
| 思考模式约束 | 开 thinking 时 `temperature=1` 且删 `top_p`；`*-external` 强制 `temperature=1`；`reasoning_effort:"none"` 且非 gpt-6+ 时删字段 | `main.js:1879:2466`（`pcn`）、`main.js:3219:2200` 区（`l&&!Kst(a)&&delete u.reasoning_effort`） | 实证 |
| 回传 | 历史里 assistant 消息带 `reasoning_content`（不是 `reasoning_details`） | kernel `:48`（`nd` 的 `reasoning_content:c`）、kernel `:48:7160` | 实证 |

---

## 5. 工具调用

| 项 | 结论 | 证据 | 等级 |
|---|---|---|---|
| `tools` 形状 | `[{type:"function",function:{name,description,parameters}}]`（标准 OpenAI）；Claude 系额外给最后一个 tool 与最后一条 user/tool 消息加 `cache_control:{type:"ephemeral"}` | kernel `:49:749` + `main.js:1879:5154` 区（`dcn`：`Uae={type:"ephemeral"}`） | 实证 |
| `tool_choice` | `"auto"`（默认）/`"none"`（`toolMode==="disabled"`）；思考模式下 `required|any|object` 会被改成 `auto` | kernel `:49:749`、`main.js:1879:4574`（`ycn`） | 实证 |
| tools 数量 | `gpt-4.1` 且 tools > 25 时截断到 25 | `main.js:1880:1366`（`gpt-4.1` 工具截断，`H=25`） | 实证 |
| `tool_calls` 回传 | assistant 消息 `tool_calls:[{id,type:"function",function:{name,arguments}}]`，`arguments` 为 JSON 字符串；工具结果 `{role:"tool",tool_call_id,content}`；空 `tool_calls:[]` 会被删；畸形 `arguments` 会被修复 | kernel `:48:6870`（`nd` 的 `function_call`/`function_call_output`）、`main.js:1880`（剔空 `tool_calls`）、`main.js:1873:888`（`Zun` 修复） | 实证 |
| 工具执行位置 | 全部**本地**执行（文件、shell、MCP、内置插件、子智能体）；没有服务端内置搜索/代码执行工具的证据 | `main.js:3242:2700` 区（`contributions.tools`、`mcp`、`plugins`、`skills`） | 实证 |
| 工具延迟加载 | 超出模型工具上限时用 `tool_search` 激活（`<deferred_tools>` 段），仍是本地工具 | kernel `:24:192`（`os="<deferred_tools>"`、`Of=20`） | 实证 |
| 是否需要 `strict` | 主路径不下发 `strict`（只有 LangChain 适配器有该参数） | kernel `:49:749` 无 `strict` | 实证 |

---

## 6. `/zenstudio/api/agent/stream` 与 llmproxy 的关系

| 项 | llmproxy chat/completions | /zenstudio/api/agent/stream | 证据 |
|---|---|---|---|
| 谁调 | 桌面主进程的 Agent 循环（本地 agent kernel → model.port） | 内置应用前端（cloud-canvas / vibe / 音色描述等）直接 fetch | `main.js:3219:2550`；`CC index-qpOZFwcb.js:255:4732`、`CC index-DxXhmBBP.js:2:28444` |
| 场景 | 桌面主对话与子智能体的每一次采样 | 画布/工作流里的服务端 Agent（服务端自己组装 LLM 调用） | 同上 |
| 请求体 | `{model, messages, stream, stream_options, tools, tool_choice, max_tokens, reasoning_effort, session_id, project_id, ...}` | `{threadId, runId, message:"", messages:[{role:"user",content,id}], tools:[]|(省略), type:<数字>, source:[], forceCancel, forwardedProps:{llm_model, scene, project_id, canvas_id, attachments:[{type,asset_id,url,text}]}, canvas?}` | kernel `:49:749`；`CC index-qpOZFwcb.js:255`（`TSe`：`type:8`）、`CC index-DxXhmBBP.js:2`（`type:mt.AGENT_CANVAS`） |
| 头 | `Channel/X-Client-Version/Venus-Session-Id/traceparent/Cookie` | 只有 `Content-Type: application/json` + `credentials:"include"`（Cookie） | `main.js:1880:2538`；`CC index-qpOZFwcb.js:255` |
| 帧格式 | OpenAI chunk：`choices[].delta`、`finish_reason`、`usage`、`cost`、`[DONE]` | Agent 事件：`{type, messageId, delta, toolCallId, toolCallName, args, stepName, name, value, error}`；`type` 见 `THINKING / TEXT_MESSAGE_START / TEXT_MESSAGE_CONTENT / TOOL_CALL_START / RUN_ERROR / RUN_FINISHED`，`MESSAGE` 包裹层会递归解包；自定义事件 `canvas_ready`/`text_ready`（JSON 放在 `value`） | `main.js:1873:888`；`CC index-qpOZFwcb.js:255-256`（`PB`、`VibeChat`）、`CC index-DxXhmBBP.js:2`（`fe.TEXT_MESSAGE_*`/`RUN_ERROR`） |
| `type` 数值 | 不适用 | 两处字面量不一致：vibe 聊天用 `8`，音色描述用 `mt.AGENT_CANVAS`（该枚举 `=4`）；`{AGENT_ANIMATION_PROMPT:1, AGENT_KEYFRAME_PROMPT:2, AGENT_CANVAS:4}` | `CC index-qpOZFwcb.js:255`；`CC index-DxXhmBBP.js:2`（枚举定义）。哪个是服务端权威值 **未决** |
| 取消 | `AbortController` + kernel abort | `AbortController` + 前台超时（音色 300s）+ `forceCancel` 字段 | `main.js:4040:28629`；`CC index-DxXhmBBP.js:2`（`ai=300*1e3`） |

结论：两者不在同一层。llmproxy 是**模型推理中继**（客户端自己拼 messages/tools）；`agent/stream` 是**服务端 Agent 会话接口**（客户端只给用户输入与 `forwardedProps.llm_model`，服务端决定提示词、工具、模型）。桌面主对话不走 `agent/stream`。

---

## 7. system prompt 首行

### 7.1 两处原文

**A. 英文 App 级身份句 `hCt`（`main.js:9:439`）**：

> You are WorkRally, an expert AI content creation assistant specializing in animation, short-form series, and film/TV production. You help users with creative workflows including script development, storyboarding, asset organization, production pipeline management, post-production coordination, and batch media processing.

带兜底包装：`xKe = e => (e?.trim() ?? "") || hCt`（`main.js:9:768`）。

**B. 中文主 Agent 人设首句 `SAe`（`main.js:3097:15530`）**：

> 你是用户的创作搭档，一起完成动画、短剧和影视制作里的具体工作。

`SAe` 全文为多行模板，首句之后依次是 `## 核心原则`、`## 边界`、`## 风格`、`## 延续` 四节（`main.js:3097:15530` 到 `:3097:15900` 区）。

### 7.2 实际怎么下发

| 项 | 结论 | 证据 | 等级 |
|---|---|---|---|
| system 消息条数 | **单条**。`[{role:"system",content:<拼接文本>}]`，其后才是历史消息 | kernel `:49:749` | 实证 |
| 拼接文本结构 | 按 slot 顺序 `persona → profile → formaPersona → capabilities → memory → queryScoped → situational → summary`，slot 内按 priority 排序，全部用 `\n\n` 连接 | kernel `:18:9834`（`nl` slot 顺序）、`:18:10518`（`rl` 组装）、`:22:4`（`[d,c].join("\n\n")`） | 实证 |
| persona slot 内容 | `gVn(base, appAgentMd)` = `base + "\n\n" + appAgentMd + "\n\n" + _9e`；`base = mAt(threadId) ?? xKe(Cot(threadId))`，即 **app 的 `system.md` 首部 > 企业系统提示词 > 英文 `hCt`** 三选一；`_9e` 是固定英文规则段（`## Core Principles` / `## Content Policy` / `## Personal Files Safety`） | `main.js:3215:10`（`yVn`）、`main.js:3209:50`（`gVn`）、`main.js:3165:1620`（`_9e`）、`main.js:3159:10404`（`mAt`）、`main.js:2007:46687`（`Cot`）、`main.js:3165:654`（`PAe`） | 实证 |
| profile slot 内容 | 4 段：`profile:header`(priority 9)、`profile:PERSONA`(15，包 `<profile name="PERSONA">`)、`profile:USER`(20)、`profile:AGENTS`(30，包 `<profile name="AGENTS">`) | `main.js:3129:1406`（`iAt`）、`main.js:3215:406`（`bVn`） | 实证 |
| 是否拼接 AGENTS.md / PERSONA.md | 是：`AGENTS.md` → `profile:AGENTS`；`PERSONA.md` → `profile:PERSONA`；`identity.json` → `profile:USER`（`用户希望被称作X。用户的身份是Y。`） | `main.js:3129:275`（`oj`）、`main.js:3129:1406`（`iAt`/`tGn`） | 实证 |
| 注册方式 | 作为 agent kernel 的 context 贡献：`contributions.context:[yVn(),AVn(),bVn(t),nVn()]` | `main.js:3242:3108` | 实证 |

### 7.3 这些文件谁写、落在哪

| 项 | 结论 | 证据 | 等级 |
|---|---|---|---|
| 目录 | `%USERPROFILE%\.workrally\agents\personal\`（personal 实例的 `stateRoot`） | `main.js:3147:422`（`rGn="agents"`）、`main.js:3147:450`（`oGn=APP_HIDE_DIR||~/.workrally`）、`structure.md` §5 落盘结论 | 实证（路径常量）/ 推断（`personal` 子目录名由实例 kind 拼接） |
| `PERSONA.md` | 首次运行或内容为空时由客户端写入**内联常量** `SAe`，不随包下发 | `main.js:3122:151`（`y9e`：`Fh(await Uh(t))||writeFile(t,SAe)`）、`main.js:3097:15530` | 实证 |
| `AGENTS.md` | 旧版迁移时由 `AGENTS.md`/`SOUL.md`/`USER.md`/`IDENTITY.md`/`TOOLS.md`/`DREAMS.md` 合并生成；也可被用户保存覆盖 | `main.js:3122:646`（`JWn`） | 实证 |
| `identity.json` | 结构 `{userCallName:string, userIdentity:string}`，由 `sAt` 写、`GWn` 校验（缺字段报 `identity.json 缺少 userCallName 或 userIdentity`） | `main.js:3120:901`（`sAt`）、`main.js:3120:219`（`GWn`） | 实证 |
| `identity.json` 与人设的关系 | **不覆盖** `PERSONA.md`。两者是独立 profile 段；冲突时 header 明说「custom instructions 优先于 persona」 | `main.js:3129:1406`（`iAt` 的 header 文案：`When they conflict with the persona, follow the custom instructions.`） | 实证 |

### 7.4 UI 编辑入口

| 项 | 结论 | 证据 | 等级 |
|---|---|---|---|
| 设置页 | 「个性化」入口：`自定义指令、称呼与身份、人设描述` | `RW:5504:4806` | 实证 |
| 人设编辑框 | 区块标题 `人设 / 人格描述`，textarea 绑定当前 persona，保存调用 `window.API.personalization.savePersona(p)`，成功后 `setState(Z.persona)` | `RW:5496:137962`（标题）、`RW:5496:134927`（savePersona） | 实证 |
| 自定义指令 | `window.API.personalization.saveInstructions(a)`，上限 `instructionLimit ?? 1500` | `RW:5496:134712` | 实证 |
| 称呼/身份 | `window.API.personalization.saveIdentity({userCallName,userIdentity})` | `RW:5496:135387` | 实证 |
| 主进程实现 | `PersonalizationService.get/saveInstructions/savePersona/saveIdentity` → `op()` 回写；上限 `instructionLimit=W8=1500`、`personaLimit=G8=1500`；空人设回落到 `SAe` | `main.js:5034:22331`（`tde` 类）、`main.js:5034:22166`（`OP`）、`main.js:3129:779`（`ZWn`：`Fh(e)?e:SAe`，超长抛 `人设超过 1500 字`） | 实证 |
| 改完是否影响下一轮请求 | 影响。每轮组装 prompt 时 `sections()` 现读 `CAe()`（`AGENTS.md`/`PERSONA.md`/`identity.json`）再生成 profile 段，无缓存 | `main.js:3215:406`（`bVn.sections`）、`main.js:3129:481`（`CAe`） | 实证 |
| IPC 暴露 | preload 暴露 `personalization:{get,saveInstructions,savePersona,saveIdentity,openRootDir,openMemoryDir,getMemoryDirSummary}` | `preload.js:27:16500`、`preload.js:27:29331` | 实证 |

### 7.5 结论

**首行可变，插件不设置首行。**

依据：
1. 系统首行只有三种来源——app 的 `system.md` 首部、企业系统提示词（服务端下发、管理员可配）、英文兜底常量 `hCt`；三者都不是上游强制的协议身份句，`hCt` 只是 `(e?.trim()??"")||hCt` 的空值兜底（`main.js:9`、`main.js:3215:10`）。
2. 中文 `SAe` 是**用户可编辑文件** `PERSONA.md` 的默认内容（`main.js:3122:151`、`main.js:3097:15530`），在 system 里以 `<profile name="PERSONA">` 段出现，位置在首行之后，不是首行。
3. 客户端有真实编辑入口（「个性化 → 人设 / 人格描述」），保存后下一轮请求即生效（`RW:5496:137962`、`main.js:3215:406`）。
4. 因此桌面端把「身份/人设」当**可改默认值**处理，插件不应再覆写首行或注入自己的身份句。

---

## 8. 模型 id 一致性

| 项 | 结论 | 证据 | 等级 |
|---|---|---|---|
| 目录 id | `desktopModels` 的 `id`（如 `deepseek-v4.1-flash-official`），过滤掉 `id==="auto"`；默认 `ad="deepseek-v4.1-flash-official"`、`kc="auto"` | `main.js:1708:2261` 区（`ad`/`kc`）、`main.js:1880:10843` 区（`buildBuiltinModels` 的 `id:n.id,apiModelName:n.id`） | 实证 |
| 请求 model | `LAt(config)` = `apiModelName ?? id`；内置模型 `apiModelName===id` → **同一字符串** | `main.js:3219:6` | 实证 |
| UI 选择值 | 选择器传的是目录 `id`；`resolveModelId` 只做存在性校验与 `auto` 透传 | `main.js:1880` 区（`resolveModelId`） | 实证 |
| `auto` | `model:"auto"` 原样下发，由服务端选模型 | 同上 | 实证 |
| 自定义模型 | 请求 `model` 用 `models.json` 的 `name`，与目录 `id` 可不同；`-external` 后缀保留 | `main.js:1880` 区（`loadCustomModels`：`apiModelName:o`，`o=n.name??n.id`） | 实证 |
| 实际模型不一致 | 客户端不报错：`actualModelId` 与请求不同时只 `onWarn("内部请求实际模型与请求不一致，仍采用该响应")` | kernel `:39:9875` | 实证 |

---

## 未决清单

1. 上游 `desktopModels` 的真实模型全集：客户端只做映射，未硬编码；`staticModels` 只是少量补丁（`hy3-preview`、`deepseek-v4-pro`、`glm-5`、`kimi-k2.6`、`minimax-m2.7`、`gemini-3-pro-preview` 等）。查过 `main.js:1708`、`main.js:1880`、`main.js:1698:806263`。**未决**
2. 各 token 预算比例常量的具体数值：`ilr` 的 `summaryReserveTokens`、`autoCompactBufferTokens`、`warningThresholdBuffer`、`conservativeFillFactor`、autoCompact 比例与上限。`main.js:4346` 只读到字段名与算法，未在同一作用域读到字面量。**未决**
3. 420/402 是否真被上游使用：客户端无 402 分支；`429` 与 `billing_*` 才是额度路径。真实状态码需实测。**未决**
4. `/zenstudio/api/agent/stream` 的 `type` 权威取值（`8` vs `4`）与完整事件枚举：两处调用点不一致，`fe` 枚举定义在别处未定位到。查过 `CC index-qpOZFwcb.js`、`CC index-DxXhmBBP.js`、`CC store-DnywABDT.js`。**未决**
5. llmproxy 是否要求额外服务端下发头（如 `x-should-retry` 之外的鉴权头、签名）：客户端只发第 1 节所列头，服务端是否另查 TGW 侧信息未知。**未决**
6. `Venus-Session-Id` 在上游是否用于会话粘性（代码注释称 `stickySessionId`）：客户端只负责传，语义需实测。查过 `main.js:1857:27389`、`main.js:3219:2639`。**未决**
7. 素材上传的 COS bucket/region/cdn 具体值：由 `GetTmpToken` 动态返回，代码中无常量。**未决**
8. 会话历史是否也存服务端：客户端把 thread item 存本地 `workrally.db`；服务端是否有同构历史未在客户端代码中体现。**未决**
