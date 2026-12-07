import type React from "react";
import { Copy, Download, FolderOpen, Info, Link, RotateCw, Sparkles, Star } from "lucide-react";
import { useNativeFileDrag } from "../../../components/common/useNativeFileDrag";
import { qualityLabel, sizeLabel } from "../../../components/history/historyLabels";
import {
  buildHistoryItemDragExport,
  shouldUseNativeFileDrag,
  writeHistoryItemFileDragData,
} from "../../../lib/dragExport";
import { historyPreviewSrc, isGIFImage, useBlobURL } from "../../../lib/images";
import { saveHistoryItemAs } from "../../../lib/saveResultImage";
import { openOutputLocationForPlatform } from "../../../platform/android/bridge";
import { revealInFolderLabel } from "../../../platform";
import { usePlatform } from "../../../platform/context";
import { canRevealFile, OpenOutputDir, RevealFile } from "../../../platform/runtime/host";
import { useStudioFields } from "../../../state/useStudioFields";
import type { HistoryItem } from "../../../types/domain";
import { submitShortcutLabel } from "../../index";
import { WbDialog } from "./WbDialog";
import { WbEditChain } from "./WbEditChain";
import { WbResultReferences } from "./WbResultReferences";
import { cx } from "./wbPrimitives";
import "./wb-detail-dialogs.css";
import "./wb-history-star.css";

type ParameterRow = { label: string; value: string; mono?: boolean };

// 生成详情：左边预览图（按住可以把原图拖到文件夹），右边参考图（图生图才有）、
// 参数、提示词和文件路径。由 WbDialogGates 在 store 的 resultDetail 不为空时挂载，
// 历史菜单里的「详情」和画布的「详情」都走这里。
export function WbResultDetailDialog() {
  const { resultDetail, closeResultDetail, setField, pushToast, toggleHistoryStar } = useStudioFields([
    "resultDetail", "closeResultDetail", "setField", "pushToast", "toggleHistoryStar",
  ]);
  const { targetPlatform } = usePlatform();
  const nativeDrag = useNativeFileDrag(resultDetail?.savedPath, { item: resultDetail });
  // GIF 用整张原图才能动，静态图优先用小一些的预览。
  const previewURL = useBlobURL(
    isGIFImage(resultDetail) ? resultDetail?.imageBlob : resultDetail?.previewBlob ?? resultDetail?.imageBlob ?? null,
    resultDetail?.imageB64 ?? null,
  );

  if (!resultDetail) return null;
  const detail = resultDetail;
  const dragSpec = buildHistoryItemDragExport(detail);
  const imageSrc = historyPreviewSrc(detail, previewURL, true);
  const created = new Date(detail.createdAt).toLocaleString();
  const prompt = detail.prompt;
  const revisedPrompt = detail.revisedPrompt;
  const negativePrompt = detail.negativePrompt;
  const savedPath = detail.savedPath;
  const rows = parameterRows(detail);

  function handleDragStart(event: React.DragEvent<HTMLDivElement>) {
    if (!dragSpec) {
      event.preventDefault();
      return;
    }
    event.stopPropagation();
    // Windows 上走原生拖拽（useNativeFileDrag），HTML5 拖拽要让位。
    if (shouldUseNativeFileDrag(targetPlatform, detail.savedPath)) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = "copy";
    writeHistoryItemFileDragData(event.dataTransfer, detail, dragSpec);
  }

  function copy(text: string, label: string) {
    navigator.clipboard.writeText(text).then(
      () => pushToast(`已复制${label}`, "success"),
      () => pushToast("复制失败", "error"),
    );
  }

  function useAsNextPrompt(text: string) {
    setField("prompt", text);
    pushToast(`已应用为下次提示词,${submitShortcutLabel} 可直接提交`, "success");
    closeResultDetail();
  }

  function saveAs() {
    saveHistoryItemAs(detail).then(
      (path) => {
        if (path) pushToast(`已保存:${path.split(/[\\/]/).pop()}`, "success");
      },
      (error) => {
        pushToast(`保存失败:${error?.message ?? error}`, "error");
      },
    );
  }

  function openOutputFolder() {
    openOutputLocationForPlatform(OpenOutputDir).catch((error) => {
      pushToast(error?.message ?? "无法打开保存位置", "warn");
    });
  }

  function revealInFolder(path: string) {
    RevealFile(path).catch((error) => {
      pushToast(error?.message ?? "无法打开所在文件夹", "warn");
    });
  }

  return (
    <WbDialog
      open
      onClose={closeResultDetail}
      title="生成详情"
      subtitle={created}
      icon={<Info />}
      width={880}
      height={600}
      surface="window"
      bodyClassName="wb-rd-body"
      footerStart={dragSpec ? <span className="wb-hint">拖动预览图可以把原图复制到文件夹</span> : null}
      footer={<button type="button" className="wb-btn" data-autofocus="" onClick={closeResultDetail}>关闭</button>}
    >
      <div className="wb-rd-view">
        <div
          className={cx("wb-rd-stage", !!dragSpec && "is-drag")}
          draggable={!!dragSpec && !nativeDrag.native}
          onMouseDown={nativeDrag.onMouseDown}
          onDragStart={handleDragStart}
        >
          {imageSrc
            ? <img src={imageSrc} alt="生成结果" decoding="async" draggable={false} />
            : <span className="wb-hint">预览图不可用</span>}
        </div>
        <div className="wb-rd-view-acts">
          <button
            type="button"
            className={cx("wb-btn is-sm", detail.starred && "is-on")}
            aria-pressed={detail.starred ? "true" : "false"}
            data-tip={detail.starred ? "取消星标" : "加星标|加过星的记录可以在历史里单独筛出来"}
            onClick={() => void toggleHistoryStar(detail.id)}
          >
            <Star className={cx("wb-sm", detail.starred && "wb-fill")} />
            {detail.starred ? "已加星标" : "加星标"}
          </button>
          <button type="button" className="wb-btn is-sm" data-tip="另存为|保存一份到别的位置" onClick={saveAs}>
            <Download className="wb-sm" />
            另存为
          </button>
          <button type="button" className="wb-btn is-sm" onClick={openOutputFolder}>
            <FolderOpen className="wb-sm" />
            打开文件夹
          </button>
        </div>
      </div>

      <div className="wb-rd-info wb-scroll">
        <WbResultReferences item={detail} onUsed={closeResultDetail} />
        <WbEditChain item={detail} />

        <section className="wb-rd-sec">
          <h3 className="wb-rd-h">参数</h3>
          <div className="wb-rd-kv">
            {rows.map((row) => (
              <div className="wb-rd-row" key={row.label}>
                <span className="wb-rd-k">{row.label}</span>
                <span className={cx("wb-rd-v", row.mono && "wb-num")}>{row.value}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="wb-rd-sec">
          <h3 className="wb-rd-h">原始提示词</h3>
          {prompt ? (
            <>
              <p className="wb-rd-text wb-scroll">{prompt}</p>
              <div className="wb-rd-acts">
                <button type="button" className="wb-btn is-sm" onClick={() => copy(prompt, "原始提示词")}>
                  <Copy className="wb-sm" />
                  复制
                </button>
                <button type="button" className="wb-btn is-sm" onClick={() => useAsNextPrompt(prompt)}>
                  <RotateCw className="wb-sm" />
                  用作下次提示词
                </button>
              </div>
            </>
          ) : (
            <p className="wb-rd-text is-empty">没有提示词</p>
          )}
        </section>

        {revisedPrompt ? (
          <section className="wb-rd-sec">
            <h3 className="wb-rd-h">
              <Sparkles className="wb-xs" />
              优化后提示词
            </h3>
            <p className="wb-hint">Responses API 模式下请求模型可能会重写你的提示词。</p>
            <p className="wb-rd-text is-accent wb-scroll">{revisedPrompt}</p>
            <div className="wb-rd-acts">
              <button type="button" className="wb-btn is-sm" onClick={() => copy(revisedPrompt, "优化后提示词")}>
                <Copy className="wb-sm" />
                复制
              </button>
              <button type="button" className="wb-btn-primary is-plain" onClick={() => useAsNextPrompt(revisedPrompt)}>
                <RotateCw className="wb-sm" />
                用作下次提示词
              </button>
            </div>
          </section>
        ) : null}

        {negativePrompt ? (
          <section className="wb-rd-sec">
            <h3 className="wb-rd-h">负向提示词</h3>
            <p className="wb-rd-text is-muted wb-scroll">{negativePrompt}</p>
            <div className="wb-rd-acts">
              <button type="button" className="wb-btn is-sm" onClick={() => copy(negativePrompt, "负向提示词")}>
                <Copy className="wb-sm" />
                复制
              </button>
            </div>
          </section>
        ) : null}

        <section className="wb-rd-sec">
          <h3 className="wb-rd-h">文件</h3>
          {savedPath ? (
            <>
              <p className="wb-rd-text is-path wb-scroll">{savedPath}</p>
              <div className="wb-rd-acts">
                <button type="button" className="wb-btn is-sm" onClick={() => copy(savedPath, "文件路径")}>
                  <Link className="wb-sm" />
                  复制路径
                </button>
                {canRevealFile() ? (
                  <button type="button" className="wb-btn is-sm" onClick={() => revealInFolder(savedPath)}>
                    <FolderOpen className="wb-sm" />
                    {revealInFolderLabel}
                  </button>
                ) : null}
              </div>
            </>
          ) : (
            <p className="wb-rd-text is-empty">这张图没有保存成文件，或者文件已经被移走</p>
          )}
        </section>
      </div>
    </WbDialog>
  );
}

// 和旧抽屉一样的参数清单：没填过的参数不占一行。
function parameterRows(detail: HistoryItem): ParameterRow[] {
  const rows: ParameterRow[] = [
    { label: "模式", value: detail.mode === "edit" ? "图生图" : "文生图" },
    { label: "尺寸", value: sizeLabel(detail.size) },
    { label: "质量", value: qualityLabel(detail.quality) },
  ];
  if (detail.background) rows.push({ label: "背景", value: detail.background, mono: true });
  if (typeof detail.outputCompression === "number" && detail.outputFormat && detail.outputFormat !== "png") {
    rows.push({ label: "压缩", value: String(detail.outputCompression), mono: true });
  }
  if (detail.inputFidelity && detail.inputFidelity !== "auto") {
    rows.push({ label: "输入保真", value: detail.inputFidelity, mono: true });
  }
  if (detail.imageStyle && detail.imageStyle !== "default") {
    rows.push({ label: "图像风格", value: detail.imageStyle, mono: true });
  }
  if (detail.moderation) rows.push({ label: "审核", value: detail.moderation, mono: true });
  if (detail.seed) rows.push({ label: "种子", value: String(detail.seed), mono: true });
  if (detail.styleTag) rows.push({ label: "提示风格", value: `#${detail.styleTag}` });
  if (detail.upstreamName) {
    rows.push({ label: "渠道", value: [detail.upstreamName, detail.upstreamModel].filter(Boolean).join(" · ") });
  }
  if (typeof detail.elapsedSec === "number") {
    rows.push({ label: "耗时", value: `${detail.elapsedSec.toFixed(1)}s`, mono: true });
  }
  return rows;
}
