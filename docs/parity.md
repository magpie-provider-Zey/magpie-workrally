# WorkRally 原生行为对齐

结论四值：已对齐 / 不适用 / 宿主限制 / 未对齐。证据取自 `文件:行号`、接口字段名或 `docs/reverse/workrally/` 小节。

| 维度 | 桌面端行为 | 插件行为 | 差距 | 结论 |
|---|---|---|---|---|
| 会话生命周期 | thread 建一次复用，每轮一次 POST（`chat-protocol.md` §2） | 每次采样独立 POST，凭 Cookie 会话（`src/chat.mjs:55`） | 无：宿主每次采样独立请求，插件不维护 thread | 已对齐 |
| 流式中发消息 | `turn/steer`、`turn/queue/*`、`turn/interrupt`（`main.js:4040:29141`） | 宿主无 steer 通道；取消跟随 `signal` 断流（`src/chat.mjs:59-71`） | 无 steer/queue/interrupt 通道，只能取消整个请求 | 宿主限制 |
| 会话标题 | 客户端生成 | 插件不管标题 | 无：标题由宿主生成 | 不适用 |
| 历史与上下文 | 每轮全量 messages，客户端压缩（`main.js:4346:5000`） | 原样转发宿主 `messages`（`src/chat.mjs:63`） | 无压缩；宿主已裁剪上下文 | 已对齐 |
| 附件 | 图片走 `image_url`；文件拍平为文本（`kernel :48:5628`） | 图片透传；文件块由宿主拍平（`src/models.mjs:122`） | 非图片附件拿不到文件内容（宿主 1.7） | 宿主限制 |
| thinking | delta `reasoning_content` 增量（`chat-protocol.md` §4） | SSE 原样转发（`src/chat.mjs:81`） | 无 | 已对齐 |
| 模型目录 | 聊天 8 条（`models.md` §1）；任务 62 条（24 图像 + 30 视频 + 8 音频，`task-models.md` §3）；嵌入 3 条（`models.md` §2.2、§4）。2026-12-16 live 目录 69 条（视频 32，新增 `hq3qxm7a96` kling 4.5、`pdiv89mv5c` Pixverse-V7） | 共 67 条（fixture 快照）：8 聊天 + 24 图像 + 30 视频 + 2 TTS + 3 嵌入；2026-12-16 live 69 条 = 8 聊天 + 24 图像 + 32 视频 + 2 TTS + 3 嵌入（`src/models.mjs`）。视频模型名称取自上游 `web_show_name/name/en_name/description`；`rate = max(inputPricePerM/66.66, 0.01)` 与客户端一致（`main-Cn3QhKuG.js:5272`）；`free: true` 不给 `rate`；真实上下文 ≥1,000,000 时 `limit.context` 统一写 1,000,000，<1M 保留真实值并带 `Math.round(context/1000)+"K"` tag（如 256K、400K；999999→1000K，与宿主公式一致；与原 tag 合并后按 code point ≤16 字且不切孤立代理对），缺限额标 `限额未实测`；输出上限取目录 `maxOutputTokens`；跳过伪模型 `auto` 与行级禁用项，过滤为空只放宽账号/套餐门槛、不回放显式禁用项与 auto（本渠道无套餐字段时按空目录报错）；档位用 `variants`；媒体模型不写 `limit`，宿主不读（`reconcile.md` §9） | 音频能力 14/15 的 6 条宿主无对应输出类型，不列（`reconcile.md` §9 排除清单） | 已对齐 |
| 推理档位 | 目录 `reasoning_effort.options`，`-external` 客户端强制清空（`models.md` §1.4） | 按目录顺序输出 `variants`；`-external` 不清空（插件请求直达上游）。宿主档位经 `x-magpie-effort` 写入 `reasoning_effort`（`src/models.mjs:89-100`、`src/chat.mjs:26-31`） | 刻意保留：`-external` 档位不清空（`reconcile.md` §1） | 不适用 |
| 图像/视频模型与聊天列表 | 客户端按能力分组，图像/视频不进聊天下拉 | 宿主把图像/视频模型也算进聊天模型列表（宿主 #2792）；插件照目录列出，分组与名称显示由宿主决定（`src/models.mjs:183`） | 分组位置与视频名称显示由宿主决定 | 宿主限制 |
| 额度 | `Billing/GetBalance` 是积分余额主源；`GetCorpTotalQuota` 是总量；`GetCorpQuotaMode` 给 `quota_enabled`（`quota-tasks.md` A5）；`Billing/Pricing` + 哨兵模型 `hym2apfiwy` 取 `activity_quotas` 里 `cycle==="day"` 的今日免费额度（`quota-tasks.md` A1、`main-Cn3QhKuG.js:5506`） | 先出免费额度窗口 `{name:"每日免费积分", amount:used, limit:amount, used:百分比, unit:"积分", free:true}`（60 秒按账号缓存）；余额字段存在就额外出余额窗口 `{name:"积分"}`, 余额 0 也显示 0；任何窗口都不设 `pool`：宿主把 `pool` 当作共用一份额度的模型组，写了会画组标签并重排整个账号的窗口；两个窗口分别显示「每日免费积分」与「积分」；只有余额窗口时显示「积分」；无免费窗口时按 skill 8.2 七行判定。余额窗口必带 `balanceText`（有渠道显示文本取原文并去掉「剩余」「积分」字样，没有时用纯数字文本）（`src/quota.mjs:96-300`） | 无 | 已对齐 |
| 错误与重试 | 401 信封 `code:"401"`、403 `code:"403"`、402 额度不足、429 限流（`chat-protocol.md` §1） | 非 2xx 原样透传上游状态与正文；401 仅登录失效证据写 expired，402 写 kept；429 保留 Retry-After；5xx 不改写；HTTP 200 业务错误按语义映射并保留上游 message；插件不重试（`src/http.mjs`） | 不重试：由宿主决定重试与换账号 | 已对齐 |
| 会话管理 | 新建、改名、关闭、置顶在客户端 | 插件不实现 | 宿主管理会话 | 宿主限制 |
| 网关方法 | embedding `POST /api/embeddingproxy/embeddings`、rerank `POST /api/embeddingproxy/rerank`、视频任务与资产、agent/stream、memory、skillhub、zenvfx（`endpoints.json`） | `/v1/embeddings`、`/v1/rerank`、`/v1/videos`（302/303/304）、`/v1/audio/speech` 已分派上游（`src/retrieval.mjs:54`、`:100`、`src/tasks.mjs:557`、`:715`、`index.mjs:71-72`）；rerank 上游无模型 id，不作模型条目；其它路径 400，白名单三项（`src/config.mjs:28`） | 无：端点均已实现；rerank 成功形状未实测 | 已对齐 |

## 性能基线

命令：`node scripts/bench.mjs`（本机 Windows，Node 22；桩 `fetch` 返回 `tests/fixtures/*`；`listModels` 50 次、`chat` 到发出请求 100 次、`usage` 100 次；2026-12-12 四轮取末轮）。四轮 p50 区间：1.32–1.65 / 0.08–0.11 / 0.22–0.27 ms。

| 指标 | 次数 | p50 | p95 |
|---|---|---|---|
| `listModels` | 50 | 1.52 ms | 2.90 ms |
| `chat` 到发出请求 | 100 | 0.08 ms | 0.16 ms |
| `usage` | 100 | 0.22 ms | 0.57 ms |

2026-12-16 冷目录并行化：`listModels` 的聊天目录与任务目录改为 `Promise.allSettled` 同时发出，桩 fetch 各延迟 60 ms 时从 186 ms 降到 104 ms；任务目录失败仍回退并带 `magpie.fellBackWhy`，取消信号仍抛错。

## 无效请求审计
| 场景 | 网络调用 | 用途 | 是否被使用 | 处置 |
|---|---|---|---|---|
| 聊天一次采样 | `POST /api/llmproxy/chat/completions` | 生成回答 | 是：SSE 原样返回宿主（`src/chat.mjs:59`） | 保留；单请求只有 1 个上游调用 |
| 打开模型列表 | `GET /api/wuji/desktopModels`；`TaskTrafficOrchestrator/GetTaskModelList` | 聊天目录；图像/视频/TTS 目录 | 是：8 条 + 56 条（`src/models.mjs:231`、`:248`） | 保留；任务目录失败回退并标注原因 |
| 额度卡片 | `Billing/GetBalance`、`GetCorpTotalQuota`、`GetCorpQuotaMode` | 余额、总量、`quota_enabled` | 是：七行判定（`src/quota.mjs:131-146`） | 保留；三接口并行，余额优先 |
| `Billing/Pricing` | `Billing/Pricing` | 提交前询价；今日免费额度（哨兵模型 `hym2apfiwy`，60 秒缓存）（`quota-tasks.md` A1） | 调用：生图与语音报价（`src/tasks.mjs:296`、`:494`、`:751`）；额度卡片取 `cycle==="day"` 的 `activity_quotas`（`src/quota.mjs:219-231`） | 保留 |
| 登录、任务与资产 | `GET /zenstudio/api/user`；`TaskGateway/GetTask`；`TvShortSeries/GetPersonAssets` | 身份与账号字段；轮询状态；产物 URL | 是：登录导入（`src/login.mjs:163-169`）；生图/视频/语音（`src/tasks.mjs`） | 保留；聊天请求不重复调用。全部上游调用都有消费点 |

## 已知差距

- 并发无值：全档调用返回 HTTP 402 `insufficient_quota`，未取得样本（`acceptance.md` 第 6 行）。
- 插件不设本地任务超时，只跟随宿主 `signal`（`src/tasks.mjs`）；聊天响应首块嗅探 100ms 上限加 250ms 延迟窗口（只决定返回时机，不取消上游，延迟完整 JSON/业务错误仍走 `inspectJson`）；纯文本未关闭流在 `sniffTimeoutMs` 后透传已缓冲内容与余流，不等 64 字节或 close；推理档位写入 `reasoning_effort` 未实测。
- rerank 成功响应未实测：上游 `venus.skill-reranker` 返回连接被拒（`reconcile.md` §6.1）。
- 输出上限统一取目录 `maxOutputTokens`；缺值用保守值并标 `限额未实测`（`src/models.mjs`）。
