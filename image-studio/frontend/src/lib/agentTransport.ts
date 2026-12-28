import { mergeHeaders } from "./customHeaders.ts";
import {
  nativeHttpRequestText,
  type NativeHTTPProxyConfig,
} from "../platform/runtime/remote-kernel/nativeHttp.ts";
import {
  extractResponseText,
  shouldUseAndroidNativeHTTP,
  sleepWithSignal,
  validateRemoteBaseURL,
} from "../platform/runtime/remote-kernel/common.ts";

type Request = NativeHTTPProxyConfig & {
  baseURL: string;
  apiKey: string;
  model: string;
  instructions: string;
  input: string;
  schema: object;
  images?: string[];
};
export type AgentStatus = { phase: "thinking" | "reconnecting"; attempt: number; max: number; reason: string };
type Options = { signal: AbortSignal; onStatus?: (status: AgentStatus) => void };

export class AgentError extends Error {
  retryable: boolean;
  delay: number;
  status?: number;
  constructor(message: string, retryable = false, status?: number, delay = 0) {
    super(message);
    this.name = "AgentError";
    this.retryable = retryable;
    this.status = status;
    this.delay = delay;
  }
}

function upstreamError(status: number, raw: string, after?: string | null) {
  if (/model[_ -]?not[_ -]?found|model.*does not exist|模型不存在/i.test(raw))
    return new AgentError("找不到这个文字模型", false, status);
  const delay = after ? (/^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now()) : 0;
  const retry = [408, 409, 429].includes(status) || status >= 500;
  return new AgentError(
    status === 401 ? "请检查助手服务的 API Key" : "助手服务请求失败（" + status + "）",
    retry,
    status,
    delay || 0,
  );
}

async function once(url: string, request: Request, body: string, parent: AbortSignal) {
  const controller = new AbortController();
  const { signal } = controller;
  const stop = () => controller.abort();
  parent.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, 20000);
  const headers = {
    Authorization: "Bearer " + request.apiKey,
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  let completed = false,
    output = "";
  let failure: AgentError | undefined;
  function consume(payload: unknown) {
    clearTimeout(timer);
    if (completed || failure) return;
    const part = payload as { event?: object; line?: string };
    const line = typeof payload === "string" ? payload : part?.line;
    const raw = line?.replace(/^data:\s*/, "").trim();
    if (!part?.event && !raw?.startsWith("{")) return;
    try {
      const event = part.event ?? JSON.parse(raw!);
      if (event.type === "response.output_text.delta") output += event.delta;
      if (event.type === "response.completed") {
        completed = true;
        output = extractResponseText(JSON.stringify(event.response ?? {})) || output;
      }
      if (["error", "response.failed", "response.incomplete"].includes(event.type)) {
        const error = event.response?.error ?? event.error ?? event;
        const code = String(error.code ?? error.type);
        const status =
          Number(error.status ?? event.status) ||
          (/invalid|auth|permission/.test(code) ? 400 : /rate_limit/.test(code) ? 429 : 500);
        failure = upstreamError(status, JSON.stringify(error));
      }
    } catch {
      failure = new AgentError("助手返回的内容格式不对", true);
    }
  }
  try {
    parent.throwIfAborted();
    if (shouldUseAndroidNativeHTTP()) {
      const reply = await nativeHttpRequestText(url, "POST", headers, body, signal, consume, request);
      if (reply.status >= 400) throw upstreamError(reply.status, reply.body);
      if (!completed && !failure) reply.body.split("\n").forEach(consume);
    } else {
      let merged: Record<string, string>;
      try {
        merged = mergeHeaders(headers, request.customHeaders, true);
      } catch (error) {
        throw new AgentError((error as Error).message);
      }
      const reply = await fetch(url, {
        method: "POST",
        headers: merged,
        redirect: request.customHeaders?.length ? "error" : "follow",
        body,
        signal,
      });
      if (!reply.ok)
        throw upstreamError(reply.status, await reply.text().catch(() => ""), reply.headers.get("Retry-After"));
      const reader = reply.body?.getReader();
      if (reader) {
        const decoder = new TextDecoder();
        let pending = "";
        try {
          while (!completed && !failure) {
            const { done, value } = await reader.read();
            if (done) {
              consume(pending + decoder.decode());
              break;
            }
            clearTimeout(timer);
            const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
            pending = lines.pop()!;
            lines.forEach(consume);
          }
        } finally {
          void reader.cancel().catch(() => {});
        }
      }
    }
    if (failure) throw failure;
    if (!completed) throw new AgentError("连接中断了", true);
    try {
      const result = JSON.parse(output);
      if (result && typeof result === "object" && !Array.isArray(result)) return result as Record<string, unknown>;
    } catch {
      /* Reconnect for malformed structured output. */
    }
    throw new AgentError("助手返回的内容格式不对", true);
  } catch (error) {
    parent.throwIfAborted();
    if (error instanceof AgentError) throw error;
    throw new AgentError(signal.aborted ? "等待助手响应超时" : "连不上助手服务", true);
  } finally {
    clearTimeout(timer);
    parent.removeEventListener("abort", stop);
  }
}

export async function requestAgentJSON(request: Request, { signal, onStatus }: Options) {
  let url: string;
  try {
    url = validateRemoteBaseURL(request.baseURL, !!request.allowInsecureConnection) + "/v1/responses";
  } catch {
    throw new AgentError("请检查助手服务的 BASE_URL");
  }
  const body = JSON.stringify({
    model: request.model,
    instructions: request.instructions,
    stream: true,
    store: false,
    reasoning: { effort: "low" },
    input: [
      {
        role: "user",
        content: [
          { type: "input_text", text: request.input },
          ...(request.images ?? []).map((image_url) => ({ type: "input_image", image_url })),
        ],
      },
    ],
    text: { format: { type: "json_schema", name: "drawing_intent", strict: true, schema: request.schema } },
  });
  const max = 5;
  onStatus?.({ phase: "thinking", attempt: 0, max, reason: "" });
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await once(url, request, body, signal);
    } catch (error) {
      if (!(error instanceof AgentError) || !error.retryable || attempt > max) throw error;
      onStatus?.({ phase: "reconnecting", attempt, max, reason: error.message });
      await sleepWithSignal(signal, Math.max(error.delay, 1000 * 2 ** (attempt - 1) * (1 + Math.random() * 0.2)));
    }
  }
}
