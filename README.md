<div align="center">

<img src="./docs/picture/logo-256.png" alt="Image Studio" width="128" />

# Image Studio

**轻量、跨平台的 AI 生图工作台**

一个客户端连接 OpenAI、Google Gemini、Grok 与各类兼容中转<br />
文生图、图生图、画布编辑、批量出图，Windows、macOS、Linux、Android 全平台可用

[![Release](https://img.shields.io/github/v/release/RoseKhlifa/Image-Studio?style=flat-square&color=4f46e5)](https://github.com/RoseKhlifa/Image-Studio/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/RoseKhlifa/Image-Studio/total?style=flat-square&color=0ea5e9)](https://github.com/RoseKhlifa/Image-Studio/releases)
[![Stars](https://img.shields.io/github/stars/RoseKhlifa/Image-Studio?style=flat-square&color=f59e0b)](https://github.com/RoseKhlifa/Image-Studio/stargazers)
[![License](https://img.shields.io/badge/license-AGPL--3.0-b22222?style=flat-square)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android-6b7280?style=flat-square)](https://github.com/RoseKhlifa/Image-Studio/releases/latest)

<img src="./docs/picture/mac.png" alt="Image Studio macOS 版：按日期分组的历史记录" width="72%" />&nbsp;<img src="./docs/picture/android.jpg" alt="Image Studio Android 版：画布与参考图" width="23%" />

</div>

Image Studio 面向 OpenAI 兼容图像上游，重点解决长时间图像推理在 Cloudflare / Nginx 后面容易遇到的 524/504 断连问题。Responses API 模式支持 `HTTP SSE` 与 `WebSocket mode` 两种传输；Images API 模式则兼容标准 `/v1/images/generations` 与 `/v1/images/edits`。

项目不内置任何默认上游。首次启动需要你自己填写 BASE_URL、API Key 与请求模型 ID。

当前没有独立部署的在线 Web 版。仓库里的浏览器预览主要用于前端调试和 target platform 预览，不等同于可直接对外提供服务的 SaaS Web 端。

**配套项目 [Image-Prompts](https://prompts.sorry.ink/) 提供提示词浏览与一键导入能力，支持把网页上的提示词直接送入 Image Studio 桌面端。相关说明见 [docs/prompt-import.md](./docs/prompt-import.md)。**

## 核心特性

- **一个客户端，接入主流图像接口**：OpenAI 官方与兼容中转可选 Responses API 或 Images API；Google Gemini 使用原生 Interactions API，Grok / xAI 使用原生 Imagine API。提供 OpenAI 兼容图像接口的 Gemini、Imagen 等第三方中转同样可以接入。多套上游配置随时切换，每套可以单独设置并发上限和备用上游。
- **防超时保活**：Responses API 支持 HTTP SSE 与 WebSocket 两种传输，Images API 默认请求流式返回，再加上断线保图、自动重试和备用上游，长时间推理不再轻易被 524 / 504 打断。
- **画布与编辑**：基于 Konva 的画布，支持蒙版局部重绘（取决于上游）、矩形 / 箭头 / 画笔 / 文字标注，以及旋转、翻转、裁剪；按住 Shift 点击历史图可以左右分屏对比，画板操作都能撤销和重做。
- **参数与预设**：比例、分辨率、质量和输出格式集中设置，支持 PNG、JPEG、WebP，模型支持时还能输出 GIF 动图和 SVG；常用组合可以存成预设，也可以添加自定义比例。
- **批处理与自动化**：桌面端的图生图批处理按文件夹逐张处理；循环出图按设定的总张数和并发持续生成，并可自动保存到指定目录；任务完成后用提示音或系统通知提醒你。
- **提示词工具**：内置模板与提示词历史，一键 AI 优化提示词，或者从画布上的图片反推提示词（使用一套 Responses API 配置）；配合 [Image-Prompts](https://prompts.sorry.ink/) 可以把网页上的提示词一键送进桌面版。
- **工作区与历史**：多个工作区标签页互不干扰；历史按日期分组，可以搜索、筛选、按原参数重新生成，也能导出为 JSON 迁移到其他设备。
- **多端与更新**：Windows、macOS、Linux 与 Android 手机、平板，界面分别贴合 Fluent、macOS 和 Material 3 的设计风格。全平台支持应用内更新，更新信息带数字签名，安装包核对 SHA-256 后才会安装；Android 版还会自动备份上游配置和设置。
- **数据留在本机**：不内置上游，没有统计埋点；桌面端的 API Key 保存在系统安全存储（Keychain、凭据管理器、Secret Service）里。

## 防超时保活

Cloudflare、Nginx 这类网关会主动断开长时间没有数据的连接（Cloudflare 默认约 100 秒），而一张高质量图片的推理常常比这更久。Image Studio 在每个环节都做了处理：

| 环节 | 做法 |
|---|---|
| 流式传输 | Responses API 通过 HTTP SSE 持续接收事件，连接上一直有数据，不会被网关当成空闲连接断开 |
| WebSocket 保活 | WebSocket 模式每 25 秒发送一次 Ping；连接意外中断时自动重连一次并重放本次生成；上游不支持 WebSocket 时自动改用 HTTP SSE |
| Images 流式返回 | Images API 默认请求流式返回（`stream` + `partial_images`），上游支持时生成过程中持续有数据 |
| 断线保图 | 最终图片已经收到、连接随后才断开时，照常保存这张图 |
| 自动重试 | 可重试的错误自动重试，默认 5 次、最多 10 次，每次间隔 15 秒 |
| 备用上游 | 重试仍然失败时，切到你指定的备用上游再试一次（默认关闭） |
| 并发上限 | 每套上游配置单独限制并发，避免一次提交太多任务把上游压垮 |

只提供标准图像接口、又不支持流式返回的上游，长推理仍有可能超时，排查方法见[故障排除](./docs/troubleshooting.md#一直-524--504)。

## 快速上手

1. 安装应用
   - 稳定版本:到 [RoseKhlifa/Image-Studio Releases](https://github.com/RoseKhlifa/Image-Studio/releases) 下载。
   - 抢先体验当前分支的最新改动:到 [DR-lin-eng/Image-Studio Actions · release.yml](https://github.com/DR-lin-eng/Image-Studio/actions/workflows/release.yml) 下载最近一次成功构建的 artifact。
     Windows 上这类 CI `exe` 如果没有签名，可能会被 Win11 Smart App Control / SmartScreen 拦截，因此只建议用于内部测试。
   - 各平台安装包区别、命名规则和选择建议见 [docs/packages.md](./docs/packages.md)。
2. 首次启动后打开「上游配置」，填写 API 形态、BASE_URL、API Key、请求模型 ID。
3. 根据上游能力选择 API 形态
   - Responses API:更适合长推理、抗 524/504。
   - Images API:更适合只提供标准图像接口的兼容上游。
4. 输入 prompt，设置比例、质量、输出格式和风格；如果内置比例不够，可以打开「自定义比例」弹窗保存常用宽高比。
5. 点击「生成」，或使用 `Cmd/Ctrl + Enter`。

更完整的配置与参数策略说明见 [docs/usage.md](./docs/usage.md)。

## 遇到问题先排查

很多“生成失败 / 保存失败 / 模型不可用”并不是 Image Studio 自身的缺陷，而是上游配置、Key 权限、网关超时、模型能力或兼容实现差异导致的。

提 Issue 前建议先做这几步:

1. 在当前 profile 里点一次「测试连接」，确认 `BASE_URL`、`API Key`、请求模型 ID 真实可用。
2. 对照 [docs/troubleshooting.md](./docs/troubleshooting.md) 自查 `524/504`、`401/403`、`model not found`、多参考图/蒙版不生效、Android 保存目录行为等常见非软件问题。
3. 从历史详情或 raw 响应里确认真实 HTTP 状态码和上游报错，不要只看页面 toast。
4. 如果同样的 `BASE_URL + Key + 模型 ID` 在 curl、Postman 或上游自带调试页里也失败，优先联系你的上游服务商，而不是提交本仓库 Issue。
5. 仍然怀疑是软件问题时，再按 [docs/feedback.md](./docs/feedback.md) 准备最少复现信息提交 Issue。

## 文档导航

| 内容 | 文档 |
|---|---|
| 应用展示、界面截图、能力概览 | [docs/showcase.md](./docs/showcase.md) |
| 安装包下载、平台差异、产物选择 | [docs/packages.md](./docs/packages.md) |
| 功能清单、平台能力、快捷键 | [docs/features.md](./docs/features.md) |
| 图生图批处理的入口、流程、输入输出规则 | [docs/batch-img2img/README.md](./docs/batch-img2img/README.md) |
| 当前 issue 处理进展与待验证项 | [docs/issue-progress.md](./docs/issue-progress.md) |
| 本轮修复根因、维护约束和防回归检查 | [docs/issue-fixes-20261006.md](./docs/issue-fixes-20261006.md) |
| 客户端性能优化、前后基准与复验方法 | [docs/performance-20261006.md](./docs/performance-20261006.md) |
| 可直接复用的 issue 关单评论模板 | [docs/issue-close-comments.md](./docs/issue-close-comments.md) |
| 源码构建、验证脚本、CI 产物链路 | [docs/build.md](./docs/build.md) |
| 真机 / 真实上游手工验证矩阵 | [docs/manual-verification.md](./docs/manual-verification.md) |
| 首次配置、API 形态选择、参数策略 | [docs/usage.md](./docs/usage.md) |
| 配套项目 Image-Prompts 与提示词导入 | [docs/prompt-import.md](./docs/prompt-import.md) |
| 提 Issue 前自查、数据存储位置、524/504、模型权限、字段兼容问题 | [docs/troubleshooting.md](./docs/troubleshooting.md) |
| 仓库结构、前端分层、内核 / Worker / Android 关系 | [docs/project-structure.md](./docs/project-structure.md) |
| 原始提示词传递策略 | [docs/no-prompt-revision/README.md](./docs/no-prompt-revision/README.md) |
| Android 壳层维护说明 | [android-shell/README.md](./android-shell/README.md) |
| Gio 高性能测试客户端 | [docs/gio-client.md](./docs/gio-client.md) |
| 跨平台内核计划与验证背景 | [docs/cross-platform-kernel-plan.md](./docs/cross-platform-kernel-plan.md) |
| 反馈渠道、问题提交、QQ群讨论 | [docs/feedback.md](./docs/feedback.md) |

## License

[GNU AGPL v3.0](./LICENSE) © 2026

这意味着基于本项目进行修改后再分发，或将修改版作为网络服务提供给他人使用时，都需要按同一许可证公开对应源码。

## 致谢

- <a href="https://linux.do/"><img src="./docs/picture/linuxdo.png" alt="linux.do" height="20" align="absmiddle" /></a> [**linux.do**](https://linux.do/) —— 感谢 L 站及其社区为项目开发与交流提供的支持与启发。

[![Star History Chart](https://star-history.dera.page/svg?repos=RoseKhlifa/Image-Studio&type=Date)](https://star-history.dera.page/#RoseKhlifa/Image-Studio&Date)
