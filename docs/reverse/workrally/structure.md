# WorkRally 0.9.27 桌面端逆向 — 结构与来源结论（第 1 步：静态提取）

证据等级标注：**[实证]** = 从 asar/解包产物中原样读到；**[推断]** = 由代码结构合理推导，未直接看到常量；**[未决]** = 尚未搞清。

安装包：本机已有安装包 `C:\Users\baijiuya\Downloads\workrally-0.9.27-win-x64-setup.exe`，无公开下载 URL（官网只有登录页，未提供安装包直链；更新源 `https://zenvideo.gtimg.com/workrally-desktop` 是 electron-updater 的 `app-update.yml` feed，不是安装包地址）。版本 0.9.27，313225544 字节，PE32 i386，NSIS-3 Unicode，CompanyName=WorkRally Team，ProductName=WorkRally，LegalCopyright "Copyright _ Tencent"，SHA256 `1551a490362a0ff406a2e266e97c07f1b70f6cfb4b5e6b4e062b18d8441fbc43`（`certutil -hashfile workrally-0.9.27-win-x64-setup.exe SHA256`）。未运行 setup.exe。

---

## 1. 应用形态 [实证]

- **Electron 应用**（非 Tauri / 非 .NET）。主进程为 Electron；asar 内 `package.json`：`"main": ".vite/build/main.js"`，依赖含 `electron-updater`、`better-sqlite3`、`drizzle-orm`、`axios`、`sharp`、`node-screenshots`、`@nut-tree-fork/libnut-win32`、`@tencent/asset-probe`、`@tencent/workrally-agent-kernel`。
  - 证据：`asar/package.json`（全文件）。
- 打包器：electron-builder（`resources/app-update.yml` provider=generic，url=`https://zenvideo.gtimg.com/workrally-desktop`，channel=latest，updaterCacheDirName=`workrally-updater`）。
- 主程序 exe 为纯 Electron/Chromium 运行时，不含业务字符串（`zword strings WorkRally.exe --query workrally` / `qq.com` / `zenstudio` / `wuji` 命中数均为 0；exe 字符串扫描预算 66MB/224MB 已用尽）。全部业务代码在 `resources/app.asar`。**[实证]**

### 解包链
1. `7z l` → NSIS 外层，含 `$PLUGINSDIR\app-64.7z`（294107035 字节）。
2. `7z x` 解 NSIS → `extract/`；`7z x app-64.7z` → `extract/app64/`（7792 文件，约 1.05 GB）。
3. `extract/app64/resources/app.asar`（129259864 字节）用自写 node 脚本 `_work/workrally-scripts/extract_asar.js` 解包到 `asar/`（5959 条，5947 文件解出，318 MB）。
   - asar 头：bytes0-3=`4`，bytes4-7=1592336（pickle 大小），bytes8-11=1592332，bytes12-15=1592328（JSON 长度），JSON 起于字节 16；正文偏移=1592344。**[实证]**
   - 12 条未解出=arm64 原生（sharp-win32-arm64 / screenshots-arm64，本机无用）+ 3 个 relight 样例 mp4（在安装包根 `resources/` 下，已手动补拷）。**[实证]**

---

## 2. 目录结构 [实证]

`asar/` 顶层：
```
package.json            应用清单
.vite/build/            主进程 + 内置业务（预打包）   （含 72 个顶层 .js）
  main.js               主进程入口（8,351,692 字节，单文件所有后端逻辑）
  preload.js            preload（含 lodash 打包）
  env-init.js           环境/服务地址/配置目录初始化（最先执行）
  agents/               子智能体提示词 md（image-understanding / video-understanding / outpaint-...）
  built-in-apps/        内置应用 UI（12 个）
  built-in-plugins/     内置插件/MCP（23 个）
  built-in-connectors/  内置连接器（lark / tencent-saas-docs / wecom-docs）
  built-in-skills/      内置技能（9 个）
  migrations/           drizzle/SQL 迁移
.vite/renderer/main_window/
  frontend/pages/main/index.html   渲染进程入口 HTML
  assets/main-Cn3QhKuG.js          渲染入口 bundle（10.5 MB）
  assets/...                       其余 chunk（Monaco、PDF、XLSX 等）
node_modules/           仅第三方运行时（@tencent/workrally-agent-kernel 等）
```

体积：
- `.vite/renderer` 96 MB，`.vite/build/built-in-apps` 143 MB，`built-in-plugins` 27 MB，`built-in-connectors` 5.7 MB，`built-in-skills` 2.3 MB，`node_modules` 50 MB。**[实证]**

内置应用（`built-in-apps/`）：anime-script, cloud-canvas, create-app, director-3d, film-canvas, film-script, manga2assets, relight, screenplay, script-breakdown, video-breakdown-pro, video-editor。
内置插件（`built-in-plugins/plugins/`）：3d-process, after-effects-mcp, blender-mcp, browser-use, cgt, cinema4d-mcp, cloud-library, comfy-cloud, computer-use, csp, davinci-resolve-mcp, gen-studio, houdini-mcp, image-process, knowledge, maya-mcp, nuke-mcp, photoshop-mcp, premiere-pro-mcp, substance-mcp, unreal-mcp, video-process, zbrush-mcp。
内置技能：create-app, create-plugin, create-skill, image-prompt-optimizer, image-text-transcript, video-prompt-optimizer, video-understanding, workrally-platform-mcp-capabilities, workrally-product。**[实证]**

Top 60 大文件见 `asar-filelist.json`（按 size 降序，含每文件 size/unpacked）。最大者：ort wasm（25.5/23.8 MB）、video-editor ort wasm（21.6 MB）、libvips-42.dll（18.6 MB）、relight depth.mp4（11.5 MB）、cloud-canvas client js（10.8 MB）、renderer main js（10.5 MB）、`main.js`（8.35 MB）。

---

## 3. 关键入口 [实证]

- 主进程入口：`.vite/build/main.js`（`package.json` main）。preload：`.vite/build/preload.js`。
- 环境初始化：`.vite/build/env-init.js`（定义 SERVER_URL / LOGIN_URL / 配置目录 / DB 目录；`main.js` 引用其 `envConfig`）。
- 渲染进程入口：`.vite/renderer/main_window/frontend/pages/main/index.html` → `assets/main-Cn3QhKuG.js`，挂载 `#root`。
- **UI 框架**：React（`createRoot`）；状态用 `zustand`；路由不是 URL 路由，而是「内置应用 Tab + 任务状态」驱动（`openApps` / `activeAppType` / `activeTab` / `taskApps`，见 `main.js:9` 附近 `mde/xCt/kCt/TCt`）。组件库为腾讯内部 `@pkg/artist-ui`（index.html 注释提到），另含少量 antd。**[实证]**
- 智能体内核：`@tencent/workrally-agent-kernel`（`node_modules/@tencent/workrally-agent-kernel/dist/index.js`），负责 agent 循环/工具/命令安全（tree-sitter-bash/powershell wasm）。

---

## 4. 服务端地址与网络分层 [实证]

`env-init.js`（`main.js` 通过 `ys`/`envConfig` 使用）：
- 正式：`SERVER_URL = https://workrally.qq.com`（`env-init.js:1` `K="https://workrally.qq.com"`，第 1 行 col≈1512）。
- 测试：`https://workrally.testsite.woa.com`（`env-init.js:1` `O=...`）。测试地址白名单：`*.testsite.woa.com` / `*.devcloud.woa.com` 与 `workrally.qq.com`（`env-init.js:1` 正则 `D`）。
- 开关文件：`~/.workrally/app-env.json`（`{isOnline, testServerUrl}`，`env-init.js:1` 常量 `A="app-env.json"`）。
- 推理代理：`${SERVER_URL}/api/llmproxy`（`getLlmProxyUrl`）；补全地址 `${llmproxy}/chat/completions` = **`https://workrally.qq.com/api/llmproxy/chat/completions`**（`main.js:1880` `getBuiltinChatCompletionsUrl`，`main.js:1708` 附近 `SU/Hrt`）。
- 向量代理：`${SERVER_URL}/api/embeddingproxy`（`getEmbeddingProxyUrl`，`env-init.js:1`）。
- 静态资源：`STATIC_URL = https://zenvideo.gtimg.com`（`env-init.js:2`）。
- 自动更新：`https://zenvideo.gtimg.com/workrally-desktop`（`resources/app-update.yml`；`main.js:3945`）。

主进程会话桥（`main.js:4040` 附近）允许/代理的域名：
- 自有：`${server}/api/wuji/*`、`${server}/zenstudio/api/*`、`${server}/zenvfx/*`、`wss://<host>/zenvfx/backend/collab-ws-yjs-v2/*`。
- 第三方：`https://api.wuji.qq.com/*`、`https://cache.wuji.qq.com/*`（对象缓存）、`https://dclfeedback-1258344701.file.myqcloud.com/*`（反馈）。
- 遥测：`https://galileotelemetry.tencent.com/collect`（`main.js:210` / aegis-web-sdk）。

域名清单（业务命中，已排除文档/示例噪音）：
`workrally.qq.com`、`workrally.testsite.woa.com`、`api.wuji.qq.com`、`cache.wuji.qq.com`、`zenvideo.gtimg.com`、`dclfeedback-1258344701.file.myqcloud.com`、`galileotelemetry.tencent.com`、`saas.docs.qq.com`、`docs.qq.com`、`open.feishu.cn`、`accounts.feishu.cn`、`work.weixin.qq.com`（后三者属内置连接器，第三方）。BYOK 出站模型域名见第 7 节。

---

## 5. 登录态来源 [实证]

**结论：登录 = 腾讯网页登录（passport/ps-login），鉴权靠 Cookie（Cookie jar），不是自建 Bearer token。客户端侧密钥未用 Electron `safeStorage`（zword source-search `safeStorage` 在 main.js 全 0 命中）。**

登录流程：
1. 点登录 → 打开 480×489 的登录子窗口，加载 `LOGIN_URL = ${SERVER_URL}/ps-login?source=client`（`env-init.js:2`；窗口创建 `main.js:2001` `createLoginWindow`，`loginSession = session.fromPartition("persist:login",{cache:false})`）。
2. 监听回调 URL `${SERVER_URL}/zenstudio/api/tviLoginCallback*` 的响应头（`INTERCEPT_CALLBACK_URL`，`env-init.js:2`；拦截 `main.js:2001` `startHeadersInterception`，`webRequest.onHeadersReceived`）。
3. 从回调响应 `set-cookie` 取出 Cookie，`oi.setCookie(...)` 写入 **defaultSession**（`main.js:1857` `class oi extends zst`，`setCookie` 对 `${getServerUrl()}` 调 `session.defaultSession.cookies.set`）。
4. 拉用户信息 `GET /zenstudio/api/user` → 企业列表 `POST /zenstudio/api/trpc/AigcUserManager/GetUserCorpList`（`main.js:2001` `fetchCloudUserInfo`/`getCorpList`）。
5. 所有业务请求由 `RallyApiModule`（`class oi`，`main.js:1857:23554`）发出：baseURL=`getServerUrl()`，请求拦截器把 `session.defaultSession.cookies.get({url: server})` 拼成 `Cookie` 头（`getCookie` `main.js:1857:23575`）。
6. 切换企业/项目：`POST /zenstudio/api/switch-login {corp_id}` 返回新的 `set-cookie`，再写回 defaultSession（`main.js:2001` `switchCorp`）。
7. 退出登录：`oi.clearCookie()` 删除 server 域下所有 Cookie（`main.js:1857` `clearCookie`）。

本地落盘位置 **[实证，本机文件实测，见 `login.md` 第 5 节]**：
- Electron `userData` = `%APPDATA%\WorkRally`（`app.setName("WorkRally")`，`main.js:4040` `jbt="WorkRally"`；`app.setAppUserModelId("com.tencent.workrally")`，`main.js:5185`）。
- **主登录态 Cookie**：`%APPDATA%\WorkRally\Network\Cookies`（Chromium SQLite；值受 Chromium os_crypt/DPAPI 保护，需同用户态解密）。domain=`workrally.qq.com`。在 `Network` 子目录，不是根目录 `Cookies`；证据见 `login.md` 第 5 节表首行（本机目录实测）与第 10 节纠错表第 2 行。
- 登录临时会话分区：`%APPDATA%\WorkRally\Partitions\login\...`（`persist:login`，每次登录前 `clearStorageData`，登录后仍保留分区目录）。
- 应用配置根 `APP_HIDE_DIR` = `%USERPROFILE%\.workrally`（`env-init.js:2:2034`）：`global.json`（`{activeInstanceId:personal}`，`main.js:1382`）、`models.json`（自定义模型，`main.js:1698` `Con="models.json"`）、`app-env.json`、`agents\personal\{AGENTS.md,PERSONA.md,identity.json,...}`、`agents\personal\plugins`。
- 业务数据库：`%APPDATA%\WorkRally\dbs\workrally.db`（`DB_DIR`+`DB_NAME=workrally.db`，`env-init.js:2`；better-sqlite3 + drizzle）。
- electron-store 落盘（`%APPDATA%\WorkRally\*.json`）：`builtin-models-store`（内置模型缓存，`main.js:1708:1082`）、`cloud-user-data-store`（云端用户/uid/企业缓存，`main.js:218:35926`）、`shiply-config-store`（功能开关，`main.js:2001:1966`）。
- 工作区：`%USERPROFILE%\workrally`（`DEFAULT_WORKSPACE_DIR`，`env-init.js:2`）。
- 知识库（WeKnora/weknora）独立门户：登录态存在该门户 WebContents 的 `localStorage`：`weknora_token`、`weknora_refresh_token`、`weknora_user`、`weknora_tenant`、`weknora_selected_tenant_id`（`main.js:1954`/`1956`/`1970`/`1994`）；这是知识库子系统的单独登录，不是主产品登录。

Token 字段：主产品没有单独 token 字段，鉴权即 Cookie 串；知识库子系统字段为上述 `weknora_*`。

---

## 6. 模型目录来源 [实证]

三套并存：

1. **内置云端模型（默认走 llmproxy）**：`GET /api/wuji/desktopModels`（`main.js:2001:12434` `fetchDesktopModels`）。返回数组，字段（读取并映射，`main.js:2001` 附近）：`id`、`displayName`、`icon`、`isExternal`、`contextLength`、`maxOutputTokens`、`supportsTools`、`supportsImages`、`supportsReasoning`、`reasoning_effort`（→`reasoningEfforts`/`defaultReasoningEffort`）、`inputPricePerM`。过滤掉 `id==="auto"`。结果写入 electron-store `builtin-models-store`。默认模型常量 `ad="deepseek-v4.1-flash-official"`、`kc="auto"`（`main.js:1708`）。
   - 能力补充表 `Ton`（按模型名正则补 contextLength/maxOutput 等）与 `VM` 有些 `staticModels` 硬编码模型 id（如 tencent-tokenhub 的 `hy3-preview`、`deepseek-v4-pro`、`glm-5`、`kimi-k2.6`、`minimax-m2.7`；google-gemini 的 `gemini-3-pro-preview` 等）。

2. **BYOK / 自定义渠道目录 `VM`（硬编码，25 项，`main.js:1698:806263`）**：`tencent-coding-plan`、`zhipuai-coding-plan`、`zai-coding-plan`、`alibaba-coding-plan-cn`、`kimi-for-coding`、`tencent-token-plan`、`alibaba-token-plan-cn`、`xiaomi-token-plan-cn`、`tencent-tokenhub`、`official-embedding`（"官方"，指向 `${server}/api/embeddingproxy/chat/completions`）、`deepseek`、`moonshotai-cn`、`zhipuai`、`zai`、`alibaba-cn`、`minimax-cn`、`stepfun`、`xiaomi`、`openai`、`anthropic`、`google-gemini`、`xai`、`llama`、`ollama`、`custom`。每项含 `baseUrl`、`docUrl`、`requireApiKey`、`allowOverrideBaseUrl`、`iconKey`。全部 `baseUrl` 已落入 `endpoints.json`。

3. **用户自定义模型 `models.json`**（CodeBuddy 兼容 schema）：`%USERPROFILE%\.workrally\models.json`，字段 `{models:[{id,name,vendor,apiKey,url,maxInputTokens,maxOutputTokens,temperature,supportsToolCall,supportsImages,supportsReasoning}],availableModels,_workrallyExtensions:{defaultModelId,providerHints}}`（`main.js:1698:813830` 附近 `Ron` 模板与解析函数）。

模型路由/任务：`POST /zenstudio/api/trpc/TaskTrafficOrchestrator/GetTaskModelList`、`GetTaskModelInfo`、`/zenstudio/api/agent/media-model-route`（按任务类型选模型）。

---

## 7. 额度 / 积分 / 套餐 [实证+推断]

- **计费查询（询价）**：`POST /zenstudio/api/trpc/Billing/Pricing`，body `{mode:1, items:[{tx_type:"task", biz_type:"solo", context}]}`，返回 `token_cost`/`standard_token_cost`，客户端 60s 缓存（`main.js:2366:9049` `f1n`；另有 `pricingApi.js:1:1979`）。
- **计费业务类型枚举**：`desktop-model-inner`、`desktop-app-inner`、`desktop-unknown-inner`、`desktop-model-outer`、`desktop-app-outer`、`desktop-unknown-outer`、`desktop-canvas`、`desktop_canvas_workflow`、`desktop_gen_studio_image`…（`main.js:2366` 附近常量 `Do`）。
- **成本看板**：`/zenvfx/api/trpc/CostDashboard`（`renderer/assets/index-byEfo8zH.js:2:7742`）。
- **充值/会员页**：`/token/user/pay-management`、`/token/admin/pay-management`（`renderer/assets/main-Cn3QhKuG.js:5279`）；支付弹窗标题含「积分充值」「会员充值」（`main.js:4040` 附近）。
- **额度有独立查询接口，判定分两层**：客户端有余额/额度接口。`Billing/GetBalance` 返回积分余额（`balance`，回退 `present_balance`），`Billing/GetCorpTotalQuota` 返回 `total_quota`/`used_amount`/`remaining_quota`，`Billing/GetCorpQuotaMode` 返回 `mode`/`quota_enabled`/`reset_cycle`；另有 `Billing/GetMyQuota`、`GetMyProjectQuota`。调用链见 `quota-tasks.md` A5 表（第 76–83 行），字段语义见 A6（第 104–118 行）。超额兜底由 llmproxy 返回的 `402 insufficient_quota` 识别（`captures/402-insufficient-quota.json`：HTTP 402，`{"error":{"type":"insufficient_quota","code":"2011"}}`；客户端正则 `quota_exceeded|insufficient_quota|insufficient_balance|额度已用尽|额度不足|积分不足|余额不足`，`main.js:561:2997`、`main.js:1857` `vun`）。**[实证]**
- 套餐/权益下发：`GET /zenstudio/api/getShiplyConfig`（功能开关 toggles，`main.js:2001:13392`）。

---

## 8. System Prompt / 首行 [实证]

存在两套身份句：

1. **子智能体/应用默认身份（英文，App 级）** `hCt`（`main.js:9:439`）：
   > `You are WorkRally, an expert AI content creation assistant specializing in animation, short-form series, and film/TV production. You help users with creative workflows including script development, storyboarding, asset organization, production pipeline management, post-production coordination, and batch media processing.`
   - `xKe = e => (e?.trim() ?? "") || hCt`：用户未给自定义 system 时即用此句。

2. **主 Agent 运行时 system prompt（中文）** `SAe`（`main.js:3097:15530`），首句：
   > `你是用户的创作搭档，一起完成动画、短剧和影视制作里的具体工作。`
   - 后续小节：`## 核心原则`（直接帮忙、先自查再问、记住你是客人…）、`## 边界`、`## 风格`、`## 延续`。
   - 该 prompt 会拼接 `AGENTS.md` / `PERSONA.md` / `identity.json`（字段 `userCallName`、`userIdentity`）/ `IDENTITY.md`/`SOUL.md`/`USER.md`/`TOOLS.md`/`DREAMS.md`（`main.js:3117`、`main.js:3120`）。

子智能体提示词在 `.vite/build/agents/{image-understanding,video-understanding,outpaint-image-understanding}.md`（frontmatter name/description + 正文，英文）。

结论：**有内置身份句，且有两处**（英文 WorkRally 身份 + 中文"创作搭档"主 prompt）。若插件要改「首行」，需同时判断走哪个入口。

---

## 9. zword 补强（与本轮 rg/自写扫描互校）[实证]

- `zword inspect` 已由协调者确认 NSIS 3.x + overlay(7z payload)；本轮未重复。
- `zword strings WorkRally.exe`（http / api / workrally / qq.com / zenstudio / wuji）→ 命中数 0 或仅 Chromium 泛词，证明 exe 无业务字面量。
- `zword source-import .vite/build`（整目录）→ 部分（32 MB 快照预算，仅 309/915 文件可搜）。`source-search` 命中 `built-in-apps/film-script/mcp-server/index.js:335` 的 `workrally.qq.com`。
- 为覆盖 `main.js`（8 MB > 单文件上限），按 800 KB 切片重新 `source-import`（status=complete，12/12 文件，8.35 MB 全部可搜）。`source-search` 结果与自写扫描一致：
  - `workrally.qq.com` → 命中 part000/005/009/010；
  - `/zenstudio/api/trpc/` → 命中 part003/004/005/007/008/010；
  - `/api/llmproxy` → 命中 part010；
  - `weknora_token` → 命中 part004；
  - `safeStorage` → 0（印证未用 Electron 加密存储）；
  - 核心文件快照另证 `ps-login`、`tviLoginCallback` 在 `env-init.js` 各 2 处。
- 冲突点：无。zword 与自写扫描结论一致；`/zenstudio/api/trpc/` 等以 `/` 开头的 query 需 `MSYS_NO_PATHCONV=1`，否则 Git Bash 会把 `/xxx` 改写成 Windows 路径（首轮空结果即此原因）。
- `zword store`：`D:\AI\magpie\workrally-reverse\zword-store`（未改 zword 安装目录）。快照 id：整目录 `ed6f8d22…3eedf4`；切片 `53850fe6…c8616`；核心 `2ea46a36…c1a34`。
- 原生模块：`app.asar.unpacked/node_modules` 内 `.node/.dll` 全部为第三方（sharp/libvips、nut-tree、better-sqlite3、node-screenshots）；无带业务名的自研原生模块，故未对其做业务字面量提取。`@tencent/asset-probe` 为纯 JS（含 proto），非原生。

---

## 10. 接口清单产出

- `endpoints.json`：201 条，字段 `{path, method, source, caller, feature, layer}`。`source` 为 asar 内路径:行:列（已校验无空）。`method`：tRPC 统一标 POST（全部以 `ns.post` 调用，实证）；其余按字面量邻近的 `.get/.post/.delete` 或 `method:"X"` 提取，取不到的为 `null`（不猜）。
- 分桶：trpc 75、byok-provider 25、zenstudio 21（不含 trpc）、weknora-kb 21、canvas(zenvfx) 14、connector 11、skillhub 5 等。
- 原始逐字命中：`raw_scan.json`（scanned 3951 文件，URL 22434、path 186、assign 117）。

---

## 11. 未决 / 待补

本节只保留仍未解决的项。原先列在这里、现已解决的旧结论已按下列引用改写：

- Cookie 键名已解：`koa:sess(.sig)`、`zuid(.sig)`、`zaccesstoken(.sig)`、`zdeviceid(.sig)` 共 8 个，见 `login.md` 第 4 节表（第 70–79 行）与第 10 节纠错表第 1 行。
- Cookie 库加密已解：`encrypted_value` 前缀 `v10`，`Local State` 的 `os_crypt.encrypted_key` 为 DPAPI 包裹，见 `login.md` 第 5 节（第 91–92、104–106 行）。
- `desktopModels` 全量已解：8 条聊天模型与字段映射见 `models.md` 第 1 节；任务目录 62 条见 `task-models.md` 第 3 节。
- 余额来源已解：`Billing/GetBalance` 等五个 Billing 方法，见 `quota-tasks.md` A5（第 76–83 行）。

仍未解决：

- `workrally.qq.com` 的 `/zenstudio/api/*`、`/zenvfx/*` 完整后端路由表（客户端只覆盖被调用的子集）。**[未决]**
- 请求签名：`main.js` 中未见对 `/zenstudio/*` 的显式签名参数（仅 Cookie + 监控埋点 `traceId`/`spanId`）；是否有服务端下发的额外头需实测。**[未决]**
- `Billing` 各方法的真实响应包裹层（字段是否都在 `response` 下）需实测确认，见 `quota-tasks.md` 未决第 1 条。**[未决]**
