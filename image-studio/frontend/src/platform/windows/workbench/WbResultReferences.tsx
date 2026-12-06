import { useEffect, useMemo, useState } from "react";
import { Download, FolderOpen, ImageOff, ImagePlus } from "lucide-react";
import { historyReferencePaths, referenceFileName, referenceLabel } from "../../../lib/historyReferences";
import { revealInFolderLabel } from "../../../platform";
import { canRevealFile, RegisterImportedImageAsset, RevealFile, SaveImagePathAs } from "../../../platform/runtime/host";
import { useStudioFields } from "../../../state/useStudioFields";
import type { HistoryItem } from "../../../types/domain";
import { wbConfirm } from "./WbConfirm";

// ok：能预览也能另存；outside：文件在应用目录外（批量处理的原图、旧版本选的图），
// 后端不让读，只能打开所在文件夹；missing：文件已经不在了。
type ReferenceState =
  | { status: "loading" }
  | { status: "ok"; url: string }
  | { status: "outside" }
  | { status: "missing" };

const LOADING: ReferenceState = { status: "loading" };

// 托管目录检查拒绝时后端报「拒绝访问应用托管目录之外的文件」；文件不存在时先在
// stat 那一步失败，报的是系统错误。
function classifyError(error: unknown): ReferenceState {
  const message = String((error as { message?: unknown } | null)?.message ?? error ?? "");
  return /拒绝访问/.test(message) ? { status: "outside" } : { status: "missing" };
}

function useReferencePreviews(paths: string[]): Record<string, ReferenceState> {
  const key = paths.join("\n");
  const [states, setStates] = useState<Record<string, ReferenceState>>({});
  useEffect(() => {
    const list = key ? key.split("\n") : [];
    let alive = true;
    setStates({});
    for (const path of list) {
      RegisterImportedImageAsset(path).then(
        (ref) => {
          if (alive) setStates((prev) => ({ ...prev, [path]: { status: "ok", url: ref?.previewUrl || ref?.fullUrl || "" } }));
        },
        (error) => {
          if (alive) setStates((prev) => ({ ...prev, [path]: classifyError(error) }));
        },
      );
    }
    return () => {
      alive = false;
    };
  }, [key]);
  return states;
}

function placeholderText(state: ReferenceState, name: string): string {
  if (state.status === "missing") return "文件不在了";
  if (state.status === "outside") return "不能预览";
  if (state.status === "loading") return "";
  return name.split(".").pop()?.toUpperCase() ?? "";
}

// 生成详情里的「参考图」：图生图记录发出去的源图和参考图，按请求顺序一格一张，
// 每张能另存、能打开所在文件夹，整组能放回输入框。文生图记录不显示。
export function WbResultReferences({ item, onUsed }: { item: HistoryItem; onUsed: () => void }) {
  const { sources, useHistoryReferences, pushToast } = useStudioFields(["sources", "useHistoryReferences", "pushToast"]);
  const paths = useMemo(() => historyReferencePaths(item), [item]);
  const previews = useReferencePreviews(paths);
  const [busy, setBusy] = useState(false);
  if (paths.length === 0) return null;

  const states = paths.map((path) => previews[path] ?? LOADING);
  const loading = states.some((state) => state.status === "loading");
  const usable = states.filter((state) => state.status === "ok").length;
  const outside = states.filter((state) => state.status === "outside").length;
  const missing = states.filter((state) => state.status === "missing").length;
  const revealable = canRevealFile();

  async function putBack() {
    const current = sources.map((source) => source.path);
    const same = current.length === paths.length && current.every((path, index) => path === paths[index]);
    if (current.length > 0 && !same) {
      const ok = await wbConfirm({
        title: "换掉输入框里的图？",
        message: `输入框里现在有 ${current.length} 张图，会换成这条记录用过的 ${usable} 张，顺序和当时一样。`,
        confirmLabel: "换掉",
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      if (await useHistoryReferences(item)) onUsed();
    } finally {
      setBusy(false);
    }
  }

  function saveAs(path: string) {
    SaveImagePathAs(path, referenceFileName(path)).then(
      (saved) => {
        if (saved) pushToast(`已保存:${saved.split(/[\\/]/).pop()}`, "success");
      },
      (error) => {
        pushToast(`保存失败:${error?.message ?? error}`, "error");
      },
    );
  }

  function reveal(path: string) {
    RevealFile(path).catch((error) => {
      pushToast(error?.message ?? "无法打开所在文件夹", "warn");
    });
  }

  return (
    <section className="wb-rd-sec">
      <h3 className="wb-rd-h">
        参考图
        <span className="wb-rd-count wb-num">{paths.length}</span>
      </h3>
      <ul className="wb-rd-refs">
        {paths.map((path, index) => {
          const state = states[index];
          const label = referenceLabel(index);
          const name = referenceFileName(path);
          return (
            <li key={path} className="wb-rd-ref">
              <div className="wb-rd-ref-img" data-tip={`${label}|${name}`}>
                {state.status === "ok" && state.url ? (
                  <img src={state.url} alt={`${label}：${name}`} decoding="async" draggable={false} />
                ) : (
                  <span className="wb-rd-ref-fb">
                    {state.status === "missing" || state.status === "outside" ? <ImageOff className="wb-sm" /> : null}
                    {placeholderText(state, name)}
                  </span>
                )}
                <span className="wb-rd-ref-badge">{label}</span>
              </div>
              <div className="wb-rd-ref-acts">
                <button
                  type="button"
                  className="wb-icon-btn is-sm"
                  aria-label={`另存${label}`}
                  data-tip={state.status === "outside" ? "另存为|这张在应用目录外，可以打开所在文件夹找到它" : "另存为"}
                  disabled={state.status !== "ok"}
                  onClick={() => saveAs(path)}
                >
                  <Download className="wb-sm" />
                </button>
                {revealable ? (
                  <button
                    type="button"
                    className="wb-icon-btn is-sm"
                    aria-label={`打开${label}所在的文件夹`}
                    data-tip={revealInFolderLabel}
                    disabled={state.status === "missing" || state.status === "loading"}
                    onClick={() => reveal(path)}
                  >
                    <FolderOpen className="wb-sm" />
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {outside > 0 ? (
        <p className="wb-hint">{outside} 张在应用目录外（批量处理的原图或旧版本选的图），不能预览和另存{revealable ? "，可以打开所在文件夹" : ""}。</p>
      ) : null}
      {missing > 0 ? <p className="wb-hint">{missing} 张的文件已经被移走或删掉了。</p> : null}
      <div className="wb-rd-acts">
        <button
          type="button"
          className="wb-btn is-sm"
          data-tip="放回输入框|换掉输入框里现在的源图和参考图，顺序和当时一样"
          disabled={loading || usable === 0 || busy}
          onClick={() => void putBack()}
        >
          <ImagePlus className="wb-sm" />
          放回输入框
        </button>
      </div>
    </section>
  );
}
