# WorkRally 额度/套餐 与 AIGC 任务接口 — 静态逆向结论（0.9.27）

证据等级：**[实证]** 代码里原样读到；**[推断]** 由调用/字段推导；**[未决]** 未确认。
路径相对 `D:\AI\magpie\workrally-reverse\`。

## 0. 前提纠正（与任务描述冲突，以事实为准）

任务假设「客户端只有 429 insufficient_quota，没有余额接口」——**不成立**。客户端确实有余额/额度查询接口（见 A5）。
429 文案只是 llmproxy 超额后的兜底识别正则（`asar/.vite/build/main.js:561:3012`、`main.js:1857:26783`）。**[实证]**

公共事实（所有 `/zenstudio`、`/zenvfx` 请求）：**[实证]**
- BaseURL `${SERVER_URL}` = `https://workrally.qq.com`（`asar/.vite/build/env-init.js:1`）。
- 头：`Channel: desktop`、`X-Client-Version: 0.9.27`（`main.js:1711:6819` 定义 `_2`；`main.js:1857:24501` 注入）。
- 鉴权：Cookie（defaultSession 取 `workrally.qq.com` 域 Cookie），无 Bearer、无签名参数。
- **请求体形态：扁平 JSON，即 body 就是 tRPC 的 input 本体。不是 `{"json":{...}}`，不是 batch 数组，不走 `?input=`**。只有 MarketHub 例外（另有 `postRaw`）。**[实证]**
  - 生成：`s3o=async e=>PZ('/zenstudio/api/trpc/${pbName}/${method}', params)`（`asar/.vite/renderer/main_window/assets/main-Cn3QhKuG.js:5038:7420`）。
- `project_id` 由渲染层 `window.API.ai.setBillingDefaults({projectId})` 下发，取当前项目/组别 id（`main-Cn3QhKuG.js:6244:252781`；`main.js:5173:3133`）。

---

## A. 额度与套餐

### A1 `POST /zenstudio/api/trpc/Billing/Pricing` — 询价（返回**单价**，不是套餐）**[实证]**

- 调用：`asar/.vite/build/main.js:2366:9029`（`f1n` 在 `main.js:2366:8875`）；包装 `asar/.vite/build/pricingApi.js:1:1979`。
- 请求体：
  ```json
  {"mode":1,
   "items":[{"tx_type":"task","biz_type":"solo","context":"<JSON 字符串>"}]}
  ```
- `biz_type`：渲染层固定 `solo`；`main.js:2366:9453` 的业务枚举 `Do`（`desktop-model-inner`…`desktop_gen_studio_video_edit`）是**记账分类**，不是 Pricing 的 biz_type。**[推断]**
- `context` = 该次任务的 graph_input JSON：`model`、`positive_prompt`、`width`、`height`、`resolution`、`duration`、`enable_sound`、`mode`（301/302/303/304）、`ref_images/ref_videos/ref_audios`、`ref_*_count`、`ref_videos_duration`、`images`、`mask_images`、`extra_params`、`batch_size`（`asar/.vite/build/quoteApi.js:2:10069` 起 `at`/`ct` 构造器；`quoteApi.js:2:9869` `M=e=>({ref_images_count...})`）。
- 响应解析（`main.js:2366:7900`–`8700`，`hlt`/`mlt`/`u1n`）：
  | 字段 | 说明 |
  |---|---|
  | `overall_ok` / `overallOk` | 整体可计价；false 时直接返回空额度 |
  | `results` \| `result` \| `items` | 计价明细数组（`results` 是主流）**[实证]** `main-Cn3QhKuG.js:595:21360` |
  | 明细 `.token_cost` | 本次任务**实际扣的积分（单价）** |
  | 明细 `.standard_token_cost` | 刊例价（划线价） |
  | 明细 `.ok` | 单条是否可计价 |
  | 明细/根 `.activity_quotas` | 活动额度数组，元素 `{activity_id, mode, cycle, amount, used, remaining}`（`main.js:2007:53359` `s6`；实测原文见下条） |
- 客户端算法：`price = Σ token_cost`，`standardPrice = Σ standard_token_cost`；若 `price<=0` 且 `standardPrice>0` 则用刊例价（`main.js:2366:8293` `mlt`）。60 秒缓存、上限 200 条（`main.js:2366:8570` `c1n=6e4`、`l1n=200`）。超时 15s。**[实证]**
- 结论：Pricing = **按任务参数的单价/积分报价**，无套餐、无到期、无折扣表字段。渲染层另有像素→分辨率归一化：先读 wuji 缓存 schema `zen_composer_metadata_formal/size_resolution_mapping`，按 `min_pixels/max_pixels` 把 `context.resolution` 改成合法枚举（`asar/.vite/renderer/main_window/assets/asset-library-DhlgMNjV.js:595:19500`）。**[实证]**
- 对话每轮积分也用同一接口：`context={"model":"hym2apfiwy"}`，取 `activityQuotas[0]` 当本轮 `creditQuota`（`main.js:2066:3900` `U0n`）。**[实证]**

**今日免费额度（同一接口的哨兵模型用法）**

- 哨兵模型 `hym2apfiwy`：只有它能在本账号拿到 `activity_quotas`；用真实 chat 模型（如 `deepseek-v4.1-flash-official`）询价返回 `results[*].activity_quotas: []`（实测 `live/quota-now-20261212/pricing-deepseek.json`）。**[实证 2026-12-12]**
- 请求体（与客户端逐字一致）：
  ```json
  {"mode":1,"items":[{"tx_type":"task","biz_type":"solo","context":"{\"model\":\"hym2apfiwy\"}"}]}
  ```
- 响应读取点：`response.results[0].activity_quotas[0]`（实测 `live/quota-now-20261212/free-quota-before.json` 的 `pricing.hym2apfiwy.json.response.results.0`）。实测值：
  ```json
  [{"activity_id":"0dezm3q79n6qfzrp52lyk61","mode":"credit","cycle":"day",
    "amount":"100","used":"2","remaining":"98"}]
  ```
- 字段：`amount` 本周期总量（100）、`used` 已用（2）、`remaining` 剩余（98）、`cycle` 周期（`day`）、`mode`（`credit` = 赠送积分）。**[实证]**
- 展示点：每轮完成后（`status === "completed"` 且有 `chargedCredits`）调用 `U0n`，把结果挂到 `metrics.creditQuota`；渲染层 `Sms` 只在 `creditQuota.status === "ready"`、`mode === "credit"`、`amount` 与 `used` 都有值时显示「项目本日剩余免费额度 N 积分」，N = `amount - used`（`main-Cn3QhKuG.js:5506`，`wms` 按 `cycle` 出 day/month/year/total 四种文案）。**[实证]**
- 60 秒缓存：客户端 Pricing 缓存上限 200 条，插件按账号缓存 60 秒。**[实证 / 插件实现]**
- 实测（2026-12-13）：活动额度只有 1 条（`day`），没有 `month`、`year`、`total`。插件走的 `/api/llmproxy/chat/completions` 一轮对话前后，这条活动额度的 `used` 都是 0；`Billing/FetchTokenFlow` 里该轮记录 `amount:"0"`、`standard_amount:"0"`、`credit_type:0`。对话不消耗这 100 积分。什么功能消耗它：**[未决]**。**[抓包实证]**
- 复核（2026-12-16）：`activity_quotas[0]` 为 `amount:"100", used:"0", remaining:"100", cycle:"day", mode:"credit"`；`GetBalance` 余额与 `present_balance` 均为 0；`GetMember` 为 `member_free`（免费版）；`GetCorpTotalQuota` 为 `-1`、`GetCorpQuotaMode.quota_enabled=false`。两轮小对话均 200，`usage.cost.credits="0"/chargedCredits="0"`，`used` 仍为 0；生图任务（报价 6 积分）返回「企业积分余额不足，请联系管理员充值」，`used` 仍为 0，未消耗该免费额度。**[实测]**
- 前端展示逻辑（`main-Cn3QhKuG.js` `Sms`）：`remaining = amount - used`；`remaining > 0` 时本轮显示「积分: 0」并附 tooltip「项目本日剩余免费额度 N 积分」，`remaining = 0` 时显示 `chargedCredits`。插件窗口按 `used/amount` 画条并标 `free:true`（`mode === "credit"`）。**[静态实证]**
- 同日实测没有付费记录：`GetBalance` 的「普通代币」与「AI积分」都是 0，`FetchAcquisitions` 的 `records` 为空、`total_amount:"0"`，`GetCorpQuotaMode` 的 `quota_enabled:false`。账号的套餐是免费版，见 A7。**[抓包实证]**

### A2 `/zenvfx/api/trpc/CostDashboard` — 项目额度池看板（管理端）**[实证]**

- 基址常量：`asar/.vite/renderer/main_window/assets/index-byEfo8zH.js:2:7743` `gr="/zenvfx/api/trpc/CostDashboard"`；调用 `ut = (m,body)=> POST \`${gr}/${m}\``，返回 `resp.response||{}`（`index-byEfo8zH.js:2:7760`）。
- 子方法（同名 `POST`，body 扁平）：`index-byEfo8zH.js:2:8739`、`2:9029`、`2:9168`。
  | 方法 | 请求 | 响应字段 |
  |---|---|---|
  | `GetCorpQuotaPool` | `{}` | `corp_pool:{total_quota, member_default_quota, used_amount, remaining_quota, source, total_quota_editable}`（`2:7800` `Es`） |
  | `SetCorpQuotaPool` | `{total_quota?, member_default_quota?}` | 同上 `corp_pool` |
  | `GetCorpPoolUsageOverview` | `{keyword, page, page_size}` | `{items:[{user_id,user_name,group_id,group_name,role_name,quota,used_amount,remaining}], total,page,page_size}` |
  | `SetCorpPoolMemberQuota` | `{user_id, quota}` | `{item:{...}}` |
- 语义：`quota=-1` 表示「不限/未设」（`st=-1`，`index-byEfo8zH.js:2:7748`）。周期字段见 A6。

### A3 `/token/*/pay-management` — 是**页面**，拿不到余额 **[实证]**

- `$Kn = e => e ? "/token/admin/pay-management" : "/token/user/pay-management"`（`main-Cn3QhKuG.js:5279:33197`）。用于 `openExternal(server+path)`（`main-Cn3QhKuG.js:5279:33300` `wct`）。→ 外链网页，不是接口。
- 应用内充值：`BrowserWindow` 加载 `${server}/credit-recharge?from=desktop&mode=credit-recharge|membership`（`main.js:4040:8500` `Vze`），标题「积分充值/会员充值」（`main.js:4040:8470` `Yrr`）。
- 页面回报方式：preload `asar/.vite/build/rechargeWindow.js` 发 IPC `rechargeWindow:success` → 主进程 `Mn.emit("credits:updated")`（`main.js:4040:9780`）→ 渲染层重新拉 A5 的接口。结论：**充值页不返回余额**，余额必须另行请求。

### A4 `GET /zenstudio/api/getShiplyConfig` — 权益/功能开关，**不含套餐等级** **[实证]**

- 拉取：`frameless GET`，响应 `{toggle:{<key>:bool>, specialToggle:{access:bool}}`（`main.js:2001:13407` `fetchShiplyConfig`；登录窗口内另一份同名实现 `main.js:1857:15636`）。
- 本地持久化：electron-store `shiply-config-store`，映射成 `{toggles, lastUpdated, access}`（`main.js:2001:2066`、`main.js:2001:3991`）。
- `specialToggle.access === false` → 判 IP 不准入并强制登出（`main.js:2001:13639` `enforceIpAccess`）。
- 客户端消费到的 toggle key 只有 3 个：`token_pay`、`ioa_token_settle`、`desktop_eval_entry`（全 asar 反查 `toggles?.X`）。
- 结论：`toggle` 是**开放 map 的布尔开关**，字段名由服务端下发；**无 plan/套餐等级/到期时间**。**[实证]**

### A5 界面「积分余额 / 剩余额度」的真实数据源 — 有余额接口（推翻原假设）**[实证]**

账户菜单额度卡（状态栏 `bfs`/`xfs`/`Tfs`，`main-Cn3QhKuG.js:5504:18524`、`5504:19980`）→ 调 `LKn({isAdmin,corpType,projectId})`（`main-Cn3QhKuG.js:5279:34383`），链路：

| 顺序 | 调用 | 端点（扁平 POST，`{}` 或给定 body） | 读取字段 | 位置 |
|---|---|---|---|---|
| 1 | `_Ci` | `window.API.cloudLogin.getShiplyConfig` | `toggles.token_pay`、`toggles.ioa_token_settle` | `5279:31699` |
| 2 | `wCi` | `Billing/GetBalance` | `balance` \| `info.balance` | `5279:31910` |
| 3 | `SCi` | `Billing/GetCorpQuotaMode` | `info.{mode, quota_enabled, reset_cycle, pending_reset_cycle, pending_effective_at}` | `5279:32127` |
| 4 | `kCi` | `Billing/GetMyQuota` | `item.{quota, used_amount}` | `5279:32566` |
| 5 | `ECi` | `Billing/GetMyProjectQuota {project_id}` | `item.{quota,used_amount}` \| `project_info.member_default_quota` | `5279:32845` |
| 回退 | `FKn` | `Billing/GetBalance` | `balance`、`present_balance`（0 时用 present_balance） | `5279:36704` |

- 自动生成确认弹窗里的「当前积分余额」= `VKn()`，先走上面链路，失败再走 `FKn`（`main-Cn3QhKuG.js:5279:44560`、`46882`、`12648` QSi）。
- 刷新时机：`credits:updated`（充值窗/关窗）、打开菜单、切换企业。`main-Cn3QhKuG.js:5504:20040`。
- 画布/项目账单卡「剩余积分」= `WorkrallyCreditsDashboard/GetOverview` → `{total_credit, used_credit, remaining_credit}`（`h2` 定义 `main-Cn3QhKuG.js:5956:78470`；卡片 `5956:87958`、`91512`）。
- 消耗明细：`Billing/FetchTokenFlow` → `records:[{id, tx_external_id|txid, user_name, sku_name, biz_type, occurred_at{seconds}, amount, standard_amount, direction, status, credit_type}]`（`5279:40023`）。`credit_type` 桶：0/100 通用、2–5 专属、7 seedance、8 Rally、200 混合（`5279:39300` `WCi`）。
- 全量 Billing 方法（客户端实际调用，共 30 个）：`CreateTokenExportTask`、`ExportQuotaData`、`FetchAcquisitions`、`FetchConsumptionPie/TopDetail/Trend`、`FetchCorpConsumptionInfo`、`FetchPersonalConsumptionInfo`、`FetchTokenFlow`、`GetBalance`、`GetCorpDefaultQuota/GetCorpTotalQuota`、`GetCorpQuotaMode`、`GetMyQuota`、`GetMyProjectQuota`、`GetProject(Member)QuotaOverview`、`GetQuotaOverview`、`GetQuotaAdjustLogs`、`ListTokenExportTask`、`Pricing`、`SetCorpDefaultQuota/SetCorpQuotaEnabled/SetCorpTotalQuota/SetMemberQuota/SetProjectQuota/SetProjectMemberQuota/SetResetCycle/SwitchQuotaMode`、`BillingLlm.FetchAgentRunConsumes`。

已排除的候选项与理由：

| 候选 | 结论 |
|---|---|
| `/zenstudio/api/user` | 只给身份/企业：`userInfo.corp.{id,name,corp_type,settle_type,self{id,name,avatar,role}}`、`profile.ecell`；无余额（`main.js:2001:11997` `fetchCloudUserInfo`） |
| `/token/{user,admin}/pay-management` | 网页，非接口（A3） |
| `/zenstudio/api/getShiplyConfig` | 布尔开关，无金额（A4） |
| `/zenvfx/api/trpc/CostDashboard/*` | 项目额度池管理端，读的是 `corp_pool`，不用于状态栏余额（A2） |
| `/zenstudio/api/agent/stream` | 智能体流（B11），余额只在 `credits:updated` 后单独拉 |
| `cores`/`llmproxy` 的 429 | 只是超额兜底文案（`/quota_exceeded|insufficient_quota|insufficient_balance|额度已用尽|额度不足|积分不足|余额不足/`，`main.js:561:3012`） |

### A6 套餐字段 — 桌面端只有「积分 + 额度管控」，**没有 plan/到期/自动续费** **[实证]**

| 概念 | 字段名 | 来源 | 说明 |
|---|---|---|---|
| 企业类型（决定展示哪套额度） | `corp_type` | `GET /zenstudio/api/user` → `userInfo.corp.corp_type`（`main.js:2001:11997`）；枚举 `yd`（1 短番…9 Ioa，`main-Cn3QhKuG.js:5279:30700`） | 不是套餐，是产品线 |
| 结算方式 | `settle_type` | 同上 `userInfo.corp.settle_type`；`vCi={Token:2}`（`5279:30830`） | 2 = Token 结算 |
| 额度模式 | `mode` | `Billing/GetCorpQuotaMode` → `info.mode`；`{Unspecified:0,Member:1,Project:2}`（`index-byEfo8zH.js:1:1300`） | 成员制 / 项目制 |
| 额度开关 | `quota_enabled` | 同上 `info.quota_enabled` | false = 不限额度 |
| **重置周期** | `reset_cycle` / `pending_reset_cycle` / `pending_effective_at` | 同上；`{Day:1,Week:2,Month:3}`（`index-byEfo8zH.js:1:1000` `Me`） | 生效有延迟；管理模式 30 天仅可切换一次（`index-byEfo8zH.js:2:7742` 附近提示文案） |
| 员工默认额度 | `member_default_quota` | `Billing/GetCorpTotalQuota`、`GetCorpQuotaPool` | |
| 总额度 / 已用 / 剩余 | `total_quota`、`used_amount`、`remaining_quota` | `GetCorpTotalQuota`/`GetCorpQuotaPool` | |
| 余额 | `balance`、`present_balance` | `Billing/GetBalance` | 积分余额 |
| 累计购入 | `total_amount` | `Billing/FetchAcquisitions {limit}`（`5279:36559`） | 充值/权益累计额 |
| 画布剩余 | `total_credit`、`used_credit`、`remaining_credit` | `WorkrallyCreditsDashboard/GetOverview` | |
| 到期时间 / 自动续费 / plan 名 | — | 全 asar 检索 `auto_renew|autoRenew|expire_time|expire_at|plan_id|plan_name|plan_type|vip|subscription` 均无业务命中（仅 katex/Monaco 噪音） | 桌面端不存在；网站端有，见 A7 |

结论：WorkRally **桌面端**是积分余额 + 可选额度管控（周期重置）模型，不解析会员等级、到期、续费。套餐在**网站端**，见 A7。**[实证]**

### A7 `POST /zenstudio/api/trpc/Member/GetMember` — 会员等级（套餐）**[实证]**

- 位置：网站会员页脚本 `https://zenvideo.gtimg.com/anime/dist/umi.9d385690.js`（2026-12-13 抓取，23 MB）。`getMember` 调 `trpc.A.Member.GetMember`，读 `response.data.member_level` 与 `response.data.members[]`。桌面端 asar 没有这个调用，也没有任何套餐文案。
- 等级到套餐名（网站 `PLANS`）：

| `member_level` | 套餐名 | 范围 |
|---|---|---|
| `member_free` | 免费版 | 个人 |
| `member_basic` / `member_senior` / `member_super` / `member_elite` | 普通会员 / 高级会员 / 超级会员 / 至尊会员 | 个人 |
| `member_team_free` | 免费版 | 团队 |
| `member_team_basic` / `member_team_senior` | 普通会员 / 高级会员 | 团队 |

- 到期与续费：`members[]` 里 `member_level` 等于当前等级的那一条，`end_at` 是 ISO 字符串或 `{seconds}`；`auto_renewal === true` 表示自动续费。免费版没有这一条。
- 实测（2026-12-13，本机账号）：`{"member_level":"member_free","members":[],"corp_type":11,"corp_cert_status":0}`；`Member/GetMemberRight` 返回 `resource_list:[{resource_key:"task_concurrency",quota_value:"2"}]`。账号是个人免费版。**[抓包实证]**

---

## B. AIGC 任务接口

任务模型目录 `TASK_MODEL_APP_ID="workrally"`、能力枚举 `Rc`、模板枚举 `jRn`、任务模式 `QRn`、驱动模式 `Og` 同在 `main.js:2383:4701`–`5478`；渲染层同名枚举 `Mh` 在 `asset-library-DhlgMNjV.js:595:33106`：
`1 文生图 / 2 图生图 / 3 图片编辑 / 4 图生视频 / 5 参考生视频 / 6 视频编辑(legacy) / 7 参考3D / 8 生成内容 / 12 TTS / 14 参考音频 / 15 文生音乐 / 16 视频编辑(Smart) / 101 首尾帧 / 102 超分 / 103 字幕抹除 / 104 Midjourney / 105 音色设计 / 106 MiniMax音频 / 107-111 3D世界 / 116 低模 / 117 语义UV`。**[实证]**

### B7 `TaskGateway/BatchSubmitTask`（批量，主用）与 `TaskGateway/SubmitTask`（单条，工具箱用）**[实证]**

Request（扁平 JSON）：
```json
{"project_id":"<当前项目id>","source":"<来源标签>","graph_input":"<JSON 字符串>",
 "graph_template":"<模板>","batch_size":1,"passthrough":"{}","referrers":[],
 "asset_name":"","agent_info":[{"session_id","invocation_id","tool_call_id"}],
 "billing_mode":1,"graph":"<整图工作流 JSON 字符串>"}
```
- `graph_input` 必填，是字符串化对象（服务端原生要字符串）。`graph_template` 与 `graph` 二选一（工作流走 `graph`）。**[实证]** `asar/.vite/build/service5.js:1:5000` `batchSubmit`
- 调用点：`asar/.vite/build/imageApi.js:1:5766`、`service3.js:3:1125`、`service4.js:1:7079`、`service5.js:1:4180`。
- `source` 取值：`desktop-toolbox-canvas`、`desktop-toolbox-color-space`、`desktop_canvas_workflow`、`workrally/genStudio...`（`service3.js:3:200`、`main.js:2390:21995`）。
- `SubmitTask` body：`{tool_id, source, project_id, graph_template, graph_input}`（`service3.js:5:1423`，`tool_id="color_space"`）。
- 响应：
  - `BatchSubmitTask` → `{tasks:[{task_id|id}]}`（也兼容 `{response:{tasks:[...]}}`，`service5.js:1:2200` `q`）。
  - `SubmitTask` → `{response:{task:{task_id|<id>}}}` \| `{task:{...}}`（`service3.js:5:924` `no`）。

`graph_input` 按模态（客户端构造，实体）：**[实证]**

| 场景 | template | graph_input 关键字段 |
|---|---|---|
| 文生图（cap1） | `text_to_image` | `model, positive_prompt, width, height, resolution, mode:301, param_adaptive:true, quality?, extra_params?`（`imageApi.js:1:10986` `D`） |
| 图生图（cap2） | `image_to_image` | 同上 + `images:[url/asset]`、可选 `mask_images` |
| 拆图/分层 | `image_to_image_no_mark` | `model=vzajz9vl65, extra_params:{layer_decomposition:"true"}, images:[asset_id]`（`imageApi.js:1:14124`） |
| 电商长图 | `text_to_image`/`image_to_image` | `image_mode:"ecommerce"|"webpage"`, `image_length:"short"|"medium"|"long"`（仅 model=`hml4viyg9u`，`imageApi.js:1:7407`） |
| 文/单图生视频 | `image_to_video` | `mode:302, frames:[{url,frame_index:{current_frame,total_frames}}]`（`index10.js:1:46026`） |
| 首尾帧 | `image_to_video` | `mode:303, frames:[首帧,尾帧]`（1~2 张） |
| 全能参考 | `reference_to_video` | `mode:304, ref_images[], ref_videos[], ref_audios[], param_adaptive, base_video_index?` |
| 视频编辑 | `video_edit` \| `reference_to_video` | `origin_video`(asset_id)；Rally-Video-Edit-2.0 走专用通道 |
| 延长视频 | `extend_video` | `mode:5, ref_videos:[src], duration=延长秒数, resolution` |
| 通用视频壳 | 各视频模板 | `model, positive_prompt, width, height, resolution(默认4), duration(默认5), enable_sound(默认true), extra_params:{enable_erase_subtitles,bitrate_mode,output_format}`（`quoteApi.js:2:8003` `$`） |
| 解析/审核类 | `parse_multimodal` | `{asset_ids:[], query?}` + `billing_mode:1`（`service3.js:3:900`） |
| 工作流节点 | `graph` 整图 | `{node_id, graph_json, graph_input, project_id}` → `Workflow/RunNode`（`service5.js:1:2270`） |

参数校验顺序：`aspect_ratio` → `RATIO_VALUE_MAP`（21:9 2560×1080、16:9 1920×1080、4:3 1920×1440、1:1 2048×2048、3:4 1440×1920、9:16 1080×1920）；`output_size` 传二元数组则覆盖 ratio 且 `resolution` 置 0（`imageApi.js:1:10627` `be`；`main.js:2383:4464` `zpt`）。

### B8 `TaskGateway/GetTask` — 一次性快照，由调用方轮询 **[实证]**

- 请求：`{"task_id":"<id>"}`（`imageApi.js:1:4040`、`service4.js:1:3973`、`cloudTask2.js:1:3110`）。
- 响应：`{task:{...}}`（客户端 `t?.task || t`）。
  | 字段 | 说明 |
  |---|---|
  | `business_state` | 字符串状态；成功集 `state_finished|success|succeeded|finished`，失败集 `state_failed|failed|failure|cancelled|canceled`，排队集 `state_pre_process|state_in_queue`（`cloudTask2.js:1:1030`、`cloudTask2.js:1:1938`、`service5.js:1:2437`） |
  | `error_code` / `error_message` | 非 0 即失败；客户端把 `-15002`/`请…支持` 类文案换成「可能未过审核」（`imageApi.js:1:2795` `W`） |
  | `run_info.progress` | 0–1，客户端 ×100 |
  | `business_queue.{position,total}` | 排队位次 |
  | `task_output` | 字符串或对象：`{artifacts:[asset_id | {asset_id|id}], outputs:[url|text], report?}`（`service3.js:3:3279`、`service4.js:1:2427`、`service5.js:1:2851` `Ee`） |
- 数值状态枚举（另一条 `ZenToolbox/GetTask` 通道，`{id}` 入参）：`1 排队 / 2 运行 / 4 成功 / 5 失败 / 3,6 失败`（`main.js:2383:4258` `Zy={QUEUED:1,RUNNING:2,SUCCESS:4,FAILED:5}`；`cloudTask2.js:1:3086` `m`）。
- **图片/视频 URL、宽高、时长、媒体类型不直接在 GetTask 里**：需 `POST /zenstudio/api/trpc/TvShortSeries/GetPersonAssets {asset_ids:[...]}` → `assets:[{id, type, title, asset_details:{download_url, url, width, height, duration}}]`（`imageApi.js:1:2991` `Q`）。`type` 即 `image|video|audio|3d`。
- 轮询节奏：工作流场景固定 `2000ms`，连续失败 5 次才抛错（`service5.js:1:3400` `getTask`）；MCP 任务默认 `1000ms`。**GETTASK 无服务端推送，无 WS。**

### B9 `TaskTrafficOrchestrator/GetTaskModelList` / `GetTaskModelInfo` **[实证]**

- `GetTaskModelList` 请求（扁平）：
  ```json
  {"model_capability":4,"app_id":"workrally","scene":"canvas"}
  ```
  也支持复数：`{"model_capabilities":[4,5,101],"app_id":"workrally","scene":""}`（`asset-library-DhlgMNjV.js:595:34126` `Uj`、`F_`）。
  `scene` 取值来自 agentScene（画布="canvas"，桌面=""），用于按场景白名单过滤（`index10.js:1:46878`）。
- `GetTaskModelList` 响应：`{response:{models:[...]}}`（`asset-library-DhlgMNjV.js:595:34300`；空则用本地兜底表）。
- 单个模型字段（`imageApi.js:1:Ee`、`index10.js:1:B`）：
  `id, name, en_name, describe, capabilities:number[],
   options:{aspect_ratios[], durations[], quality_options:[{name,enum_value}],
            infer_quality_options:[{name,enum_value,enum_svalue}], fields:[{field,name,value,default_value,value_type}],
            extend_duration_range:"1-5"},
   restrictions:{max_image_count,max_video_count,max_audio_count,max_file_count,max_doc_count,
                 max_video_duration,max_audio_duration,max_prompt_words,support_audio,video_sound,
                 extend_video_max_duration},
   tags:{is_recommend,is_new,list:[{key,name}]}`
- `GetTaskModelInfo` 请求：`{"ids":["<modelId>"]}`；响应：`{models:{"<modelId>":{model_info:{name,...}}}}`（`index10.js:1:24302`）。客户端只消费 `model_info.name`。

### B10 `ZenvideoUserManager/GetTmpToken` — COS 临时上传凭证，**不能用于外部拉图** **[实证]**

- 请求：`{"file_name":"<uuid>.<ext>","type":200|210,"uploader_channel":"anime"}`；`type` 映射 `{image:200, video:210, audio:210, file:210}`（`asar/.vite/build/index8.js:1:3000` `se`、`index8.js:1:5350`）。
- 响应：`token: {tmp_secret_id, tmp_secret_key, tmp_token, start_time, expire, bucket, region, key, host, cdn_path, content_type}`。
- 用途：腾讯云 COS `getAuthorization({TmpSecretId,TmpSecretKey,SecurityToken,StartTime,ExpiredTime})` 上传（`index8.js:1:5730`、`main.js:2778:88647`）。
- 有效期：**服务端给 `start_time`/`expire`，客户端不写死**（推断 30 分钟级，未实证）。**[未决]**
- 不能当图片下载凭据用：只带写权限语义的 STS + 对象 key；拉图走 `asset_details.download_url`（CDN 直链）。

### B11 `POST /zenstudio/api/agent/stream` — 画布智能体流（**AG-UI 协议，与 chat SSE 不同**）**[实证]**

请求（`asar/.vite/build/built-in-apps/cloud-canvas/ui/dist/assets/index-DxXhmBBP.js:2:28444` 与 `index-qpOZFwcb.js:255:4732`）：
```json
{"threadId":"...","runId":"vibe_1699999999999","message":"",
 "messages":[{"role":"user","content":"...","id":"..."}],"tools":[],
 "type":4,"source":[],"forceCancel":false,
 "forwardedProps":{"llm_model":"<modelId>","scene":"canvas-audio-description",
                  "project_id":"...","canvas_id":"...",
                  "attachments":[{"type":"audio","asset_id":"...","url":"...","text":"..."}]}}
```
- `type` 枚举：`1 AGENT_ANIMATION_PROMPT / 2 AGENT_KEYFRAME_PROMPT / 4 AGENT_CANVAS`（`index-DxXhmBBP.js:2:27174`）；另有代码值 `type:8`（同一接口的另一处调用，未在枚举中，**[未决]**）。
- `credentials:"include"`（Cookie）。
- 帧格式：`text/event-stream` 式的 `data: {json}\n\n`，以 `data: [DONE]` 结束；解析器按 `\n\n` 切帧、跳过 `[DONE]`（`index-qpOZFwcb.js:256`）。
- 帧类型是 **AG-UI 事件**（不是 OpenAI `choices[].delta`）：`TEXT_MESSAGE_START/CONTENT/END/CHUNK`、`REASONING_*`、`THINKING_*`、`TOOL_CALL_START/ARGS/END/CHUNK/RESULT`、`ACTIVITY_SNAPSHOT/DELTA`、`STATE_SNAPSHOT/DELTA`、`MESSAGES_SNAPSHOT`、`RUN_STARTED/FINISHED/ERROR`、`STEP_STARTED/FINISHED`、`CUSTOM`、`RAW`（`index-CEeuXMNg.js:16688:20416`）。字段：`messageId`、`delta`、`message`/`error`、`tool_call_id`、`tool_call_name`、`args`、`step_name`、`name`、`value`。
- 对比：主聊天走 `POST ${server}/api/llmproxy/chat/completions`（OpenAI schema，`main.js:1880:10843` `getBuiltinChatCompletionsUrl`）。两条链路帧格式不同。**[实证]**

### B12 生图 / 生视频模型 **[实证：本地应急兜底表 `asset-library-DhlgMNjV.js:595:34338` `__`，服务端目录才是权威]**

| 能力 | id | 名称 | 可调参数（服务端 options 下发） |
|---|---|---|---|
| 1/2 生图 | `w6uxmppxi0` | 贝宝 Pro | `aspect_ratios`、`resolution`(4=1080P/5=1440P/6=2160P)、`batch_size`、`quality`(infer_quality_options)、`output_size` |
| 1/2 生图 | `uoifr1f6z2` | 贝宝 2 | 同上 |
| 1/2 生图 | `dhjz9kzjnw` | GPT2 | 同上 |
| 1/2/104 生图(MJ) | `a9lj0xftam` | 美宝 6.1 | `extra_params.midjourney{stylize,weird,chaos}`（默认 100/0/0）、`output_format`、`background`、`seed` |
| 1/2/104 生图(MJ) | `epejduyxsr` | 美宝 8.1 | 同上 |
| 1/2/104 生图(MJ) | `ehrw7lrj74` | 美宝 Niji 7 | 同上 |
| 2 生图(长图) | `hml4viyg9u` | kling 4.0 长图 | `image_mode`(ecommerce/webpage)、`image_length`(short/medium/long)、需参考图 |
| 2 拆图 | `vzajz9vl65` | 分层拆图 | `extra_params.layer_decomposition="true"`（`imageApi.js:1:14124` `Ie`） |
| 4/5 生视频 | `hur68xij1s` | 梦宝 2.5 | `aspect_ratios`、`durations`(常 4–30s)、`resolution`、`enable_sound`、`param_adaptive`、`base_video_index`、`max_*_count` |
| 16 视频编辑 | `hur68xij1s` | Seedance-2.5 | 同上 + `bitrate_mode`、`output_format`、`enable_erase_subtitles` |
| 101 首尾帧 | `qa3zsyxzc8` | 梦宝 2.0 | `frames` 1~2 张、`duration`、`resolution` |
| 6 视频编辑 | `6cdvjhqm6e` | Rally-Video-Edit-2.0 | `origin_video` 必填；`output_format`(mp4/mov，默认 mov) |
| 6 视频编辑 | `3fcu40l9vj` | 同族编辑模型 | 同上（`asset-library-DhlgMNjV.js:595:16797` `$z`） |
| 8 生成内容 | `u01k7f3aos` | MiniMax-H3-IR | 由 options.fields 下发 |
| 102 超分 | `1e7jeo8smj` / `3107zkwyel` | Upscale-Rally / Upscale-02 | `scale`(2/4)、`model` |
| 103 字幕抹除 | `0wp889bdlf` | 字幕抹除 | `ref_videos`、`ref_videos_duration`、`resolution` |
| 12/106 语音 | `p9n5s51633` | MiniMax-2.8-HD | `audio_config`、`ref_audios` |
| 14 参考音频 | `2x1jrgbu0v` | Seed-Audio-1.5 | `ref_audios` |
| 15 音乐 | `jtj5xffx6s` | MiniMax-Music3.0 | `lyrics_mode`、`is_instrumental`、`lyrics` |
| 105 音色设计 | `sesefukyty` | Seed语音设计 | fields |
| 驱动模式映射 | — | — | 语义 `SingleImageToVideo→protobuf "Text"`；`SubjectToVideo/FirstLastFrame/VideoEdit/ExtendVideo` 原样；`GRAPH_TEMPLATE`(`main.js:2383:4915`) 枚举 `text_to_image,image_to_image,image_to_image_no_mark,image_to_video,reference_to_video,reference_to_audio,text_to_audio,music_gen,video_edit,extend_video,line_adjustment,video_mask_gen,video_mask_text,lip_sync`；`TASK_MODE`(`2383:5372`) 301/302/303/304；`Og`(`2383:5478`)。**[实证]** |

「张数」= `batch_size`（任务批量），单任务内参考图上限看 `restrictions.max_image_count`；「时长」看 `options.durations`/`extend_duration_range`；「尺寸」看 `aspect_ratios`+`quality_options.enum_value`。全部由服务端 `GetTaskModelList` 下发，客户端不硬编码。**[实证]**

---

## 未决清单

1. `Billing/GetBalance`、`GetMyQuota`、`GetCorpQuotaMode`、`WorkrallyCreditsDashboard/GetOverview` 的**真实响应包裹层**（是否所有字段都在 `response` 下）只能实测确认；代码只体现读取路径。**[未决]**
2. `Pricing` 的 `mode` 语义（唯一观测值 1，与 `VerifyMode` 0/1/2 的映射未在调用处使用）与 `agent/stream` 的 `type:8`（不在 `mt` 枚举 1/2/4 内）含义均未知。**[未决]**
3. `GetTmpToken` 的 `expire` 实际时长未定；是否存在**对外拉图**的临时 URL 凭据：未发现，拉图仅 `asset_details.download_url`（CDN）。**[未决]**
4. 套餐/会员等级/到期/自动续费：桌面端零字段；网站端由 `Member/GetMember` 给出。**[已决，见 A7]**
5. `CostDashboard` 与 `Billing` 两套额度接口的优先级与数据一致性（管理端 vs 客户端）、兜底模型表（B12）与服务端实际目录的差异，均未验证。**[未决]**
