// 给测试拼一张「带着生成参数」的 PNG。
//
// 只拼到解析器够用：文件头 + IHDR + （可选的）参数块 + IEND。参数块按后端写的样子来——
// 紧跟 IHDR 的、没压缩的 iTXt，关键字 image-studio，文本是一段紧凑 JSON。
// CRC-32 这里按位现算，不抄实现里的查表法，两边能互相对。

import { EMBEDDED_PARAMS_KEYWORD, type EmbeddedImageParams } from "../../src/lib/pngParams.ts";

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function crc32(bytes: number[]): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let k = 0; k < 8; k += 1) crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function be32(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

function latin1(text: string): number[] {
  return Array.from(text, (ch) => ch.charCodeAt(0) & 0xff);
}

function utf8(text: string): number[] {
  return Array.from(new TextEncoder().encode(text));
}

/** 一个块：长度 + 类型 + 数据 + CRC（CRC 算的是类型加数据）。 */
function chunk(type: string, data: number[]): number[] {
  const body = [...latin1(type), ...data];
  return [...be32(data.length), ...body, ...be32(crc32(body))];
}

// 13 字节的 IHDR：1x1、8 位、真彩色。
const IHDR = chunk("IHDR", [...be32(1), ...be32(1), 8, 2, 0, 0, 0]);

/** 没压缩的 iTXt：关键字 0x00 压缩标志 压缩方法 语言 0x00 翻译后的关键字 0x00 文本。 */
function iTXt(keyword: string, text: string): number[] {
  return chunk("iTXt", [...latin1(keyword), 0, 0, 0, 0, 0, ...utf8(text)]);
}

/**
 * 拼一张 PNG。params 给 null 就是一张干净的图（不带参数块）。
 */
export function buildEmbeddedPNG(params: EmbeddedImageParams | null): Uint8Array {
  const middle = params === null ? [] : iTXt(EMBEDDED_PARAMS_KEYWORD, JSON.stringify(params));
  return new Uint8Array([...SIGNATURE, ...IHDR, ...middle, ...chunk("IEND", [])]);
}
