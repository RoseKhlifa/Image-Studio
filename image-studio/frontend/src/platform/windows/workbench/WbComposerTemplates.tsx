import { lazy, Suspense, useState } from "react";
import { BookOpenText } from "lucide-react";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { BUILTIN_PROMPT_TEMPLATES, buildPromptHistoryEntries } from "../../../lib/promptTemplates";
import { appendPromptTemplateText } from "../../../lib/promptTemplateInsert";
import { Flyout, Seg, useFlyout, type SegOption } from "./wbPrimitives";
import { WbScenarioList } from "./WbScenarioList";

const WbTemplateManagerDialog = lazy(() => import("./WbTemplateManagerDialog").then((m) => ({ default: m.WbTemplateManagerDialog })));

type TemplateTab = "scenarios" | "templates" | "recent";

const TABS: SegOption<TemplateTab>[] = [
  { value: "scenarios", label: "场景" },
  { value: "templates", label: "模板" },
  { value: "recent", label: "用过的" },
];

// 模板 button plus its flyout: saved templates, built-in styles and the
// prompts this workspace has already submitted.
export function WbComposerTemplates() {
  const flyout = useFlyout();
  const [tab, setTab] = useState<TemplateTab>("scenarios");
  const [managerOpen, setManagerOpen] = useState(false);

  // Read the prompt on click instead of subscribing, so the tools row never
  // re-renders while typing.
  function append(text: string) {
    const state = useStudioStore.getState();
    state.setField("prompt", appendPromptTemplateText(state.prompt, text));
    flyout.close();
  }

  return (
    <>
      <button type="button" className="wb-btn-ghost" data-tip="场景、模板和用过的提示词" {...flyout.anchorProps}>
        <BookOpenText className="wb-sm" />
        <span className="wb-t">模板</span>
      </button>
      <Flyout
        anchorRef={flyout.anchorRef}
        open={flyout.open}
        onClose={flyout.close}
        side="top"
        align="end"
        role="dialog"
        ariaLabel="场景、模板和用过的提示词"
        className="wb-tpl-fly"
      >
        <div className="wb-tpl-head">
          <Seg size="sm" fill ariaLabel="模板来源" value={tab} options={TABS} onChange={setTab} />
        </div>
        {tab === "scenarios"
          ? <WbScenarioList onPicked={flyout.close} />
          : <WbTemplateList tab={tab} onPick={append} />}
        <div className="wb-tpl-foot">
          <span className="wb-hint">{tab === "scenarios" ? "选一个自动设好参数和提示词" : "点一下追加到提示词末尾"}</span>
          <button
            type="button"
            className="wb-link"
            onClick={() => {
              flyout.close();
              setManagerOpen(true);
            }}
          >
            管理模板
          </button>
        </div>
      </Flyout>
      {managerOpen ? (
        <Suspense fallback={null}>
          <WbTemplateManagerDialog open={managerOpen} onClose={() => setManagerOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}

// Mounted only while the flyout is open, so the lists stay unsubscribed otherwise.
function WbTemplateList({ tab, onPick }: { tab: Exclude<TemplateTab, "scenarios">; onPick: (text: string) => void }) {
  const { promptTemplates, promptHistory } = useStudioFields(["promptTemplates", "promptHistory"]);
  const items = tab === "templates"
    ? [
      ...promptTemplates.map((item) => ({ key: item.id, label: item.label, text: item.text })),
      ...BUILTIN_PROMPT_TEMPLATES.map((item) => ({ key: `builtin:${item.label}`, label: item.label, text: item.text })),
    ]
    : buildPromptHistoryEntries(promptHistory).map((entry) => {
      const oneLine = entry.text.replace(/\s+/g, " ").trim();
      return {
        key: `${entry.position}:${entry.text}`,
        label: oneLine.length > 20 ? `${oneLine.slice(0, 20)}…` : oneLine,
        text: entry.text,
      };
    });

  if (items.length === 0) {
    return <div className="wb-tpl-empty">{tab === "templates" ? "还没有模板" : "还没有用过的提示词"}</div>;
  }

  return (
    <div className="wb-tpl-list wb-scroll">
      {items.map((item) => (
        <button key={item.key} type="button" className="wb-tpl" onClick={() => onPick(item.text)}>
          <b>{item.label}</b>
          <span>{item.text}</span>
        </button>
      ))}
    </div>
  );
}
