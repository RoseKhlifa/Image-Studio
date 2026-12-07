import { cleanBaseURL } from "./security.ts";

// 粘贴普通文字认上游配置：群公告、朋友转发的「地址：… Key：sk-…」这种。
// 纯字符串逻辑，认不出来的那半边留空，由调用方决定怎么提示。

export type RecognizedUpstreamConfigText = {
  baseURL: string;
  apiKey: string;
};

// 地址只收 URL 真正允许的字符：空白、中文和全角标点天然不在里面，所以地址
// 后面紧跟的「，」「。」「、」「；」「）」「”」都会自动断开。
const URL_PATTERN = /https?:\/\/[\w\-.~:/?#\[\]@!$&'()*+,;=%]+/i;

// 结尾的句读和成对符号不算地址的一部分（Markdown 链接、括号里的地址很常见）。
const URL_TAIL_PUNCTUATION = /[.,;:!?'")\]]+$/;

// sk- 开头的串最明确，优先认它。
const SK_KEY_PATTERN = /\bsk-[\w-]{8,}/;

// 没有 sk- 时看标签：key / apikey / api key / API_KEY / 密钥 / 秘钥 / 令牌 /
// token，后面跟 : ： =。值两边可能有英文或全角引号，所以前面允许一串引号，
// 值本身只收 Key 里会出现的字符，右边的引号和句读自然被排除在外。
const LABELED_KEY_PATTERN = /(?:api[\s_-]*key|secret[\s_-]*key|\bkey\b|\btoken\b|密钥|秘钥|令牌)\s*[:：=]+\s*["'`“”‘’「『〈《]*([A-Za-z0-9][\w.\-+/=]{5,})/gi;

// 认 Key 前先把地址挖掉，换成这个字符：地址里带 sk-（例如
// https://sk-relay.example.com），或者「Key：」后面紧跟地址时都不会误判。
const URL_PLACEHOLDER = "\u0000";

const SUPPORTED_HINT = "可以粘贴本应用的导出文件、newapi_channel_conn、OpenCode provider 这几种 JSON，也可以直接粘贴带地址和 Key 的普通文字（例如「地址：https://… Key：sk-…」）";

// 导入进来的地址统一按站点根地址存：去掉首尾空白、结尾斜杠，再去掉结尾的 /v1。
export function normalizeImportedBaseURL(value: unknown): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) return "";
  return cleanBaseURL(trimmed).replace(/\/v1$/i, "");
}

function recognizeAPIKey(text: string): string {
  const direct = text.match(SK_KEY_PATTERN);
  if (direct) return direct[0];
  for (const match of text.matchAll(LABELED_KEY_PATTERN)) {
    const value = match[1];
    // 纯数字一般是额度、有效期或群号，不是 Key，接着往后找。
    if (/^\d+$/.test(value)) continue;
    return value;
  }
  return "";
}

// 从一段普通文字里认出上游地址和 API Key：地址取第一个 http(s) 的，
// Key 取第一个 sk- 串、否则取第一个带标签的值。认不出来就是空串。
export function parseUpstreamConfigText(text: string): RecognizedUpstreamConfigText {
  const raw = typeof text === "string" ? text : "";
  const urlMatch = raw.match(URL_PATTERN);
  const rawURL = urlMatch ? urlMatch[0].replace(URL_TAIL_PUNCTUATION, "") : "";
  return {
    baseURL: normalizeImportedBaseURL(rawURL),
    apiKey: recognizeAPIKey(urlMatch ? raw.replace(urlMatch[0], URL_PLACEHOLDER) : raw),
  };
}

// 认不全时的说法：缺哪半边说哪半边；两边都没认出来时再把支持的格式列一遍。
// fromJSON = 粘进来的确实是一段 JSON，只是不是支持的那几种。
export function upstreamConfigTextGapMessage(
  recognized: RecognizedUpstreamConfigText,
  fromJSON: boolean,
): string {
  if (recognized.baseURL && !recognized.apiKey) {
    return "认出了上游地址，但没找到 API Key。请把 sk- 开头的 Key，或者「Key：xxx」那一行一起粘进来";
  }
  if (!recognized.baseURL && recognized.apiKey) {
    return "认出了 API Key，但没找到上游地址。请把 http:// 或 https:// 开头的站点地址一起粘进来";
  }
  return fromJSON
    ? `暂不支持这类 JSON，也没从里面认出地址和 Key。${SUPPORTED_HINT}`
    : `没认出上游地址和 API Key。${SUPPORTED_HINT}`;
}
