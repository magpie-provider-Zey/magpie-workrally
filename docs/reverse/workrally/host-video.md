# magpie 宿主视频接口契约（0.1.6184）

证据等级：【实测】本机回环调用或读安装包对照；【源码】`yetone/magpie` 标签 v0.1.6184 的 `internal/gateway/video.go`（1870 行，函数行号与 HEAD 完全一致，二进制含 `customVideomakersOf`/`remoteVideoBody`/`videoObject`/`videosCreate` 符号）；【推断】无直接证据。

## 1 端点与鉴权
| 方法 路径（/v1 可省） | 作用 | 证据 |
|---|---|---|
| `POST /v1/videos` | 起一个视频，立即返回 id | video.go:1146；key_surface.go:64 |
| `GET /v1/videos/{id}` | 查状态 | video.go:1606 |
| `GET /v1/videos/{id}/content` | 取字节 | video.go:1678 |

鉴权：本机 127.0.0.1:3425 不带 `Authorization` 直接进 handler（实测 404/400 业务错误，非 401）；只有用户配了网关 key 才按网关 key 规则。【实测】

## 2 请求体（客户端 → 宿主）
| 字段 | 类型 | 说明 | 证据 |
|---|---|---|---|
| `model` | string | 可省，省则用 Settings 的视频模型；可写 `provider/model` 或裸 id | video.go:1172 |
| `prompt` | string | 有首帧/尾帧/参考图/Ark content 时可空，否则 400 | video.go:566 |
| `seconds` | 数字或字符串 | 必须是 ≥1 的整数；`-1` 仅 Volcengine Ark | video.go:648、570 |
| `size` | string | 如 `1280x720`；插件路径不解析，原样转发 | video.go:655 |
| `input_reference` | 图（URL/data URL/base64） | 首帧（图生视频） | video.go:539 |
| `last_frame` | 图 | 尾帧 | video.go:546 |
| `reference_images` | 图数组或单图 | 参考图 | video.go:558 |
| `reference_images[]` | multipart 文件 | 同上 | video.go:505 |
| 其它任意字段 | — | 进 `Extra`，原样给插件（`aspect_ratio`、`negative_prompt`、`mode`…） | video.go:451、458、1034 |

入口支持 JSON 与 multipart/form-data；转给插件一律 JSON。【源码】

## 3 插件看到的三条请求（插件扮演 OpenAI 形状的 videos API）
- `POST <base>/videos`，body = `remoteVideoBody`：`{model(插件自己的 model id，不带 provider 前缀), prompt, seconds(字符串), size, input_reference(data URL), last_frame, reference_images([data URL…])}` + `Extra`。【源码 video.go:1034】
- `GET <base>/videos/<转义后的厂商 id>`；`GET <base>/videos/<id>/content`。【源码 video.go:1108】
- POST 答必须含字符串 `id`，缺则宿主 502 `<provider> started no video: its answer had no id`。【源码 video.go:1328】
- 宿主把 id 改成 `video_<provider>.<base64url(厂商id)>.<unix>.<键标记>`，把 `model` 改成 `<provider>/<插件 model>`，其余字段逐个原样透传（`asOurs`）；POST 在 video.go:1352-1360，GET 轮询在 video.go:1650-1656。【源码 video.go:1065】
- `base` = provider 的 `media.url`，否则 `OpenAIBase()`（插件 fetch 的 base）。【源码 video.go:220】

## 4 响应体（客户端可见）
| 字段 | 值 | 证据 |
|---|---|---|
| `id` | 宿主 id，形状见上 | video.go:276 |
| `object` | 固定 `"video"` | video.go:928 |
| `created_at` | 请求开始 Unix 秒 | video.go:928 |
| `status` | `queued` / `in_progress` / `completed` / `failed` | video.go:915 |
| `progress` | 0–100，`completed` 时 100 | video.go:915 |
| `model` | `provider/model` | video.go:928 |
| `prompt` / `size` / `seconds` | 回显请求；`seconds` 优先用厂商实测时长 | video.go:928 |
| `error` | `{code, message}`，仅 `failed` | video.go:967 |

状态映射只在宿主自建的厂商路径（Grok/Ark/MiniMax/DashScope/WorkBuddy）做：`done|succeeded→completed`、`running→in_progress`、`failed|expired|cancelled→failed`、未知但 progress>0→in_progress。【源码 video.go:915-925】插件路径不映射，插件必须自己回 OpenAI 枚举。【源码 video.go:1352-1360】

错误形状（实测）：`{"error":{"code":null,"message":"…","param":null,"type":"invalid_request_error"}}`；`type` 另见 `not_found_error`、`api_error`（插件返回 501 时原样透传，实测 mcloud）。

## 5 视频模型判据（最关键，一条）
插件模型条目必须写 `capabilities.output.video = true`（等价 `modalities.output` 含 `"video"`，仅在 `capabilities.output` 未写时生效）。
链路：`host.js` `kinds()` 取 `true` 的键（`MODALITIES` 含 video）→ `plugin.Model.Outputs=["video"]` → `catalog.Model.OutputModalities`（plugins.go:528）→ `customVideomakersOf` 收 `IsPlugin()` 且 OutputModalities 含 `video` 的模型（video.go:165-173）→ `filmsOpenAI` 为真 → 走第 3 节三条路径。【源码 host.js:2547-2566、3323-3326；video.go:161-183、1080】
本机旁证：`~/.config/magpie/plugin-providers.json` 里 meitu/mcloud 等插件模型的 `"outputs":["video"]`，且 `POST /v1/videos` 被路由到插件并回其 501 文案。【实测】
其它判据不适用插件：provider 模型列表 `"kind":"video"`、用户在编辑器右键「Makes… Video」（`SetModelKind`）、Grok `grok-imagine-video*`、Ark `seedance`、MiniMax H3、WorkBuddy。

## 6 轮询模型
宿主不轮询：POST 起完立即 200 返回 `queued` + id（无等待循环），客户端自己 GET 轮询，再 GET content 取字节。【源码 video.go:1368、1656；宿主注释 video.go:32-41】
插件不得在 POST 里阻塞：单次上游等待上限 `videoTimeout`=5 分钟。【源码 video.go:66】
限速：插件对 GET 回 429/503（或 4xx 带 Retry-After）时，宿主记 hold 并直接给客户端 429+Retry-After，hold 期间不打扰插件；首次 ≥5s，逐次翻倍至 60s。【源码 video_busy.go】
content 未完成：宿主自建路径返 409 `the video isn't ready: it is <status>`；插件路径原样透传插件状态码，插件应自己回 409。【源码 video.go:1726、1820-1830】

## 7 图生视频字段
`input_reference`（首帧）、`last_frame`（尾帧）、`reference_images`（参考图数组）。三者都以 data URL 转给插件；`last_frame`/`reference_images` 是宿主扩展，非 OpenAI 原生。

## 8 与 1.10 生图契约的差异
| 维度 | 生图 | 视频 |
|---|---|---|
| 时序 | POST 同步返回图（url/b64） | POST 返 id → GET 状态 → GET content |
| 模型判据 | `capabilities.output.image` | `capabilities.output.video` |
| 插件路径 | `<base>/images/generations` | `<base>/videos`、`/videos/{id}`、`/videos/{id}/content` |
| content 类型 | 上游 `Content-Type` | 期望 `video/mp4`（Qt 的 `video/quicktime` 也支持），宿主缺省补 `video/mp4` |
| 响应是否透传 | 宿主解析后重组 | 插件答原样透传，仅改 id 与 model |

## 9 未决项
1. 插件路径下宿主完全不校验 `status` 字符串；下游 SDK 是否接受非 OpenAI 枚举未测。【未决】
2. 插件 fetch 实际收到的 base 是 loader base 还是 `cfg.api`：源码为 `OpenAIBase()`，未抓包验证。【未决】
3. 视频计费：宿主 usage 记 `operation=generate_content`；插件按次计费是否经 `rate` 计价未验证。【未决】
4. 宿主源码与安装版本一致性靠「1870 行 + 函数行号 + 二进制符号/字符串」对上，非字节级比对。【推断】
