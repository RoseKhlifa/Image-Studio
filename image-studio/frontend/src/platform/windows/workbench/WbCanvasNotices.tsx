import { useState } from "react";
import { CircleAlert, Copy, FileJson, Globe, RotateCw, Settings2, TriangleAlert, X } from "lucide-react";
import { describeUpstreamError, upstreamErrorHeadline } from "../../../lib/upstreamErrors";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { WbRawResponseDialog } from "./WbRawResponseDialog";
import { WbRetryProfiles } from "./WbRetryProfiles";
import { openWbSettingsPage } from "./wbSettingsPages";
import { setBatchActive } from "./workbenchBatch";

// Bars between the options row and the canvas: missing upstream config first,
// then the last request's error (same actions as the old ErrorNotice). A
// recognized upstream error shows its cause and what to do; the raw text and
// the raw response stay one click away.
export function WbCanvasNotices() {
  const { apiKey, baseURL, errorMessage, errorCanRetry, errorRawPath, lastPayload, isRunning, retryLast, clearError, openUpstreamConfig,
    batchRetry, activeWorkspaceId, retryBatchSaves } = useStudioFields([
    "apiKey", "baseURL", "errorMessage", "errorCanRetry", "errorRawPath", "lastPayload",
    "isRunning", "retryLast", "clearError", "openUpstreamConfig",
    "batchRetry", "activeWorkspaceId", "retryBatchSaves",
  ]);
  const pendingBatch = isRunning ? undefined : batchRetry[activeWorkspaceId];
  // 同一张源图可能先提交失败、又被记一次，按路径去重。
  const regenerate = pendingBatch
    ? Array.from(new Map(pendingBatch.regenerate.map((source) => [source.path, source])).values())
    : [];
  const resave = pendingBatch?.resave ?? [];
  // The error the raw dialog was opened for; a newer error does not reopen it.
  const [rawFor, setRawFor] = useState<string | null>(null);
  const needsUpstream = !apiKey.trim() || !baseURL.trim();
  const canRetry = errorCanRetry && !!lastPayload && !isRunning;
  const info = describeUpstreamError(errorMessage);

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

      {regenerate.length || resave.length ? (
        <div className="wb-infobar" role="status">
          <TriangleAlert />
          <div className="wb-grow">
            <b>这批有图没处理完</b>
            {[
              regenerate.length ? `${regenerate.length} 张没画出来` : "",
              resave.length ? `${resave.length} 张画好了但没存进文件夹` : "",
            ].filter(Boolean).join("，")}。
          </div>
          <div className="wb-infobar-acts">
            {resave.length ? (
              <button type="button" className="wb-btn is-sm" data-tip="再存一次|不再请求上游，不花钱" onClick={() => void retryBatchSaves()}>
                <RotateCw className="wb-sm" />
                再存一次
              </button>
            ) : null}
            {regenerate.length ? (
              <button
                type="button"
                className="wb-btn is-sm"
                data-tip="重画失败的图|只重画这几张源图，按张计费"
                onClick={() => {
                  setBatchActive(true);
                  clearError();
                  void useStudioStore.getState().submit({ batchSources: regenerate });
                }}
              >
                <RotateCw className="wb-sm" />
                重画失败的 {regenerate.length} 张
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {errorMessage ? (
        <div className="wb-infobar is-error" role="alert">
          <CircleAlert />
          {info ? (
            <div className="wb-grow wb-scroll wb-infobar-msg">
              <b>{upstreamErrorHeadline(info)}</b>
              {info.hint}
            </div>
          ) : (
            <div className="wb-grow wb-scroll wb-infobar-msg">{errorMessage}</div>
          )}
          {/* 按钮连同关闭一起成组：画布窄时整组换到第二行靠右，说明文字不会被挤成一条缝。 */}
          <div className="wb-infobar-acts">
            {canRetry ? (
              <button type="button" className="wb-btn is-sm" data-tip="重试|用同一套参数再发一次" onClick={() => void retryLast()}>
                <RotateCw className="wb-sm" />
                重试
              </button>
            ) : null}
            {canRetry ? <WbRetryProfiles /> : null}
            {info?.fix === "upstream" && !needsUpstream ? (
              <button type="button" className="wb-btn is-sm" onClick={() => openUpstreamConfig("app")}>
                <Settings2 className="wb-sm" />
                上游设置
              </button>
            ) : null}
            {info?.fix === "network" ? (
              <button type="button" className="wb-btn is-sm" data-tip="运行与网络|代理和连接设置" onClick={() => openWbSettingsPage("runtime")}>
                <Globe className="wb-sm" />
                网络设置
              </button>
            ) : null}
            {info || errorRawPath ? (
              <button type="button" className="wb-btn is-sm" onClick={() => setRawFor(errorMessage)}>
                <FileJson className="wb-sm" />
                查看原始响应
              </button>
            ) : null}
            {/* A recognized error is copied from the raw response dialog. */}
            {info ? null : (
              <button type="button" className="wb-btn is-sm" onClick={copyMessage}>
                <Copy className="wb-sm" />
                复制
              </button>
            )}
            <button type="button" className="wb-icon-btn is-sm" aria-label="关闭提示" onClick={clearError}>
              <X className="wb-sm" />
            </button>
          </div>
        </div>
      ) : null}

      {errorMessage && rawFor === errorMessage ? (
        <WbRawResponseDialog text={errorMessage} path={errorRawPath} onClose={() => setRawFor(null)} />
      ) : null}
    </>
  );
}
