export const PROMPT_ACCEPT = "text/plain,text/markdown,.txt,.md,.markdown,.text";
export const PROMPT_LIMIT = 500;
const MAX_BYTES = 200 * 1024;

export function isPromptFile(file: File) {
  return /\.(txt|text|md|markdown)$/i.test(file.name) || /^text\/(plain|markdown)$/i.test(file.type);
}

export async function readPromptFile(file: File): Promise<string> {
  if (!isPromptFile(file)) throw new Error("请选择 txt 或 md 文件");
  if (file.size > MAX_BYTES) throw new Error("文件太大（超过 200 KB），请拆小一些再导入");
  const bytes = await file.arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      text = new TextDecoder("gb18030", { fatal: true }).decode(bytes);
    } catch {
      throw new Error("无法识别文件编码，请保存为 UTF-8 或 GB18030 后重试");
    }
  }
  if (/\.(md|markdown)$/i.test(file.name) || file.type === "text/markdown") text = cleanMarkdown(text);
  if (!text.trim()) throw new Error("文件里没有提示词");
  return text;
}

function cleanMarkdown(text: string) {
  return text.replace(/^---[ \t]*\r?\n(?:[\s\S]*?\n)??---[ \t]*(?:\r?\n|$)/, "")
    .replace(/<!--[\s\S]*?-->/g, "");
}

export function parsePromptList(text: string) {
  const lines = cleanMarkdown(text).split(/\r\n?|\n/)
    .map(line => line.trim().replace(/^(?:>\s+)?(?:[-*]|\d+\.)\s+/, "").replace(/^>\s+/, "").trim())
    .filter(line => line && !line.startsWith("#") && !line.startsWith("//"));
  return { lines: lines.slice(0, PROMPT_LIMIT), total: lines.length };
}
