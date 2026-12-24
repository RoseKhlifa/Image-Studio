// From image-studio/frontend, prefix npm run dev:android, build:android
// or build:android-pad with VITE_ANDROID_CHAT=1. Rebuild without it to revert.
// For APKs pass the same environment variable to Gradle when bundling assets.
export function chatEnabled(isAndroid: boolean): boolean {
  return isAndroid && import.meta.env.VITE_ANDROID_CHAT === "1";
}
