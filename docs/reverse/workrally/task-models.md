# WorkRally AIGC 任务模型目录与任务接口

采集时间：2026-12-11。账号：本机 WorkRally 桌面端已登录账号（Cookie 由 `wr_cookies.py` 现场解密）。
基础头：`Channel: desktop`、`X-Client-Version: 0.9.27`、`Content-Type: application/json`。只读操作，未创建任务、未上传文件。原始响应见 `live/task-models.raw.json`（只存响应体，不存 Cookie）。

证据等级：**[实测]** 真实调用响应；**[静态实证]** 反编译 `app.asar` 代码，附 `文件:行:列`；**[推断]** 未直接验证；**[未决]** 现有材料不能判定。

## 0. 结论速览

1. `GetTaskModelList` 的最小必需参数是 `model_capability`。传 `{}` 返回 `error.code=-3002`，`message="Invalid Capability [model_capability is required]"`。**[实测]**
2. `app_id`、`scene` 可选。传与不传、`scene:"canvas"` 与空串，桌面端结果无差异。**[实测]**
3. 目录共 62 个任务模型（12 个能力的并集），包裹为 `{retCode, error, response:{head, models}}`，`head` 恒为 `null`。**[实测]**
4. 目录内没有价格字段；价格走 `Billing/Pricing` 询价（`token_cost`、`sku_id`、`credit_token_cost` 等）。**[实测]**
5. 能力码 3（IMAGEEDIT）返回 0 个模型，图像只挂在 1 与 2 上。**[实测]**
6. `GetTaskModelInfo` 的 `ids` 支持批量；未知 id 被静默跳过。**[实测]**
7. `GetTask` 传全 0 UUID 返回 `error.code=200006`、`message="task not found"`，HTTP 仍 200。**[实测]**
8. `GetPersonAssets` 空数组返回 `3001 需要传入assetIDs`；未知 id 返回 `3001 无权限访问`。**[实测]**
9. 所有 trpc 接口 HTTP 状态都是 200；业务错误在 `error.code`/`error.message`，成功在 `response`。**[实测]**

## 1. 请求契约

| 端点 | 路径 | 请求体 |
|---|---|---|
| GetTaskModelList | `TaskTrafficOrchestrator/GetTaskModelList` | `{"model_capability":N}` 或 `{"model_capabilities":[..]}`；`app_id`、`scene` 可选 |
| GetTaskModelInfo | `TaskTrafficOrchestrator/GetTaskModelInfo` | `{"ids":["<modelId>", ...]}` |
| GetTask | `TaskGateway/GetTask` | `{"task_id":"<id>"}` |
| GetPersonAssets | `TvShortSeries/GetPersonAssets` | `{"asset_ids":["<assetId>", ...]}` |

- 端点前缀 `POST /zenstudio/api/trpc/`。调用点：`quoteApi.js:1:1702`、`index10.js:1:24258`、`imageApi.js:1:4014`、`imageApi.js:1:3061`。**[静态实证]**
- `app_id` 客户端固定 `"workrally"`（`main.js:1:4324803` 的 `$Rn`）；`scene` 画布侧用 `"canvas"`。**[实测+静态实证]**
- `model_capability` 单能力查询返回：1 → 24 图像；4 → 23 视频；12 能力并集 → 62。**[实测]**

## 2. 目录响应字段

### 2.1 模型对象

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | 模型 id，提交任务时写入 `graph_input.model` |
| `name` / `en_name` / `describe` | string | 中文名、英文名（本次全空）、卖点（可为空） |
| `version_name` | string | 上游版本标识，如 `nano-banana-3.0` |
| `capabilities` | number[] | 能力码数组，见第 3 节 |
| `is_default` | bool | 该能力下默认选中项，本次 8 个为 true |
| `com_support` | number | 观测值 1/2，语义 **[未决]** |
| `options` | object | 可调参数，见 2.2 |
| `restrictions` | object | 输入数量与时长上限，见 2.3 |
| `tags` | object | `{is_recommend, is_new, is_best, is_free}` |

### 2.2 options

| 字段 | 说明 |
|---|---|
| `aspect_ratios` | 可选画幅。图像/视频用，音频为空 |
| `qualities` / `quality_options` | `quality_options` 项为 `{name, enum_value, is_enable, enum_svalue}`；`enum_value` 即提交的 `resolution` |
| `infer_quality_options` | 推理质量档，`{name, enum_value, enum_svalue}`，7 个模型非空 |
| `durations` | 可选时长（秒，字符串），视频用 |
| `long_duration_range` | 长时长区间 `"min,max"`；`hur68xij1s`/`q6db2x7d8h`/`az46aua5ig`=`30,180` |
| `extend_duration_range` | 延长区间；`hur68xij1s`/`q6db2x7d8h`=`4,30`，`y8oz7y3do4`=`2,45`，`upwpoga01w`=`1,45` |
| `fields` | 扩展表单项 `{field, name, default_value, value, value_type}`；`value_type ∈ {option, range, switch, json}` |
| `tags` | 模型级标签 `{name, enum_value, is_enable, enum_svalue}`，`enum_svalue ∈ {new, recommend, discount}` |

### 2.3 restrictions

`max_image_count`、`max_video_count`、`max_audio_count`、`max_file_count`、`max_video_duration`、`max_audio_duration`、`max_prompt_words`、`support_audio`、`video_sound`、`extend_video_max_duration`。文档输入仅 `gdwkwbr6zc` 开启（1 个、102400 字节、50 页）。**[实测]**

### 2.4 价格

模型对象无价格字段；价格走 `POST /zenstudio/api/trpc/Billing/Pricing`：

```json
{"mode":1,"items":[{"tx_type":"task","biz_type":"solo","context":"{\"model\":\"<id>\",\"positive_prompt\":\"\",...}"}]}
```

`mode:1` = `VERIFY_MODE_ALL_OR_NOTHING`（`pricingApi.js:1:1802`）；`getPricing` 在 `pricingApi.js:1:2220`，items 构造在 `quoteApi.js:1:23653`。响应 `results[]` 含 `ok`、`token_cost`、`standard_token_cost`、`sku_id`、`sku_version`、`credit_token_cost`、`overall_ok`。**[静态实证]** 实测报价：贝宝-3 图 4 分、Seedance-2.5 5 秒 1080p 280 分、MiniMax-2.8-HD 3 分。询价不消耗积分，同参数报价缓存 60 秒（`quoteApi.js:1:22773`）。**[实测+静态实证]**

「张数」不是目录字段，提交侧叫 `batch_size`（询价按它复制 items，提交传给 `BatchSubmitTask`，`quoteApi.js:1:6739`、`imageApi.js:1:5605`）。**[静态实证]**

## 3. 模型分类

能力码枚举（`main.js:1:4324605` 的 `Rc`）：

| 码 | 名称 | 码 | 名称 |
|---|---|---|---|
| 1 | TEXTTOIMAGE | 12 | TEXTTOSPEECH |
| 2 | IMAGETOIMAGE | 14 | REFERENCETOAUDIO |
| 3 | IMAGEEDIT | 15 | TEXTTOMUSIC |
| 4 | IMAGETOVIDEO | 16 | VIDEOEDIT |
| 5 | REFERENCETOVIDEO | 101 | FRAMETOVIDEO |
| 6 | VIDEOEDIT_LEGACY | 106 | MINIMAX_AUDIO |

分类规则：命中 1/2 → 图像；命中 4/5/6/16/19/101 → 视频；其余音频（12/14/15/106）。采集时快照为 24 图像 + 30 视频 + 8 音频 = 62；2026-12-16 live 更新为 24 图像 + 32 视频（新增 `hq3qxm7a96` kling 4.5、`pdiv89mv5c` Pixverse-V7）。插件只列图像 + 视频 + 能力 12/106 的 2 条 TTS，另含 8 个聊天模型与 3 个嵌入模型，2026-12-16 live 合计 69 条；能力 14/15 的 6 条不列出（`src/models.mjs`）。视频名称取上游 `web_show_name` / `name` / `en_name` / `description`；宿主编辑器显示 ID 是宿主 `filmIds` 缺少名称映射，见 magpie 仓库 `internal/gui/providers.go` 与 `internal/gui/assets/modelorder.js`。

尺寸别名：`R6`=`21:9,16:9,4:3,1:1,3:4,9:16`；`R5`=`16:9,4:3,1:1,3:4,9:16`；`R4`=`16:9,1:1,9:16`。

### 3.1 图像（能力 1/2）24 个

| id | 名称 | capabilities | version_name |
|---|---|---|---|
| `kqu2ixwuz3` | 贝宝-3 | 2/1 | `nano-banana-3.0` |
| `bqc1h37yoq` | Seedream-5.5 | 2/1/115 | `doubao-seedream-5-5` |
| `8zueiutezp` | Hy Image3.5 preview | 2/1 | `HY-Image-3.5-Preview-Pro5000-Tob-v1.2` |
| `p9pga94fuw` | 季宝2.6-极速版 | 2/1 | `gpt-image-2.6-flare` |
| `vtn5732pcy` | Kling 4.0 | 2/1 | `kling-v4-image` |
| `e5mxomic3c` | MiniMax-H3-Image | 1/2 | `MiniMax-H3-Image` |
| `hml4viyg9u` | kling 4.0 长图 | 2/1 | `kling-v4-long-image` |
| `w6uxmppxi0` | 贝宝-Pro | 2/1 | `nano-banana-pro` |
| `ttrqp3crkr` | 贝宝-1 | 2/1 | `nano-banana` |
| `tc8agh7y6n` | 季宝2.5-极速版 | 2/1 | `gpt-image-2.5-flare` |
| `g26a0h6skn` | 季宝2.5 | 2/1 | `gpt-image-2.5-sunburst` |
| `vzajz9vl65` | Seedream-5 Pro | 2/1 | `doubao-seedream-5-0-pro` |
| `dxf3xs1t2l` | Seedream-4 | 2/1 | `doubao-seedream-4-0-250828` |
| `a9lj0xftam` | 美宝-6.1 | 1/104/2 | `mjv6.1` |
| `v92yuurz7u` | 季宝2.5 Plus | 2/1 | `gpt-image-2.5-sunburst-plus` |
| `epejduyxsr` | 美宝-8.1 | 1/2/104 | `mjv8.1` |
| `ehrw7lrj74` | 美宝-Niji 7 | 1/2/104 | `niji7` |
| `6cu0lcwkz4` | Qwen-Image-3.0 Pro | 1/2 | `qwen-image-3.0-pro` |
| `nfu1c336j3` | 贝宝2.1 | 2/1 | `nano-banana-2.1` |
| `ygkgqsosdb` | 美宝-8.2 | 1/2 | `mjv8.2` |
| `uoifr1f6z2` | 贝宝-2 | 2/1 | `nano-banana-2.0` |
| `dhjz9kzjnw` | 季宝-2 | 2/1 | `gpt-image-2` |
| `z2cogf45fs` | 季宝2.6 | 2/1 | `gpt-image-2.6-sunburst` |
| `3s3hsdeukk` | Rally-Image-Inpainting | 2/1 | `Rally-Image-Inpainting` |

### 3.2 视频（能力 4/5/6/16/19/101）30 个

| id | 名称 | capabilities | version_name |
|---|---|---|---|
| `6cdvjhqm6e` | Rally-Video-Edit-2.0 | 6/16 | `Rally-Video-Edit-2.0` |
| `y8oz7y3do4` | HappyWan | 4/5/19/16/18 | `happywan` |
| `ui7vy2ef9z` | MAGI-2 | 5 | `magi-2` |
| `hur68xij1s` | Seedance-2.5 | 5/17/18/16/101/4/19 | `seedance-2.5` |
| `q6db2x7d8h` | Seedance-2.5-Flash | 5/18/101/4/19 | `seedance-2.5-flash` |
| `4uublqiaqp` | Rally-Video | 5 | `PCG-Video-D1-R2AV-1.0.0` |
| `gg2ngp6g6e` | Kling-4.0 | 101/19/5 | `kling-v4` |
| `az46aua5ig` | Seedance-2.5-样片 | 5/101/4/19 | `seedance-2.5-draft` |
| `qwhuqcew6h` | Vidu-Q4-Preview | 4/5 | `viduq4` |
| `qa3zsyxzc8` | Seedance-2.0 | 4/5/101/19 | `seedance-2.0` |
| `rvxcy3vti9` | Seedance-2.0 FAST | 5/4/101 | `seedance-2.0-fast` |
| `cgmr507ycu` | MiniMax-H3 | 4/5/19 | `MiniMax-H3` |
| `p4v9iqe4o4` | Wan3.0-Prime | 4/5 | `wan3.0-video-prime` |
| `1m6mif5pqa` | Kling-3.0 | 101 | `kling-v3` |
| `gdwkwbr6zc` | Wan-3.0 | 4/5 | `wan3.0` |
| `69h80rex3l` | Happyhorse-1.0 | 5/4 | `happyhorse-1.0` |
| `vrfy5ewe96` | MiniMax-Hailuo-2 | 101 | `MiniMax-Hailuo-02` |
| `8axbdvnzpx` | Vidu-Q3 Pro | 4 | `viduq3-pro` |
| `eiilbg0p3f` | Zen-01 | 4/101 | `doubao-seedance-1-5-pro` |
| `stzzmw4voz` | Zen-06 | 4/101 | `veo-3.1` |
| `7tf7zt13aq` | MiniMax-Hailuo-2.3 | 4 | `MiniMax-Hailuo-2.3` |
| `73z6gomtng` | Seedance-2.0 Mini | 4/5/101 | `seedance-2.0-mini` |
| `7cmqdq935y` | Kling-O3 | 4/101/5/6 | `kling-v3-omni` |
| `w40rawwolu` | Vidu-Q2 Pro | 5/4/101 | `viduq2-pro` |
| `rag68r2kle` | Happyhorse-1.1 | 4/5 | `happyhorse-1.1` |
| `upwpoga01w` | HappyWan-Prime | 4/5/19/16/18 | `happywan-prime` |
| `ym0d8bxf29` | MiniMax-H3-Max | 101/4/5 | `MiniMax-H3-Max` |
| `4yst38t78i` | MiniMax-H3-Max-Turbo | 101/4 | `MiniMax-H3-Max-Turbo` |
| `3fcu40l9vj` | Runway Aleph 2 | 16 | `aleph2` |
| `x7wqozaqsk` | Kling 4.0 Flash | 19/5/4 | `kling-4.0-flash` |

### 3.3 音频（能力 12/14/15/106）8 个

| id | 名称 | capabilities | 状态 | version_name |
|---|---|---|---|---|
| `p9n5s51633` | MiniMax-2.8-HD | 12/106 | TTS 可用 | `speech-2.8-hd` |
| `zquqqkc036` | MiniMax-2.8-Turbo | 12/106 | TTS 可用 | `speech-2.8-turbo` |
| `nt9j5tt6jl` | Seed-Audio-1.0 | 14 | disabled | `seed-audio-1.0` |
| `gz53r6xcxu` | MiniMax-Music2.6 | 15 | disabled | `music-2.6` |
| `jtj5xffx6s` | MiniMax-Music3.0 | 15 | disabled | `music-3.0` |
| `2wty8lhla4` | 苏宝 v6 mini | 14 | disabled | `suno-v6-mini` |
| `qzqubc4q6c` | 苏宝 v6 wild | 14 | disabled | `suno-v6-wild` |
| `vr03vp8kpk` | 苏宝 v6 pro | 14 | disabled | `suno-v6-pro` |

能力 12/106 是 OpenAI TTS 形状，走 `/v1/audio/speech`；14（音色克隆/苏宝音乐）与 15（音乐生成）不是 `{model,input,voice}` 形状，宿主也没有对应输出类型，插件不列出这 6 条。音频模型的 `aspect_ratios`/`durations`/`quality_options` 都为空，可调参数在 `options.fields`：`range`（语速 -50..100、音调 -100..100）、`option`（采样率、格式）、`json`（`voice` 音色清单、`emotion` 语气词）。`p9n5s51633` 实测有 10 个字段、50 项音色、22 项语气词。**[实测]**

### 3.4 额外能力码与默认模型

`17`、`18`、`19`（只与视频同现）、`104`（只与美宝/6.1 同现）、`115`（只与 Seedream-5.5 同现）不在客户端 `Rc` 枚举内，客户端不按它们筛选，语义 **[未决]**。
`is_default=true`：`p9pga94fuw`、`qa3zsyxzc8`、`tc8agh7y6n`、`g26a0h6skn`、`73z6gomtng`、`v92yuurz7u`、`dhjz9kzjnw`、`z2cogf45fs`。**[实测]**

## 4. GetTask

请求 `{"task_id":"<id>"}`；未知任务返回 `{"retCode":0,"error":{"code":200006,"message":"task not found"},"response":{}}`，HTTP 200。**[实测]**

成功字段按静态代码（`imageApi.js:1:4014` 取 `response.task || response`，`imageApi.js:1:4137` 起消费）：

| 字段 | 用途 |
|---|---|
| `business_state` | 成功 `state_finished\|success\|succeeded\|finished`；失败 `state_failed\|failed\|failure\|cancelled\|canceled`；排队 `state_pre_process\|state_in_queue`；其余当运行中（`imageApi.js:1:4166`） |
| `error_code` / `error_message` | 非 0 即失败；命中「请求时遇到了一些问题\|请联系支持\|-15002」或 `999` 时替换为「可能未过审核或服务异常」 |
| `run_info.progress` | 0–1 浮点，客户端乘 100 取 0–100 |
| `business_queue.position/total` | 排队位次与总数 |
| `task_output` | 字符串或对象：`{artifacts:[asset_id \| {asset_id\|id}], outputs:[url \| text]}` |

## 5. GetPersonAssets

请求 `{"asset_ids":["<assetId>", ...]}`（`imageApi.js:1:3061`）。响应 `assets[]`，客户端映射（`imageApi.js:1:3188` 起）：`id`/`asset_id` → `asset_id`；`type` 缺省 `"image"`；`title`；URL 取 `asset_details.download_url` → `asset_details.url` → `url`；`asset_details.width/height/duration`。

客户端原样使用 `download_url`，不追加签名参数，无过期字段（`imageApi.js:1:3224`、`index10.js:1:11445`）。音色试听 URL 是无签名 HTTPS CDN。`download_url` 是否带 `q-signature` 与有效期：没有真实资产，**[未决]**。**[静态实证]**

## 6. 最小调用序列

### 6.1 生图

1. `GetTaskModelList`，`{"model_capability":1}` 或 `2`。**[实测]**
2. 选模型；需要约束时 `GetTaskModelInfo {"ids":["<id>"]}`。**[实测]**
3. 询价 `Billing/Pricing`：`context` = `{model, positive_prompt, width, height, resolution, mode:301, param_adaptive:true}`。**[实测]**
4. 提交 `BatchSubmitTask`，`graph_template`=`text_to_image`；`graph_input` 为 JSON 字符串，必要字段 `model`、`positive_prompt`、`width`、`height`、`resolution`（`imageApi.js:1:11372`）；body 另有 `project_id`、`source`、`batch_size`、`passthrough:"{}"`、`referrers:[]`、`asset_name`。**[静态实证]**
5. 轮询 `GetTask`，按第 4 节判状态。**[静态实证]**
6. 从 `task_output` 抽 asset id，`GetPersonAssets` 读 `download_url/width/height/duration`。**[静态实证]**

尺寸映射（`main.js:1:4324368` 的 `zpt`）：21:9→2560×1080、16:9→1920×1080、4:3→1920×1440、1:1→2048×2048、3:4→1440×1920、9:16→1080×1920。**[静态实证]**

### 6.2 生视频

1. `GetTaskModelList`，`{"model_capability":4|5|101}`。**[实测]**
2. 询价 `context` = `{model, positive_prompt, width, height, resolution, duration, enable_sound, mode:302, frames:[]}`。**[实测]**
3. 提交 `BatchSubmitTask`，`graph_template`：参考图 `reference_to_video`（mode 304）；首帧+尾帧 `image_to_video`（mode 303）；其余 `image_to_video`（mode 302）。`TASK_MODE` 枚举 301/302/303/304 见 `main.js:2383:5372`。**[静态实证]**
4. 轮询 `GetTask`；`GetPersonAssets` 取 `download_url`、`width`、`height`、`duration`。**[静态实证]**

参考素材上限读 `restrictions.*`；首尾帧模型（101）用 1–2 张 `frames`；视频编辑用 `origin_video` asset id 加 `VideoEdit` 驱动模式。**[静态实证]**

### 6.3 语音

1. `GetTaskModelList`，`{"model_capabilities":[12,14,15,106]}`，取 `capabilities` 含 12/106 的模型。**[实测]**
2. 需要音色清单时 `GetTaskModelInfo {"ids":[id]}`，读 `options.fields` 的 `voice`（`value_type: json`）。**[实测]**
3. 询价 `Billing/Pricing`，`context` = `{model, positive_prompt, audio_config, extra_params}`。**[实测]**
4. 提交 `BatchSubmitTask`，`graph_template`=`text_to_audio`（`GRAPH_TEMPLATE` 枚举见 `main.js:2383:4915`），`graph_input` 含 `model`、`positive_prompt`、`audio_config`、`extra_params.voice_setting`。**[静态实证]**
5. 轮询 `GetTask`；产物 URL 从 `outputs` 或 `GetPersonAssets` 取，下载后按 `response_format` 定 `content-type`。**[静态实证]**

## 7. 未决项

1. `capabilities` 中 `17/18/19/104/115` 语义未知，客户端枚举没有这些值。
2. `com_support` 的 1/2 含义未知，客户端没有消费点。
3. 真实任务的 `GetTask` 响应没有实测样本，字段表来自静态代码。
4. `GetPersonAssets` 成功响应没有实测样本；错误码 3001 有「参数缺失」「无权限」两种文案。
5. `download_url` 是否带签名、有效期多长，没有真实资产可验。
6. 能力 3（IMAGEEDIT）目录为空，编辑是否只由能力 2 承载未知。
7. `exp_run_time` 恒为 180 是全局默认还是按模型计算，只测了 3 个模型。
8. 价格随 `batch_size`、画质、时长的变化曲线只测了 3 个点。
9. `scene` 是否只影响画布端（`/zenvfx`）白名单，桌面端实测无差异。

## 8. 原始数据索引

`live/task-models.raw.json` 的 `requests[]`：

| label | 端点 | 说明 |
|---|---|---|
| `model_list_empty_body` | GetTaskModelList | `{}` 的错误响应 |
| `model_list_all_capabilities` | GetTaskModelList | 12 能力并集，62 模型 |
| `model_list_capability_{1,2,3,4,5,6,16,101,12,14,15,106}` | GetTaskModelList | 单能力过滤 |
| `model_list_scene_empty` / `model_list_scene_omitted` / `model_list_app_omitted` | GetTaskModelList | 可选参数对照 |
| `model_info_image` / `model_info_video` / `model_info_audio` | GetTaskModelInfo | 三类样本 |
| `model_info_unknown_id` / `model_info_mixed_ids` | GetTaskModelInfo | 未知 id 行为 |
| `get_task_zero_uuid` / `get_task_numeric_id` | GetTask | 错误响应 |
| `get_person_assets_unknown_id` | GetPersonAssets | 错误响应 |
| `pricing_image` / `pricing_video` / `pricing_audio` | Billing/Pricing | 三类询价 |
