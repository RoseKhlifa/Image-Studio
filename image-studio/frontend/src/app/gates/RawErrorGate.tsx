import { Copy } from "lucide-react";
import { Modal } from "../../components/common/Modal";
import { usePlatform } from "../../platform/context";
import { useStudioStore } from "../../state/studioStore";

// The raw text behind a friendly error toast (the connection test's
// 「原始报错」) in the older layouts; the workbench has its own dialog.
export function RawErrorGate() {
  const view = useStudioStore((s) => s.rawErrorView);
  const close = useStudioStore((s) => s.closeRawError);
  const pushToast = useStudioStore((s) => s.pushToast);
  const { usesFluentUI } = usePlatform();
  if (!view) return null;

  function copy() {
    navigator.clipboard.writeText(view?.text ?? "").then(
      () => pushToast("已复制到剪贴板", "success"),
      () => pushToast("复制失败", "error"),
    );
  }

  return (
    <Modal open onClose={close} title="原始报错" width={560}>
      <pre className="max-h-[50vh] select-text overflow-auto whitespace-pre-wrap break-all rounded-xl bg-black/[0.04] p-3 font-mono text-[11.5px] leading-relaxed text-zinc-700 dark:bg-white/[0.06] dark:text-zinc-200">
        {view.text}
      </pre>
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          onClick={copy}
          className={`platform-action-btn inline-flex items-center gap-1.5 border border-black/[0.08] px-4 py-2 text-sm text-zinc-700 transition-colors hover:bg-black/[0.04] dark:border-white/[0.08] dark:text-zinc-300 dark:hover:bg-white/[0.06] ${usesFluentUI ? "rounded-[8px]" : "rounded-full"}`}
        >
          <Copy className="h-3.5 w-3.5" /> 复制
        </button>
      </div>
    </Modal>
  );
}
