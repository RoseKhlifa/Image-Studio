import { useState } from "react";
import { Image, Sparkles } from "lucide-react";
import { Modal } from "../../../../components/common/Modal";
import { deriveAspectPreset, deriveResolutionPreset } from "../../../../components/panel/sizeCapabilities";
import { ratios, resolutions, type Params } from "../../../../state/androidAgentRules";
import { cancelAgent, drawIntent, understand, useAgent } from "../../../../state/androidAgent";
import { useStudioStore } from "../../../../state/studioStore";
import { useChat, type Turn } from "../contracts";
import "./agent.css";

export function ThinkCard({ turn }: { turn: Turn }) {
  const { chat } = useChat();
  const [editing, edit] = useState(false);
  const pending = useAgent((s) => !!s.controller);
  const note = turn.agent!;
  return (
    <div className="isc-think">
      <div className="isc-th-head">
        <Sparkles size={16} />
        我理解为
        <button disabled={pending || chat.busy || chat.running.has(chat.current)} onClick={() => edit(true)}>
          改一下
        </button>
      </div>
      <p>{note.summary}</p>
      {!!note.tags?.length && (
        <div className="isc-th-tags">
          {note.tags.map((tag) => (
            <span key={tag}>
              {tag.startsWith("基于") && <Image size={16} />}
              {tag}
            </span>
          ))}
        </div>
      )}
      {editing && <Edit turn={turn} close={() => edit(false)} />}
    </div>
  );
}

function Edit({ turn, close }: { turn: Turn; close: () => void }) {
  const { chat } = useChat();
  const size = turn.results[0]?.size ?? useStudioStore.getState().size;
  const [prompt, setPrompt] = useState(turn.prompt);
  const [ratio, setRatio] = useState<Params["ratio"]>(
    ratios.find((r) => r === deriveAspectPreset(size)) ?? "auto",
  );
  const [resolution, setResolution] = useState<Params["resolution"]>(
    resolutions.find((r) => r === deriveResolutionPreset(size).toUpperCase()) ?? null,
  );
  const [error, setError] = useState("");
  async function submit() {
    const note = turn.agent!;
    const base = chat.turns.flatMap((t) => t.results).find((i) => i.id === note.base);
    if (note.base && !base) return setError("原图不可用，请重新选择");
    try {
      close();
      await drawIntent(
        { prompt, userText: turn.userText || turn.prompt, agent: { ...note, summary: prompt } },
        { ratio, resolution },
        base,
      );
    } catch {
      useStudioStore.getState().pushToast("原图不可用，请重新选择", "warn");
    }
  }
  return (
    <Modal open onClose={close} cardClassName="isc-agent-sheet" bodyClassName="isc-agent-body">
      <h2>改一下</h2>
      <label>
        完整提示词
        <textarea rows={6} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      </label>
      <label>
        比例
        <select value={ratio ?? "auto"} onChange={(e) => setRatio(e.target.value as Params["ratio"])}>
          {ratios.map((r) => (
            <option key={r} value={r}>
              {r === "auto" ? "自动" : r}
            </option>
          ))}
        </select>
      </label>
      <label>
        分辨率
        <select
          value={resolution || ""}
          onChange={(e) => {
            setResolution((e.target.value as Params["resolution"]) || null);
            if (ratio === "auto" && e.target.value) setRatio("1:1");
          }}
        >
          <option value="">自动</option>
          {resolutions.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      <button disabled={!prompt.trim() || chat.busy} onClick={submit}>
        按修改后的画
      </button>
    </Modal>
  );
}

export function AgentPanel() {
  const { chat } = useChat();
  const panel = useAgent((s) => s.panel);
  const { prompt, setField } = useStudioStore.getState();
  if (!panel) return null;
  return (
    <div className="isc-think isc-agent-status" role="status">
      {panel.phase === "ask" ? (
        <>
          <b>{panel.question}</b>
          <div>
            {panel.choices.map((choice) => (
              <button
                key={choice}
                onClick={() => {
                  const text = prompt + "，" + choice;
                  setField("prompt", text);
                  void understand(text);
                }}
              >
                {choice}
              </button>
            ))}
          </div>
        </>
      ) : panel.phase === "failed" ? (
        <>
          <b>这次没理解成功</b>
          <p>{panel.reason}</p>
          <div>
            <button onClick={() => void understand(prompt)}>再试一次</button>
            <button
              onClick={() => {
                cancelAgent();
                useAgent.setState({ manual: {} });
                void chat.send();
              }}
            >
              直接按原话画
            </button>
          </div>
        </>
      ) : (
        <div>
          <Sparkles size={16} />
          {panel.phase === "thinking" ? "正在理解…" : "重新连接中（" + panel.attempt + "/" + panel.max + "）…"}
          <button onClick={cancelAgent}>取消</button>
        </div>
      )}
    </div>
  );
}
