import { useEffect, useRef, useState } from "react";
import type React from "react";
import {
  ArrowLeftRight,
  Cpu,
  Database,
  HelpCircle,
  Keyboard,
  MessageSquare,
  Monitor,
  Server,
  SlidersHorizontal,
  TriangleAlert,
} from "lucide-react";
import { OpenExternalURL } from "../../../platform/runtime/host";
import { openExternalURLForPlatform } from "../../../platform/android/bridge";
import {
  closeTabShortcutLabel,
  copyShortcutLabel,
  fullscreenShortcutLabel,
  newTabShortcutLabel,
  pasteShortcutLabel,
  platformOutputRootLabel,
  redoShortcutLabel,
  submitShortcutLabel,
  undoShortcutLabel,
} from "../../../platform";
import { WbDialog } from "./WbDialog";
import "./wb-info-dialogs.css";

const ISSUES_URL = "https://github.com/RoseKhlifa/Image-Studio/issues";

function openExternal(url: string) {
  openExternalURLForPlatform(url, OpenExternalURL).catch(() => undefined);
}

const FAQ_IDS = ["api", "relay", "web", "model", "error", "fields", "data", "keys", "feedback"] as const;
type FaqId = (typeof FAQ_IDS)[number];

type FaqSection = {
  id: FaqId;
  // 左边目录上的短标题。
  nav: string;
  // 右边正文的完整问题。
  title: string;
  icon: React.ReactNode;
  body: React.ReactNode;
};

// 接口说明：左边目录、右边正文。上游设置页的「接口说明」按钮打开它，所以它会叠在
// 设置弹窗上面（WbDialog 的栈只让最上面那个响应 Esc）。
export function WbFAQDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [active, setActive] = useState<FaqId>("api");
  const navRef = useRef<HTMLElement | null>(null);
  const mainRef = useRef<HTMLDivElement | null>(null);

  // 换一节就回到正文开头。
  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [active]);

  // 上游设置页一直挂着这个弹窗，关着的时候别白搭一遍正文。
  if (!open) return null;

  const sections = faqSections();
  const current = sections.find((section) => section.id === active) ?? sections[0];

  function onNavKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    const delta = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (delta === 0 || event.defaultPrevented) return;
    event.preventDefault();
    const index = FAQ_IDS.indexOf(current.id);
    const next = FAQ_IDS[(index + delta + FAQ_IDS.length) % FAQ_IDS.length];
    setActive(next);
    navRef.current?.querySelector<HTMLElement>(`[data-faq="${next}"]`)?.focus();
  }

  return (
    <WbDialog
      open
      onClose={onClose}
      title="接口说明"
      subtitle="上游接口形态、BASE_URL、请求模型和常见问题"
      icon={<HelpCircle />}
      width={780}
      height={560}
      bodyClassName="wb-faq-body"
      footer={<button type="button" className="wb-btn" onClick={onClose}>关闭</button>}
    >
      <nav className="wb-faq-nav" aria-label="说明目录" ref={navRef} onKeyDown={onNavKeyDown}>
        {sections.map((section) => (
          <button
            key={section.id}
            type="button"
            data-faq={section.id}
            data-autofocus={section.id === current.id ? "" : undefined}
            aria-current={section.id === current.id ? "page" : undefined}
            onClick={() => setActive(section.id)}
          >
            {section.icon}
            {section.nav}
          </button>
        ))}
      </nav>

      <div className="wb-faq-main wb-scroll" ref={mainRef}>
        <h3 className="wb-faq-h">{current.title}</h3>
        <div className="wb-faq-sec">{current.body}</div>
      </div>
    </WbDialog>
  );
}

// 正文里的输出目录要按当前平台取，所以每次渲染时才生成。
function faqSections(): FaqSection[] {
  return [
    {
      id: "api",
      nav: "接口形态怎么选",
      title: "Responses API 与 Images API 怎么选?",
      icon: <ArrowLeftRight className="wb-sm" aria-hidden="true" />,
      body: (
        <>
          <p>本应用支持两种上游接口形态,在「设置 → 上游接口」里切换:</p>
          <ul>
            <li>
              <strong>Responses API · CF 超时推荐</strong>:POST <code>/v1/responses</code>,通过模型内置的
              <code>image_generation</code> 工具触发生图，支持 <code>HTTP SSE</code> 与 <code>WebSocket mode</code> 两种传输。
              <strong>能防 Cloudflare 524/504 超时</strong>(图像推理常常超过 100 秒)。
              <br />
              <strong>Key 需要拥有请求模型的权限</strong>(中转站后台通常按「余额分组」或「套餐分组」授权)。
              请求模型可以是该 Responses 上游支持的文本或图像模型。
            </li>
            <li>
              <strong>Images API · 兼容广</strong>:标准 OpenAI <code>/v1/images/generations</code>(文生图)+
              <code>/v1/images/edits</code>(图生图,multipart 上传)。一次性 JSON 响应,无 SSE 保活,
              长推理上 CF 超时风险更高。几乎所有 OpenAI 兼容中转站都开了这两个端点。
              <br />
              <strong>Key 需要拥有请求模型及 Images 端点权限</strong>。
            </li>
          </ul>
          <p>
            <strong>选哪个?</strong>看上游实际支持的端点和请求模型。
            两边都有的话优先 Responses(SSE 更抗 524)。
          </p>
          <p>
            如果在 Responses API 配置里把传输切到 <strong>WebSocket mode</strong>，应用会在连接中断时快速重连一次；若仍然失败，通常说明上游或代理不兼容，建议切回 <strong>HTTP SSE</strong> 再试。
          </p>
          <p>
            如果错误里直接出现 <code>WebSocket upgrade required (Upgrade: websocket)</code>，说明失败发生在握手阶段：当前链路没有把 WebSocket Upgrade 正确转发到上游，这种情况不是“生成到一半断了”，而是上游 / 代理当前不支持这个 WS 路径。
          </p>
        </>
      ),
    },
    {
      id: "relay",
      nav: "支持哪些中转站",
      title: "支持哪些上游中转站?",
      icon: <Server className="wb-sm" aria-hidden="true" />,
      body: (
        <>
          <p>
            <strong>不内置任何默认上游</strong>,首次启动会自动打开「设置 → 上游接口」,
            填入你自己的 BASE_URL + API Key + 选择 API 形态(见上一条)。
          </p>
          <p>
            <strong>Responses API 模式</strong>下:任何兼容 OpenAI Responses API 形态 + 提供
            <code>image_generation</code> 工具的中转站都行。
          </p>
          <p>
            <strong>Images API 模式</strong>下:任何提供 <code>/v1/images/generations</code> 和
            <code>/v1/images/edits</code>(或仅 generations,若只做文生图)的 OpenAI 兼容中转站都行。
            Google 官方 Gemini OpenAI 兼容入口可填 <code>https://generativelanguage.googleapis.com/v1beta/openai</code>,
            图像模型可填 <code>gemini-3.1-flash-image</code>。
          </p>
          <p>
            注意:只提供 <code>/v1/chat/completions</code> 的中转站<strong>两种模式都不兼容</strong>(本应用不发 chat 请求)。
          </p>
        </>
      ),
    },
    {
      id: "web",
      nav: "有 Web 端吗",
      title: "有 Web 端吗?",
      icon: <Monitor className="wb-sm" aria-hidden="true" />,
      body: (
        <>
          <p>
            当前<strong>没有独立部署的在线 Web 版</strong>。正式交付形态仍然是桌面端(Windows / macOS / Linux)和 Android 壳层。
          </p>
          <p>
            仓库里有<strong>浏览器预览 / 调试形态</strong>，主要用于前端开发和 target platform 预览，不等同于可直接对外提供服务的 SaaS Web 端。
          </p>
        </>
      ),
    },
    {
      id: "model",
      nav: "能换请求模型吗",
      title: "能换其他请求模型吗?",
      icon: <Cpu className="wb-sm" aria-hidden="true" />,
      body: (
        <>
          <p>可以。在「设置 → 上游接口」里填写请求模型 ID 即可:</p>
          <ul>
            <li>
              <strong>Responses API</strong> 只用<strong>一个</strong>请求模型 ID，直接写入请求的 <code>model</code> 字段。它可以是文本模型，也可以是上游支持的图像模型；应用不会再要求分别配置两种模型。
            </li>
            <li>
              <strong>Images API</strong> 只用<strong>一个</strong>模型 ID:
              <ul>
                <li>
                  <strong>请求模型 ID</strong>(默认 <code>gpt-image-2.6-sunburst</code>):直接传给 <code>/v1/images/generations</code> 的 <code>model</code> 字段。GPT Image 2.6 支持 PNG/JPEG/WebP、动画 GIF 和 SVG；GIF/SVG 会自动关闭流式预览。Google 官方主机上的 <code>gemini-3.1-flash-image</code> 会按官方 Interactions API 请求；第三方 Gemini / Imagen 中转仍使用非流式 Images 兼容请求。
                </li>
              </ul>
            </li>
          </ul>
        </>
      ),
    },
    {
      id: "error",
      nav: "生成失败 / 超时",
      title: "生成失败 / 504 / 524 怎么办?",
      icon: <TriangleAlert className="wb-sm" aria-hidden="true" />,
      body: (
        <>
          <p>
            上游网关波动或中转临时抖动很常见。本应用默认会对<strong>403 / 502 / 503 / 504 / 524</strong>及可重试网络错误自动重试，
            默认<strong>额外重试 5 次,每次间隔 15 秒</strong>。你也可以在「设置 → 运行与网络 → 失败自动重试」里关闭或调整次数，避免测试问题时重复扣费。
            如果三次都失败:
          </p>
          <ul>
            <li>检查 key 是否过期 / 余额是否充足 / 是否绑对了分组(见第一条)</li>
            <li>在历史项上右键选「查看原始响应」，看上游具体返回了什么</li>
          </ul>
        </>
      ),
    },
    {
      id: "fields",
      nav: "请求字段与参数策略",
      title: "蒙版 / 多参考图 / seed / background / compression / input_fidelity / style / moderation / partial_images / user 标识 上游会用吗?",
      icon: <SlidersHorizontal className="wb-sm" aria-hidden="true" />,
      body: (
        <>
          <p>
            这些字段是否发送,取决于当前 profile 里的「参数策略」。默认 <code>OpenAI 标准</code> 只发官方公开字段；切到 <code>兼容中转扩展</code> 才会额外发送 relay 常见扩展字段。
          </p>
          <ul>
            <li><strong>多参考图</strong>:作为多个 <code>input_image</code> 内容块发送,上游解释方式因模型而异</li>
            <li><strong>蒙版</strong>:Responses 模式按 OpenAI 官方 <code>input_image_mask</code> 发送；Images 模式按标准 multipart <code>mask</code> 文件发送</li>
            <li><strong>background / output_compression</strong>:属于 OpenAI 官方图像字段。仅 GPT 图像模型支持；压缩只对 JPEG / WebP 生效，透明背景需要 PNG / WebP</li>
            <li><strong>input_fidelity</strong>:用于图生图/参考图流程。GPT Image 2.x 会自动高保真并省略此字段；其它支持该能力的 GPT 图像模型可选 <code>low</code> / <code>high</code></li>
            <li><strong>GIF / SVG</strong>:GPT Image 2.6 Images API 专属输出。GIF 可生成或编辑并使用默认 9 帧、每帧 200ms；SVG 只支持文生图，不能用于图生图输入。</li>
            <li><strong>style</strong>:仅 <code>dall-e-3</code> 文生图支持，值为 <code>vivid</code> / <code>natural</code></li>
            <li><strong>partial_images</strong>:属于 OpenAI 官方流式图像字段。当前支持 <code>0-3</code>，<code>0</code> 只返回最终图，<code>1-3</code> 会流式返回预览帧；高并发批量生成时，应用可能自动关闭预览以优先保证最终图完整</li>
            <li><strong>稳定用户标识</strong>:属于 OpenAI 官方请求字段。Responses 模式映射到 <code>safety_identifier</code>，Images API 模式映射到 <code>user</code>，建议传哈希后的用户标识</li>
            <li><strong>seed / negative prompt</strong>:属于 relay 常见扩展字段。只有在 <code>兼容中转扩展</code> 策略下才会附带发送，OpenAI 标准模式默认不发</li>
            <li><strong>moderation</strong>:属于 OpenAI 官方图像字段。当前支持 <code>low</code> 和 <code>auto</code>，仅在 GPT 图像模型路径上发送</li>
          </ul>
        </>
      ),
    },
    {
      id: "data",
      nav: "数据存在哪里",
      title: "数据存在哪里?会上传吗?",
      icon: <Database className="wb-sm" aria-hidden="true" />,
      body: (
        <>
          <p>
            <strong>完全本地存储,不上传任何服务器</strong>(除了向上游 API 转发你的生成请求):
          </p>
          <ul>
            <li>API Key:系统安全存储(Keychain / Credential Manager / Secret Service)</li>
            <li>历史记录和设置:应用数据目录下的 SQLite 数据库 <code>library/library.db</code></li>
            <li>生成的图片 PNG:<code>{platformOutputRootLabel()}/images/</code></li>
            <li>导入的源图:系统 config 目录下的 <code>image-studio/imports/</code>(内部 scratch,与输出目录解耦)</li>
            <li>原始上游响应:输出根目录的 <code>log/</code> 下(<code>sse-response-*.txt</code> 或 <code>images-response-*.json</code>)；默认退出应用会清理，在「设置 → 输出与缓存 → 保留日志」开启后会保留。</li>
          </ul>
        </>
      ),
    },
    {
      id: "keys",
      nav: "快捷键",
      title: "快捷键?",
      icon: <Keyboard className="wb-sm" aria-hidden="true" />,
      body: (
        <dl className="wb-faq-keys">
          <dt><kbd>{submitShortcutLabel}</kbd></dt>
          <dd>提交生成</dd>
          <dt><kbd>{newTabShortcutLabel}</kbd>/<kbd>{closeTabShortcutLabel}</kbd></dt>
          <dd>新建 / 关闭标签</dd>
          <dt><kbd>{undoShortcutLabel}</kbd>/<kbd>{redoShortcutLabel}</kbd></dt>
          <dd>撤销 / 重做</dd>
          <dt><kbd>{copyShortcutLabel}</kbd>/<kbd>{pasteShortcutLabel}</kbd></dt>
          <dd>复制 / 粘贴图片</dd>
          <dt><kbd>1</kbd>/<kbd>2</kbd>/<kbd>3</kbd></dt>
          <dd>拖动 / 蒙版 / 标注 工具</dd>
          <dt><kbd>空格</kbd></dt>
          <dd>按住临时切到拖动</dd>
          <dt><kbd>F</kbd></dt>
          <dd>重置视图;双击画板 — fit ↔ 100%</dd>
          <dt><kbd>{fullscreenShortcutLabel}</kbd></dt>
          <dd>全屏</dd>
          <dt><kbd>[</kbd>/<kbd>]</kbd></dt>
          <dd>笔刷大小</dd>
          <dt><kbd>Esc</kbd></dt>
          <dd>取消生成 / 退出对比 / 关闭弹窗</dd>
          <dt><kbd>Delete</kbd></dt>
          <dd>删除选中标注</dd>
        </dl>
      ),
    },
    {
      id: "feedback",
      nav: "反馈渠道",
      title: "反馈渠道?",
      icon: <MessageSquare className="wb-sm" aria-hidden="true" />,
      body: (
        <p>
          <button type="button" className="wb-link" onClick={() => openExternal(ISSUES_URL)}>GitHub Issues</button>
          {" · 项目采用 GNU AGPL v3.0 开源"}
        </p>
      ),
    },
  ];
}
