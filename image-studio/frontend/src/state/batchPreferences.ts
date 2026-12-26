import { platform } from "../platform";
import type { BatchProcessConfig } from "../types/domain";
import { defaultBatchProcessConfig, normalizeBatchProcessConfig } from "./workspaceRuntime";

const key = "gptcodex.lastBatch";
const workbench = platform === "windows" || platform === "macos";

// 启动仍然用普通模式，用户点「继续上次」才把上次的图片交给批处理。
export function readLastBatch(): BatchProcessConfig {
  if (workbench) {
    try {
      const saved = localStorage.getItem(key);
      if (saved) return { ...normalizeBatchProcessConfig(JSON.parse(saved)), enabled: false };
    } catch { /* Ignore unavailable or invalid local preferences. */ }
  }
  return defaultBatchProcessConfig();
}

export function rememberBatch(batch: BatchProcessConfig) {
  if (!workbench) return;
  try {
    // 预览地址可能只在本次会话有效，也可能包含图片数据。
    const discoveredSources = batch.discoveredSources.map(({ path, name, size, width, height }) =>
      ({ path, name, size, width, height }));
    localStorage.setItem(key, JSON.stringify({ ...batch, enabled: false, discoveredSources }));
  } catch { /* The current workspace still owns the queue if storage is full. */ }
}
