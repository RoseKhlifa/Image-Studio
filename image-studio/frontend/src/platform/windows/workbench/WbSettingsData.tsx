import { Clock, History, KeyRound, Trash2 } from "lucide-react";
import { useStudioStore } from "../../../state/studioStore";
import { wbConfirm } from "./WbConfirm";
import { SettingCard, SettingsGroup, SettingsPage, SettingsSub } from "./WbSettingsKit";

// 数据与重置：历史导入导出、按天清理，以及两个要确认的重置操作。
export function WbSettingsData({ hidden }: { hidden?: boolean }) {
  const historyCount = useStudioStore((state) => state.history.length);
  const historyHasMore = useStudioStore((state) => state.historyHasMore);

  async function pruneHistory(days: number) {
    const state = useStudioStore.getState();
    const removed = await state.pruneHistoryOlderThanDays(days);
    if (removed > 0) state.pushToast(`已清理 ${removed} 条 ${days} 天前的历史`, "success");
    else state.pushToast(`没有 ${days} 天前的历史需要清理`, "info");
  }

  async function clearHistory() {
    const ok = await wbConfirm({
      title: "确定删除全部历史记录吗?",
      message: "此操作会清空本地数据库中的所有历史，且无法撤销。",
      confirmLabel: "清空历史",
      danger: true,
    });
    if (!ok) return;
    const state = useStudioStore.getState();
    try {
      const removed = await state.clearHistory();
      state.pushToast(removed > 0 ? `已删除全部 ${removed} 条历史` : "已清空全部历史", "success");
    } catch (error) {
      state.pushToast(`清空历史失败:${error instanceof Error ? error.message : String(error)}`, "error", 5000);
    }
  }

  async function clearAPIKey() {
    const ok = await wbConfirm({
      title: "确定清除已保存的 API Key 吗?",
      message: "只影响本机安全存储，上游地址和其他设置不变。",
      confirmLabel: "清除",
      danger: true,
    });
    if (!ok) return;
    const state = useStudioStore.getState();
    try {
      await state.setAPIKey("");
      state.pushToast("已清除安全存储中的 API Key", "success");
    } catch (error: any) {
      state.pushToast(`清除失败:${error?.message ?? error}`, "error", 5000);
    }
  }

  return (
    <SettingsPage hidden={hidden}>
      <SettingsGroup>
        <SettingCard
          icon={<History />}
          title="历史记录"
          mono
          description={`本地数据库 · 共 ${historyCount}${historyHasMore ? "+" : ""} 条`}
        >
          <button type="button" className="wb-btn is-sm" onClick={() => void useStudioStore.getState().exportHistory()}>导出</button>
          <button type="button" className="wb-btn is-sm" onClick={() => void useStudioStore.getState().importHistory()}>导入</button>
        </SettingCard>

        <SettingCard icon={<Clock />} title="清理旧历史" description="删掉较早的记录，导出备份过的历史可以再导入回来">
          <button type="button" className="wb-btn is-sm" onClick={() => void pruneHistory(3)}>3 天前</button>
          <button type="button" className="wb-btn is-sm" onClick={() => void pruneHistory(7)}>7 天前</button>
        </SettingCard>
      </SettingsGroup>

      <SettingsSub title="重置" />
      <SettingsGroup>
        <SettingCard icon={<Trash2 />} title="清空全部历史" description="删除本地数据库里的所有记录，不能撤销">
          <button type="button" className="wb-btn is-sm is-danger" onClick={() => void clearHistory()}>清空历史…</button>
        </SettingCard>

        <SettingCard icon={<KeyRound />} title="清除已保存的 API Key" description="只影响这台电脑的安全存储">
          <button type="button" className="wb-btn is-sm is-danger" onClick={() => void clearAPIKey()}>清除…</button>
        </SettingCard>
      </SettingsGroup>
    </SettingsPage>
  );
}
