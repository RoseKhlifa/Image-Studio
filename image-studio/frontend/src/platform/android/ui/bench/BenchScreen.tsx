import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlignLeft, Download, SlidersHorizontal } from "lucide-react";
import { qualityLabel } from "../../../../components/history/historyLabels";
import { useStudioStore } from "../../../../state/studioStore";
import { createImageActions } from "../../../../state/studioStore.images";
import { useStudioFields } from "../../../../state/useStudioFields";
import { useChat } from "../contracts";
import { openImageServiceSetup } from "../agent/ImageServiceSetup";
import { isImageServiceConfigured, UNCONFIGURED_STATUS_TEXT } from "../setup/setupState";
import { useSummary } from "../library/filters";
import { useParameters } from "../params/useParameters";
import { useResultActions } from "../stream/Viewer";
import { BenchDock } from "./BenchDock";
import { BenchHistoryContent, BenchHistorySheet } from "./BenchHistorySheet";
import { BenchRefSheet, BenchRefStrip } from "./BenchRefStrip";
import { BenchStage } from "./BenchStage";
import { BenchMoreSheet, BenchToolbar } from "./BenchToolbar";
import "./bench.css";

function useTabletWide() {
  const [wide, setWide] = useState(() => (typeof window !== "undefined" ? window.innerWidth >= 1024 : false));
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = typeof window.matchMedia === "function" ? window.matchMedia("(min-width: 1024px)") : null;
    const update = () => setWide(mq ? mq.matches : window.innerWidth >= 1024);
    update();
    if (mq) {
      mq.addEventListener?.("change", update);
      return () => mq.removeEventListener?.("change", update);
    }
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return wide;
}

export function BenchScreen() {
  const { chat, nav, bridge, width } = useChat();
  const actions = useResultActions();
  const params = useParameters();
  const tablet = useTabletWide();

  const {
    currentImage,
    fullscreen,
    isRunning,
    resultGridOpen,
    imageModelID,
    profiles,
    activeProfileId,
    setField,
    pushToast,
  } = useStudioFields([
    "currentImage",
    "fullscreen",
    "isRunning",
    "resultGridOpen",
    "imageModelID",
    "profiles",
    "activeProfileId",
    "setField",
    "pushToast",
  ]);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [inspectRefIndex, setInspectRefIndex] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const activeRef = useRef(false);
  const wasRunningRef = useRef(false);
  const initializedSessionRef = useRef<string>("");

  const session = chat.sessions.find((s) => s.id === chat.current);
  const profile = profiles.find((p) => p.id === activeProfileId);
  const running = chat.running.has(chat.current) || isRunning;
  const summary = useSummary(chat, chat.current);
  const historyCount = summary?.total ?? chat.turns.reduce((n, t) => n + (t.status !== "running" ? t.results.length : 0), 0);

  const configured = useStudioStore(isImageServiceConfigured);
  const title = session?.title && session.title !== "新对话" ? session.title : "新画布";
  const statusText = !configured
    ? UNCONFIGURED_STATUS_TEXT
    : ["工作台", imageModelID || profile?.name || ""].filter(Boolean).join(" · ");

  useLayoutEffect(() => {
    activeRef.current = !chat.busy;
    return () => {
      activeRef.current = false;
    };
  }, [chat.busy]);

  // Close bench sheets when switching sessions.
  useEffect(() => {
    setHistoryOpen(false);
    setMoreOpen(false);
    setInspectRefIndex(null);
  }, [chat.current]);

  // Ensure workbench never gets stuck on desktop's BatchResultGrid; land newest result on canvas.
  useEffect(() => {
    if (!running && resultGridOpen) {
      setField("resultGridOpen", false);
    }
  }, [running, resultGridOpen, setField]);

  useEffect(() => {
    const prevRunning = wasRunningRef.current;
    wasRunningRef.current = running;
    if (prevRunning && !running) {
      const lastTurn = chat.turns[chat.turns.length - 1];
      const newest = lastTurn?.results[lastTurn.results.length - 1];
      if (newest && useStudioStore.getState().currentImage?.id !== newest.id) {
        setField("resultGridOpen", false);
        setField("currentImage", newest);
      }
    }
  }, [running, chat.turns, setField]);

  // When opening an existing bench session that has results and an empty canvas, show its latest image once.
  useEffect(() => {
    if (!chat.current || initializedSessionRef.current === chat.current) return;
    if (currentImage) {
      initializedSessionRef.current = chat.current;
      return;
    }
    const latestFromTurns = [...chat.turns]
      .reverse()
      .find((t) => t.status !== "running" && t.results.length > 0)
      ?.results.at(-1);
    const latest = latestFromTurns ?? summary?.items[0];
    if (latest) {
      initializedSessionRef.current = chat.current;
      setField("currentImage", latest);
    }
  }, [chat.current, chat.turns, summary, currentImage, setField]);

  const pickReferences = useCallback(async () => {
    if (chat.busy || isRunning || chat.running.has(chat.current) || picking) return;
    setPicking(true);
    const workspace = useStudioStore.getState().activeWorkspaceId;
    const valid = () => activeRef.current && useStudioStore.getState().activeWorkspaceId === workspace;
    const showFirstIfEmpty = () => {
      const state = useStudioStore.getState();
      if (!state.currentImage && state.sources.length > 0) {
        void state.viewSourceOnCanvas(0);
      }
    };
    try {
      const images = await bridge.pick((count) => {
        if (valid()) pushToast("有 " + count + " 张图片没能添加，请再试一次", "warn");
      });
      if (!valid()) return;
      if (images !== null) {
        if (images.length) {
          chat.append(images);
          setTimeout(showFirstIfEmpty, 0);
        }
        return;
      }
      const legacy = createImageActions({
        getState() {
          const state = useStudioStore.getState();
          return {
            ...state,
            pushToast: (...args) => {
              if (valid()) state.pushToast(...args);
            },
          };
        },
        setState(update) {
          if (!valid()) return;
          const state = useStudioStore.getState();
          const patch = typeof update === "function" ? update(state) : update;
          if (patch.errorMessage) pushToast(patch.errorMessage, "warn");
          const added = patch.sources?.slice(state.sources.length);
          if (added?.length) {
            chat.append(added);
            setTimeout(showFirstIfEmpty, 0);
          } else if (!("sources" in patch || "mode" in patch || "errorMessage" in patch)) {
            useStudioStore.setState(patch);
          }
        },
      });
      await legacy.selectSourceImage();
    } catch {
      if (valid()) pushToast("没能添加图片，请再试一次", "warn");
    } finally {
      setPicking(false);
    }
  }, [bridge, chat, isRunning, picking, pushToast]);

  const closeHistory = useCallback(() => setHistoryOpen(false), []);
  const closeMore = useCallback(() => setMoreOpen(false), []);
  const closeRef = useCallback(() => setInspectRefIndex(null), []);

  return (
    <div className="isc-bench" data-fullscreen={fullscreen} data-tablet={tablet && !fullscreen}>
      {!fullscreen && (
        <header className="isc-bench-topbar">
          {width === "compact" && (
            <button
              type="button"
              className="isc-icon"
              aria-label="打开列表"
              onClick={() => nav.show({ kind: "drawer" })}
            >
              <AlignLeft size={20} strokeWidth={1.85} />
            </button>
          )}
          <div className="isc-title">
            <span className="isc-title-text">{title}</span>
            <button
              type="button"
              className="isc-status"
              aria-label={configured ? "切换画图服务" : "去连接画图服务"}
              disabled={chat.busy}
              onClick={() => (configured ? nav.show({ kind: "profiles" }) : openImageServiceSetup())}
            >
              <i className="isc-dot" data-on={configured} />
              <span>{statusText}</span>
            </button>
          </div>
          <button
            type="button"
            className="isc-icon"
            aria-label="保存"
            disabled={!currentImage}
            onClick={() => {
              if (currentImage) void actions.save(currentImage);
            }}
          >
            <Download size={20} strokeWidth={1.85} />
          </button>
          <button
            type="button"
            className="isc-icon"
            aria-label="参数设置"
            onClick={() => nav.show({ kind: "params", section: "size" })}
          >
            <SlidersHorizontal size={20} strokeWidth={1.85} />
          </button>
        </header>
      )}

      <div className="isc-bench-body">
        <div className="isc-bench-centre">
          <BenchStage
            onImport={() => void pickReferences()}
            onFocusPrompt={() => inputRef.current?.focus()}
          />

          {!fullscreen && (
            <>
              {!tablet && (
                <BenchRefStrip
                  historyCount={historyCount}
                  picking={picking}
                  onAdd={() => void pickReferences()}
                  onOpenHistory={() => setHistoryOpen(true)}
                  onInspectRef={(idx) => setInspectRefIndex(idx)}
                />
              )}

              <BenchToolbar onOpenMore={() => setMoreOpen(true)} />
              <BenchDock inputRef={inputRef} />
            </>
          )}
        </div>

        {tablet && !fullscreen && (
          <aside className="isc-bench-side" aria-label="工作台侧栏">
            <section className="isc-bench-card">
              <div className="isc-bench-card-head">
                <h3>参考图</h3>
              </div>
              <BenchRefStrip
                historyCount={historyCount}
                picking={picking}
                onAdd={() => void pickReferences()}
                onOpenHistory={() => setHistoryOpen(true)}
                onInspectRef={(idx) => setInspectRefIndex(idx)}
                showHistoryButton={false}
                showLabel={false}
              />
            </section>

            <section className="isc-bench-card">
              <div className="isc-bench-card-head">
                <h3>参数</h3>
                <button type="button" onClick={() => nav.show({ kind: "params", section: "size" })}>
                  调整
                </button>
              </div>
              <div className="isc-bench-param-summary">
                <span>{params.sizeLabel}</span>
                <span>{qualityLabel(params.quality)}</span>
                <span>{params.countLabel}</span>
                {imageModelID && <span>{imageModelID}</span>}
              </div>
            </section>

            <section className="isc-bench-card isc-bench-card-history">
              <div className="isc-bench-card-head">
                <h3>这张画布的历史</h3>
                <span className="isc-bench-hcount">{historyCount} 张</span>
              </div>
              <BenchHistoryContent showHeader={false} />
            </section>
          </aside>
        )}
      </div>

      {historyOpen && !tablet && <BenchHistorySheet onClose={closeHistory} />}
      {moreOpen && <BenchMoreSheet onClose={closeMore} />}
      {inspectRefIndex !== null && <BenchRefSheet index={inspectRefIndex} onClose={closeRef} />}
    </div>
  );
}
