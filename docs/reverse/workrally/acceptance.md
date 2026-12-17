# magpie-workrally 验收表（19 行）

逆向依据：`D:\AI\magpie\workrally-reverse\`（endpoints.json、structure.md、chat-protocol.md、models.md、login.md、quota-tasks.md）。
桌面端来源：`C:\Users\baijiuya\Downloads\workrally-0.9.27-win-x64-setup.exe`，313225544 字节，版本 0.9.27，SHA256 `1551a490362a0ff406a2e266e97c07f1b70f6cfb4b5e6b4e062b18d8441fbc43`，NSIS 3 Unicode（electron-builder）。

| # | 项 | 现状 | 来源 | 证据 |
|---|---|---|---|---|
| 1 | 逆向 | 通过。201 条接口来自 asar 全量提取；聊天、目录、登录、额度、任务五块均有结论；未决 4 项列在文件末 | 桌面端 asar | endpoints.json；chat-protocol.md；models.md；login.md；quota-tasks.md |
| 2 | 逆向来源与产物 | 通过。只用桌面端安装包，未用前端 JS；产物入库并逐条带 `file:line:col` | 2.1 | 同上 6 个文件 |
| 3 | 清单与官网 | 通过。id `workrally`（无内置冲突）、name `WorkRally`、website `https://workrally.qq.com/`（`curl -iL` 200，title「WorkRally-腾讯专业影视AI创作平台」） | 4.3 | icon.json；agent 实测 2026-12-11 |
| 4 | 图标 | 通过。`extract\app64\resources\icons\favicon.png`，1024×1024 RGBA，330368 B，sha256 89d95b40…；data URI 440514 字符 | 5 | icon.json |
| 5 | 登录 | 通过。浏览器登录（`ps-login?source=client`，拦截 `tviLoginCallback` 的 set-cookie）+ 从本机导入（Windows DPAPI/AES-256-GCM、macOS Keychain/AES-128-CBC、Linux secret-tool/AES-128-CBC） | 6 | login.md |
| 6 | 并发 | 不适用。真实调用全档返回 HTTP 402 `insufficient_quota`（账号积分耗尽），拿不到任何成功样本；客户端也无并发常量 | 7 | live\concurrency.tsv；live\errors\402-insufficient-quota.json |
| 7 | 首行 | 不设置。三条来源全部用户可改：`app system.md`、企业提示词、英文兜底；中文那句是 `PERSONA.md` 默认值，走 `<profile name="PERSONA">` 槽位，文件在 `%USERPROFILE%\.workrally\agents\personal\PERSONA.md`，设置页有编辑框（`chat-protocol.md` §7）。清单只写 `systemPrompt.source`，不写 `firstLine` | 9.2 | chat-protocol.md §7；main.js:3215:10；RW:5496:134927 |
| 8 | 模型 | 通过。目录 67 条 = 8 聊天 + 24 图像 + 30 视频 + 2 TTS + 3 嵌入；8/8 聊天连通、8/8 工具、8/8 推理；视觉 6/8（`hy4` 声明 false 实测 true，`minimax-m3-external` 三色只对 1 色判 false）；输出上限逐个实测，`doubao` 实测 33115 低于声明 128000；音频只列能力 12/106 的文字转语音（2 条，走 `/v1/audio/speech`），能力 14/15 的 6 条不列出（音色克隆与音乐生成没有宿主可表示的输出类型）；每条名称按 `web_show_name` → `name` → `en_name` → 描述整段取第一个可用值；候选等于 id 时仅当 id 不可读（小写字母数字裸串 ≥6 位或纯数字）才跳过，`MiniMax-M4` 正常显示名称；非免费聊天模型按客户端公式写 `rate = max(inputPricePerM/66.66, 0.01)`，`free: true` 不写 `rate`，缺限额带 `tag:"限额未实测"`；聊天模型不写 `capabilities.attachment`（无逆向依据） | 4.4 | live\desktop-models.raw.json；live\capabilities.tsv；live\output-limits-final.tsv；task-models.md §3 |
| 9 | 额度 | 通过（实测复核）。`Billing/GetCorpTotalQuota` → `total_quota=-1`（不限）、`used_amount=0`、`remaining_quota=-1`；`Billing/GetCorpQuotaMode` → `mode=1`、`reset_cycle=3`（月）、`quota_enabled=false`；`Billing/GetBalance` → `balance=0`、`present_balance=0`；`Billing/Pricing` + 哨兵模型 `hym2apfiwy` → `activity_quotas[0] = {mode:"credit", cycle:"day", amount:"100", used:"2", remaining:"98"}`；2026-12-13 复测 `used:"0"`、`remaining:"100"`，一轮对话后不变，该轮消耗记录 `amount:"0"`，插件输出「每日免费积分」窗口 `{amount:2, limit:100, used:2, free:true}`（窗口不设 `pool`，界面显示「每日免费积分」），60 秒按账号缓存；真实拦截为 HTTP 402 `{"type":"insufficient_quota","code":"2011"}` | 8 | quota-tasks.md A5；live\quota-probes\_summary.tsv |
| 10 | 订阅 | 通过（实测复核）。桌面端无 plan 字段；套餐在网站端：`Member/GetMember` 的 `member_level` 按网站套餐目录取名，本机账号 `member_free` 即「免费版」；清单 `hasSubscription: true` 并存 5 个套餐名 | 9.1 | quota-tasks.md A6、A7 |
| 11 | 原生对齐 | 通过。13 维写入 `docs/parity.md`：已对齐 7、宿主限制 4、不适用 2、未对齐 0（模型目录 67 条、音频口径、视频 id 显示限制均已复核；`docs/parity.md` 表含「桌面端行为 / 插件行为 / 差距 / 结论」四列；音色克隆与音乐生成的 6 条并入 `reconcile.md` §9 排除清单；视频名称显示限制见 `README.md` 已知问题） | 14 | docs\parity.md；live\* |
| 12 | 性能 | 通过。`node scripts/bench.mjs`：`listModels` 50 次 p50 1.52 / p95 2.90 ms，`chat` 到发出请求 100 次 p50 0.08 / p95 0.16 ms，`usage` 100 次 p50 0.22 / p95 0.57 ms（四轮取末轮） | 11.1 | docs\parity.md 性能基线；scripts\bench.mjs |
| 13 | 代码 | 通过。渠道名/官网/图标只在 `package.json` 的 `magpie.providers`；无死代码；`node scripts/check.mjs .` 通过 221 · 失败 0 | 11 | scripts\check.mjs |
| 14 | 测试 | 通过。`node --test "tests/*.test.mjs"` 137 项通过、0 失败；沙箱冒烟受账号 402 限制，标「未验证：额度」（`reconcile.md` 沙箱冒烟） | 10 | tests\*.test.mjs |
| 15 | 属性测试 | 通过。11 条不变量（错误映射全函数且幂等、SSE 逐字节恒等、size 互逆、退避封顶、模型总数守恒且主输出唯一、名称非空与 tag 判定、映射键等于真实 id、limit 为正且 variants 与档位一致、额度七行判定与 amount 非负、每日免费积分池互斥与 free 标记、归一永不返回 NaN），每条 600 例 | 10.4 | tests\properties.test.mjs |
| 16 | 交付 | 线上 0.1.7，`0b3384db`（`baijiu666/magpie-workrally` `main`）；本地本轮文档改动待推送（本轮按要求不 commit） | 17 | `gh api repos/baijiu666/magpie-workrally/commits` |
| 17 | 多账号与回退 | 部分。桌面端单账号（`uid:corpId`），多企业用 `switch-login {corp_id}`；导入枚举全部 cookie 集；账号显示名 `userInfo.corp.self.name`，实测 `baijiu`；客户端运行中 Cookie 库被独占，本机导入需关闭客户端（login.md §12）；宿主字段语义见 login.md 新增节 | 6.6/6.7 | login.md §11；live\account.json |
| 18 | 分工 | 通过。逆向与实测均由子智能体执行，主对话只填表与验收 | 13 | 本表 |
| 19 | 导出账号 | 已实现。`auth.action` 导出该账号 cookie 到 `~/Downloads/magpie-workrally-accounts-<时间戳>.json`，POSIX 0600；`signIn` 为 `expired` 的账号跳过，消息写「跳过 N 个已失效账号」；本机未做真实账号导出验证 | 6.8 | src\export-accounts.mjs |

## 未决（来自四份逆向）

1. Cookie 最小集：客户端全量透传，未做剔除实验。
2. `inputPricePerM` 与 `66.66` 的换算已确认：客户端按 `max(inputPricePerM / 66.66, 0.01)` 显示倍率（`main-Cn3QhKuG.js:5272:57855`）。
3. `agent/stream` 的 `type` 权威枚举。
4. COS 上传与 `GetTmpToken` 的字段有效期（图片先传 COS 再发 `asset://`）。
