// The chat UI is the default on Android. Build with VITE_ANDROID_CHAT=0 (for
// npm run build:android / build:android-pad, or the Gradle asset step) to fall
// back to the previous three-tab UI.
export function chatEnabled(isAndroid: boolean): boolean {
  return isAndroid && import.meta.env.VITE_ANDROID_CHAT !== "0";
}
