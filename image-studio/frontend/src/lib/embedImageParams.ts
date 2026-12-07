// 「保存图片时写入生成参数」的开关。默认关闭。
//
// 和别的设置一样存在 localStorage 的 gptcodex.* 键里，settingsMirror 会自动同步到
// 宿主的本地数据库，不用单独处理。

const EMBED_IMAGE_PARAMS_KEY = "gptcodex.embedImageParams";

export function readEmbedImageParams(): boolean {
  try {
    return localStorage.getItem(EMBED_IMAGE_PARAMS_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeEmbedImageParams(value: boolean): void {
  try {
    if (value) localStorage.setItem(EMBED_IMAGE_PARAMS_KEY, "1");
    else localStorage.removeItem(EMBED_IMAGE_PARAMS_KEY);
  } catch {
    // 测试和预览里可能没有 localStorage。
  }
}

export function embedImageParamsStorageKey(): string {
  return EMBED_IMAGE_PARAMS_KEY;
}
