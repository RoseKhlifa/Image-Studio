export type CustomHeader = { name: string; value: string };

const blocked = /^(host|content-length|content-type|transfer-encoding|connection|upgrade|accept-encoding)$|^sec-websocket-/i;

export function normalizeHeaders(input: unknown = []): CustomHeader[] {
  if (!Array.isArray(input) || input.length > 20) throw new Error("请提供最多 20 个自定义请求头");
  const seen = new Set<string>();
  return input.map(row => {
    const name = typeof row?.name === "string" ? row.name.trim() : "";
    if (!/^[!#$%&'*+.^_~|a-zA-Z0-9\x60-]{1,128}$/.test(name)) {
      throw new Error("请求头名称不能为空，只能用合法的 HTTP 标记字符，最多 128 字符");
    }
    if (blocked.test(name)) throw new Error("不允许设置请求头 " + name);
    const key = name.toLowerCase();
    if (seen.has(key)) throw new Error("请求头名称重复：" + name);
    seen.add(key);
    if (typeof row.value !== "string" || /[\x00-\x08\x0a-\x1f\x7f]/.test(row.value) || [...row.value.trim()].length > 4096) {
      throw new Error("请求头值不能包含换行或控制字符，最多 4096 字符");
    }
    return { name, value: row.value.trim() };
  });
}

export function headerError(rows?: CustomHeader[]) {
  try { normalizeHeaders(rows); return ""; }
  catch (error) { return (error as Error).message; }
}

export function mergeHeaders(defaults: Record<string, string>, rows?: CustomHeader[], browser = false) {
  const result = { ...defaults };
  for (const { name, value } of normalizeHeaders(rows)) {
    if (browser && /^(cookie2?|origin|referer|user-agent|date|dnt|expect|keep-alive|te|trailer|via|access-control-request-.*|proxy-.*|sec-.*)$/i.test(name)) {
      throw new Error("浏览器不支持设置请求头 " + name + "，请使用本地内核");
    }
    for (const key of Object.keys(result)) if (key.toLowerCase() === name.toLowerCase()) delete result[key];
    Object.defineProperty(result, name, { value, enumerable: true, configurable: true });
  }
  return result;
}

export function maskHeaders(text: string, rows?: CustomHeader[]) {
  for (const { value } of rows ?? []) if (value.trim()) text = text.replaceAll(value.trim(), "***");
  return text;
}

export function headerStore(host: {
  GetStoredAPIKey(user: string): Promise<string>;
  SetStoredAPIKey(user: string, value: string): Promise<void>;
  DeleteStoredAPIKey(user: string): Promise<void>;
}) {
  const slot = (id: string) => "headers:profile:" + id;
  return {
    async load(id: string) {
      const raw = await host.GetStoredAPIKey(slot(id));
      if (!raw) throw new Error("无法读取渠道请求头，请重新配置");
      const rows = normalizeHeaders(JSON.parse(raw));
      if (!rows.length) throw new Error("渠道请求头为空");
      return rows;
    },
    async save(id: string, input: CustomHeader[]) {
      const rows = normalizeHeaders(input);
      if (rows.length) await host.SetStoredAPIKey(slot(id), JSON.stringify(rows));
      else await host.DeleteStoredAPIKey(slot(id));
      return rows;
    },
    remove: (id: string) => host.DeleteStoredAPIKey(slot(id)),
  };
}
