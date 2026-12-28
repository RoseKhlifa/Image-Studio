# 使用与上游配置

## 首次启动

首次启动会自动打开「上游配置」。也可以之后从设置里重新打开。

需要填写:

1. 服务商请求方式:「OpenAI / 兼容中转」「Google Gemini」或「Grok / xAI」。
2. API 形态:只有「OpenAI / 兼容中转」需要选，Responses API 或 Images API。
3. BASE_URL:OpenAI 兼容中转填站点根地址，应用会按 API 形态自动拼接 `/v1` 路径；Google 官方填 `https://generativelanguage.googleapis.com`；xAI 官方填 `https://api.x.ai`。
4. API Key。
5. 请求模型 ID:作为请求的 `model` 字段发送。Responses API 支持上游允许的文本或图像模型；选 Google 或 Grok 时会自动填入 `gemini-3.1-flash-image` 或 `grok-imagine-image`。
6. 测试连接:保存前建议先点一次，确认当前 profile 能真正走通。

可选设置:

- Responses API 的传输方式:`HTTP SSE`(默认)或 `WebSocket`。
- 并发数量限制:限制这个 profile 同时运行的任务数。
- 自定义请求头：展开后按中转要求添加名称和值，最多 20 个。Authorization 或 X-Goog-Api-Key 会覆盖同名默认认证头。浏览器通过 HTTP SSE 发送，若需 Cookie 请使用本地内核。导出的渠道文件含明文请求头和 API Key，请妥善保管。
- 备用上游:当前上游自动重试仍失败后，切到选定的备用 profile 再试一次，默认关闭。

本应用不内置任何默认上游，也不会向除你配置的 BASE_URL 以外的生成服务发请求。

## API 形态怎么选

### Responses API

调用 `/v1/responses`，通过模型内置的 `image_generation` 工具触发图像生成，默认通过 HTTP SSE 流式接收事件，也可以在 profile 里切到 WebSocket。

适合:

- 图像推理容易超过 100 秒。
- 上游在 Cloudflare / Nginx 后面，常见 524/504。
- 你的 key 有所填请求模型的权限，例如默认的 `gpt-6-sol`，或上游支持的图像模型。

特点:

- SSE 事件会持续到达，网关更不容易把连接判定为空闲。
- WebSocket 模式每 25 秒发送一次 Ping；连接意外中断时自动重连一次并重放本次生成；上游不支持 WebSocket 时自动改用 HTTP SSE。
- 可重试的错误默认自动重试 5 次，每次间隔 15 秒；可以在 **设置 → 运行与网络 → 失败自动重试** 里关闭，或把次数调到 1–10 次。
- 只收到流式预览帧、没有拿到最终图片时，这次生成算失败并进入重试，预览帧不会当成结果保存；最终图片已经收到、连接随后才断开时，照常保存。
- 生成请求默认要求上游按原始 prompt 传给图像工具，不再提供提示词改写开关。细节见 [no-prompt-revision](./no-prompt-revision/README.md)。

### Images API

调用标准图像接口:

- `/v1/images/generations`:文生图。
- `/v1/images/edits`:图生图，multipart 上传。

适合:

- 上游不支持 Responses API。
- key 只绑定 image 分组。
- 只需要最大兼容性。

限制:

- 默认请求流式返回(`stream` + `partial_images`)，上游支持时同样有数据持续到达；打开 profile 里的 NewAPI 兼容开关，或输出 GIF / SVG 时，改为一次性 JSON 响应。
- 上游不支持流式返回时，长推理在 Cloudflare 后面仍有 524/504 风险。
- 多参考图、seed、negative prompt 是否生效取决于上游兼容实现。

## 参数策略

在上游 profile 中可以选择请求策略:

| 策略 | 行为 |
|---|---|
| OpenAI 标准 | 默认策略，只发送 OpenAI 官方公开字段，适合 OpenAI 直连或严格兼容实现。 |
| 兼容中转扩展 | 额外发送 relay 常见扩展字段，例如 seed / negative_prompt，适合明确知道上游支持这些字段的场景。 |

字段映射:

- Responses 模式:
  - `mask` 走 `input_image_mask`。
  - `seed` / `negative_prompt` 只在兼容中转扩展策略下附带发送。
- Images Edits 模式:
  - `mask` 作为 multipart file。
  - `seed` / `negative_prompt` 只在兼容中转扩展策略下附带发送。
  - 多参考图中第二张及之后使用兼容字段发送，标准 OpenAI 实现可能忽略。

## 基本流程

文生图:

1. 选择「文生图」。
2. 输入 prompt。
3. 选择比例、质量、输出格式、风格。
   - 内置比例不够时，可以打开「自定义比例」弹窗，新增并保存常用宽高比。
   - 如果想理解“为什么比例切到 Auto 后，分辨率也不能再单独锁定”，见 [size-auto.md](./size-auto.md)。
4. 根据需要设置 seed 或 negative prompt。
5. 点击「生成」，或使用 `Cmd+Enter` / `Ctrl+Enter`。

图生图:

1. 拖入本地图片、粘贴剪贴板图片，或点击添加图片。
2. 切换到「图生图」。
3. 输入修改要求。
4. 如需蒙版，在画板里切换到蒙版工具绘制。
5. 点击「生成」。

### 图生图批处理

Windows 和 macOS 上，切到「图生图」，点添加图片旁的「批量处理」，选择文件夹或多张图片。也可以在「文生图」的参数面板展开「批处理」，选图后自动切到图生图。

1. 确认图片数量，输入提示词。每张源图用同一套提示词和参数各出一张。
2. 点「批处理设置」调整并发、前缀和输出位置。默认存回各自的原图目录。
3. 点「批量编辑 N 张」开始。点「停止」中断任务，点「退出批处理」回到普通图生图并保留列表。

详细说明见 [batch-img2img](./batch-img2img/README.md)。

### 循环出图

打开「启用循环出图」后，会按设定的张数和并发持续出图，文生图和图生图都可以用:

- 需要的张数默认 10，最多 99；并发默认 2，最多 9。
- 打开「自动另存为」后，每张结果会自动保存到指定目录。
- 可以关闭「实时预览」，只在后台出图。

## 输出与历史

生成成功后，toast 会提供查看详情入口；详情抽屉里可以查看图片预览、全部参数、原始 prompt、优化后 prompt、保存路径与 raw 响应路径。

- 生成图片默认落到输出目录的 `images/` 子目录。
- 原始响应和排错日志默认落到输出目录的 `log/` 子目录。
- 历史元数据保存在 IndexedDB。
- 自定义比例保存在本地，下次启动仍会回到参数按钮区。
- 历史可以导出为 JSON，也可以重新导入。

具体路径见 [troubleshooting.md](./troubleshooting.md)。
