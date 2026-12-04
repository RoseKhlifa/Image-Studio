import { useState } from "react";
import { CircleAlert, Copy, FileJson, RotateCw, TriangleAlert, X } from "lucide-react";
import { RawResponseModal } from "../../../components/history/RawResponseModal";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";

// Bars between the options row and the canvas: missing upstream config first,
// then the last request's error (same actions as the old ErrorNotice).
export function WbCanvasNotices() {
  const { apiKey, baseURL, errorMessage, errorCanRetry, errorRawPath, lastPayload, isRunning, retryLast, clearError, openUpstreamConfig } = useStudioFields([
    "apiKey", "baseURL", "errorMessage", "errorCanRetry", "errorRawPath", "lastPayload",
    "isRunning", "retryLast", "clearError", "openUpstreamConfig",
  ]);
  const [rawOpen, setRawOpen] = useState(false);
  const needsUpstream = !apiKey.trim() || !baseURL.trim();
  const canRetry = errorCanRetry && !!lastPayload && !isRunning;

  function copyMessage() {
    const pushToast = useStudioStore.getState().pushToast;
    navigator.clipboard.writeText(errorMessage ?? "").then(
      () => pushToast("已复制错误信息", "success"),
      () => pushToast("复制失败", "error"),
    );
  }

  return (
    <>
      {needsUpstream ? (
        <div className="wb-infobar" role="status">
          <TriangleAlert />
          <div className="wb-grow">
            <b>还没有可用的上游接口</b>
            填好 BASE_URL 和 API Key 才能生成。
          </div>
          <button type="button" className="wb-btn is-sm" onClick={() => openUpstreamConfig("app")}>配置上游</button>
        </div>
      ) : null}

      {errorMessage ? (
        <div className="wb-infobar is-error" role="alert">
          <CircleAlert />
          <div className="wb-grow wb-scroll wb-infobar-msg">{errorMessage}</div>
          {canRetry ? (
            <button type="button" className="wb-btn is-sm" data-tip="重试|用同一套参数再发一次" onClick={() => void retryLast()}>
              <RotateCw className="wb-sm" />
              重试
            </button>
          ) : null}
          {errorRawPath ? (
            <button type="button" className="wb-btn is-sm" onClick={() => setRawOpen(true)}>
              <FileJson className="wb-sm" />
              查看原始响应
            </button>
          ) : null}
          <button type="button" className="wb-btn is-sm" onClick={copyMessage}>
            <Copy className="wb-sm" />
            复制
          </button>
          <button type="button" className="wb-icon-btn is-sm" aria-label="关闭提示" onClick={clearError}>
            <X className="wb-sm" />
          </button>
        </div>
      ) : null}

      {rawOpen && errorRawPath ? <RawResponseModal path={errorRawPath} onClose={() => setRawOpen(false)} /> : null}
    </>
  );
}
