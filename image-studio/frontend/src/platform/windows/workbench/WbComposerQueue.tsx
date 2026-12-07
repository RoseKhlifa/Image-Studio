import { ListPlus, Play, Trash2, X } from "lucide-react";
import { RUN_QUEUE_MAX } from "../../../state/studioStore.runQueue";
import { useStudioFields } from "../../../state/useStudioFields";
import { cx, Flyout, useFlyout } from "./wbPrimitives";
import "./wb-queue.css";

// 出图中的「加入队列」：把这一刻输入框里的东西整份排进队列，上一轮结束后
// 自动接着跑。放在生成按钮左边（出图时那里只有「停止」）。
export function WbComposerQueueAdd() {
  const { enqueueRun, runQueue, activeWorkspaceId } = useStudioFields([
    "enqueueRun", "runQueue", "activeWorkspaceId",
  ]);
  const queued = runQueue.filter((item) => item.workspaceId === activeWorkspaceId).length;
  const full = queued >= RUN_QUEUE_MAX;
  return (
    <button
      type="button"
      className="wb-btn is-sm wb-queue-add"
      disabled={full}
      data-tip={full
        ? `队列已满|最多 ${RUN_QUEUE_MAX} 项，等几张出完或先删掉几项`
        : "加入队列|把现在输入框里的内容排进队列，这一轮结束后接着出"}
      onClick={() => void enqueueRun()}
    >
      <ListPlus className="wb-sm" aria-hidden="true" />
      <span className="wb-t">加入队列</span>
    </button>
  );
}

// 「排队 N」：点开看每一项，可以单独删或清空；上一轮失败 / 被停止时显示
// 「队列已暂停」，可以继续。
export function WbComposerQueue() {
  const { runQueue, runQueuePaused, activeWorkspaceId } = useStudioFields([
    "runQueue", "runQueuePaused", "activeWorkspaceId",
  ]);
  const flyout = useFlyout();
  const queued = runQueue.filter((item) => item.workspaceId === activeWorkspaceId);
  const paused = runQueuePaused[activeWorkspaceId] === true;
  if (queued.length === 0) return null;
  const images = queued.reduce((sum, item) => sum + item.imageCount, 0);
  return (
    <>
      <button
        type="button"
        className={cx("wb-queue-pill", paused && "is-paused")}
        aria-label={paused ? `队列已暂停，还有 ${queued.length} 项` : `排队 ${queued.length} 项`}
        data-tip={paused
          ? "队列已暂停|上一轮没成功，点开可以继续或清空"
          : `排队中|还有 ${queued.length} 项、共 ${images} 张，这一轮结束后接着出`}
        {...flyout.anchorProps}
      >
        {paused ? "队列已暂停" : "排队"}
        <span className="wb-num">{queued.length}</span>
      </button>
      <Flyout
        anchorRef={flyout.anchorRef}
        open={flyout.open}
        onClose={flyout.close}
        side="top"
        align="end"
        role="dialog"
        ariaLabel="生成队列"
        className="wb-queue-fly"
      >
        <WbQueuePanel />
      </Flyout>
    </>
  );
}

function WbQueuePanel() {
  const {
    runQueue, runQueuePaused, activeWorkspaceId, removeQueuedRun, clearRunQueue, resumeRunQueue,
  } = useStudioFields([
    "runQueue", "runQueuePaused", "activeWorkspaceId", "removeQueuedRun", "clearRunQueue", "resumeRunQueue",
  ]);
  const queued = runQueue.filter((item) => item.workspaceId === activeWorkspaceId);
  const paused = runQueuePaused[activeWorkspaceId] === true;
  const images = queued.reduce((sum, item) => sum + item.imageCount, 0);

  return (
    <div className="wb-queue">
      <div className="wb-queue-head">
        <div className="wb-queue-title">
          <b>生成队列</b>
          <span>
            {paused
              ? "上一轮没有成功，队列停在这里了。点「继续」接着跑下一项。"
              : "这一轮结束后按顺序接着出。每一项用的是加入队列那一刻的输入。"}
          </span>
        </div>
      </div>
      <div className="wb-queue-list">
        {queued.map((item, index) => (
          <div key={item.id} className="wb-queue-row">
            <span className="wb-queue-idx wb-num">{index + 1}</span>
            <span className="wb-queue-main">
              <span className="wb-queue-prompt">{item.promptPreview || "(没有提示词)"}</span>
              <span className="wb-queue-meta wb-num">{item.imageCount} 张</span>
            </span>
            <button
              type="button"
              className="wb-icon-btn is-sm"
              aria-label={`把第 ${index + 1} 项从队列里删掉`}
              data-tip="从队列里删掉"
              onClick={() => removeQueuedRun(item.id)}
            >
              <X className="wb-sm" aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
      <div className="wb-queue-foot">
        <span className="wb-queue-sum">共 {queued.length} 项 · <span className="wb-num">{images}</span> 张</span>
        {paused ? (
          <button type="button" className="wb-btn is-sm wb-queue-go" onClick={resumeRunQueue}>
            <Play className="wb-sm" aria-hidden="true" />
            继续
          </button>
        ) : null}
        <button type="button" className="wb-btn is-sm" onClick={clearRunQueue}>
          <Trash2 className="wb-sm" aria-hidden="true" />
          <span className="wb-t">清空</span>
        </button>
      </div>
    </div>
  );
}
