# WorkRally 0.9.27 原生对齐（13 维）

13 维结论统一维护在 `docs/parity.md`（已对齐 7、宿主限制 4、不适用 2、未对齐 0），本文件不重复。差异说明：本文件只保留逆向阶段的元数据实证，`docs/parity.md` 是交付视图，另含性能基线与「本期新增」，不写 asar 行列号。

## 元数据（逆向证据）

| 项 | 值 | 证据（等级） |
|---|---|---|
| name | `workrally` | `asar/package.json:2`（静态实证） |
| productName | `WorkRally` | `asar/package.json:3`（静态实证） |
| homepage | 未提供（清单无 homepage 字段） | `asar/package.json` 全文（静态实证） |
| author | `WorkRally Team`；PE CompanyName 同值，LegalCopyright `Copyright © Tencent` | `asar/package.json:8`；zword `RT_VERSION` lang 1033（静态实证） |
| build.appId | 未提供（无 electron-builder 配置随包下发） | `asar/package.json` 无 `build` 键（静态实证） |
| update 源域名 | `zenvideo.gtimg.com`（`https://zenvideo.gtimg.com/workrally-desktop`，CDN，非产品页） | `extract/app64/resources/app-update.yml:3`（静态实证） |
| PE 版本信息 | ProductName `WorkRally`、CompanyName `WorkRally Team`、FileVersion `0.9.27.0` | zword `RT_VERSION` `WorkRally.exe`（静态实证） |
| 外链常量（官网） | `$ze="https://workrally.qq.com/desktop"`，更新失败文案「请前往官网下载完整安装包」 | `main.js:3945:362`、`main.js:3945:3343`（静态实证） |
| 外链常量（其它） | 允许父页 `https://workrally.qq.com/`；`allowedParent` 同值；付费页 `openExternal(server+"/token/user/pay-management")` | `main.js:451:27`、`main.js:478:32`、`main-Cn3QhKuG.js:5279:33197`（静态实证） |
| 官网结论 | `https://workrally.qq.com/` —— 产品官网（首页 title「WorkRally-腾讯专业影视AI创作平台」），非 API 网关（API 走同域 `/api/llmproxy`、`/zenstudio/api/*`） | `curl -iL` 2026-12-11 返回 `HTTP/1.1 200`，`content-type: text/html`；`/desktop` 200，title「下载桌面客户端 · WorkRally」（实测） |
