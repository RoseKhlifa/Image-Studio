import { lazy, Suspense, useState } from "react";
import { LayoutTemplate, Sparkles } from "lucide-react";
import { firstPlaceholderRange, groupedScenarios, featuredScenarios, type Scenario } from "../../../lib/scenarios";
import { useStudioStore } from "../../../state/studioStore";
import { wbConfirm } from "./WbConfirm";
import { WbDialog } from "./WbDialog";
import "./wb-workflow.css";

const PROMPT_SELECTOR = "textarea.wb-prompt";

// 套用场景：先确认会不会覆盖已有提示词，再让 store 把参数设好，最后把光标
// 送进输入框并选中第一个【】。
export async function applyScenarioFromUI(scenario: Scenario): Promise<void> {
  const state = useStudioStore.getState();
  if (state.prompt.trim()) {
    const ok = await wbConfirm({
      title: `用「${scenario.name}」替换现在的提示词？`,
      message: "现在输入框里的内容会被这个场景的提示词替换掉。",
      confirmLabel: "替换",
    });
    if (!ok) return;
  }
  useStudioStore.getState().applyScenario(scenario.id);
  focusFirstPlaceholder();
}

// 输入框是受控组件，等 React 把新提示词渲染上去之后再选中。
function focusFirstPlaceholder(): void {
  if (typeof document === "undefined") return;
  setTimeout(() => {
    const field = document.querySelector<HTMLTextAreaElement>(PROMPT_SELECTOR);
    if (!field) return;
    field.focus();
    const range = firstPlaceholderRange(field.value);
    if (range) field.setSelectionRange(range.start, range.end);
  }, 0);
}

function ScenarioRow({ scenario, onPick }: { scenario: Scenario; onPick: () => void }) {
  return (
    <button type="button" className="wb-scn" onClick={onPick}>
      <span className="wb-scn-top">
        <b>{scenario.name}</b>
        <span className="wb-tag">{scenario.needsImage ? "需要图" : "文生图"}</span>
      </span>
      <span>{scenario.summary}</span>
    </button>
  );
}

// 模板浮层里的「场景」页：按电商 / 漫剧 / 通用分组列出来。
export function WbScenarioList({ onPicked }: { onPicked: () => void }) {
  return (
    <div className="wb-scn-list wb-tpl-list wb-scroll">
      {groupedScenarios().map((group) => (
        <div key={group.id} className="wb-scn-grp">
          <div className="wb-mhead">{group.label}</div>
          {group.items.map((scenario) => (
            <ScenarioRow
              key={scenario.id}
              scenario={scenario}
              onPick={() => {
                onPicked();
                void applyScenarioFromUI(scenario);
              }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

// 空白画布上的几张卡片，加一个「更多场景」。
export function WbScenarioCards() {
  const [allOpen, setAllOpen] = useState(false);

  return (
    <>
      <div className="wb-scn-cards">
        {featuredScenarios().map((scenario) => (
          <button
            key={scenario.id}
            type="button"
            className="wb-scn-card"
            data-tip={`${scenario.summary}|${scenario.needsImage ? "需要先添加图片" : "直接写提示词"}`}
            onClick={() => void applyScenarioFromUI(scenario)}
          >
            <Sparkles />
            <b>{scenario.name}</b>
            <span>{scenario.summary}</span>
          </button>
        ))}
      </div>
      <div className="wb-scn-more">
        <button type="button" className="wb-link" onClick={() => setAllOpen(true)}>更多场景</button>
      </div>
      {allOpen ? <WbScenarioDialog onClose={() => setAllOpen(false)} /> : null}
    </>
  );
}

// 全部场景：空状态上放不下，开个小窗列全。
function WbScenarioDialog({ onClose }: { onClose: () => void }) {
  return (
    <WbDialog
      open
      onClose={onClose}
      title="场景模板"
      subtitle="选一个会自动设好模式、比例、背景和保持项，提示词里的【】换成你的要求。"
      icon={<LayoutTemplate />}
      width={620}
      footer={<button type="button" className="wb-btn" onClick={onClose}>关闭</button>}
    >
      <div className="wb-scn-dlg">
        {groupedScenarios().map((group) => (
          <section key={group.id} className="wb-scn-grp">
            <span className="wb-lbl">{group.label}</span>
            <div className="wb-scn-grid">
              {group.items.map((scenario) => (
                <ScenarioRow
                  key={scenario.id}
                  scenario={scenario}
                  onPick={() => {
                    onClose();
                    void applyScenarioFromUI(scenario);
                  }}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </WbDialog>
  );
}

const WbReferenceSaveDialog = lazy(() => import("./WbReferenceSaveDialog").then((m) => ({ default: m.WbReferenceSaveDialog })));
const WbReferenceManagerDialog = lazy(() => import("./WbReferenceManagerDialog").then((m) => ({ default: m.WbReferenceManagerDialog })));

// 素材库的两个弹窗挂在这里：画布菜单、历史缩略图和源图缩略图都只改 store 里的
// 状态，由这一处负责显示。挂在工具行里，工作台一直有它。
export function WbWorkflowDialogs() {
  const saveOpen = useStudioStore((state) => state.referenceSaveTarget !== null);
  const managerOpen = useStudioStore((state) => state.referenceManagerOpen);

  return (
    <Suspense fallback={null}>
      {saveOpen ? <WbReferenceSaveDialog /> : null}
      {managerOpen ? <WbReferenceManagerDialog /> : null}
    </Suspense>
  );
}
