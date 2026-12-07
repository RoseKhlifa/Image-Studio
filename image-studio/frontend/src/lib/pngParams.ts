/**
 * 从 PNG 里读回出图时写进去的生成参数。
 *
 * 后端出图时在 IHDR 后面插一个没压缩的 iTXt 块，关键字是 image-studio，
 * 文本是一段紧凑 JSON。这里只负责读：走一遍块流，校验要用的块的 CRC，
 * 把文本解出来再按字段类型挑一遍。任何输入都不抛异常，读不出就返回 null。
 */

/** 参数块的关键字，后端写的就是这个。 */
export const EMBEDDED_PARAMS_KEYWORD = "image-studio";

/** 图里带的生成参数。字段都可能缺。 */
export type EmbeddedImageParams = {
  v?: number;
  mode?: string;
  prompt?: string;
  negativePrompt?: string;
  model?: string;
  size?: string;
  quality?: string;
  seed?: number;
  outputFormat?: string;
  background?: string;
  outputCompression?: number;
  inputFidelity?: string;
  imageStyle?: string;
  moderation?: string;
};

// PNG 的文件头：\x89PNG\r\n\x1a\n。
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

// 规范规定关键字 1~79 字节。
const MAX_KEYWORD_BYTES = 79;

// 规范规定块长度不超过 2^31-1，更大的一律当长度字段坏了。
const MAX_CHUNK_LENGTH = 0x7fffffff;

/**
 * 几道防线，防着有人拿构造好的文件把界面卡住：
 * - 只在文件前 64 MiB 里找块（我们的块紧跟 IHDR，一定在里面）；
 * - 最多走 4096 个块，块套得再多也会停；
 * - 文本块（iTXt / tEXt）数据超过 1 MiB 就整块跳过，CRC 也不算、文本也不解。
 */
const MAX_SCAN_BYTES = 64 * 1024 * 1024;
const MAX_CHUNKS = 4096;
const MAX_TEXT_BYTES = 1024 * 1024;

// base64 入口的上限，按上面的字节上限折算后再放宽一点。
const MAX_BASE64_CHARS = 96 * 1024 * 1024;

// 字符串字段和数字字段分开列，解 JSON 后只认类型对得上的。
const STRING_FIELDS = [
  "mode",
  "prompt",
  "negativePrompt",
  "model",
  "size",
  "quality",
  "outputFormat",
  "background",
  "inputFidelity",
  "imageStyle",
  "moderation",
] as const;
const NUMBER_FIELDS = ["v", "seed", "outputCompression"] as const;

let crcTable: Int32Array | null = null;

/** CRC-32（IEEE，多项式 0xedb88320），PNG 每个块末尾的那个。 */
function crc32(bytes: Uint8Array, start: number, end: number): number {
  let table = crcTable;
  if (!table) {
    table = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
    crcTable = table;
  }
  let crc = -1;
  for (let i = start; i < end; i += 1) crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

/** 按原始字节看待输入，不是字节就返回 null。 */
function asBytes(input: unknown): Uint8Array | null {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return null;
}

function hasPNGSignature(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

/** 4 字节大端整数。 */
function readUint32(bytes: Uint8Array, at: number): number {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
}

/** 块类型是 4 个 ASCII 字母。 */
function readChunkType(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
}

/** [from, to) 里第一个 0 字节的位置，没有返回 -1。 */
function indexOfNUL(bytes: Uint8Array, from: number, to: number): number {
  for (let i = from; i < to; i += 1) {
    if (bytes[i] === 0) return i;
  }
  return -1;
}

function decodeLatin1(bytes: Uint8Array, start: number, end: number): string {
  let out = "";
  for (let i = start; i < end; i += 4096) {
    const stop = Math.min(i + 4096, end);
    out += String.fromCharCode(...bytes.subarray(i, stop));
  }
  return out;
}

/** 手写的 UTF-8 解码，给没有 TextDecoder 的老环境兜底；坏字节出 U+FFFD。 */
function decodeUTF8Manual(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i];
    i += 1;
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      continue;
    }
    const extra = b0 >= 0xf0 ? 3 : b0 >= 0xe0 ? 2 : b0 >= 0xc2 ? 1 : 0;
    if (extra === 0 || i + extra > bytes.length) {
      out += "�";
      continue;
    }
    let cp = b0 & (extra === 1 ? 0x1f : extra === 2 ? 0x0f : 0x07);
    let ok = true;
    for (let k = 0; k < extra; k += 1) {
      const b = bytes[i + k];
      if ((b & 0xc0) !== 0x80) {
        ok = false;
        break;
      }
      cp = (cp << 6) | (b & 0x3f);
    }
    if (!ok || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
      out += "�";
      continue;
    }
    i += extra;
    if (cp > 0xffff) {
      const v = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff));
    } else {
      out += String.fromCharCode(cp);
    }
  }
  return out;
}

function decodeUTF8(bytes: Uint8Array, start: number, end: number): string {
  const slice = bytes.subarray(start, end);
  if (typeof TextDecoder !== "undefined") {
    try {
      return new TextDecoder("utf-8").decode(slice);
    } catch {
      // 掉到下面手写的解码。
    }
  }
  return decodeUTF8Manual(slice);
}

type TextChunk = { keyword: string; text: string };

/** 关键字 + 0x00 之后的位置，没有合法关键字返回 -1。 */
function keywordEnd(bytes: Uint8Array, start: number, end: number): number {
  const sep = indexOfNUL(bytes, start, Math.min(start + MAX_KEYWORD_BYTES + 1, end));
  // 关键字不能是空的，也不能长过 79 字节（找不到分隔符就是超了）。
  return sep === start ? -1 : sep;
}

/** iTXt：关键字 0x00 压缩标志 压缩方法 语言 0x00 翻译后的关键字 0x00 文本(UTF-8)。 */
function parseITXt(bytes: Uint8Array, start: number, end: number): TextChunk | null {
  const sep = keywordEnd(bytes, start, end);
  if (sep < 0) return null;
  // 后面至少还要有压缩标志和压缩方法两个字节。
  if (sep + 2 >= end) return null;
  // 标志不是 0 说明文本是 zlib 压过的；我们不解压，这块直接不要。
  if (bytes[sep + 1] !== 0) return null;
  const langEnd = indexOfNUL(bytes, sep + 3, end);
  if (langEnd < 0) return null;
  const translatedEnd = indexOfNUL(bytes, langEnd + 1, end);
  if (translatedEnd < 0) return null;
  return { keyword: decodeLatin1(bytes, start, sep), text: decodeUTF8(bytes, translatedEnd + 1, end) };
}

/** tEXt：关键字 0x00 文本。规范里这段文本是 Latin-1。 */
function parseTEXt(bytes: Uint8Array, start: number, end: number): TextChunk | null {
  const sep = keywordEnd(bytes, start, end);
  if (sep < 0) return null;
  return { keyword: decodeLatin1(bytes, start, sep), text: decodeLatin1(bytes, sep + 1, end) };
}

/** 读出某个关键字的文本块（iTXt / tEXt）；没有或数据坏了返回 null。 */
export function readPNGTextChunk(bytes: Uint8Array, keyword: string): string | null {
  const data = asBytes(bytes);
  if (!data || typeof keyword !== "string") return null;
  if (keyword.length === 0 || keyword.length > MAX_KEYWORD_BYTES) return null;
  if (!hasPNGSignature(data)) return null;

  const limit = Math.min(data.length, MAX_SCAN_BYTES);
  // 两种块都带着这个关键字时用 iTXt，tEXt 只当备选。
  let fallback: string | null = null;
  let offset = PNG_SIGNATURE.length;

  for (let seen = 0; seen < MAX_CHUNKS; seen += 1) {
    // 一个块至少 12 字节：长度 4 + 类型 4 + CRC 4。
    if (offset + 12 > limit) break;
    const length = readUint32(data, offset);
    if (length > MAX_CHUNK_LENGTH) break;
    const dataStart = offset + 8;
    const crcAt = dataStart + length;
    // 声明的长度超出了缓冲区，后面的东西没法再当块读。
    if (crcAt + 4 > limit) break;
    const type = readChunkType(data, offset + 4);

    if (type === "iTXt" || type === "tEXt") {
      // 只给要用的文本块算 CRC：我们不校验整张图，别在大块 IDAT 上白跑一遍。
      const usable = length > 0 && length <= MAX_TEXT_BYTES;
      if (usable && crc32(data, offset + 4, crcAt) === readUint32(data, crcAt)) {
        const parsed = type === "iTXt" ? parseITXt(data, dataStart, crcAt) : parseTEXt(data, dataStart, crcAt);
        if (parsed && parsed.keyword === keyword) {
          if (type === "iTXt") return parsed.text;
          if (fallback === null) fallback = parsed.text;
        }
      }
    }

    if (type === "IEND") break;
    offset = crcAt + 4;
  }

  return fallback;
}

/** 读出图里的生成参数；没有、不是 PNG、或内容不是合法 JSON 对象时返回 null。 */
export function readEmbeddedImageParams(bytes: Uint8Array): EmbeddedImageParams | null {
  const text = readPNGTextChunk(bytes, EMBEDDED_PARAMS_KEYWORD);
  if (text === null || text === "") return null;

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  // 只认普通对象：数组、数字、null 这些都不算参数。
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

  const source = raw as Record<string, unknown>;
  const out: EmbeddedImageParams = {};
  for (const key of STRING_FIELDS) {
    const value = source[key];
    if (typeof value === "string") out[key] = value;
  }
  for (const key of NUMBER_FIELDS) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
  }
  // 不认识的字段不往外带。
  return out;
}

/** base64（可带 data: 前缀）版本。 */
export function readEmbeddedImageParamsFromBase64(b64: string): EmbeddedImageParams | null {
  const bytes = decodeBase64(b64);
  return bytes ? readEmbeddedImageParams(bytes) : null;
}

function decodeBase64(input: string): Uint8Array | null {
  if (typeof input !== "string") return null;
  if (input.length === 0 || input.length > MAX_BASE64_CHARS) return null;
  // data:image/png;base64,xxx 这种前缀去掉。
  const body = input.replace(/^data:[^,]*,/i, "");
  if (body.length === 0) return null;
  // 没有 atob 的环境读不出来，当作读不到。
  if (typeof atob !== "function") return null;
  try {
    const text = atob(body);
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
    return out;
  } catch {
    return null;
  }
}
