# WorkRally 逆向结论与代码对账（0.1.6 + 收尾修正）

逐条列逆向结论、代码落点、是否一致、处理。证据取自 `docs/reverse/workrally/` 与 `workrally-reverse/asar`。行号指本仓库当前文件。

## 1. 聊天协议

| 结论 | 代码落点 | 一致或不一致 | 处理 |
|---|---|---|---|
| 聊天地址 `POST {server}/api/llmproxy/chat/completions`，鉴权靠 Cookie，`Authorization: Bearer rally-proxy` 是占位串（`chat-protocol.md` §1） | `src/chat.mjs:55`（`chat`）、`src/chat.mjs:33`（`chatHeaders`） | 一致 | 不动 |
| 请求头含 `Channel: desktop`、`X-Client-Version: 0.9.27`、`Venus-Session-Id`、`traceparent`（`chat-protocol.md` §1） | `src/http.mjs:87`（`baseHeaders`）、`src/chat.mjs:33`（`chatHeaders`） | 一致 | 不动 |
| `Venus-Session-Id` 取 threadId，重试时带 `-failover-<attempt>-<ts36>` 后缀（`chat-protocol.md` §1、§2） | `src/chat.mjs:14`（`threadIdOf`，剥 `-failover-`） | 一致 | 不动 |
| 流式请求带 `stream_options.include_usage:true`（`chat-protocol.md` §1） | `src/chat.mjs:20`（`withUsageOption`）、`src/chat.mjs:63`（调用点） | 一致 | 不动 |
| 响应是 SSE `data:` 行 + `[DONE]`，不派发 `event:` 名（`chat-protocol.md` §1） | `src/chat.mjs:47`（`passthroughResponse`）、`src/chat.mjs:81`（返回） | 一致 | 不动 |
| 思考模型且档位非空时请求体带 `reasoning_effort`（`chat-protocol.md` §1、§4） | `src/chat.mjs:26`（`withReasoningEffort`）、`index.mjs:67`（读 `x-magpie-effort`） | 不一致（0.1.3 之前没有读宿主档位） | 已改：宿主 `x-magpie-effort` 头写入 `reasoning_effort`；已有值不覆盖；非法值丢弃 |
| `*-external` 模型客户端强制 `temperature=1`、并强制清空档位（`chat-protocol.md` §1、§4；`models.md` §1.4） | `src/chat.mjs:55`（不写 `temperature`）、`src/models.mjs:89`（`reasoningEffortsOf`，不按 `-external` 清空） | 不一致 | 保留差异：插件不注入 `temperature`，目录声明的档位照列（见 §2） |
| 错误语义：`{code:"401"}`→登录失效；402/额度→`insufficient_quota`；429 限流（`chat-protocol.md` §1） | `src/http.mjs:150`（`failureFromResponse`）、`src/http.mjs:193`（`businessFailureOf`）、`src/http.mjs:231`（`errorResponse`） | 一致 | 不动 |
| HTTP 200 且 body 含业务错误码时不算成功（skill 6.6 第 7 条） | `src/http.mjs:193`（`businessFailureOf`）、`index.mjs:36`（`mappedEnvelope`）、`src/chat.mjs:43`（`isBusinessFailure`） | 不一致（0.1.5 只认 401/402/403/429，其它错误码当成功透传） | 已改：`code`/`retCode` 非 0 或 `error.message` 非空按语义转码；未命中转 502 并附原文 |
| 所有账号失效文案固定「所有账号已退出登录，请重新登录」（skill 6.6 第 4 条） | `src/http.mjs:4`（`ERROR_TEXT.signInMissing`/`signInExpired`）、`index.mjs:58`、`index.mjs:142-149` | 不一致（0.1.5 文案带渠道名） | 已改：缺少账号与上游 401 都返回固定文案 + `X-Magpie-Sign-In: expired` |
| 上游返回的 `model` 与请求不一致时不阻断（宿主规则），且不能泄漏 raw id | `src/echo-model.mjs`（`rewriteModelField`/`rewriteModelResponse`/`deferredRewriteResponse`）、`src/chat.mjs` | 不一致（0.2.0 只改写等价回声，未知标签透传） | 已改（0.2.1）：JSON 与 SSE 响应里的 `model` 一律改写为请求的公开模型 id；按首块内容识别 JSON/SSE，不依赖 content-type；非 text/event-stream 分支不缓冲整条流，嗅探 100ms 超时后加 250ms 延迟窗口，未关闭流及时返回（SSE 立即流式改写，完整 JSON 立即校验业务错误并改写；延迟窗口内到达的完整 JSON/HTTP 200 业务错误同样走 `inspectJson`；延迟到达的完整 JSON 嗅到即解析、结束并取消上游）；SSE 无 model 改写时逐字节透传，保留 `[DONE]` 与非数据行；纯文本（含 `data:`/`:` 开头普通文本）原样透传、不追加 `[DONE]`，未关闭纯文本流在 `sniffTimeoutMs` 后直接透传已缓冲内容与余流（不等 64 字节或 close）；清理 `x-workrally-upstream-model`、`x-upstream-model` |

## 2. 模型目录与检索通道

| 结论 | 代码落点 | 一致或不一致 | 处理 |
|---|---|---|---|
| 聊天目录 `GET /api/wuji/desktopModels`，响应是数组或 `{data:[...]}`，无分页（`models.md` §1.1、§1.2、§1.6） | `src/models.mjs:226`（`fetchChatModels`） | 一致 | 不动 |
| 目录只读 `inputPricePerM`；`outputPricePerM`/`cacheReadPricePerM`/`cacheWritePricePerM` 客户端不读（`models.md` §1.3） | `src/models.mjs:83`（`freeMarkOf`） | 一致 | 不动：只保留 `inputPricePerM === 0` 时 `free: true`，不输出价格 |
| `reasoning_effort` 白名单 `minimal/low/medium/high/xhigh/max`，去重（`models.md` §1.4） | `src/models.mjs:89`（`reasoningEffortsOf`） | 一致 | 无合法档位时给 `reasoning: false` |
| 显示名取 `web_show_name`、`name`、`en_name`、描述；超长名称不截断（skill 4.4 第 5 条） | `src/models.mjs`（`modelNameOf`、`chatModelEntry`、`taskModelEntry`）、`src/model-ids.mjs`（`registerModel`） | 不一致（0.1.5 用 `firstSentence` 在 `。！？!?` 与换行处截断） | 已改：描述整段保留；可读 id 直接当名称；不可读 id 无名称时生成不含 raw id 的 `unnamed-model-<hash>` / `Unnamed Model <hash>` 并加 `未命名` tag；显示名包含公开 id 字母数字；后续拿到显示名时刷新公开 id 与名称使 name/id 一致 |
| 聊天模型缺 `contextLength`/`maxOutputTokens` 时宿主没有 `disabled` 字段 | `src/models.mjs`（`chatModelEntry`、`normalizedContextLimit`、`composeTag`） | 一致 | 缺限额用保守值 `32000/4096` 并标 `限额未实测`；真实上下文 ≥1,000,000 统一写 1,000,000，<1M 保留真实值并带 `Math.round(context/1000)+"K"` tag（与宿主公式一致，999999→1000K；与原 tag 合并后按 code point ≤16 字，绝不切孤立代理对）；缺真实上下文时不伪造 K tag |
| 聊天模型计费展示（skill 4.4 第 12 条） | `src/models.mjs`（`priceMarkOf`、`composeTag`） | 用 `rate` 显示倍率 | 已改：`rate = max(inputPricePerM / 66.66, 0.01)`，与客户端一致；`free: true` 不给 `rate`；`tag` 由上下文 K 值、`未命名`、`限额未实测` 组合 |
| `capabilities.attachment` 没有逆向依据（skill 4.4 第 17 条） | `src/models.mjs`（聊天、嵌入、音频、图像/视频） | 不一致（0.1.6 全类型写 `attachment: false`） | 已改：删除该字段；宿主未声明即不在能力里 |
| 输出上限与视觉能力（`acceptance.md` 第 8 行） | `src/models.mjs`（`chatModelEntry`、`MEASURED_VISION`） | 不一致（0.2.0 用实测截断值覆盖目录输出上限） | 已改（0.2.1）：输出上限取上游目录 `maxOutputTokens`（有值才写，缺值用保守值）；视觉保留实测覆盖 |
| 目录总数：8 聊天 + 24 图像 + 30 视频 + 2 TTS + 3 嵌入 = 67（`task-models.md` §3.1–§3.3、`models.md` §2.2） | `src/models.mjs`（`listModels`、`fetchChatModels`、`fetchTaskModels`） | 不一致（0.1.5 缺嵌入 3 条，总数 64；0.2.0 未过滤 `auto` 与行级禁用项） | 已改：`listModels` 恒并入 3 条嵌入；任务目录失败时回退 11 条；跳过 `id === "auto"` 与行级禁用字段，过滤为空只放宽账号/套餐门槛，不回放显式禁用/不可用条目与 auto（本渠道无套餐字段时按空目录报错） |
| 嵌入通道 `POST ${server}/api/embeddingproxy/embeddings`，Cookie 鉴权，默认 `text-embedding-ada-002`；目录 3 个模型（`models.md` §2.2、§4） | `src/models.mjs`（`embeddingModelEntry`、`embeddingModels`）、`src/retrieval.mjs`（`embeddings`）、`index.mjs` | 不一致（0.1.5 没有嵌入通道） | 已改：3 条模型写 `capabilities.output = {embedding:true, text:false}`、`api.url = "/v1/embeddings"`，不满 1M 带 K tag（8K/1K/8K）；`index.mjs` 分派 |
| embeddings 响应形状 `{object, data:[{object:"embedding", index, embedding}], model, usage:{prompt_tokens,total_tokens}}`（本机实测 2026-12-11） | `src/retrieval.mjs`（`embeddingDataOf`、`embeddingUsageOf`） | 新增 | 已实现：`object` 归一为 `list`；`usage` 有则原样转，无则不给；空数据或非法向量转 502 |
| `bge-large-zh` 上游返回 `object:"embedding"`、`model:"default"`、1024 维（实测） | `src/retrieval.mjs`（`embeddingModelOf`） | 新增 | 已实现：`object` 归一为 `list`，`model` 一律回显请求的公开模型 id（不再透传上游原文） |
| rerank 通道 `POST ${server}/api/embeddingproxy/rerank`，body `{query, documents}`，无 `model` 参数（`models.md` §4） | `src/retrieval.mjs:100`（`rerank`）、`index.mjs:72` | 不一致（0.1.5 未实现） | 已改：宿主 `/v1/rerank` 转上游；不作为模型条目；`docs/parity.md` 写「宿主支持 /v1/rerank，上游按通道调用，无模型 id」 |
| rerank 响应 `{results:[{index, relevance_score}]}`（skill 1.6） | `src/retrieval.mjs:84`（`rerankRowsOf`）、`src/retrieval.mjs:91`（`rerankResultOf`） | 新增 | 已实现；成功响应未实测（见 §6） |
| 任务目录能力 1/2、4/5/6/16/19/101、12/106；能力 14/15 不列出（宿主无对应输出类型，`task-models.md` §3.3） | `src/config.mjs:1-14`（`CAPABILITIES`）、`src/models.mjs:178`（`taskModelEntry`）、`src/tasks.mjs:480`、`src/tasks.mjs:568` | 不一致（0.1.5 在 `models.mjs`、`tasks.mjs`、测试与 check 各写一份能力码） | 已改：能力码与端点路径只在 `src/config.mjs`；`models.mjs`、`tasks.mjs`（生图取 `CAPABILITIES.image`、视频取 `CAPABILITIES.video`，查询结果只用于按模型 id 查分辨率）、`tests`、`scripts/check.mjs` 全部从它读取 |

## 3. 额度

| 结论 | 代码落点 | 一致或不一致 | 处理 |
|---|---|---|---|
| 主源：`Billing/GetBalance` 是积分余额主源；`GetCorpTotalQuota` 是总量；`GetCorpQuotaMode` 给 `quota_enabled`（`quota-tasks.md` A5） | `src/quota.mjs:233`（`usage`）、`src/quota.mjs:234-237`（三个接口） | 新增 | 已写：三者不并联成同单位窗口；余额优先，总量只在无余额时判定 |
| 8.0 归一：剥货币符号、千分位与空白后 `Number()`；`K`/`M` 默认 1024；失败按缺失 | `src/quota.mjs:55`（`normalizeAmount`） | 一致 | 不动 |
| 8.2 第 1 行：有余额 → 余额窗口 `{name, balance, balanceText, unit}`，恒带非空 `balanceText` | `src/quota.mjs:130`（`quotaWindowsOf`）、`src/quota.mjs:112`（`balanceWindowOf`）、`src/quota.mjs:96`（`balanceTextOf`） | 一致 | 不动（0.1.9 已按渠道原文与纯数字文本修完） |
| 8.2 第 2 行：无余额、`limit>0`、`quota_enabled!==false` → 画条，必须同时有 `amount` 与 `limit` | `src/quota.mjs:120`（`barWindowOf`）、`src/quota.mjs:135-145` | 一致 | 不动 |
| 8.2 第 3 行：`limit=0` 且 `amount>0` → 「已用尽」 | `src/quota.mjs:147-149` | 一致 | 不动 |
| 8.2 第 4 行：`limit=0` 且 `amount` 为 0 或缺失 → 「无可用额度」 | `src/quota.mjs:147-149` | 一致 | 不动 |
| 8.2 第 5 行：`limit<0` → 「未设上限」，并在本文件记「渠道未设上限，不是无限额度」 | `src/quota.mjs:150` | 一致 | 不动；本条即 reconcile 记录 |
| 8.2 第 6 行：`amount`/`limit`/`balance`/`used` 全缺失 → 「未提供额度数据」 | `src/quota.mjs:139-141` | 一致 | 不动 |
| 8.2 第 7 行：无 `limit`、无 `balance`，只有 `used`/`amount` → 不出窗口 | `src/quota.mjs:139-145` | 一致 | 不动 |
| `quota_enabled=false` 时把 `limit` 按缺失处理后再判定（skill 8.2 第 2 段） | `src/quota.mjs:138`（`activeLimit`） | 一致 | 不动 |
| 画条窗口不写 `span`/`display`；宿主没有真实重置锚点 | `src/quota.mjs:120-128` | 一致 | 不动 |
| 三个接口全部失败时抛错，由宿主显示错误；Pricing 失败不算 | `src/quota.mjs:240-242` | 一致 | 不动 |
| 单位词按渠道原文：`积分` | `src/quota.mjs:3-4`（`WINDOW_NAME`/`WINDOW_UNIT`） | 一致 | 不动 |
| 今日免费额度：`Billing/Pricing` + 哨兵模型 `hym2apfiwy`，取 `response.results[*].activity_quotas` 里 `cycle === "day"` 的第一条（`quota-tasks.md` A1「今日免费额度」） | `src/quota.mjs:153`（`freeQuotaItemsOf`）、`src/quota.mjs:163`（`freeQuotaDayItemOf`）、`src/quota.mjs:6-23`（常量与请求体） | 新增 | 已写：`amount` 取归一后的 `used`，`limit` 取归一后的 `amount`，`used` 为 `used/amount` 百分比（超支可 >100，不截断） |
| 今日免费额度：`amount` 或 `used` 缺失、或 `amount <= 0` → 不出该窗口 | `src/quota.mjs:167-182`（`freeQuotaWindowOf`） | 新增 | 已加 |
| 今日免费额度：`mode === "credit"` 表示赠送积分，窗口带 `free: true` | `src/quota.mjs:180` | 新增 | 已加；其余窗口不带 `free`（官方文档 2026-12-12 新增窗口字段 `free`） |
| 今日免费额度：余额字段存在就额外出余额窗口，余额 0 也显示 0（8.2 第 1 行） | `src/quota.mjs:205-210`（`quotaWindowsWithFree`） | 新增 | 已改：0.1.12 去掉余额 > 0 的条件；无免费窗口时仍走七行判定 |
| 额度窗口 `pool`：任何窗口都不设 | `src/quota.mjs` 的 `quotaWindowsWithFree` | 修订（0.1.14） | 宿主把 `pool` 当作「共用一份额度的模型组」：账号里只要有一个窗口带 `pool`，整个账号的窗口就按组重排，每组先画组标签。0.1.13 的 `applyPoolLabels` 已删除。窗口名：免费额度窗口 `每日免费积分`、余额窗口 `积分` |
| 今日免费额度：60 秒缓存，按账号分桶，失败不缓存也不影响其余额度 | `src/quota.mjs:212-250`（缓存与 `loadFreeQuotaItems`） | 新增 | 已加；上限 200 条，与客户端一致 |

`total_quota = -1` 只表示企业未设总额度上限，不等于「不限额」，也不表示有积分。本机账号余额 0。2026-12-12 聊天与任务调用返回过 402 `insufficient_quota`（见 §6）；2026-12-13 实测聊天返回 200，消耗明细该轮 `amount:"0"`。余额 0 时聊天是否可用由上游决定，插件不做本地判断。

### 3.1 今日免费额度（插件窗口名「每日免费积分」）

| 项 | 结论 | 证据 |
|---|---|---|
| 接口 | `POST /zenstudio/api/trpc/Billing/Pricing`，扁平 body：`{"mode":1,"items":[{"tx_type":"task","biz_type":"solo","context":"{\"model\":\"hym2apfiwy\"}"}]}` | `quota-tasks.md` A1「今日免费额度」；`main.js:2066` `U0n`；`pricingApi.js` |
| 哨兵模型 | `hym2apfiwy`。只有它能拿到 `activity_quotas`；用真实 chat 模型（`deepseek-v4.1-flash-official`）询价返回 `results[*].activity_quotas: []` | `live/quota-now-20261212/pricing-deepseek.json`、`free-quota-before.json`（2026-12-12 实测） |
| 读取位置 | `response.results[0].activity_quotas`（根上也可能出现 `activity_quotas`，插件两处都读） | `live/quota-now-20261212/free-quota-before.json` 的 `pricing.hym2apfiwy.json.response.results.0` |
| 字段 | `{activity_id, mode, cycle, amount, used, remaining}`：`amount` 本周期总量、`used` 已用、`remaining` 剩余、`cycle` 周期、`mode` 额度类型（`credit` = 赠送积分） | 同上 |
| 实测值（2026-12-12，账号 `baijiu`） | `[{"activity_id":"0dezm3q79n6qfzrp52lyk61","mode":"credit","cycle":"day","amount":"100","used":"2","remaining":"98"}]` | `live/quota-now-20261212/free-quota-report.json` |
| 实测值（2026-12-13，同一账号） | `[{"activity_id":"0dezm3q79n6qfzrp52lyk61","mode":"credit","cycle":"day","amount":"100","used":"0","remaining":"100"}]`，仍只有 1 条；一轮对话后 `used` 仍为 0，该轮消耗记录 `amount:"0"` | 2026-12-13 只读探测与对话对照（`quota-tasks.md` A1） |
| 插件窗口 | `{name:"每日免费积分", amount: used, limit: amount, used: used/amount 百分比（可 >100，不截断）, unit:"积分", resetsAt: 北京时间下一个自然日 00:00 的 ISO 时间, free:true（mode === "credit" 时）}`，不设 `pool`，不给 `display` | `src/quota.mjs` `freeQuotaWindowOf`、`nextFreeQuotaResetAt` |
| 缺值处置 | `amount` 或 `used` 缺失、或 `amount <= 0` → 不出该窗口，回落七行判定 | `src/quota.mjs:172` |
| 与余额窗口 | 有免费窗口时：余额字段存在就额外出余额窗口（`name:"积分"`），余额 0 显示 0（8.2 第 1 行），余额 <= 0 时标 `aside: true`，不压过每日免费积分的主额度与路由；正余额不标 aside。两个窗口都不设 `pool`，分别显示「每日免费积分」与「积分」 | `src/quota.mjs` 的 `quotaWindowsWithFree` |
| 60 秒缓存 | 按账号分桶缓存 60 秒，上限 200 条；缓存跨过北京时间零点立即失效；每次生成窗口时按当前时间重算 `resetsAt`；失败不缓存、不影响其它额度 | `src/quota.mjs` `cachedFreeQuotaItems`、`rememberFreeQuotaItems`、`loadFreeQuotaItems`；客户端同款 60 秒 / 200 条（`main.js:2366:8570`） |
| 套餐显示 | `usage` 顶层 `plan` 取 `Member/GetMember` 的 `member_level` 对应的网站套餐名；付费等级另有 `until`（`members[].end_at`）与 `renew`（`auto_renewal`）。入口钩子必须透传整个返回值 | `src/quota.mjs` 的 `subscriptionOf`、`index.mjs` 的 `auth.usage`；`quota-tasks.md` A7 | 新增（0.1.16）；0.1.17 修入口只取 `windows` 导致套餐丢失 | 已加；本机账号实测 `member_free`；入口钩子测试断言 `plan: "免费版"` |
| 展示点 | 每轮完成后客户端显示「项目本日剩余免费额度 N 积分」，N = `amount - used`；只在 `status === "ready"`、`mode === "credit"`、两值都有时显示 | `main-Cn3QhKuG.js:5506`（`Sms` / `wms`） |
| `used` 随用量递增 | **推断**：只取到一个账号一次快照（used=2），未在两次用量之间对比 | 无 |

结论口径：接口与字段是抓包实证；「used 随用量递增」是推断。

## 4. 登录与导出

| 结论 | 代码落点 | 一致或不一致 | 处理 |
|---|---|---|---|
| 浏览器登录入口 `https://workrally.qq.com/ps-login?source=client`（`login.md` §3、§8） | `src/login.mjs:27`（`BROWSER_LOGIN_METHOD`）、`src/login.mjs:11`（`LOGIN_URL`） | 一致 | 补 `labels: {en, zh}` |
| Cookie 名 `koa:sess`、`zaccesstoken`、`zuid`、`zdeviceid` 及 `.sig`（`login.md` §4） | `src/login.mjs:13`（`COOKIE_NAMES`） | 一致 | 不动 |
| 本机导入读 Cookie 库，四级只读（`login.md` §12） | `src/login.mjs:454`（`readCookieValues`）、`src/login.mjs:386`（`defaultSqliteReaders`） | 一致 | 不动 |
| 客户端占用文件时重试 2 次，间隔 300ms；仍失败文案含「<路径> 被客户端占用，请关闭后重试」（skill 6.5 第 10 条） | `src/login.mjs:413`（`readCookieValuesOnce`）、`src/login.mjs:327-328`（重试常量） | 不一致（0.1.5 只试一轮，文案不含路径） | 已改：整轮读取重试 2 次；失败文案以 Cookie 库路径开头并保留各读取器原因 |
| 多账号导入并发上限 8（skill 6.5 第 8 条） | `src/login.mjs:545`（`importAccounts`）、`src/login.mjs:531`（`mapWithConcurrency`）、`src/login.mjs:329` | 不一致（0.1.5 串行 for） | 已改：24 个账号并发峰值 8（单测断言） |
| 账号名取企业内 `self.name`，`uid` 为 `<账号 id>:<企业 id>`（`login.md` §11） | `src/login.mjs:151`（`accountOf`）、`src/login.mjs:140`（`accountNameOf`） | 一致 | 不动 |
| 导入接受 magpie 导出 JSON 与 Cookie 串，返回数组（skill 1.3） | `src/login.mjs:545`（`importAccounts`）、`index.mjs:115` 的 `auth.import` | 一致 | 不动 |
| 导出按 `uid` 去重；`signIn` 为 `expired` 的账号跳过，跳过数写进消息（skill 6.7 第 6 条） | `src/export-accounts.mjs:41-53` | 不一致（0.1.6 导出全部账号） | 已改：跳过 `value.signIn === "expired"`，消息附「跳过 N 个已失效账号」；全部失效时不写文件并给原因 |

## 5. 任务（图像 / 视频 / 语音）

| 结论 | 代码落点 | 一致或不一致 | 处理 |
|---|---|---|---|
| 目录 `TaskTrafficOrchestrator/GetTaskModelList`，请求 `{model_capabilities:[...]}`（`task-models.md` §1） | `src/models.mjs:243`（`fetchTaskModels`） | 一致 | 能力码改从 `src/config.mjs` 读 |
| 生图提交走 `TaskGateway/BatchSubmitTask`，轮询 `GetTask` 后取资产（`task-models.md` §6.1） | `src/tasks.mjs:470`（`generateImages`）、`src/tasks.mjs:316`（`submitBatch`）、`src/tasks.mjs:374`（`collectTaskOutcomes`） | 一致 | 不动 |
| 视频 `POST /v1/videos` 立即返回 `queued`；参考图 304、首尾帧 303、默认 302（`task-models.md` §6.2、`host-video.md` §3） | `src/tasks.mjs:557`（`createVideo`）、`src/tasks.mjs:549`（`videoModeOf`）、`src/tasks.mjs:796`（`getVideo`）、`src/tasks.mjs:834`（`videoContent`） | 一致 | 不动 |
| 语音 `text_to_audio`，能力 12/106 共 2 个可用（`task-models.md` §3.3、§6.3） | `src/tasks.mjs:715`（`speech`）、`src/tasks.mjs:620`（`loadAudioModel`） | 一致 | 能力码改从 `src/config.mjs` 读 |
| 参考图以 data URL 直传 `graph_input`，未经上游验证（README 已知问题） | `src/tasks.mjs:424`（`referenceImagesOf`）、`src/tasks.mjs:557`（`createVideo`） | 一致（未实测） | 不动 |

## 6. 实测记录与未验证

### 6.1 embedding 与 rerank 真实调用（2026-12-11，本机已登录 Cookie，`baijiu`）

| 请求 | 状态 | 响应要点 |
|---|---|---|
| `POST /api/embeddingproxy/embeddings` `{model:"text-embedding-ada-002", input:"hello world"}` | 200 | `object:"list"`，`data[0].embedding` 1536 维，`usage {prompt_tokens:2,total_tokens:2}`，另有 `venusMarker` |
| 同上，`input:["one","two","three"]` | 200 | 3 条 `data`，`index` 0/1/2，`usage.total_tokens:3` |
| `{model:"bge-large-zh", input:"你好世界"}` | 200 | `object:"embedding"`、`model:"default"`、1024 维、`usage {prompt_tokens:4,total_tokens:4}` |
| `{model:"text-embedding-3-small", input:"hello"}` | 200 | `object:"list"`、1536 维 |
| `POST /api/embeddingproxy/rerank` `{query, documents}` | 200 + 业务错误 | `{"traceId":"…","code":-1,"message":"…executing POST http://venus.serving.venus-skill-reranker-workrally/v1/rerank","data":null}`；`message` 前缀在 `Connection refused (Connection refused)` 与 `venus.serving.venus-skill-reranker-workrally` 之间变化（连续 5 次实测）；加 `model` 参数结果不变 |

- 嵌入在余额 0 的本机账号上返回 200：嵌入不扣积分，或走独立配额。结论只到「实测 200」。
- rerank 上游服务连接被拒，成功响应形状未实测；插件按 200 业务错误转 502 并附原文。

### 6.2 未验证与风险

- `x-magpie-effort` → `reasoning_effort` 未实测：聊天调用返回 402 `insufficient_quota`。
- rerank 成功响应未实测：上游 `venus.skill-reranker` 连接被拒。
- 嵌入模型 `limit.output` 写 1：嵌入没有生成 token 上限，该值只满足宿主字段必填；`limit.context` 取模型公开规格（ada-002 8191、3-small 8191、bge-large-zh 512），未实测；不满 1M 按上下文规则带 K tag（8K/1K/8K）。
- `-external` 模型带档位是刻意保留的原生差异。
- 聊天模型输出 `rate = max(inputPricePerM / 66.66, 0.01)`，与客户端显示公式一致（`main-Cn3QhKuG.js:5272:57855`、`:57873`）；不输出 `cost`（宿主按美元/百万 token 渲染，单位不同）。
- 计费展示：聊天模型用 `rate`（`inputPricePerM / 66.66`，保留两位），`free` 模型不给 `rate`；`tag` 由上下文 K 值（宿主公式 `Math.round(context/1000)+"K"`）、`未命名`、`限额未实测` 组合，按 code point 总长 ≤16 字且不切孤立代理对。
- 聊天响应首块嗅探上限 100ms、延迟窗口 250ms：窗口内到达的完整 JSON 与 HTTP 200 业务错误仍按主路径转码（401/403 等）；窗口后到达的完整 JSON 嗅到即解析、结束并取消上游，不再等流 close；纯文本（含 `data:`/`:` 开头）原样透传、不追加 `[DONE]`，未关闭纯文本流在 `sniffTimeoutMs` 后直接透传已缓冲内容与余流，不等 64 字节或 close。

## 7. 插件级真实调用（0.1.6，未落宿主）

`loader.fetch` 直接调用，账号为本机 `baijiu`：

| 项 | 结果 |
|---|---|
| `/v1/embeddings` `{model:"text-embedding-ada-002", input:"hello world"}` | 200，`{object:"list",data:[{object:"embedding",index:0,dims:1536}],model:"text-embedding-ada-002",usage:{prompt_tokens:2,total_tokens:2}}` |
| `/v1/embeddings` `{model:"bge-large-zh", input:"你好世界"}` | 200，1024 维，`model:"default"` |
| `/v1/embeddings` `{input:"hi"}` | 200，默认 `text-embedding-ada-002` |
| `/v1/embeddings` `{input:[]}` | 400 `invalid_request_error` |
| `/v1/rerank` | 502 `upstream_error`，`message` 为上游原文 |
| `usage()` | `{"windows":[{"name":"积分","balance":0,"balanceText":"0","unit":"积分"}]}`，无 `limit`；余额窗口恒带 `balanceText`，界面显示「积分 0」 |
| `listModels()` | 67 条：8 聊天 + 24 图像 + 30 视频 + 2 音频 + 3 嵌入，无回退标记 |

宿主侧（`magpie provider models workrally`、`plugin-providers.json`、`magpie quota`）需在合并后复跑；0.1.5 的宿主核对保留在 `CHANGELOG.md` 0.1.5。

## 8. 清单元数据

| 项 | 结论 | 证据 |
|---|---|---|
| `systemPrompt` | 用户可改，不设置首行。清单只写 `source`，`firstLine` 死键已删除 | 人设文件 `%USERPROFILE%\.workrally\agents\personal\PERSONA.md`（`structure.md:106`、`chat-protocol.md:146`）；设置页人设编辑框与 `savePersona`（`chat-protocol.md:157`）；断言 `tests/manifest.test.mjs` |
| `subscription.billing` | `积分`。渠道只有积分余额与可选额度管控，没有 plan、到期、续费 | `credit_balances[].name` 含「积分」，`GetBalance` 返回 `balance`（`quota-tasks.md` A5、A6）；单位词同 `src/quota.mjs:3-4` |
| `subscription.hasSubscription` | `true`；`plans` 为 免费版、普通会员、高级会员、超级会员、至尊会员 | `quota-tasks.md` A7：`Member/GetMember` 的 `member_level` 决定套餐；2026-12-13 实测本机账号 `member_free` |

## 9. 排除清单

| 排除项 | 数量 | 依据 |
|---|---|---|
| 能力 14（REFERENCETOAUDIO，音色克隆、苏宝音乐）与 15（TEXTTOMUSIC，音乐生成） | 6（`nt9j5tt6jl`、`2wty8lhla4`、`qzqubc4q6c`、`vr03vp8kpk`、`gz53r6xcxu`、`jtj5xffx6s`） | 宿主输出类型只有 `text`/`image`/`video`/`audio`/`embeddings`/`rerank`；`/v1/audio/speech` 只接 `{model,input,voice}`，这两类不是该形状（`task-models.md` §3.3、`captures/capabilities.tsv`） |
| rerank 无模型 id | 不可枚举 | 上游单端点 `POST /api/embeddingproxy/rerank`，body 只有 `{query, documents}`，没有 `model` 参数（`models.md` §4、`src/retrieval.mjs:100`）；宿主 `/v1/rerank` 直接转发，目录里没有条目可列 |
| 媒体模型无 `limit` | 54（24 图像 + 30 视频；TTS 2 条按 4.4 第 18 条同样省略） | 宿主对媒体模型不读 `limit`：本机 0.1.6184 落库 `plugin-providers.json` 中 56 条媒体条目为 `context:0`、`output:0`，按 `outputs` 路由到 images/videos/speech 端点，未报错。位置 `src/models.mjs:183`（`taskModelEntry`）、`src/models.mjs:168`（`audioModelEntry`）；`provider.models` 仍计 67 条 |

## 10. 沙箱冒烟（0.1.7，未落宿主）

命令（`sb=$(mktemp -d)`，`HOME=$sb`、`XDG_CONFIG_HOME=$sb/.config`、`XDG_CACHE_HOME=$sb/.cache`、`MAGPIE_ADDR=127.0.0.1:3499`；`m` 与 `magpie` 等价，本机 Git Bash 只提供 `magpie`）：

```bash
magpie plugin add "D:\AI\magpie\magpie-workrally" </dev/null
magpie plugin list --json
magpie plugin login workrally </dev/null
magpie quota
```

输出原文（2026-12-11 20:43）：

```
=== 1. plugin add ===
✓ added D:\AI\magpie\magpie-workrally
2026/12/11 20:43:26 plugin: host starts with no proxy NODE_EXTRA_CA_CERTS=...\system-ca-37a271c323ad.pem NODE_USE_SYSTEM_CA=1
D:\AI\magpie\magpie-workrally  on
exit=0
=== 2. plugin list --json ===
{ "loaded": [ { "spec": "D:\AI\magpie\magpie-workrally",
    "provides": ["workrally"],
    "files": [ "D:\...\index.mjs", "D:\...\src\browser-runtime.mjs", "D:\...\src\chat.mjs",
               "D:\...\src\config.mjs", "D:\...\src\export-accounts.mjs", "D:\...\src\http.mjs",
               "D:\...\src\login.mjs", "D:\...\src\manifest.mjs", "D:\...\src\models.mjs",
               "D:\...\src\quota.mjs", "D:\...\src\retrieval.mjs", "D:\...\src\tasks.mjs" ] } ],
  "middleware": {}, "plugins": [ { "spec": "D:\AI\magpie\magpie-workrally" } ], "providers": [] }
exit=0
=== 3. plugin login workrally (EOF) ===
2026/12/11 20:43:31 plugin [error]: D:\AI\magpie\magpie-workrally: provider.models: 所有账号已退出登录，请重新登录
How do you sign in to WorkRally?
  1. 浏览器登录
  2. 从本机导入
> magpie: EOF
exit=1
=== 4. quota ===
nothing to tell · a signed-in subscription, a coding plan or a key whose vendor tells its balance shows up here
exit=0
```

输出摘要：

| 命令 | 结果 | 说明 |
|---|---|---|
| `plugin add` | exit 0，列出 spec | 沙箱登记成功；沙箱内需 `MAGPIE_BUN=<本机缓存 bun>`，否则插件宿主下载 Bun 1.4.2 失败（`Bun runtime not ready: downloading Bun 1.4.2`，exit 1） |
| `plugin list --json` | exit 0，12 个文件、`provides:["workrally"]`、`providers:[]` | 未登录，`providers` 为空 |
| `plugin login workrally` | exit 1（EOF） | 到方法选择即停，两种登录方式都在 |
| `quota` | exit 0，`nothing to tell` | 沙箱无账号 |

账号层受限原因：

- Cookie 被客户端独占：WorkRally 运行期间 Chromium 独占 `%APPDATA%\WorkRally\Network\Cookies`，四种只读方式都打不开（`login.md` §12），沙箱导入取不到 cookie。
- 额度 402：本机真实账号积分余额 0，聊天与任务调用返回 HTTP 402 `insufficient_quota`（`captures/402-insufficient-quota.json`），沙箱即使登录也拿不到成功样本。
- 未登录时 `provider.models` 抛固定文案「所有账号已退出登录，请重新登录」（skill 6.6 第 4 条），所以 `plugin list` 的 `providers` 为空。

真实宿主替代证据（本机 0.1.6184，已登录 `baijiu`）：

| 命令 | 输出 |
|---|---|
| `magpie plugin list` | `D:\AI\magpie\magpie-workrally  on` / `workrally (WorkRally, 67 models)  signed in as baijiu` |
| `magpie quota --json`（workrally 项） | `{"provider":"workrally","name":"WorkRally","kind":"subscription","user":"baijiu","windows":[{"name":"积分","used":0,"remaining":100,"unit":"积分","balance":0,...}],...}` |
| `magpie models \| grep -c "workrally/"` | `24` |

结论：插件在宿主里加载、登录、列 67 条模型、出额度窗口；沙箱只验证了加载与方法选择，聊天与额度成功样本仍缺（402）。
