export const SETUP_SKIPPED_KEY = "gptcodex.android.setupSkipped";
const SETUP_COMPLETED_KEY = "gptcodex.android.setupCompleted";

export const UNCONFIGURED_STATUS_TEXT = "还没连上画图服务 · 去连接";
export const UNCONFIGURED_BANNER_TEXT = "还没连上画图服务，连上后就能画了";

type ImageServiceSlice = {
  apiKey?: string;
  activeProfileId?: string;
  profiles?: ReadonlyArray<{ id: string; baseURL?: string }>;
};

export function isImageServiceConfigured(state: ImageServiceSlice): boolean {
  return !!state.apiKey?.trim()
    && !!state.profiles?.some((p) => p.id === state.activeProfileId && !!p.baseURL?.trim());
}

export function readSetupDismissed(): boolean {
  try {
    return localStorage.getItem(SETUP_SKIPPED_KEY) === "1"
      || localStorage.getItem(SETUP_COMPLETED_KEY) === "1";
  } catch {
    return false;
  }
}

export function markSetupSkipped(): void {
  try {
    localStorage.setItem(SETUP_SKIPPED_KEY, "1");
  } catch {
    // Ignore storage failures; session state still lets the user continue.
  }
}

export function markSetupCompleted(): void {
  try {
    localStorage.setItem(SETUP_COMPLETED_KEY, "1");
  } catch {
    // Ignore storage failures.
  }
}
