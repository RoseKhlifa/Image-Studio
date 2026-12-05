import { useState } from "react";
import { describeUpstreamError, upstreamErrorHeadline, type UpstreamErrorInfo } from "../../lib/upstreamErrors";

// Error notices of the older layouts (Android, iOS, browser): a recognized
// upstream error shows its cause and what to do, and the raw text opens below
// it on request. The workbench has its own error bar (WbCanvasNotices).
export function useUpstreamErrorView(message: string) {
  // The error the raw text was opened for; a newer error starts folded.
  const [rawFor, setRawFor] = useState<string | null>(null);
  const showRaw = rawFor === message;
  return {
    info: describeUpstreamError(message),
    showRaw,
    toggleRaw: () => setRawFor(showRaw ? null : message),
  };
}

export function UpstreamErrorSummary({ info }: { info: UpstreamErrorInfo }) {
  return (
    <>
      <span className="font-semibold">{upstreamErrorHeadline(info)}</span>
      <span className="mt-0.5 block">{info.hint}</span>
    </>
  );
}

export function UpstreamRawError({ message }: { message: string }) {
  return (
    <pre className="mt-2 max-h-40 select-text overflow-auto whitespace-pre-wrap break-all rounded-lg bg-black/[0.05] p-2 font-mono text-[11px] leading-relaxed dark:bg-white/[0.06]">
      {message}
    </pre>
  );
}
