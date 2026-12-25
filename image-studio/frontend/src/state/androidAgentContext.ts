import { deriveAspectPreset, deriveResolutionPreset } from "../components/panel/sizeCapabilities.ts";
import type { Turn } from "../platform/android/ui/contracts";
import type { SourceImage, HistoryItem } from "../types/domain";

type ContextOptions = {
  now: number;
  selected?: string;
  attachments: SourceImage[];
  includeImages?: boolean;
};

export function buildAgentContext(
  turns: Turn[],
  { now, selected, attachments, includeImages = true }: ContextOptions,
) {
  const recent = turns.slice(-8);
  const latest = recent.flatMap((t) => t.results).at(-1);
  const images: (SourceImage | HistoryItem)[] = [];
  if (includeImages) {
    if (latest) images.push(latest);
    images.push(
      ...attachments.filter((a) => !latest || a.originHistoryId !== latest.id).slice(0, 3 - images.length),
    );
  }
  const refs = attachments.map((a) => a.originHistoryId || "外部参考图");
  const tail = [
    "当前时间 " + new Date(now).toISOString(),
    selected && "最近喜欢 " + selected,
    refs.length && "当前参考图（第一张为接着改的主图）" + refs.join("、").slice(0, 500),
    images.length &&
      "随附缩略图依次为 " + images.map((a) => ("id" in a ? a.id : a.originHistoryId || "外部参考图")).join("、"),
  ]
    .filter(Boolean)
    .join("\n");
  const rows = recent.map((turn, i) => {
    const n = turns.length - recent.length + i + 1;
    const first = turn.results[0];
    const size = first?.size || "auto";
    return [
      "第 " + n + " 轮 · " + turn.status,
      turn.results
        .map(
          (r, j) =>
            "第 " + n + " 轮 · 图 " + (j + 1) + "=" + r.id + (r.id === selected || r.starred ? "（喜欢）" : ""),
        )
        .join("、"),
      first?.parentItemId && "接着改 " + first.parentItemId,
      first &&
        [
          deriveAspectPreset(size),
          deriveResolutionPreset(size).toUpperCase(),
          first.quality,
          turn.results.length + " 张",
          first.styleTag,
        ]
          .filter(Boolean)
          .join(" · "),
      (turn.error || Object.values(turn.failures).join(" ")).slice(0, 300),
      "原话 " + (turn.userText || turn.prompt).slice(0, 1500),
      "提示词 " + turn.prompt.slice(0, 3000),
    ]
      .filter(Boolean)
      .join("\n");
  });
  if (turns.length > 8)
    rows.unshift(
      "最初 " +
        (turns[0].userText || turns[0].prompt).slice(0, 300) +
        "\n前情提示词 " +
        turns.at(-9)!.prompt.slice(0, 600),
    );
  let text = tail;
  for (const row of rows.reverse()) {
    if (text.length + row.length + 1 > 6000) {
      if (text === tail) text = row.slice(0, 5999 - tail.length) + "\n" + tail;
      break;
    }
    text = row + "\n" + text;
  }
  return { text: text.slice(0, 6000), images };
}
