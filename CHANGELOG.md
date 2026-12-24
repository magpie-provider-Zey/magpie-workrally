# 更新记录

## 未发布

- 每日免费积分窗口新增 `resetsAt`：按北京时间（UTC+8）下一个自然日 00:00 生成 ISO 时间，供宿主显示倒计时与「到期前用完」路由排序；只在每日免费积分窗口写入，余额窗口不带。
- 每日免费积分缓存跨过北京时间零点即失效并重新请求 `Billing/Pricing`，避免零点后继续复用前一日数据；`resetsAt` 每次按当前时间生成。
- 余额 <= 0 的付费「积分」窗口标 `aside: true`（仍显示 0），不再让宿主把账号按已用 100% 处理；正余额窗口不带 `aside`，每日免费积分成为主额度窗口。
- 验证：`node --test tests/*.test.mjs`、`node scripts/check.mjs` 通过；新增零点边界、跨日缓存与零余额附注测试。
- 对齐上游 0.1.21：名称候选移除残留的 `version_name` 兜底，四个名称字段全空时按未命名处理（不可读 id）或直接用 id；补对应测试。

## 0.2.1 — 2026-12-18

- 上下文 limit/tag：真实上下文 ≥1,000,000 统一写 1,000,000；<1M 保留真实值并按宿主公式 `Math.round(context/1000)+"K"` 生成 tag（999999→1000K，与宿主公式一致）；与 `未命名`/`限额未实测` 合并后按 code point 截断到 ≤16 字，绝不切出孤立代理对（emoji 安全）；缺真实上下文不伪造 K tag。
- 输出上限改取上游目录 `maxOutputTokens`（hy4-flash 64000、glm-5.3-flash/glm-5.3/doubao 128000 等），不再用实测截断值覆盖。
- 账号可用性：聊天目录跳过伪模型 `auto` 与行级禁用字段，任务目录过滤行级禁用项；过滤为空只放宽账号/套餐门槛，不回放显式禁用/不可用条目与 auto（本渠道无套餐字段时按空目录 502 报错）；任务模型 `tags.is_free` 映射 `free`。
- 回显：JSON 与 SSE 响应的 `model` 一律改写为请求公开模型 id（不再透传 raw id/未知别名），按首块内容识别 JSON/SSE；纯文本（含 `data:`/`:` 开头普通文本）原样透传、不追加 `[DONE]`，未关闭纯文本流在 `sniffTimeoutMs` 后直接透传已缓冲内容与余流，不等 64 字节或 close；嵌入回显统一请求公开 id；`getVideo` 缺创建记录时按目录解析公开 id，无法解析返回空串不泄漏 raw id；清理 `x-workrally-upstream-model`/`x-upstream-model`。
- 公开 id 冲突改为序号后缀（`-2`），不带 raw id 片段；不可读且无名称的模型生成不含 raw id 的稳定公开 id/名称；显示名包含公开 id 字母数字；先注册 unnamed id 后拿到显示名会刷新公开 id 与名称。
- 流式/JSON 回显嗅探加 100ms 超时上限与 250ms 延迟窗口，去掉非 SSE 分支的整条流 `clone().text()` 缓冲；未关闭流及时返回；延迟窗口内的完整 JSON 与 HTTP 200 业务错误（401/403 等）走与主路径一致的 `inspectJson` 转码；延迟到达的完整 JSON 嗅到即解析、结束并取消上游。
- 公开 id 与名称同步：刷新已有非占位映射同步新 name/id，刷新 unnamed 占位时删除旧映射与旧别名；首次新建与刷新都保证显示名包含公开 id 字母数字。
- 布尔字段（supportsReasoning/supportsImages/supportsTools/is_free 等）支持大小写与空白稳健解析。
- 测试与文档：补齐回显、纯文本与未关闭纯文本流透传、未关闭流、延迟业务错误、延迟完整 JSON、上下文归一与 K tag 公式边界（999999→1000K）、emoji 代理对安全截断、 unnamed 刷新与改名、首次名称不匹配、布尔大小写、过滤为空不回放禁用项/auto、重名与视频解析测试；同步 README、docs/parity.md、docs/reverse/workrally/reconcile.md。
- 验证：`npm test` 177 项通过；`npm run check` 277 项通过。

## 0.2.0 — 2026-12-17

- 公开模型 id：聊天模型 `deepseek-v4.1-flash-1214`、`doubao-seed-2-0-lite`、`glm-5.3-flash`、`glm-5.3`、`minimax-m3` 等，上游 raw id 保存在 `apiId` / `api.id`；任务模型公开 id 由显示名生成，Kling 4.0 三条有独立名称。
- 请求体公开 id 映射回 raw id；JSON / SSE 响应 `model` 只归一等价回显，真实换模型与未知标签透传；SSE 无改写时逐字节透传。
- 429 冷却按账号哈希键本地返回 `Retry-After`，2xx/3xx 清除；冷却门放在插件实例闭包内。
- 额度窗口保留每日免费积分并合并真实付费窗口，不再显示占位「未提供额度数据」窗口。
- 嵌入响应回显请求的公开模型 id；生图/视频/TTS 调用使用 raw id。
- 验证：`node --test tests/*.test.mjs` 148 项通过；`node scripts/check.mjs` 通过。

## 0.1.21 — 2026-12-16

- 移除 `version_name` 名称兜底；模型名称只取上游 `web_show_name` / `name` / `en_name` / `description`。
- 视频模型在 magpie 供应商编辑器显示 ID 的根因在宿主：`internal/gui/providers.go` 只给图片模型生成 `drawNames`，没有给视频模型生成名称映射；`internal/gui/assets/modelorder.js` 的 `mediaRows` 给视频芯片传 `null`。插件返回的视频名称正确（2026-12-16 实测 69 条：聊天 8、生图 24、视频 32、TTS 2、嵌入 3）。
- 验证：`node --test` 148 项通过，`node scripts/check.mjs` 通过。

## 0.1.20 — 2026-12-16

- 实测（2026-12-16）：`listModels` 返回 69 条（聊天 8、生图 24、视频 32、TTS 2、嵌入 3），视频名称如 `Rally-Video-Edit-2.0`、`HappyWan`、`Seedance-2.5`；`node --test` 与 `node scripts/check.mjs` 通过。
- 每日免费积分只读复核：`Billing/Pricing` 哨兵 `hym2apfiwy` 返回 `amount=100 / used=0 / remaining=100 / cycle=day / mode=credit`；小对话 200 且 `usage.cost.credits=0`，`used` 仍为 0；生图任务报 `企业积分余额不足`，未能消耗该免费额度。

## 0.1.19 — 2026-12-16

- 模型目录冷启动并行化：`src/models.mjs` `listModels` 同时请求聊天目录与任务目录（`Promise.allSettled`），任务目录失败或取消时保持原有回退与抛错语义。
- 实测：桩 fetch 各 60 ms 时 `listModels` 从 186 ms 降到 104 ms；`node --test` 148 项、`node scripts/check.mjs` 231 项通过，skill check 17 项通过。

## 0.1.18 — 2026-12-16

修复错误状态与文案改写，并补齐模型能力字段。

- 非 2xx 响应原样透传上游状态码与正文；401 只在登录失效证据时带 `X-Magpie-Sign-In: expired`；402 带 `kept`；403/404/429/5xx 不改写；429 保留 `Retry-After`。
- HTTP 200 业务错误按语义映射状态码并保留上游 message 原文；移除 `creditsExhausted`、`ipRestricted`、`upstreamFailed` 等编造文案与审核文案替换。
- 未知模型不本地拒绝：聊天与语音均交上游判定；移除本地时间/配额结论替换。
- 全部模型条目补齐 `tool_call`、`toolcall`、`capabilities.toolcall`、`modalities` 与 `capabilities.input/output` 五模态布尔字段；工具消息与 `tools`/`tool_choice` 原样透传。
- 验证：`node --test "tests/*.test.mjs"` 147 项通过；`node scripts/check.mjs` 通过。

## 0.1.17 — 2026-12-13

修复套餐字段没有到宿主。0.1.16 的 `usage()` 已经返回 `plan`，但入口钩子只解构了 `windows`，宿主拿到的额度对象里没有套餐，卡片仍不显示。

- `index.mjs`：`auth.usage` 直接透传 `usage()` 的返回值，不再只取 `windows`。
- `tests/entry.test.mjs` 新增 1 项：入口钩子返回 `plan: "免费版"` 与「积分」窗口。
- 验证：`node --test` 全绿（142 项）；`node scripts/check.mjs` 通过 228 · 失败 0。

## 0.1.16 — 2026-12-13

额度卡片显示套餐名。0.1.15 写的「账号没有套餐」是错的：当时只查了桌面客户端，套餐在网站端。

- `src/quota.mjs`：`usage` 增加 `Member/GetMember`，把 `member_level` 映射成网站会员页的套餐名，写进顶层 `plan`；付费等级另写 `until`（`members[].end_at`）与 `renew`（`auto_renewal`）。接口失败时不写套餐字段，窗口照常返回。
- `package.json`：`subscription.hasSubscription` 改为 `true`，`plans` 为 免费版、普通会员、高级会员、超级会员、至尊会员，`source` 指向 `Member/GetMember`。
- 证据：网站脚本 `https://zenvideo.gtimg.com/anime/dist/umi.9d385690.js` 的 `PLANS` 与 `MemberLevel`；本机账号实测 `member_level: "member_free"`，即免费版。
- 文档：`docs/reverse/workrally/quota-tasks.md` 新增 A7，改正 A6 结论；`reconcile.md`、`acceptance.md` 同步。
- 验证：`node --test` 全绿（141 项）；`node scripts/check.mjs` 全绿。

## 0.1.15 — 2026-12-13

免费额度窗口改名，并写入实测结论。

- `src/quota.mjs`：免费额度窗口名由「今日额度」改为「每日免费积分」。窗口写的是 `Billing/Pricing` 活动额度里 `cycle:"day"` 的那一条，单位是积分，不是次数。
- 实测（2026-12-13，本机账号）：活动额度只有 1 条，`{mode:"credit", cycle:"day", amount:"100", used:"0", remaining:"100"}`；一轮对话前后 `used` 都是 0，`Billing/FetchTokenFlow` 里该轮记录 `amount:"0"`；`GetBalance` 两类余额都是 0；`FetchAcquisitions` 为空，没有付费记录。
- 文档：`docs/reverse/workrally/quota-tasks.md`、`reconcile.md` 把「`used` 随用量递增」从推断改为实测结论，并改正「聊天返回 402」的旧记录。
- 验证：`node --test` 全绿（138 项）；`node scripts/check.mjs` 全绿。

## 0.1.14 — 2026-12-13

额度窗口不再设 `pool`。

- `src/quota.mjs`：删除 `applyPoolLabels` 与 `poolLabelOfWindow`。宿主把 `pool` 当作「共用一份额度的模型组」：账号里只要有一个窗口带 `pool`，整个账号的窗口就按组重排，每组先画一个组标签。来源：宿主 0.1.6343 内嵌 `assets/app.js` 的 `familyWindows`、`poolWindows`、`poolLine`。
- 窗口名不变：免费额度窗口 `今日额度`、余额窗口 `积分`。
- 测试：`tests/quota.test.mjs` 与 `tests/properties.test.mjs` 断言任何窗口都不带 `pool`；`scripts/check.mjs` 同步。
- 文档：`README.md`、`docs/parity.md` 额度行、`docs/reverse/workrally/reconcile.md` 与 `acceptance.md` 同步。
- 验证：`node --test` 全绿（138 项）；`node scripts/check.mjs` 全绿。

## 0.1.13 — 2026-12-12

额度窗口名不再与 `pool` 重复：以前显示「免费额度 今日免费额度」与「余额 积分 0」，同一单位两个窗口的 `pool` 被宿主编在名称前，词重复读不通。

改了什么：

- `src/quota.mjs`：免费额度窗口名由「今日免费额度」改为「今日额度」；余额窗口名保持「积分」。两个窗口同单位时仍设中文 `pool`（免费额度窗口 `免费额度`、余额窗口 `余额`），宿主显示「免费额度 · 今日额度」与「余额 · 积分」。只有余额窗口（无免费额度）时不设 `pool`，显示「积分」。
- 测试：`tests/quota.test.mjs` 断言两个窗口名与 `pool`，新增「pool · name 拼起来不重复用词」；`tests/properties.test.mjs` 多窗口分支加「窗口名不含 pool 词」；`scripts/check.mjs` 断言窗口名与拼装结果。
- 验证：`node --test` 138 项全绿；`node scripts/check.mjs .` 通过 224 · 失败 0。
- 文档：`docs/parity.md` 额度行、`docs/reverse/workrally/reconcile.md` §3 与 §3.1（小节标题标明插件窗口名）、`README.md`、`acceptance.md` 同步。

## 0.1.12 — 2026-12-12

余额 0 也显示余额窗口：有「今日免费额度」时，余额字段存在就额外出余额窗口（8.2 第 1 行「余额 0 就显示 0」）。

改了什么：

- `src/quota.mjs`：`quotaWindowsWithFree` 去掉 `balance > 0` 条件，余额字段存在（含 0）就出余额窗口；两个窗口同单位时仍用 `pool` 区分（`余额` / `免费额度`）。
- 测试：`tests/quota.test.mjs` 把「余额 0 只出免费窗口」改为「余额 0 两个窗口都在」；`tests/properties.test.mjs` 不变量改为「余额字段存在就出余额窗口」。
- 文档：`docs/parity.md`、`docs/reverse/workrally/reconcile.md`、`README.md` 同步新判据。

验证：

```bash
node --test "tests/*.test.mjs"
node scripts/check.mjs .
```

## 0.1.11 — 2026-12-12

额度窗口不再被 `pool` 前缀污染：单窗口不设 `pool`，宿主只显示「今日免费额度」。

改了什么：

- `src/quota.mjs`：构造窗口时不再设 `pool`；`quotaWindowsWithFree` 末尾统一按 `unit` 分组，只有同一单位出现 2 个及以上窗口时才给这些窗口设 `pool`，取值用可读中文（余额窗口 `余额`，免费额度 `免费额度`），其余窗口不带 `pool`。单窗口时 `magpie quota` 直接显示「今日免费额度」，不再出现 `day-free · 今日免费额度`；余额与免费额度同时存在时显示「余额 · 积分」与「免费额度 · 今日免费额度」，仍可区分。
- 测试：`tests/quota.test.mjs` 断言单窗口无 `pool`、双窗口 `pool` 为中文且不同、窗口名不含 `day-free`；`tests/properties.test.mjs` 不变量改为按窗口名与中文 `pool` 值校验；`scripts/check.mjs` 同步 4 条额度检查。
- 文档：`docs/parity.md`、`docs/reverse/workrally/reconcile.md`、`docs/reverse/workrally/acceptance.md`、`README.md` 写明「单窗口不设 pool，避免宿主编入前缀」。

验证：

```bash
node --test "tests/*.test.mjs"    # 137 项通过
node scripts/check.mjs .          # 通过 221 · 失败 0
```

## 0.1.10 — 2026-12-12

额度卡片接入「今日免费额度」窗口。

改了什么：

- `src/quota.mjs`：新增 `Billing/Pricing` 调用（哨兵模型 `hym2apfiwy`，body 与客户端一致），按账号缓存 60 秒、上限 200 条，失败不缓存也不影响其它额度。取 `response.results[*].activity_quotas` 里 `cycle === "day"` 的第一条生成窗口：`amount` 取归一后的 `used`，`limit` 取归一后的 `amount`，`used` 为 `used/amount` 百分比（超支可 >100，不截断），`unit` 与 `name` 为「今日免费额度」，`pool: "day-free"`，`mode === "credit"` 时带 `free: true`，不给 `display`。`amount` 或 `used` 缺失、或 `amount <= 0` 时不出该窗口。
- 与余额窗口取舍：有免费窗口时余额 0 不出余额窗口，余额 > 0 额外出 `pool: "balance"` 的余额窗口；没有免费窗口时按原七行判定。
- 测试：`tests/quota.test.mjs` 新增 day 窗口字段、超支百分比、缺值不出窗口、余额 0 单窗口、余额 120 双窗口池不同、Pricing 失败不影响其余额度、60 秒缓存共 8 条；`tests/properties.test.mjs` 新增「今日免费额度不变量」（池互斥、不同名、余额池条件、`free` 与上游 `mode` 一致）；`scripts/check.mjs` 新增 4 条额度检查。
- 文档：`docs/reverse/workrally/quota-tasks.md` A1 补哨兵模型与展示点；`docs/reverse/workrally/reconcile.md` 新增 §3.1「今日免费额度」与 5 条对账；`docs/parity.md` 额度行与 `Billing/Pricing` 审计行更新；`README.md` 额度段更新。

验证：

```bash
node --test "tests/*.test.mjs"    # 137 项通过
node scripts/check.mjs .          # 通过 221 · 失败 0
```

## 0.1.9 — 2026-12-12

额度显示：界面「积分 剩余 0 积分」改为「积分 0」。

- `src/quota.mjs`：余额窗口恒带 `balanceText`。渠道有显示文本（`credit_balances[].display` / `display` / `balance_text`）时取原文并去掉「剩余」「积分」字样；没有时用纯数字文本，整数不带小数，小数保留渠道精度。`name` 与 `unit` 仍为「积分」。
- 测试：`tests/quota.test.mjs` 新增余额 `balanceText` 恒在、`balance: 0` 给 `"0"`、去掉「剩余」「积分」、小数保精度四条；`tests/properties.test.mjs` 断言余额窗口 `balanceText` 非空且不复述单位；`scripts/check.mjs` 增加纯数字文本与去单位词检查。
- 文档：`docs/parity.md`、`docs/reverse/workrally/reconcile.md`、`README.md` 写「余额窗口必带 `balanceText`，界面显示「积分 0」」。

验证：

```bash
node --test "tests/*.test.mjs"    # 128 项通过
node scripts/check.mjs .          # 通过 216 · 失败 0
magpie quota --json               # workrally windows: [{"name":"积分","balance":0,"balanceText":"0","unit":"积分"}]
```

## 0.1.8 — 2026-12-11

文档与清单收尾，无行为变化。

- `acceptance.md` 改为倍率口径、自检数 211、线上 0.1.7。
- `reverse/parity.md` 由 15 维改为 13 维，与 `docs/parity.md` 一致。
- `package.json` 的 `systemPrompt.source` 补客户端编辑入口。
- README 与 `docs/parity.md` 补「54 条媒体模型不写 limit，宿主不读」。

验证：`node --test` 126 通过；`node scripts/check.mjs .` 211 通过；文档行数 80/45/259。

## 0.1.7 — 2026-12-11

收尾：额度 `amount` 缺省、能力码唯一来源、清单死键、文档纠错与篇幅收敛。

改了什么：

- `src/quota.mjs`：`limit>0` 且缺 `amount` 时用 `limit - remaining_quota` 补齐（skill 8.2 第 2 行）；剩余大于总量取 0；两者都缺时不出条。
- `src/tasks.mjs`：生图取 `CAPABILITIES.image`、视频取 `CAPABILITIES.video`，不再写能力码字面量。
- `package.json`：删除 `systemPrompt.firstLine` 死键，`source` 改为「用户可改，未设置；%USERPROFILE%\.workrally\agents\personal\PERSONA.md；客户端「个性化 → 人设描述」可编辑」；`subscription.billing` 由 `credits` 改为渠道原文 `积分`；版本 0.1.7。
- 测试：`tests/quota.test.mjs` 新增「剩余大于总量取 0」「已用与剩余并存以已用为准」两条；`tests/properties.test.mjs` 额度不变量加 `amount >= 0`；`tests/manifest.test.mjs` 断言无 `firstLine` 且 `source` 为原文。
- 文档：`docs/parity.md` 无效请求审计改为「`Billing/Pricing` 调用：生图与语音报价；未用于聊天」（`src/tasks.mjs:296`、`:494`、`:751`）；`structure.md` 超额兜底改 `402 insufficient_quota` 并引 `captures/402-insufficient-quota.json`，安装包写明「本机已有，无公开下载 URL」；`task-models.md` 合计改 67；`acceptance.md` 线上改 0.1.7 `0b3384db`、属性测试改 10 条、测试改 126 项、性能数字更新；`reconcile.md` 新增「清单元数据」「排除清单」「沙箱冒烟」；`README.md` 93→80 行、`docs/parity.md` 74→45 行、`models.md` 261→260 行。

验证：

```bash
node --test "tests/*.test.mjs"    # 126 项通过
node scripts/check.mjs .          # 通过 211 · 失败 0
node scripts/bench.mjs            # p50 listModels 1.09 / chat 0.06 / usage 0.14 ms
```

沙箱冒烟（临时 HOME + `MAGPIE_ADDR=127.0.0.1:3499`）：`plugin add` exit 0；`plugin list --json` 列出 12 个文件、`providers:[]`（未登录）；`plugin login workrally` 到方法选择后 EOF；`quota` 输出 `nothing to tell`。真实宿主：`workrally (WorkRally, 67 models) signed in as baijiu`，`magpie models | grep -c workrally/` = 24。

未验证与已知问题：聊天与额度仍无成功样本（本机余额 0，HTTP 402 `insufficient_quota`）；沙箱需 `MAGPIE_BUN` 指向本机缓存 Bun，否则宿主下载 Bun 1.4.2 失败。

## 0.1.6 — 2026-12-11

补齐嵌入与重排序通道，额度按 skill 8.2 七行重写，名称不截断，能力码与端点路径去重，登录导入重试与并发，200 业务错误转码。

改了什么：

- 新增 `src/config.mjs`：`CAPABILITIES`（图像 1/2、视频 4/5/6/16/19/101、语音 12/106、转写空集、音频目录 12/14/15/106、任务目录并集）与 `PATHS`（聊天、嵌入、重排序、生图、视频、语音、trpc、用户、放行前缀）。`models.mjs`、`tasks.mjs`、`tests`、`scripts/check.mjs` 全部从它读取。
- 新增 `src/retrieval.mjs`：`embeddings` 把宿主 `{model,input}` 转上游 `POST /api/embeddingproxy/embeddings`，返回 `{object:"list",data:[{object:"embedding",index,embedding}],model,usage}`；`rerank` 转上游 `POST /api/embeddingproxy/rerank`（body 只有 `{query,documents}`），返回 `{results:[{index,relevance_score}]}`。
- `src/models.mjs`：新增 3 条嵌入模型（`text-embedding-ada-002`、`bge-large-zh`、`text-embedding-3-small`），`capabilities.output={embedding:true,text:false}`、`api.url="/v1/embeddings"`；目录总数 67。删除 `firstSentence`，描述整段作名称，不按句号截断。
- `index.mjs`：分派 `/v1/embeddings` 与 `/v1/rerank`；转发路径改用 `businessFailureOf`，200 + 业务错误码按语义转码（额度 402、登录 401、限流 429、对象 403/404，未命中 502 附原文）。
- `src/quota.mjs`：按 skill 8.0–8.4 重写。`normalizeAmount` 剥货币符号/千分位/空白并换算 K/M（默认 1024）；七行判定（余额窗口、`limit>0` 画条且必须有 `amount`、`limit=0` 已用尽/无可用额度、`limit<0` 未设上限、全缺失未提供额度数据、只有 used/amount 不出窗口）；`quota_enabled=false` 时 `limit` 按缺失；删除 `toLocaleString`，`balanceText` 只取渠道原文。
- `src/login.mjs`：Cookie 库被客户端占用时重试 2 次、间隔 300ms，仍失败文案为「<路径> 被客户端占用，请关闭后重试」并附各读取器原因；多账号导入并发上限 8。
- `src/http.mjs`：登录失效文案固定「所有账号已退出登录，请重新登录」；新增 `businessFailureOf` 供转发、聊天、嵌入、重排序共用。
- `src/chat.mjs`、`src/tasks.mjs`：端点路径与能力码改从 `src/config.mjs` 读，删除本地重复常量。
- 测试：新增 `tests/retrieval.test.mjs`；额度七行与归一逐条用例；名称不截断；能力集合唯一来源；导入重试与并发；200 业务错误转码；`tests/properties.test.mjs` 改为七行不变量与归一永不 NaN（各 600 例）。
- 文档：`docs/reverse/workrally/reconcile.md` 补主源、七行、嵌入与重排序实测原文；`docs/parity.md` 把嵌入改为已对齐、重排序改为宿主限制；`README.md` 同步 67 条与已知限制。

验证：

```bash
node --test "tests/*.test.mjs"    # 122 项通过
node scripts/check.mjs .          # 通过 206 · 失败 0
```

真实调用（本机已登录 Cookie）：3 个嵌入模型均 200（ada-002/3-small 1536 维，bge-large-zh 1024 维、上游 `model:"default"`）；rerank 返回 200 业务错误 `Connection refused .../v1/rerank`，插件转 502 并附原文。

### 0.1.6 倍率显示修正（同日）

- `src/models.mjs`：聊天模型按 `inputPricePerM` 输出 `rate`，公式与客户端一致：`Number(Math.max(inputPricePerM / 66.66, 0.01).toFixed(2))`（证据 `main-Cn3QhKuG.js:5272:57855`、`main-Cn3QhKuG.js:5272:57873`）。`2` 显示 `0.03×`，`0.8` 显示 `0.01×`，`5` 显示 `0.08×`。
- `src/models.mjs`：删除 `tag: "积分计费"` 的产生逻辑与 `BILLING_TAG` 常量。聊天模型不再用 tag 提示计费；`free: true` 的模型不带 `rate`、不带任何 `tag`；`未命名`、`限额未实测` 保留，缺限额的非免费模型仍标 `限额未实测`。图像/视频/TTS 目录无单价，维持无 `rate`。
- `tests/models.test.mjs`：断言非免费聊天模型有 `rate` 且无 tag；`rate` 与公式一致（`2 → 0.03`、`0.8 → 0.01`、`5 → 0.08`）；`free: true` 无 `rate` 无 `tag`。
- `tests/properties.test.mjs`：600 例不变量改为「正单价必出两位小数 `rate` 且在 0.01–10；免费模型无 rate 无 tag；缺限额非免费模型标 `限额未实测`」。
- `scripts/check.mjs`：删除「非免费聊天模型带积分计费 tag」，改为「非 free 聊天模型有 `rate`，值等于 `inputPricePerM / 66.66` 且落在 0.01–10」。
- 文档：`docs/parity.md` 模型目录行与聊天价格行改写；`docs/reverse/workrally/reconcile.md` 增加倍率来源、公式与证据行号；`README.md` 价格段改为「按积分计费，界面显示倍率」。

验证：

```bash
node --test "tests/*.test.mjs"    # 124 项通过
node scripts/check.mjs .          # 通过 210 · 失败 0
```

宿主核对：热重载后 `plugin-providers.json` 的 `workrally` 8 个聊天模型 `rate` 为 0.01–0.12，`tag` 为空。

### 0.1.6 收尾修正（同日）

- `src/export-accounts.mjs`：`signIn` 为 `expired` 的账号跳过导出，消息写「跳过 N 个已失效账号」；账号全部失效时不写文件并给原因。
- `src/models.mjs`：聊天模型按 `inputPricePerM` 输出倍率（见上方「倍率显示修正」），不再用计费 tag；删除所有模型条目里没有逆向依据的 `capabilities.attachment`。
- `scripts/bench.mjs`：新增本机开销测量（`listModels` 50 次、`chat` 到发出请求 100 次、`usage` 100 次，输出 p50/p95），替代临时脚本。
- 文档：`structure.md` 三处旧结论改为余额接口、`Network\Cookies` 与实测结论，补安装包 SHA256；`acceptance.md` 按当前测试/自检/提交数改写；`docs/parity.md` 补「差距」列、嵌入与重排序实测证据、无效请求审计、可复现性能命令；`README.md` 增加「未验证 / 已知问题 / 绕过 / 风险」；`reconcile.md` 所有代码落点补行号；新增 `docs/reverse/workrally/captures/`（8 个脱敏样本）。
- 无效请求审计：`Billing/Pricing` 只在生图与语音提交前询价（`src/tasks.mjs:494`、`:751`），不用于聊天；聊天、模型目录、额度三条链路的上游调用均有消费点，明细见 `docs/parity.md`「无效请求审计」。

验证：

```bash
node --test "tests/*.test.mjs"    # 124 项通过
node scripts/check.mjs .          # 通过 208 · 失败 0
node scripts/bench.mjs            # p50 listModels 0.78 / chat 0.05 / usage 0.09 ms
```


## 0.1.5 — 2026-12-11

修正额度显示：`total_quota=-1` 不再判成「不限额」，余额优先。

改了什么：

- `src/quota.mjs`：删除「不限额」分支与 `unlimitedOf`。`Billing/GetCorpTotalQuota` 的 `total_quota=-1` 只表示企业未设总额度上限，不表示有积分；能否调用取决于 `Billing/GetBalance` 的积分余额。
- `src/quota.mjs`：按新顺序判定。① `GetBalance` 的 `credit_balances[]` 中 name 含「积分」的 `balance`，否则 `balance` 或 `present_balance`，任一为有限数即给 `{name:"积分", balance, unit:"积分", balanceText}`，不管 `total_quota` 是否为 `-1`、`quota_enabled` 是否为 `false`；② 无余额且 `total_quota>0`、`quota_enabled!==false` 时给总量窗口 `{name, amount, limit, used, unit}`；③ 都没有时给 `{name:"积分", unit:"积分", display:"未提供额度数据"}`；④ 三个接口全失败抛错。
- `tests/quota.test.mjs`：改为余额优先；新增 `total_quota=-1` 且 balance 0 / 120、千分位、`credit_balances` 优先级、`quota_enabled=false` 且无余额、全缺失、全失败抛错等用例。
- `tests/properties.test.mjs`：新增「额度窗口恒按余额优先」属性测试 600 例。
- `scripts/check.mjs`：删除「不限额」断言，新增「余额优先于额度上限」与「未提供额度数据」断言。
- `docs/reverse/workrally/reconcile.md` §3：改写 `total_quota=-1` 语义与判定顺序。
- `docs/parity.md`、`README.md`：额度行同步。

验证：

```bash
node --test "tests/*.test.mjs"    # 94 项通过
node scripts/check.mjs .          # 通过 166 · 失败 0
```

## 0.1.4 — 2026-12-11

按宿主界面审计修正四类显示问题：不限额度显示为 0、`disabled` 无效、价格单位谎报、推理档位缺失。

改了什么：

- `src/quota.mjs`：`Billing/GetCorpTotalQuota` 的 `total_quota < 0` 或 `Billing/GetCorpQuotaMode` 的 `quota_enabled === false` 判为不限额度，给文字窗口 `{ name: "积分", unit: "积分", display: "不限额" }`，不再给 `balance`。宿主 `internal/provider/routing.go` 对 `balance <= 0` 设置 `Used = 100`，旧实现让账号被当成已用尽并跳过。
- `src/quota.mjs`：有 `limit > 0` 时只给 `name`/`limit`/`amount`/`used`/`unit`，删除 `span` 与 `display`。没有真实重置锚点，`span` 会让界面永远显示「30 天后重置」（`internal/provider/quotas.go`）；有总量时宿主按 `amount`/`limit` 画条，`display` 被忽略。
- `src/models.mjs`：聊天模型不再输出 `cost` 与 `rate`（0.1.6 起按客户端公式恢复 `rate`，见「0.1.6 倍率显示修正」）；目录的 `inputPricePerM`/`outputPricePerM`/`cacheReadPricePerM`/`cacheWritePricePerM` 是渠道积分单价；宿主 `internal/provider/models.go` 的 `Price` 与 Usage 页按美元/百万 token 渲染与统计，单位不同，直接映射会把积分价当美元展示。只保留 `inputPricePerM === 0` 时给 `free: true`，价格只在 README 说明「按积分计费，单价见客户端」。
- `src/models.mjs`：`reasoning_effort.options` 按白名单 `minimal/low/medium/high/xhigh/max` 归一后输出 `variants`；没有合法档位或 `supportsReasoning` 为假时 `capabilities.reasoning = false`。目录里 3 条带档位：`deepseek-v4.1-flash-official`、`glm-5.3-flash-external`、`glm-5.3-external`。
- `src/models.mjs`：聊天模型缺 `contextLength` 或 `maxOutputTokens` 时不再设 `disabled: true`（宿主 `internal/plugin/providers.go` 的 `Model` 没有该字段，只过滤 `status: "deprecated"`），改为保守值 `context: 32000`、`output: 4096`，并加 `tag: "限额未实测"`。全仓不再产出 `disabled`。
- `src/chat.mjs`、`index.mjs`：读宿主 `x-magpie-effort` 头，写入请求体 `reasoning_effort`（已有值不覆盖，非法值丢弃），让 `variants` 可选档位真正生效。
- `src/login.mjs`：浏览器登录补 `labels: { en: "Sign in with browser", zh: "浏览器登录" }`。
- `index.mjs`：`auth.importFroms` 补 en/zh 文案。
- `src/export-accounts.mjs`：导出动作补 `labels` 与 `confirms` 的 en/zh。
- `tests/quota.test.mjs`：改为「不限额度 → 无 `balance`、`display: "不限额"`」「有 limit → 有 `amount`/`limit`/`used`、无 `span`/`display`」「`quota_enabled=false` → 不限额」「任何 `reset_cycle` 都不输出 `span`」。
- `tests/models.test.mjs`：改写价格断言为「无 `cost`、无 `rate`」（0.1.6 倍率修正后改为断言 `rate` 与公式一致），新增「非零输入价不得出现 `cost` 或 `rate`」；保留 `free` 只来自 `inputPricePerM === 0`、`variants` 与目录一致、缺限额给保守值与 `tag`、无 `disabled`。
- `tests/properties.test.mjs`：600 例不变量改为「limit 恒为正，variants 与目录档位一致，价格不落 `cost`/`rate`」。
- `tests/chat.test.mjs`、`tests/entry.test.mjs`：新增档位写入与非法值丢弃、`x-magpie-effort` 端到端。
- `scripts/check.mjs`：价格断言改为「聊天模型不存在 `cost` 或 `rate`；`free` 只来自 `inputPricePerM === 0`」，并保留 `variants` 与 fixture 一致、缺限额保守值、不限额度与画条窗口、登录与导出动作多语言断言。
- `docs/reverse/workrally/reconcile.md`：新建，按聊天协议 / 模型目录 / 额度 / 登录 / 任务五块列「结论 / 代码落点 / 一致或不一致 / 处理」。
- `docs/reverse/workrally/models.md`：补记 `outputPricePerM`/`cacheReadPricePerM`/`cacheWritePricePerM` 存在于原始响应、客户端不读。
- `docs/parity.md`：额度与模型目录行改按新行为；新增「图像/视频模型占聊天列表名额（宿主 #2792）」「推理档位宿主差异」两行。
- `README.md`：已知限制补「不限额度显示为不限额」「图像/视频模型占用聊天列表名额」「推理档位未实测」。

验证：

```bash
node --test "tests/*.test.mjs"    # 86 项通过
node scripts/check.mjs .          # 通过 172 · 失败 0
node --check index.mjs
```

## 0.1.3 — 2026-12-11

修正模型分类显示：音色克隆与音乐生成不再混在「文字转语音」下面。

改了什么：

- `src/models.mjs`：音频只保留能力 12/106 的文字转语音（`p9n5s51633`、`zquqqkc036`），`output: { audio: true, text: false }`。
- `src/models.mjs`：能力 14（音色克隆、苏宝音乐）与 15（音乐生成）的 6 个模型不列出。`/v1/audio/speech` 只接文字转语音，宿主 `capabilities.output` 没有这两类输出，无法表示；原先标 `disabled: true` 仍会出现在「文字转语音」分组。
- `src/models.mjs`：`TASK_MODEL_CAPABILITIES` 去掉 14/15，不再请求无用条目。
- `src/models.mjs`：新增 `isOpaqueId`。判据由「`name` 不得等于 `id`」改为「名称是否可读」：只含小写字母与数字、长度 ≥6 的裸串，或纯数字 id 视为不可读；含 `-`、`_`、`.`、空格、大写字母或中文的 id 视为可读。候选名称等于 id 时，仅当 id 不可读才跳过；`MiniMax-M4`、`Seedream-5.5`、`贝宝-3` 这类可读 id 直接显示为名称，不再挂 `tag: "未命名"`。只有不可读 id 且无候选名称时才保留 id 并打 `未命名` tag。
- 模型总数 70 → 64：8 聊天 + 24 图像 + 30 视频 + 2 TTS。
- `tests/models.test.mjs`、`tests/properties.test.mjs`、`scripts/check.mjs` 同步：总数 64、音频 2、能力 14/15 条目为 0、名称非空、不可读 id 无候选时带 `未命名` tag、可读 id 不带 tag、新增名称属性测试 600 例；`scripts/check.mjs` 跳过 `.agents` 工作树副本。
- `README.md`、`docs/parity.md`、`docs/reverse/workrally/acceptance.md`、`docs/reverse/workrally/task-models.md`、`docs/reverse/workrally/parity.md` 同步口径；`docs/parity.md` 增两行宿主限制（音色克隆与音乐生成、视频模型只显示 id）。

验证：

```bash
node --test "tests/*.test.mjs"    # 78 项通过
node scripts/check.mjs .          # 通过 133 · 失败 0
```

## 0.1.2 — 2026-12-11

账号卡片改显示昵称：`accountId` 从 `uid:corpId` 改为 `userInfo.corp.self.name`，`uid` 改为稳定 id `<账号 id>:<企业 id>`。本机导入不再依赖 `copyFileSync` 复制 Cookie 库。

改了什么：

- `src/login.mjs` 的 `accountOf()`：`accountId` 取昵称，昵称缺失时取稳定 id 前 8 位；`uid` 取 `<userInfo.corp.self.id>:<userInfo.corp.id>`，两者只有其一时取有的那个。
- `accountNameOf()` 取值顺序按 `corp.self.name` → 顶层 `self.name` → `corp.name` → `profile.nickname`。
- `src/login.mjs` 的 Cookie 读取按顺序尝试，任一步成功即返回：`bun:sqlite` 只读直开（宿主首选）→ `node:sqlite` 只读直开 → `sqlite3 -json "file:…?mode=ro"` 只读查询 → `readFileSync` 读字节到临时副本再用前两种只读打开（不再用 `copyFileSync`）。临时副本在 `finally` 删除；不删 WAL、不以读写方式打开原库、不关闭客户端。四种方式全失败时错误文案列出已尝试方式，并提示关闭客户端后重试或改用浏览器登录。
- `src/export-accounts.mjs` 导出键从 `accountId` 改为 `uid`（无 `uid` 时退回 `accountId`），同名昵称的多个账号不再互相覆盖。
- `tests/login.test.mjs` 改断言并新增昵称缺失、昵称优先级两项，新增「EBUSY 时改用后续只读方式」「全部直读失败时内存副本读到数据并删临时目录」「四种方式全失败的错误文案」三项；新增 `tests/fixtures/account.raw.json`（`workrally-reverse/live/account.raw.json` 的 `userInfo` 原样）；新增 `tests/export.test.mjs`。
- `docs/reverse/workrally/login.md` 新增第 11 节「账号字段映射（实现口径）」与第 12 节「Cookie 库读取顺序与客户端占用（实测）」。

原因：宿主 `internal/plugin/host.js` 的 `whoOf` 用 `accountId` 当账号卡片标题、`uidOf` 用 `uid` 做去重，旧实现把两者都写成厂商 id，卡片显示 `01em80qfviehwsohoben39q:3wmxy08kjt7tku6h5ne47pg`；宿主跑在 Bun 上，`import("node:sqlite")` 不可用，只能退回复制 Cookie 库，客户端占用该文件时 `copyFileSync` 抛 `EBUSY`。

迁移：旧账号行（`accountId=uid:corpId`、`uid=uid`）不满足宿主 `renamedBy` 的改名条件，改版后导入会多出一行；一次性 `magpie plugin logout workrally` 后重新导入即可。详见 login.md 第 11 节。

验证：

```bash
node --test "tests/*.test.mjs"    # 76 项通过
node scripts/check.mjs .          # 通过 128 · 失败 0
```

## 0.1.1 — 2026-12-11

修正宿主契约错误：`provider.models` 必须返回以模型 id 为键的对象，不返回数组。

改了什么：

- `src/models.mjs` 的 `listModels()` 内部继续按数组构造，返回前用 `modelsById()` 转成 `Object.fromEntries(models.map((model) => [model.id, model]))`。
- 回退标记 `Symbol.for("magpie.fellBack")` 与 `Symbol.for("magpie.fellBackWhy")` 改设在返回的对象上。
- `index.mjs` 的 `provider.models` 直接把 `listModels()` 返回值交给宿主，不转数组。
- `scripts/check.mjs` 与 `tests/models.test.mjs` 改按对象读取；新增「键等于条目 id」「键不含纯数字下标」断言。
- `tests/properties.test.mjs` 新增不变量：模型映射的键恒等于条目真实 id，600 例随机。

原因：宿主 `internal/plugin/host.js:2775` 用 `Object.entries` 遍历 `provider.models`，返回数组时键是 `"0"`、`"1"`，`{ ...m, id: k }` 把真实 id 覆盖成下标。线上后果：`plugin-providers.json` 里 `"id":"0"`、`"apiId":"hy4-flash"`，界面把下标显示在模型名后。

验证：

```bash
node --test "tests/*.test.mjs"    # 68 项通过
node scripts/check.mjs .          # 通过 126 · 失败 0
```

## 0.1.0 — 2026-12-11

首个版本。

逆向来源：

- `workrally-0.9.27-win-x64-setup.exe`，313225544 字节，NSIS 3 Unicode（electron-builder）。
- asar 全量提取，201 条接口；结论见 `docs/reverse/workrally/`。

改了什么：

- 入口 `index.mjs` 装配 `config`、`auth`、`provider` 三个钩子；请求入口在 `auth.loader` 返回对象内，顶层不再有 `fetch` 钩子。
- 聊天 SSE 字节原样透传，补 `stream_options.include_usage`，剥 `-failover-` 后缀；不再改写响应头（删除 `x-workrally-upstream-model`）。
- 模型目录 70 条：8 聊天 + 24 图像 + 30 视频 + 8 音频；音频中 2 个 TTS（能力 12/106）可用，6 个能力 14/15 模型标 `disabled`。
- 新增音频通道 `POST /v1/audio/speech`，`graph_template` 为 `text_to_audio`，返回 `audio/*` 字节。
- 视频 `mode` 分支：参考图 → `reference_to_video` + 304；首帧+尾帧 → `image_to_video` + 303；其余 → `image_to_video` + 302；`enable_sound` 缺省 `true`。
- 生图单张失败整体返回 502 `{"error":{"message":"图片生成失败：…","type":"api_error"}}`。
- 输出上限按实测：`doubao-seed-2-0-lite-260428` 写 33115；`glm-5.3-external` 写保守 32000（未实测到 128K）。
- 额度读三个接口；`used_amount` 缺失时不给 `used`；`span` 只挂在带 `limit` 的窗口。
- 402 实测形态：`{"error":{"message":"企业积分余额不足，请联系管理员充值","type":"insufficient_quota","code":"2011"}}`（`workrally-reverse/live/errors/402-insufficient-quota.json`）。
- 生图 `POST /v1/images/generations`；视频三段式 `POST /v1/videos`、`GET /v1/videos/{id}`、`GET /v1/videos/{id}/content`。
- 轮询只在 `signal.aborted` 时停止，退避 2s→×2→10s。
- 通用代理白名单：只转发 `/api/llmproxy/`、`/zenstudio/api/`、`/zenvfx/api/`，其它路径返回 400。
- 新增 `tests/`、`scripts/check.mjs`、`README.md`、`docs/parity.md`。
- 0.1.0 未发布前修正「从本机导入」为一键读取：点一下直接读本机客户端登录态，不再弹 Cookie 输入框；「从文件导入」接受 magpie 导出的账号 JSON 或 Cookie 串。

性能基线（本机 Windows，桩 fetch 返回 fixture，n=200、预热 20）：p50 `listModels` 0.94 ms、`chat` 本地 0.03 ms、`usage` 0.08 ms。

验证：

```bash
node --test "tests/*.test.mjs"    # 61 项通过
node scripts/check.mjs .          # 通过 123 · 失败 0（1 项提交前跳过）
node --check index.mjs
```
