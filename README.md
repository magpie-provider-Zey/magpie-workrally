<div align="center">

# WorkRally for magpie

### 纯 HTTP 接入 WorkRally：浏览器登录、Cookie 导入、聊天、生图/视频/TTS 与真实额度卡片。

[![version](https://img.shields.io/badge/version-0.2.0-111111)](CHANGELOG.md)
[![license](https://img.shields.io/badge/license-MIT-111111)](LICENSE)

<sub>私人仓库 · 仅限受邀成员使用 · 基于 <code>baijiu666/magpie-workrally</code> 0.1.21 · 维护 <a href="https://github.com/Zey0829">Zey0829</a></sub>

</div>

---

> 非官方插件，与腾讯 WorkRally 没有隶属关系。

把 WorkRally 接入 magpie；运行期纯 HTTP，不启动常驻浏览器。插件 id：`workrally`，模型显示为 `workrally/<公开模型 id>`。

## 是否支持 DeepSeek V4.1 Flash 1214

**支持。** 模型实验室 run `9fe7de9e-6888-46dd-bf1b-bd5e0f7ce950` 判为 `deepseek-v4.1-flash-1214`（prob 0.9982）。上游 raw id 为 `deepseek-v4.1-flash-official`，对外公开 id 为 `deepseek-v4.1-flash-1214`，显示名 `DeepSeek V4.1 Flash 1214`。

## 模型目录

- 测试快照共 67 条：聊天 8、生图 24、视频 30、TTS 2、嵌入 3。2026-12-16 live 为 69 条（视频 32，新增 Kling 4.5、Pixverse-V7）；以账号实际目录为准。
- 聊天模型：

| 公开模型 id | 显示名 | 上游 raw id |
|---|---|---|
| `deepseek-v4.1-flash-1214` | DeepSeek V4.1 Flash 1214 | `deepseek-v4.1-flash-official` |
| `doubao-seed-2-0-lite` | Doubao-Seed-2.0-lite | `doubao-seed-2-0-lite-260428` |
| `glm-5.3-flash` | GLM-5.3-Flash | `glm-5.3-flash-external` |
| `glm-5.3` | GLM-5.3 | `glm-5.3-external` |
| `minimax-m3` | MiniMax-M3 | `minimax-m3-external` |
| `hy4-flash` / `hy4` / `MiniMax-M4` | 同名 | 同 id |

- 任务模型公开 id 由显示名生成（保留中文与 `.`），上游 raw id 存在 `apiId` / `api.id`；三个 Kling 4.0 条目分别显示为 `Kling 4.0`、`Kling 4.0 长图`、`Kling 4.0 视频`。
- 请求体中的公开 id 在发出前映射回 raw id；JSON / SSE 响应 `model` 回显只归一与请求等价的别名，真实换模型与未知标签透传。
- 音色克隆与音乐生成不列出（宿主没有对应输出类型）。

## 功能

- **登录**：浏览器登录（Edge CDP，微信登录码在 iframe 里也能读到并完成兑换）与从本机导入；多账号导出。
- **聊天与任务**：聊天补全、生图、视频提交/查询/取内容、TTS、embeddings、rerank；任务轮询退避封顶 10 秒。
- **额度**：套餐、每日免费积分（WorkRally 每日 100 积分自动发放，**没有签到功能**，插件不做签到）与余额卡片；多个额度接口失败时保留可用窗口，全部失败才报错。
- **限流**：429 按 `Retry-After` 解析冷却（按账号哈希键），冷却期内本地返回 429，不继续打上游；2xx/3xx 清除。
- **错误**：非 2xx 响应保留上游状态码与正文；401 只在登录失效证据时标记过期，402 带 `kept`，403/404/429/5xx 不改写；错误映射全函数且幂等。

## 安装

```bash
magpie plugin add github:magpie-provider-Zey/magpie-workrally
```

本地验证：

```bash
npm test
npm run check
```

## 验证与来源

- 2026-12-17：`node --test tests/*.test.mjs` 148 项通过；`node scripts/check.mjs` 通过。覆盖公开 id、raw 映射、SSE 逐字节透传、429 冷却、额度窗口、任务链路与错误映射。
- 详细逆向记录见 [docs/reverse/workrally/](docs/reverse/workrally/)；改动见 [CHANGELOG.md](CHANGELOG.md)。
- 上游基线：`baijiu666/magpie-workrally` 0.1.21。

## 许可

MIT
