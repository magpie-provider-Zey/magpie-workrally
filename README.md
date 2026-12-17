<div align="center">

<img src="assets/icon.png" width="112" alt="WorkRally">

# WorkRally for magpie

### 纯 HTTP 接入 WorkRally：浏览器登录、Cookie 导入、聊天、生图/视频/TTS、嵌入/重排与真实额度卡片。

[![version](https://img.shields.io/badge/version-0.2.1-111111)](CHANGELOG.md)
[![models](https://img.shields.io/badge/models-67%20snapshot-6ea8fe)](#模型目录)
[![license](https://img.shields.io/badge/license-MIT-111111)](LICENSE)

<sub>私人仓库 · 仅限受邀成员使用 · 基于 <code>baijiu666/magpie-workrally</code> 0.1.21 · 维护 <a href="https://github.com/Zey0829">Zey0829</a></sub>

</div>

---

> 非官方插件，与腾讯 WorkRally 没有隶属关系。

把 WorkRally 接入 magpie；运行期纯 HTTP，不启动常驻浏览器。插件 id：`workrally`，模型显示为 `workrally/<公开模型 id>`。所有上游行为以 `docs/reverse/workrally/` 的抓包与 `docs/parity.md` 对齐记录为准。

## 是否支持 DeepSeek V4.1 Flash 1214

**支持。** 模型实验室 run `9fe7de9e-6888-46dd-bf1b-bd5e0f7ce950` 判为 `deepseek-v4.1-flash-1214`（prob 0.9982）。上游 raw id 为 `deepseek-v4.1-flash-official`，对外公开 id 为 `deepseek-v4.1-flash-1214`，显示名 `DeepSeek V4.1 Flash 1214`。

## 模型目录

- 测试 fixture 快照共 67 条：聊天 8、生图 24、视频 30、TTS 2、嵌入 3。2026-12-16 live 为 69 条（视频 32，新增 Kling 4.5、Pixverse-V7）；以账号实际目录为准。
- 聊天目录与任务目录并行请求；任务目录失败时仍返回聊天与嵌入 11 条，并标注 `magpie.fellBackWhy`。
- 目录接口本身按账号作用域返回（登录态/企业决定可见集合）；插件额外跳过聊天伪模型 `id === "auto"` 与行级禁用字段（`is_enable`/`disabled`/`visible`/`status` 等）。过滤为空时只放宽账号/套餐门槛，不会把显式禁用/不可用条目或 `auto` 放回目录；本渠道目录行没有套餐字段，过滤后为空直接按空目录报错（502 `empty_catalog`）。`GetTaskModelList` 没有账号权限/套餐字段，插件不按套餐名硬猜模型映射。
- 音色克隆与音乐生成不列（宿主没有对应输出类型）；能力码 14/15 的 6 个条目不进入目录。
- 任务模型公开 id 由显示名生成（保留中文与 `.`），三个 Kling 4.0 条目分别显示为 `Kling 4.0`、`Kling 4.0 长图`、`Kling 4.0 视频`；重名用序号后缀（如 `-2`）区分，不带 raw id 片段，不合并不同模型。不可读 id 无名称时先以不含 raw id 的 `unnamed-model-<hash>`/`Unnamed Model <hash>` 占位（带 `未命名` tag），后续拿到显示名会刷新公开 id 与名称使二者一致。

### 聊天模型

| 公开模型 id | 显示名 | 上游 raw id | 备注 |
|---|---|---|---|
| `deepseek-v4.1-flash-1214` | DeepSeek V4.1 Flash 1214 | `deepseek-v4.1-flash-official` | 模型实验室确认 1214 |
| `doubao-seed-2-0-lite` | Doubao-Seed-2.0-lite | `doubao-seed-2-0-lite-260428` | 上下文 256K；输出上限取目录 128,000 |
| `glm-5.3-flash` | GLM-5.3-Flash | `glm-5.3-flash-external` | 推理档位 max/high/low |
| `glm-5.3` | GLM-5.3 | `glm-5.3-external` | 推理档位 max/high/low |
| `minimax-m3` | MiniMax-M3 | `minimax-m3-external` | 图片输入关闭 |
| `hy4-flash` / `hy4` / `MiniMax-M4` | 同名 | 同 id | 视觉按实测覆盖；倍率按 `inputPricePerM / 66.66` |

- 上下文规则：真实上下文 ≥ 1,000,000 时 `limit.context` 统一写 `1,000,000`（前端显示 1M）；真实上下文 < 1,000,000 时保留真实值，并按宿主公式写模型 tag `Math.round(context/1000)+"K"`（如 256K、400K、8K；999999→1000K，与宿主 `Math.round(context/1000)` 公式一致）。已有 tag（`未命名`/`限额未实测`）合并为 `K值 · 原tag`，总长按 code point 不超过 16 字，截断绝不切出孤立代理对（emoji 安全）。缺真实上下文时给保守值并标 `限额未实测`，不伪造 K tag。
- 输出上限取目录 `maxOutputTokens`；缺值时给保守值并标 `限额未实测`。免费模型带 `free: true`、不带 `rate`；非免费模型带倍率 `max(inputPricePerM / 66.66, 0.01)`（保留两位）。免费模型与倍率模型同样按上下文规则带 K tag。
- 聊天模型 `limit.context` 与 `limit.output` 恒为正；`variants` 只取目录 `reasoning_effort.options` 白名单；无档位时 `reasoning: false`。
- 请求头 `x-magpie-effort` 会被写入请求体 `reasoning_effort`（已有值不覆盖）；支持的值按宿主传入。
- 请求体中的公开模型 id 在发往上游前映射回 raw id；JSON 与 SSE 响应中的 `model` 一律改写为请求的公开模型 id，不透传上游 raw id 或未知别名，避免泄漏与宿主误判换模型。
- 响应按首块内容识别 JSON/SSE，不依赖 content-type；嗅探等待有 100ms 超时上限，超时后再等 250ms 延迟窗口，窗口内到达的完整 JSON 与 HTTP 200 业务错误仍走主路径的 `inspectJson` 转码（401 带 `X-Magpie-Sign-In: expired` 与提示），未关闭流不会阻塞返回；延迟到达的完整 JSON 嗅到即解析、结束并取消上游，不再泵到 done 卡住 `response.text()`/`json()`。SSE 在无需改写（帧内没有 `model`）时逐字节恒等；需要改写时只改 `data:` JSON 帧，保留非数据行与 `[DONE]`。纯文本（含 `data:`/`:` 开头的普通文本）原样透传，不追加 `[DONE]`；纯文本未关闭流在 `sniffTimeoutMs` 后直接透传已缓冲内容与余流，不等 64 字节或流关闭。

### 任务与检索模型

- 生图：能力码命中图像；条目不带 `limit`；走 `/v1/images/generations`，提交后按任务轮询再取资产。
- 视频：走 `/v1/videos`，支持参考图 `reference_to_video`（304）、首尾帧 `image_to_video`（303）、默认 `image_to_video`（302）；`getVideo` 映射状态，未完成返回 409，不存在返回 404。
- TTS：走 `/v1/audio/speech`，不带 `limit`；未知音频模型交上游询价判定。
- 嵌入 3 条：`text-embedding-ada-002`、`bge-large-zh`、`text-embedding-3-small`；走 `/v1/embeddings`，`output.embedding: true`、`output.text: false`；不满 1M 按上下文规则带 K tag（8K/1K/8K）；响应归一成 list 形状，`model` 一律回显请求的公开 id。
- 重排：`/v1/rerank`，只发 `query` 与 `documents`，不带模型 id。

## 登录与账号

- **浏览器登录**：插件通过 Edge CDP 登录；微信登录码可能在 iframe 中返回，插件读取全部 frame 地址并识别 `code`，必要时按官网同样的 `tviOauthCheck → tviLoginCallback` 顺序兑换，再读取 `/zenstudio/api/user`。不修改或导出浏览器配置。
- **从本机导入**：读取本机 WorkRally 客户端账号数据；原库被占用（EBUSY）时依次尝试直读、内存副本等方式，并最多重试 2 次；全部失败才报错。
- **多账号导出**：提供导出动作，带中英文确认文案；多账号导入并发上限 8。
- 登录态只保存在 magpie 账号库；插件不打印 Cookie 或 token。

## 聊天、任务与请求行为

- 聊天补全走 `/api/llmproxy/chat/completions`；会话 id 取 `session_id` / `run_id`，去掉 `-failover-` 后缀；请求头带 `Venus-Session-Id`、`traceparent`、`Authorization: Bearer rally-proxy` 与基础 Cookie 头。
- 流式请求自动补 `stream_options.include_usage: true`；不补非流式请求。
- 响应头清理 `x-workrally-upstream-model`、`x-upstream-model` 与旧长度/压缩头；错误响应原样透传状态码与正文。
- 非 2xx：401 只在登录失效证据时写 `X-Magpie-Sign-In: expired`，402 写 `kept`，403/404/429/5xx 不改写；HTTP 200 业务错误按语义映射，保留上游 message 原文。
- 429 冷却：解析 `Retry-After`，按账号哈希键在实例内本地冷却，冷却期内直接返回 429 与 `Retry-After`，不发上游；2xx/3xx 清除冷却。
- 插件不主动重试聊天，不本地重发付费请求；任务轮询退避单调不减且封顶 10 秒；取消跟随宿主 `signal`。

## 额度与任务报价

- **每日免费积分**：WorkRally 每日 100 积分自动发放，**没有签到功能**，插件不做签到。额度卡通过 `Billing/Pricing` + 哨兵模型 `hym2apfiwy` 读取 `activity_quotas` 中 `cycle: "day"` 的今日免费额度，60 秒按账号缓存。
- 免费窗口 `{ name: "每日免费积分", amount: used, limit: amount, used: 百分比, unit: "积分", free: true }`；余额字段存在时额外出 `{ name: "积分" }` 余额窗口（余额 0 也显示 0），两个窗口都不写 `pool`。
- 套餐/总量/余额/周期接口并行；部分接口失败保留可用窗口，全部失败才报错；套餐等级来自 `Member/GetMember`，未知等级不编造套餐字段。
- 生图、语音提交前调用 `Billing/Pricing` 询价；上游 402 额度不足原样保留。

## 安装与验证

```bash
magpie plugin add github:magpie-provider-Zey/magpie-workrally
```

本地验证：

```bash
npm test          # node --test tests/*.test.mjs：177 项
npm run check     # node scripts/check.mjs：277 项检查
```

## 错误处理与已知限制

- 错误映射全函数且幂等；不支持的端点用 400/501 语义返回，避免误判模型失效。
- 非图片附件无法取得文件内容（宿主限制）；会话 steer / queue / interrupt 通道宿主未提供，只能取消整轮请求。
- 插件不设本地任务超时，跟随宿主 `signal`；聊天响应首块嗅探 100ms 上限加 250ms 延迟窗口，只决定何时返回 Response，不取消上游；延迟到达的完整 JSON 立即解析并取消上游。
- 推理档位写入 `reasoning_effort` 尚未真机实测；rerank 成功响应未实测（上游连接被拒）。
- 并发上限无实测值：全档调用曾返回 HTTP 402 `insufficient_quota`。
- 宿主把图像/视频模型也算进聊天模型列表；分组与视频名称展示由宿主决定。

## 验证记录与来源

- 2026-12-18：`npm test` 177/177 通过；`npm run check` 277/277 通过（未同步安装目录）。覆盖公开 id 与 raw 映射及 unnamed 刷新、上下文 1M 归一与 K tag 公式（Math.round，999999→1000K）与 emoji 代理对安全截断、账号过滤与空过滤不回放禁用项/auto、JSON/SSE 回显改写、纯文本（含 data:/: 开头）与未关闭纯文本流原样透传、未关闭流及时返回、延迟业务错误与延迟完整 JSON 结束/cancel、布尔字段大小写、嵌入与视频回显、SSE 逐字节透传、429 冷却、额度窗口、任务链路与 error 映射。
- 2026-12-17：`node --test tests/*.test.mjs` 148/148 通过；`node scripts/check.mjs` 262/262 通过；安装目录同样通过（0.2.0 历史记录）。
- 逆向与对齐记录：[docs/reverse/workrally/](docs/reverse/workrally/)、[docs/parity.md](docs/parity.md)。
- 2026-12-15 浏览器登录实测通过（WorkRally 69 models，signed in），2026-12-16 live 目录 69 条。
- 上游基线：`baijiu666/magpie-workrally` 0.1.21；改动见 [CHANGELOG.md](CHANGELOG.md)。

## 许可

MIT
