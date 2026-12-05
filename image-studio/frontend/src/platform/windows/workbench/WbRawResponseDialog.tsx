import { useEffect, useState } from "react";
import { CircleAlert, Copy, FileJson, LoaderCircle } from "lucide-react";
import { ReadTextFile } from "../../../platform/runtime/host";
import { useStudioStore } from "../../../state/studioStore";
import { WbDialog } from "./WbDialog";
import "./wb-detail-dialogs.css";

// 超过这个长度只显示前面一截，剩下的让用户去看文件，免得几 MB 的响应把
// 弹窗卡住。
const MAX_PREVIEW = 200_000;

// 原始上游响应：报错原文（text）和这次请求落盘的响应文件（path，SSE 流 /
// Images API JSON），有哪个显示哪个。历史菜单的「查看原始响应」只给文件；
// 画布错误条和连接测试的提示会带上报错原文。可能叠在别的弹窗上面，Escape
// 只关最上面那个。
export function WbRawResponseDialog({ path, text, onClose }: {
  path?: string | null;
  text?: string | null;
  onClose: () => void;
}) {
  const pushToast = useStudioStore((state) => state.pushToast);
  const [fileText, setFileText] = useState("");
  const [loading, setLoading] = useState(!!path);
  const [error, setError] = useState<string | null>(null);
  const message = text?.trim() ?? "";

  useEffect(() => {
    if (!path) return;
    let active = true;
    setLoading(true);
    setError(null);
    ReadTextFile(path)
      .then((raw) => {
        if (!active) return;
        setFileText(raw.length > MAX_PREVIEW
          ? `${raw.slice(0, MAX_PREVIEW)}\n\n... [截断,完整 ${(raw.length / 1024).toFixed(1)} KB 在文件里]`
          : raw);
      })
      .catch((readError) => {
        if (!active) return;
        setError(readError?.message ?? String(readError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [path]);

  const copyText = [message, fileText].filter(Boolean).join("\n\n");

  function copyAll() {
    navigator.clipboard.writeText(copyText).then(
      () => pushToast("已复制到剪贴板", "success"),
      (copyError) => pushToast(`复制失败:${copyError?.message ?? copyError}`, "error"),
    );
  }

  return (
    <WbDialog
      open
      onClose={onClose}
      title="原始上游响应"
      subtitle="上游返回的原始内容，用来排查失败原因。"
      icon={<FileJson />}
      width={820}
      height={path ? 600 : 420}
      bodyClassName="wb-raw-body"
      footer={(
        <>
          <button type="button" className="wb-btn-primary is-plain" disabled={!copyText} onClick={copyAll}>
            <Copy className="wb-sm" />
            复制全文
          </button>
          <button type="button" className="wb-btn" data-autofocus="" onClick={onClose}>关闭</button>
        </>
      )}
    >
      {message ? (
        <>
          <p className="wb-raw-label">报错原文</p>
          <pre className={path ? "wb-raw-pre is-message wb-scroll" : "wb-raw-pre wb-scroll"}>{message}</pre>
        </>
      ) : null}
      {path ? (
        <>
          {message ? <p className="wb-raw-label">完整响应</p> : null}
          <p className="wb-raw-path">{path}</p>
          {loading ? (
            <div className="wb-raw-state">
              <LoaderCircle className="wb-sm wb-spin" />
              读取中…
            </div>
          ) : null}
          {!loading && error ? (
            <div className="wb-raw-err" role="alert">
              <CircleAlert />
              <span>{error}</span>
            </div>
          ) : null}
          {!loading && !error ? (
            fileText
              ? <pre className="wb-raw-pre wb-scroll">{fileText}</pre>
              : <div className="wb-raw-state">这个文件是空的</div>
          ) : null}
        </>
      ) : null}
    </WbDialog>
  );
}
