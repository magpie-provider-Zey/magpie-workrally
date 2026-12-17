# WorkRally 0.9.27 模型目录与模型级计费（静态逆向）

材料：`asar/.vite/build/main.js`（8,351,692 字节，5185 行，超长行）、`endpoints.json`、渲染层 `asar/.vite/renderer/main_window/assets/main-Cn3QhKuG.js`。未联网、未登录、未运行。

图例：**[实证]** = 代码/常量原样读到；**[推断]** = 结构合理推导，无直接常量；**[未决]** = 本轮无法确定。
列号 = 该行内的 1-based 字符偏移。渲染层文件简写 `R:line:col`（= main-Cn3QhKuG.js）。

## 1. desktopModels：唯一的内置 LLM 目录

### 1.1 调用点、鉴权、缓存

| 项 | 结论 | 证据 |
|---|---|---|
| 方法/路径 | `GET /api/wuji/desktopModels`（绝对：`https://workrally.qq.com/api/wuji/desktopModels`） | main.js:2001:12434（方法定义）、main.js:2001:12477（URL 字面量）；endpoints.json `GET https://workrally.qq.com/api/wuji/desktopModels` |
| 调用者 | `CloudLoginService.fetchDesktopModels` → `refreshAndPersistBuiltinModels` | main.js:2001:4598（调用）、main.js:2001:12434（定义） |
| 何时拉取 | 仅登录态存在时。`m1(getCloudUserInfo())` 为空直接返回，不请求 | main.js:2001:4313（`if(!n){qD`） |
| 频率门控 | 同一 uid:corpId 30 秒内不重复拉取 | main.js:2001:3035（`jRe=3e4`） |
| 鉴权 | 走 `rallyApi`（`class oi`）。请求拦截器把 defaultSession 中 server 域 Cookie 拼成 `Cookie` 头；另带 `Channel: desktop`、`X-Client-Version: 0.9.27`。401 触发自动登出 | main.js:1857:23588（`getCookie`）、main.js:1857:24633（`n.headers.set("Cookie",r)`）、main.js:1711:6796（`_2={`）、main.js:1711:6783（版本号）、main.js:2001:3336（`setupApiResponseInterceptor`） |
| 是否必须 Cookie | 未决。客户端恒带 Cookie，服务端是否放行匿名请求无法静态判定 | 未决 |
| 缓存 | electron-store，name=`builtin-models-store`，defaults `{models:null,knownDisplayNames:null}` | main.js:1708:1088、main.js:1708:1110 |
| 缓存落盘 | `%APPDATA%\WorkRally\builtin-models-store.json`（electron-store 默认 `<userData>/<name>.json`；userData = `appData/WorkRally`） | main.js:218:35337（`class wm extends`）、env-init.js:2:989（`_=join(appData,"WorkRally")`）[推断：文件名后缀] |
| 失败行为 | catch 只 warn「刷新内置模型列表失败（使用本地缓存）」，不写库、不造数据 | main.js:2001:4809 |
| 变更通知 | 成功后 `Mn.emit("builtinModelsChanged")`；登出 `clearBuiltinModelsCache()`（内部 `Yp.clearModels()`）；切企业同样清缓存 | main.js:2001:4873（成功）、main.js:2001:6237 + main.js:2001:6374（登出）、main.js:2001:8385（切企业）、main.js:2001:15287（`Yp.clearModels()`） |
| 渲染层刷新 | IPC `model.refreshBuiltinModels` → `Eo.refreshAndPersistBuiltinModels()`；`model.getModels` → `Vr.getModels()` | main.js:5173:8315、main.js:5173:8338 |

### 1.2 响应形态

`Array.isArray(e) ? e : Array.isArray(e?.data) ? e.data : []`。即：顶层数组，或 `{data:[...]}` 包裹。没有其它包裹层。 [实证] main.js:2001:12509、main.js:2001:12544

### 1.3 字段表（服务端字段 → 客户端字段 → 读点）

| 响应字段 | 客户端字段 | 处理规则 | 读点 |
|---|---|---|---|
| `id` | `id` | 必填。`id==="auto"` 的条目被过滤，不进目录 | main.js:2001:12592；main.js:1708:1677（`getModels` 再过滤一次） |
| `web_show_name` | `displayName` | 首选；空串/非字符串跳过 | main.js:2001:15592（字段）、main.js:2001:15563（`Wpn`）、main.js:2001:15638（`QRe`） |
| `name` | `displayName` | 次选（`web_show_name` 缺失时） | main.js:2001:15563（`Wpn` 内第二选择） |
| `icon` | `icon` | 缺省 `"custom"` | main.js:2001:12647 |
| `isExternal` | `isExternal` | `!!` 强转。渲染层据此显示「外部模型，请注意数据安全」 | main.js:2001:12669、R:5272:55817 |
| `contextLength` | `contextLength` | 仅 `number>0` 才保留，`Math.trunc` | main.js:2001:12705 |
| `maxOutputTokens` | `maxOutputTokens` | 同上 | main.js:2001:12804 |
| `supportsTools` | `supportsTools` | `Nz()` 归一：bool / number≠0 / "true"/"1" | main.js:2001:12915（读）、main.js:2001:15361（`Nz`） |
| `supportsImages` | `supportsImages` | 同上。这是「视觉/图片输入」唯一标记 | main.js:2001:12975 |
| `supportsReasoning` | `supportsReasoning` | 同上 | main.js:2001:13037 |
| `reasoning_effort` | `reasoningEfforts` + `defaultReasoningEffort` | 见 1.4 | main.js:2001:13106、main.js:67:1917（`LKe`） |
| `inputPricePerM` | `inputPricePerM` | number 或数字字符串，`>=0` 才保留（0 有效=免费） | main.js:2001:13220、main.js:2001:15719（`Gpn`） |
| `outputPricePerM` / `cacheReadPricePerM` / `cacheWritePricePerM` | 丢弃 | 原始响应里有（`tests/fixtures/desktop-models.raw.json` 实测 8 条都有），但客户端不读、不显示 | 原始响应实证；客户端读点：全文件仅 `inputPricePerM` |
| 其它字段 | 丢弃 | 代码不读：无 `is_free`/`hidden`/`group`/`category`/`total`/`page` | 静态实证：全文件无此读点 |

### 1.4 嵌套 `reasoning_effort`

服务端结构：`{ options: [...], defaultValue: "..." }`。客户端只读这两项。 [实证] main.js:67:1917

- `LKe` 遍历 `options`，用 `ZA` 过滤白名单 `["minimal","low","medium","high","xhigh","max"]`，去重后得 `efforts`；`defaultValue` 不在列表时取 `efforts[0]`。
- 输出：`{efforts, defaultEffort}`；无合法项时返回 `null`，此时 `reasoningEfforts=null` 且不写 `defaultReasoningEffort`。
- 读点：main.js:67:1318（白名单 `QCt`）、main.js:67:1405（`ZA`）、main.js:67:1917（`LKe`）。
- 模型 id 以 `-external` 结尾时，`buildBuiltinModels` 强制 `reasoningEfforts=null`（不信任服务端值） [实证] main.js:1880:8658。
- 服务端不下发 `reasoning_effort` 时，客户端按 id 正则补档：`zCt`（main.js:67:1496）与 `rM`（main.js:67:2262）。

### 1.5 缓存文件结构

`builtin-models-store.json`：

```
{ "models": [ {id, displayName, icon, isExternal, contextLength?, maxOutputTokens?,
               supportsTools?, supportsImages?, supportsReasoning?,
               reasoningEfforts, defaultReasoningEffort?, inputPricePerM?} ],
  "knownDisplayNames": { "<modelId>": "<displayName>" } }
```

- `models` 为 desktopModels 归一后的全集（不含 auto）。 [实证] main.js:1708:1375（`Sae`）、main.js:1708:1857（`setModels`）
- `knownDisplayNames` 用于「模型已下线」时回显旧名，最多保留 500 条。 [实证] main.js:1708:1375-1588、main.js:1708:2098（`getKnownDisplayName`）
- 模块加载时用已有 `models` 回填 `knownDisplayNames`。 [实证] main.js:1708:1639（`Sae(_h.get("models")??null)`）

### 1.6 分页 / 分类 / total

无。请求无 query 参数；响应只按数组处理；无 `total`、`page`、`page_info`、分类字段的读点。可见集合由登录态/企业决定，客户端不做翻页。 [实证] main.js:2001:12477-12592（单次 `ns.get`，无参数、无分页逻辑）

### 1.7 内置兜底列表

不存在硬编码的「全部内置模型」清单。接口失败时：
1. 有缓存 → 沿用 `builtin-models-store.models`；
2. 无缓存 → 内置目录为空数组，`Yp.getModels()` 返回 `null`，`buildBuiltinModels()` 返回 `[]`；
3. 默认模型常量兜底：`ad="deepseek-v4.1-flash-official"`、`kc="auto"`；视觉角色 `Qon="deepseek-v4-flash-vision-official"`。
[实证] main.js:1880:6693（`buildBuiltinModels`）、main.js:1708:1677（`getModels`）、main.js:1708:2217（`ad`）、main.js:1708:2308（`Qon`）、main.js:2008:711（`gme`）、main.js:2008:462（`Rfn`）

`Ton` 能力表与 `VM.staticModels` 只补能力/给 BYOK 兜底，不构成内置目录。 [实证] main.js:1698:802544、main.js:1698:808930

### 1.8 交给渲染层的对象

`buildBuiltinModels()` 输出：`{id, apiModelName:id, displayName, description, icon, source:"builtin", isExternal, supportsReasoning, supportsImages, contextLength, maxOutputTokens, reasoningEfforts, defaultReasoningEffort, inputPricePerM}`。注意 `supportsTools` 只进 `description`（「工具」字样），不作为字段下发。 [实证] main.js:1880:8898-9237

渲染层模型对象比较/更新字段（用于判断列表是否变化）：`id, displayName, description, icon, source, isExternal, supportsReasoning, supportsImages, contextLength, maxOutputTokens, defaultReasoningEffort, inputPricePerM, reasoningEfforts`。 [实证] R:5270:41914（`ivi`）

## 2. BYOK / 自定义渠道（`VM`，25 项）

常量 `VM` 起于 main.js:1698:806263，`listProviders()` 直接返回 `VM.slice()` [实证] main.js:4991:16205。全部 baseUrl 均以 `/chat/completions` 结尾（OpenAI Chat Completions 兼容协议）[实证]。`requireApiKey` 23 项为 true，`official-embedding` 与 `ollama` 为 false [实证]。

| # | id | 显示名 | group | baseUrl | 模型 id 来源 |
|---|---|---|---|---|---|
| 1 | tencent-coding-plan | 腾讯云 Coding Plan | codingPlan | https://api.lkeap.cloud.tencent.com/coding/v3/chat/completions | 远端 /models |
| 2 | zhipuai-coding-plan | 智谱 GLM Coding Plan | codingPlan | https://open.bigmodel.cn/api/coding/paas/v4/chat/completions | 远端 /models |
| 3 | zai-coding-plan | Z.AI Coding Plan | codingPlan | https://api.z.ai/api/coding/paas/v4/chat/completions | 远端 /models |
| 4 | alibaba-coding-plan-cn | 阿里通义 Coding Plan | codingPlan | https://coding.dashscope.aliyuncs.com/v1/chat/completions | 远端 /models |
| 5 | kimi-for-coding | Kimi For Coding | codingPlan | https://api.kimi.com/coding/v1/chat/completions | 远端 /models |
| 6 | tencent-token-plan | 腾讯云 Token Plan | tokenPlan | https://api.lkeap.cloud.tencent.com/plan/v3/chat/completions | 远端 /models |
| 7 | alibaba-token-plan-cn | 阿里通义 Token Plan | tokenPlan | https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions | 远端 /models |
| 8 | xiaomi-token-plan-cn | 小米 MiMo Token Plan | tokenPlan | https://token-plan-cn.xiaomimimo.com/v1/chat/completions | 远端 /models |
| 9 | tencent-tokenhub | 腾讯混元 | customApi | https://tokenhub.tencentmaas.com/v1/chat/completions | static 14 项 |
| 10 | official-embedding | 官方 | customApi | `${server}/api/embeddingproxy/chat/completions` | static 3 项 |
| 11 | deepseek | 深度求索 DeepSeek | customApi | https://api.deepseek.com/v1/chat/completions | 远端 /models |
| 12 | moonshotai-cn | Kimi（月之暗面） | customApi | https://api.moonshot.cn/v1/chat/completions | 远端 /models |
| 13 | zhipuai | 智谱 GLM | customApi | https://open.bigmodel.cn/api/paas/v4/chat/completions | 远端 /models |
| 14 | zai | Z.AI（智谱国际） | customApi | https://api.z.ai/api/paas/v4/chat/completions | 远端 /models |
| 15 | alibaba-cn | 阿里通义千问 | customApi | https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions | 远端 /models |
| 16 | minimax-cn | MiniMax（稀宇） | customApi | https://api.minimaxi.com/v1/chat/completions | 远端 /models |
| 17 | stepfun | 阶跃星辰 StepFun | customApi | https://api.stepfun.com/v1/chat/completions | 远端 /models |
| 18 | xiaomi | 小米 MiMo | customApi | https://api.xiaomimimo.com/v1/chat/completions | 远端 /models |
| 19 | openai | OpenAI | customApi | https://api.openai.com/v1/chat/completions | 远端 /models |
| 20 | anthropic | Anthropic Claude | customApi | https://api.anthropic.com/v1/chat/completions | 远端 /models |
| 21 | google-gemini | Google Gemini | customApi | https://generativelanguage.googleapis.com/v1beta/openai/chat/completions | static 6 项 |
| 22 | xai | xAI Grok | customApi | https://api.x.ai/v1/chat/completions | 远端 /models |
| 23 | llama | Meta Llama | customApi | https://api.llama.com/compat/v1/chat/completions | 远端 /models |
| 24 | ollama | Ollama 本地 | other | http://localhost:11434/v1/chat/completions | 远端 /api/tags；无 key；可改 baseUrl |
| 25 | custom | 自定义 | other | https://api.example.com/v1/chat/completions | 用户手填；可改 baseUrl |

- 静态模型清单：`tencent-tokenhub` = hy3-preview, hunyuan-2.0-thinking-20251109, hunyuan-2.0-instruct-20251111, hunyuan-role-latest, deepseek-v4-pro, deepseek-v4-flash, deepseek-v3.2, deepseek-r1-0528, glm-5.1, glm-5, kimi-k2.6, kimi-k2.5, minimax-m2.7, minimax-m2.5（14）；`official-embedding` = text-embedding-ada-002, bge-large-zh, text-embedding-3-small（3）；`google-gemini` = gemini-3-pro-preview, gemini-2.5-pro, gemini-2.5-flash, gemini-2.5-flash-lite, gemini-2.0-flash, gemini-2.0-flash-lite（6）。合计 23 个静态 id。[实证] main.js:1698:808930、main.js:1698:809468、main.js:1698:812438
- 远端模型列表：`fetchAvailableModels` 从 baseUrl 推导 `GET {base}/models`（`/chat/completions`→`/models`；`/completions`→`/models`；缺失补 `/models`）；ollama 改 `GET /api/tags`；超时 15s；`official-embedding` 额外注入 Cookie。provider 有 staticModels 时直接返回 `source:"static"`，不再请求。 [实证] main.js:4991:20053
- 远端条目归一 `Mgr`：读 `id|name`、`display_name|name`、`owned_by|publisher|vendor`、`context_length|context_window|max_input_tokens|...|limits.max_context_tokens`、`max_output_tokens|max_completion_tokens|...`、能力键 `tools/function_calling/tool_use`、`vision/images/supports_vision`、`reasoning/thinking` 及 `input_modalities` 含 image。 [实证] main.js:4994:326
- 鉴权方式：`Authorization: Bearer <用户 key>`。key 支持 `${ENV_VAR}` 展开（`Px`）。 [实证] main.js:4991:20935、main.js:1707:3524（`Px`）

### 2.1 BYOK 与内置 desktopModels 的关系：并列，不覆盖

- `getModels()` = `[...buildBuiltinModels(), ...loadCustomModels()]`：内置在前，自定义在后，同列表可选。 [实证] main.js:1880:6693
- 渲染层再分 `builtin` / `custom` 两组，并在最前面插入硬编码 `auto`。 [实证] R:5279:56049（`Wki`）、R:5279:56158（`ZKn` 分组）
- id 冲突时 `resolveModelId` 的 `find` 命中内置（数组顺序在前），但两条都出现在 UI。 [实证] main.js:1880:6813
- 计费只对内置模型有倍率（`inputPricePerM`）；BYOK 自定义对象不带价格字段。 [实证] main.js:1880:9278（`loadCustomModels` 输出无 inputPricePerM）

### 2.2 official-embedding

- 作用：调用自建向量代理，不存用户 key。渠道 id `uw="official-embedding"`，命名规则 `official-embedding:<model>`。 [实证] main.js:1698:806051、main.js:1698:806207
- 实际调用：`POST ${server}/api/embeddingproxy/embeddings`，body `{model, input}`，头带 Cookie；默认模型 `official-embedding:text-embedding-ada-002`（可用 `SKILL_EMBEDDING_MODEL_ID` 覆盖）。 [实证] main.js:1949:27735（`Yln`）、main.js:1949:28202、main.js:1698:806207
- 渠道表里的 `baseUrl .../chat/completions` 只作 UI/校验占位；真正请求会裁掉 `/chat/completions` 再拼 `/embeddings`。 [实证] main.js:1949:28147

## 3. `~/.workrally/models.json`（CodeBuddy 兼容）

路径：`join(APP_HIDE_DIR,"models.json")`，`APP_HIDE_DIR=%USERPROFILE%\.workrally`。首次运行写入模板。 [实证] main.js:1707:3（`VC`）、env-init.js:2:2046、env-init.js:2:989

模板：

```
{ "_comment": "...Schema-compatible with CodeBuddy ~/.codebuddy/models.json...",
  "models": [], "availableModels": [], "_workrallyExtensions": {"defaultModelId": null, "providerHints": {}} }
```
[实证] main.js:1698:813942（`Ron` 模板，续 1699-1706 行）

| 字段 | 规则 |
|---|---|
| `models[].id` | 必填，去空；缺失条目整条丢弃 |
| `models[].name` | 上游真实模型名，可缺省 |
| `models[].vendor` / `apiKey` / `url` | 可选字符串 |
| `models[].maxInputTokens` / `maxOutputTokens` | 仅正整数，trunc |
| `models[].temperature` | 有限数字 |
| `models[].supportsToolCall` / `supportsImages` / `supportsReasoning` | 布尔 |
| `availableModels[]` | 字符串数组，过滤为「models 中存在的 id」 |
| `_workrallyExtensions.defaultModelId` | 仅当存在于 models 才保留，否则 null |
| `_workrallyExtensions.providerHints.<modelId>` | `{providerId(必填), customProtocol?, modelType?("embedding"), reasoningEffort?}`；无 providerId 的 hint 丢弃 |

合并规则 [实证] main.js:1707:1636（`Bon`）：
- `models` 按 id 去重，`Map.set` 后写，同 id 后者覆盖前者；
- 读取时类型不符则回退默认值，并把文件标 `malformed`；
- JSON 解析失败标 `unparsable`，另存 `models.json.broken-<yyyymmdd-hhmmss>`；
- 写盘走 `models.json.tmp` → rename，保证原子性。

模型类型只区分 `llm`（默认）与 `embedding`；`modelType==="embedding"` 的条目**不进聊天模型列表**。 [实证] main.js:1880:9395（`filter(n=>t[n.id]?.modelType!=="embedding")`）、main.js:1707:1286（`Don`）

UI 类型标签：`Embedding` / `LLM`。 [实证] R:5496:99657

## 4. 模型类型分布

| 类型 | 目录来源 | 判定证据 | 数量 |
|---|---|---|---|
| chat | desktopModels 全集 + models.json 非 embedding 条目 | main.js:1880:6693 | 服务端决定 [未决] |
| vision | `supportsImages===true`；角色 `@role/vision` 优先 `deepseek-v4-flash-vision-official`，再 `qwen/venus`，再首个 supportsImages | main.js:1708:2308、main.js:2008:462（`Rfn`）、main.js:2001:12975 | 内置侧 5 条 `Ton` 规则带 supportsImages：claude-(opus\|sonnet)-4、deepseek-v4-flash-vision、gemini-2.5-pro、gemini-2.5-flash、gpt-4.1 [实证] main.js:1698:802544 |
| image | `POST /zenstudio/api/trpc/TaskTrafficOrchestrator/GetTaskModelList` + `model_capability ∈ {1 TEXTTOIMAGE,2 IMAGETOIMAGE,3 IMAGEEDIT}` | main.js:2383:4705、main.js:2383:4734 | 服务端决定 [未决] |
| video | 同上，capability `{4 IMAGETOVIDEO,5 REFERENCETOVIDEO,16 VIDEOEDIT,6 VIDEOEDIT_LEGACY,101 FRAMETOVIDEO}`；另有 `POST /zenstudio/api/agent/media-model-route` | main.js:2383:4746-4799、main.js:2383:5755（`zRn`=VIDEO_EDIT_CAPABILITIES） | [未决] |
| tts / audio | 同上，capability `{12 TEXTTOSPEECH,14 REFERENCETOAUDIO}`（`AUDIO_MODEL_CAPABILITIES`）、`{15 TEXTTOMUSIC,106 MINIMAX_AUDIO}` | main.js:2383:4812、main.js:2383:4848、main.js:2383:4880、main.js:2383:5794（`WRn`） | [未决] |
| embedding | 渠道 `official-embedding`（3 个静态 id）+ models.json `modelType="embedding"` 自定义条目 | main.js:1698:809468、main.js:1707:1286 | 内置 3 + 自定义 [实证] |
| rerank | 无模型目录：`POST ${server}/api/embeddingproxy/rerank`，body `{query, documents}`，无 model 参数 | main.js:1949:30462、main.js:1949:30485 | 单一端点，不可选模型 [实证] |

媒体模型条目响应字段（读点 main.js:2383 区域、index10.js:1:22630）：`{id, name, en_name, describe, capabilities:[number], options:{fields[{field,name,default_value,value,value_type}], quality_options[{enum_value,is_enable}], poly_count_options}, restrictions:{max_audio_count,max_audio_duration,max_file_count}, tags:{is_recommend,is_new}}`。 [实证] quoteApi.js:1:1206（`ye`）、index10.js:1:22630（`Rt`）；main.js:2383:4705

## 5. 模型级计费

### 5.1 `POST /zenstudio/api/trpc/Billing/Pricing`

请求（模型侧路径）[实证] main.js:2366:9049、main.js:2366:9067-9097：

```
{ mode: 1,
  items: [ { tx_type: "task", biz_type: "solo", context: "<string>" } ] }
```

- `context` 是字符串。模型级用法实测到的形态：`JSON.stringify({model:"hym2apfiwy"})`（轮次额度探测）。 [实证] main.js:2066:3844（`biz_type`）、main.js:2066:3868（`JSON.stringify({model:"hym2apfiwy"})`）
- 画布/生成走另一路径：`context: JSON.stringify(graphInput)` 配 `graphTemplate`。 [实证] main.js:2369:59140（插件示例 `billing/getPricing`）
- `biz_type` 另有枚举 `Do`：`desktop-model-inner/outer`、`desktop-app-inner/outer`、`desktop-unknown-inner/outer`、`desktop-canvas`、`desktop_canvas_workflow`、`desktop_gen_studio_*`、`desktop_video_editor_*`。 [实证] main.js:2366:9453
- 缓存：结果按 context 字符串缓存 60s（`c1n=6e4`），上限 200 条（`l1n=200`）；并发同 key 复用 Promise。 [实证] main.js:2366:8570、main.js:2366:8578

响应解析 [实证] main.js:2366:7506（`flt`）、main.js:2366:7586（`hlt`）、main.js:2366:8302（`mlt`）：

| 字段 | 位置 | 说明 |
|---|---|---|
| `results` / `result` / `items` | 顶层或 `data` 内 | 条目数组；缺失时把根对象当单条目 |
| `token_cost` / `tokenCost` / `TokenCost` | 每条目 | 第一条 >0 的值 |
| `standard_token_cost` / `standardTokenCost` / `StandardTokenCost` | 每条目 | 标准价 |
| `ok` / `Ok` | 每条目 | `===false` 视为失败 |
| `overall_ok` / `overallOk` / `OverallOk` | 顶层 | `===false` 视为失败 |
| `activity_quotas` / `activityQuotas` / `ActivityQuotas` | 顶层或条目 | 额度数组，见 5.3 |

聚合：`price=Σtoken_cost`，`standardPrice=Σstandard_token_cost`；`price<=0 && useStandardPriceWhenMissing && standardPrice>0` 时 `price=standardPrice`。失败抛 `PricingRequestError("询价失败")`，`glt` 转 `{price:0,standardPrice:0,status:"fail"}`。 [实证] main.js:2366:8302、main.js:2366:8492、main.js:2366:9314

**是否按模型返回单价：否（静态可证）**。响应里没有「单价」字段，只有 `token_cost` 总额与额度；`token_cost` 由服务端按 context 计算，客户端拿不到每模型的每百万 token 价。 [实证] 上述字段表；[未决] 服务端如何从 `{model}` 得价。

模型单价只在 desktopModels 的 `inputPricePerM` 里，由服务端下发。 [实证] main.js:2001:13220

### 5.2 价格如何显示成「倍率」

渲染层把 `inputPricePerM` 换算成倍率：

```
倍率 = max(inputPricePerM / 66.66, 0.01).toFixed(2) + "x"
inputPricePerM === 0  → "0.00x"
非数字 / 负值          → 不显示
```

[实证] R:5272:57855（`swi=66.66, awi=.01`）、R:5272:57873（`XGn`）

- 列表项后缀用 `lwi(inputPricePerM)`；详情浮层标签为「消耗速度」+ 数值 + 单位「倍率」。 [实证] R:5272:57983、R:5272:55973、R:5272:56077
- `66.66` 的语义（1.00x 对应每百万输入 token 66.66 积分）为推断，代码无注释。 [推断]
- 「Auto」条目文案自述「积分倍率随之浮动」，但 Auto 本身不显示倍率（无 inputPricePerM）。 [实证] R:5279:56049

### 5.3 免费额度 / 限免标记

- 按模型的免费/限免字段：**不存在**。`spmdLtdFree`、`is_free`、`isFree`、`promotion`、`freeQuota`、`limitedFree`、`free_trial`、`trial` 在 main.js 与渲染层均为 0 命中。 [实证：全文件搜索]
- 客户端唯一的「免费」表达：`inputPricePerM===0` → 显示 `0.00x`。 [实证] R:5272:57873
- 免费额度在计费侧：`activity_quotas[]` 每条归一为 `creditQuota{status:"ready"|"empty"|"error", mode, amount, used, cycle}`；`cycle ∈ {day,month,year,total}`。 [实证] main.js:2007:53359（`creditQuota` 归一）、main.js:2066:4170
- 展示：「项目本日/本月/本年剩余免费额度 N 积分」；`chargedCredits` 单列。 [实证] R:5506:67611、R:5506:67790
- 超额不靠本地判定，靠上游错误码/文案（`insufficient_quota`、`积分不足` 等）。 [实证] main.js:561:2997

## 6. 未决清单

1. desktopModels 真实全集与各条目的 `supportsImages/Reasoning/Tools` 取值：需登录后实调。 [未决]
2. desktopModels 是否允许匿名（无 Cookie）访问：客户端恒带 Cookie，服务端策略未知。 [未决]
3. 响应里是否另有 `is_free`/`hidden`/分类字段但客户端丢弃：只能证明客户端不读，不能证明服务端不发。 [未决]
4. `inputPricePerM` 的单位与 `66.66` 基准的来源：代码无注释，仅见除法。 [未决]
5. `hym2apfiwy` 等 8 字符模型 id（另有 `hexybmwex2`、`8jaypsu6cy`、`t73vqs5ngo`、`aa17yohlzo`、`ot5nnrl4ij` 等）的真实模型与用途：疑为轮次额度探测/内部固定模型。 [未决] main.js:2066:3868、main.js:2383:5794
6. Pricing 服务端如何在 `context` 只含 model 时得价：无客户端逻辑可证。 [未决]
7. 图像/视频/音乐/3D 模型的完整清单与单价：全部由 `GetTaskModelList` 与计费 `graphTemplate` 服务端决定。 [未决]
8. BYOK 远端 `/models` 的返回是否含价格字段：`Mgr` 不读价格，若上游有也被丢弃。 [未决]
9. 自定义模型是否参与倍率显示：`loadCustomModels` 不写 `inputPricePerM`，UI 因而不显示倍率；是否有服务端补价路径未知。 [未决]
