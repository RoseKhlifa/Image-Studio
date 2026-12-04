import { useEffect, useMemo, useState } from "react";
import type React from "react";
import { BookOpenText, FilePlus2, Lock, Plus, Save, Search, Trash2 } from "lucide-react";
import {
  BUILTIN_PROMPT_TEMPLATES,
  NEW_PROMPT_TEMPLATE_ID,
  nextDefaultPromptTemplateLabel,
  resolvePromptTemplateManagerSelection,
} from "../../../lib/promptTemplates";
import { openExternalURLForPlatform } from "../../../platform/android/bridge";
import { OpenExternalURL } from "../../../platform/runtime/host";
import { useStudioStore } from "../../../state/studioStore";
import { useStudioFields } from "../../../state/useStudioFields";
import { wbConfirm } from "./WbConfirm";
import { WbDialog } from "./WbDialog";
import "./wb-misc-dialogs.css";

const PROMPT_WEBSITE_URL = "https://prompts.sorry.ink/";

// 模板管理：左边是自己的模板加内置风格，右边编辑选中的那一个。保存、删除都
// 直接落到 store（会写 localStorage），所以页脚只有「关闭」。
export function WbTemplateManagerDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { promptTemplates, addPromptTemplate, updatePromptTemplate, deletePromptTemplate, pushToast } = useStudioFields([
    "promptTemplates", "addPromptTemplate", "updatePromptTemplate", "deletePromptTemplate", "pushToast",
  ]);
  // 只订阅「提示词是不是空的」，不跟着每个字重渲染。
  const promptFilled = useStudioStore((state) => state.prompt.trim().length > 0);

  const [selectedId, setSelectedId] = useState("");
  // 选中的内置风格；为空时右边显示自己的模板草稿。
  const [builtinLabel, setBuiltinLabel] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState("");
  const [draftText, setDraftText] = useState("");
  const [query, setQuery] = useState("");

  const selection = useMemo(
    () => resolvePromptTemplateManagerSelection(promptTemplates, selectedId),
    [promptTemplates, selectedId],
  );
  const selectedTemplate = selection.mode === "selected" ? selection.template : null;
  const builtin = builtinLabel
    ? BUILTIN_PROMPT_TEMPLATES.find((item) => item.label === builtinLabel) ?? null
    : null;

  useEffect(() => {
    if (!open) return;
    if (selection.selectedId !== selectedId) {
      setSelectedId(selection.selectedId);
    }
    if (!selection.initializeDraft) return;
    if (selection.mode === "selected") {
      setDraftLabel(selection.template.label);
      setDraftText(selection.template.text);
      return;
    }
    setDraftLabel(nextDefaultPromptTemplateLabel(promptTemplates));
    setDraftText("");
  }, [open, promptTemplates, selectedId, selection]);

  function openPromptWebsite() {
    void openExternalURLForPlatform(PROMPT_WEBSITE_URL, OpenExternalURL).catch(() => {
      pushToast("无法打开提示词网站", "error");
    });
  }

  function selectTemplate(id: string) {
    setBuiltinLabel(null);
    setSelectedId(id);
  }

  function startCreate(fromCurrentPrompt: boolean) {
    const state = useStudioStore.getState();
    setBuiltinLabel(null);
    setSelectedId(NEW_PROMPT_TEMPLATE_ID);
    setDraftLabel(nextDefaultPromptTemplateLabel(state.promptTemplates));
    setDraftText(fromCurrentPrompt ? state.prompt.trim() : "");
  }

  function saveTemplate() {
    if (selectedTemplate) {
      const ok = updatePromptTemplate(selectedTemplate.id, { label: draftLabel, text: draftText });
      if (!ok) {
        pushToast("模板标题和内容不能为空", "warn");
        return;
      }
      pushToast(`已更新模板「${draftLabel.trim()}」`, "success");
      return;
    }
    const id = addPromptTemplate(draftLabel, draftText);
    if (!id) {
      pushToast("模板标题和内容不能为空", "warn");
      return;
    }
    setSelectedId(id);
    pushToast(`已保存模板「${draftLabel.trim()}」`, "success");
  }

  function saveBuiltinAsTemplate() {
    if (!builtin) return;
    const id = addPromptTemplate(builtin.label, builtin.text);
    if (!id) {
      pushToast("模板标题和内容不能为空", "warn");
      return;
    }
    setBuiltinLabel(null);
    setSelectedId(id);
    setDraftLabel(builtin.label);
    setDraftText(builtin.text);
    pushToast(`已保存模板「${builtin.label}」`, "success");
  }

  async function deleteCurrentTemplate() {
    if (!selectedTemplate) return;
    const confirmed = await wbConfirm({
      title: `确定删除模板「${selectedTemplate.label}」吗?`,
      message: "删除后不能恢复。",
      confirmLabel: "删除",
      danger: true,
    });
    if (!confirmed) return;
    deletePromptTemplate(selectedTemplate.id);
    pushToast(`已删除模板「${selectedTemplate.label}」`, "success");
    const remaining = useStudioStore.getState().promptTemplates;
    if (remaining[0]) {
      setSelectedId(remaining[0].id);
      setDraftLabel(remaining[0].label);
      setDraftText(remaining[0].text);
    } else {
      startCreate(false);
    }
  }

  const needle = query.trim().toLowerCase();
  const hit = (label: string, text: string) =>
    !needle || label.toLowerCase().includes(needle) || text.toLowerCase().includes(needle);
  const userList = promptTemplates.filter((item) => hit(item.label, item.text));
  const builtinList = BUILTIN_PROMPT_TEMPLATES.filter((item) => hit(item.label, item.text));
  const noMatch = !!needle && userList.length === 0 && builtinList.length === 0;

  const draftValid = draftLabel.trim().length > 0 && draftText.trim().length > 0;
  const dirty = !!selectedTemplate && (draftLabel !== selectedTemplate.label || draftText !== selectedTemplate.text);

  function onTitleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (builtin || !draftValid) return;
    saveTemplate();
  }

  return (
    <WbDialog
      open={open}
      onClose={onClose}
      title="模板管理"
      icon={<BookOpenText />}
      width={760}
      height={540}
      bodyClassName="wb-tplm-body"
      footerStart={(
        <span className="wb-tplm-foot-note">
          可以去
          <button type="button" className="wb-link" onClick={openPromptWebsite}>prompts.sorry.ink</button>
          查找提示词，并通过网页一键导入到本软件。
        </span>
      )}
      footer={(
        <>
          {builtin ? (
            <button type="button" className="wb-btn-primary is-plain" onClick={saveBuiltinAsTemplate}>
              <Save className="wb-sm" />另存为自定义模板
            </button>
          ) : (
            <button
              type="button"
              className="wb-btn-primary is-plain"
              disabled={!draftValid || (!!selectedTemplate && !dirty)}
              onClick={saveTemplate}
            >
              <Save className="wb-sm" />保存
            </button>
          )}
          <button type="button" className="wb-btn" onClick={onClose}>关闭</button>
        </>
      )}
    >
      <div className="wb-tplm-side">
        <div className="wb-tplm-tools">
          <div className="wb-tplm-acts">
            <button type="button" className="wb-btn is-sm" onClick={() => startCreate(false)}>
              <Plus className="wb-sm" />新建
            </button>
            <button
              type="button"
              className="wb-btn is-sm"
              disabled={!promptFilled}
              data-tip="保存当前提示词|存成一个新模板"
              onClick={() => startCreate(true)}
            >
              <FilePlus2 className="wb-sm" />保存当前
            </button>
          </div>
          <label className="wb-tplm-search">
            <Search className="wb-sm" />
            <input
              className="wb-bare"
              type="search"
              placeholder="搜索模板"
              aria-label="搜索模板"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                // 搜索框里有字时 Esc 只清空，不关弹窗。
                if (query) event.stopPropagation();
                setQuery("");
              }}
            />
          </label>
        </div>

        <div className="wb-tplm-list wb-scroll">
          {noMatch ? (
            <div className="wb-tplm-empty">
              没有匹配的模板
              <br />
              <button type="button" className="wb-link" onClick={() => setQuery("")}>清除搜索</button>
            </div>
          ) : (
            <>
              {!needle || userList.length > 0 ? <div className="wb-tplm-grp">我的模板</div> : null}
              {userList.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="wb-tplm-item"
                  aria-pressed={!builtin && selectedId === item.id}
                  onClick={() => selectTemplate(item.id)}
                >
                  <span className="wb-tplm-item-h">
                    <span className="wb-tplm-item-t">{item.label}</span>
                  </span>
                  <span className="wb-tplm-item-d">{oneLine(item.text)}</span>
                </button>
              ))}
              {!needle && userList.length === 0 ? <div className="wb-tplm-empty">还没有自定义模板</div> : null}
              {builtinList.length > 0 ? <div className="wb-tplm-grp">内置风格</div> : null}
              {builtinList.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="wb-tplm-item"
                  aria-pressed={builtin?.label === item.label}
                  onClick={() => setBuiltinLabel(item.label)}
                >
                  <span className="wb-tplm-item-h">
                    <span className="wb-tplm-item-t">{item.label}</span>
                    <span className="wb-tag">内置</span>
                  </span>
                  <span className="wb-tplm-item-d">{oneLine(item.text)}</span>
                </button>
              ))}
            </>
          )}
        </div>
      </div>

      <div className="wb-tplm-edit">
        <div className="wb-row wb-tplm-edit-h">
          <span className="wb-tplm-kind">
            {builtin ? <Lock className="wb-xs" /> : null}
            {builtin ? "内置模板" : selectedTemplate ? "编辑模板" : "新建模板"}
            {builtin ? <span className="wb-tag">只读</span> : null}
            {dirty ? <span className="wb-tag is-warn">未保存</span> : null}
          </span>
          {builtin ? null : (
            <button
              type="button"
              className="wb-btn-ghost is-danger"
              disabled={!selectedTemplate}
              onClick={() => void deleteCurrentTemplate()}
            >
              <Trash2 className="wb-sm" />删除
            </button>
          )}
        </div>

        <label className="wb-field">
          <span className="wb-lbl">标题</span>
          <input
            className="wb-input"
            maxLength={40}
            placeholder="模板标题"
            aria-label="模板标题"
            value={builtin ? builtin.label : draftLabel}
            readOnly={!!builtin}
            data-autofocus=""
            onChange={(event) => setDraftLabel(event.target.value)}
            onKeyDown={onTitleKeyDown}
          />
        </label>

        <div className="wb-tplm-area">
          <span className="wb-lbl">内容</span>
          <textarea
            className="wb-textarea"
            placeholder="输入模板内容"
            aria-label="模板内容"
            value={builtin ? builtin.text : draftText}
            readOnly={!!builtin}
            onChange={(event) => setDraftText(event.target.value)}
          />
          <div className="wb-tplm-meta">
            <span className="wb-hint wb-num">{(builtin ? builtin.text : draftText).length} 字</span>
            {builtin ? (
              <span className="wb-hint">内置风格不能改，另存一份后就能编辑。</span>
            ) : (
              <span className="wb-hint">
                {draftValid ? "点一下模板名可以切换，保存后立刻生效。" : "标题和内容都填好后才能保存。"}
              </span>
            )}
          </div>
        </div>
      </div>
    </WbDialog>
  );
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
