import { lazy, Suspense, useState } from "react";
import { chatEnabled } from "../platform/android/ui/enabled";
import { AppHeader } from "../components/layout/AppHeader";
import { WorkspaceBar } from "../components/layout/WorkspaceBar";
import { FooterBar } from "../components/layout/FooterBar";
import { ToastContainer } from "../components/common/ToastContainer";
import { usePlatform } from "../platform/context";
import { useStudioStore } from "../state/studioStore";
import { DropImportOverlay } from "./components/DropImportOverlay";
import { PlatformWorkspace } from "./components/PlatformWorkspace";
import { HistoryTimelineModal } from "../components/history/HistoryTimelineModal";
import { CustomAspectRatioGate } from "./gates/CustomAspectRatioGate";
import { CustomSizeGate } from "./gates/CustomSizeGate";
import { ResultDetailGate } from "./gates/ResultDetailGate";
import { SavePromptGate } from "./gates/SavePromptGate";
import { SettingsPanelGate } from "./gates/SettingsPanelGate";
import { StarPromptGate } from "./gates/StarPromptGate";
import { AppUpdateGate } from "./gates/AppUpdateGate";
import { PromptImportGate } from "./gates/PromptImportGate";
import { RawErrorGate } from "./gates/RawErrorGate";
import { UpstreamConfigGate } from "./gates/UpstreamConfigGate";
import { useAndroidView } from "./hooks/useAndroidView";
import { useDesktopPromptImport } from "./hooks/useDesktopPromptImport";
import { useGlobalImageImport } from "./hooks/useGlobalImageImport";
import { useGlobalShortcuts } from "./hooks/useGlobalShortcuts";
import { useStudioBootstrap } from "./hooks/useStudioBootstrap";
import { WindowsTitleBarGate } from "../platform/windows/WindowsTitleBarGate";

// The workbench ships in Windows and macOS builds; dev servers keep it so
// ?target=windows and ?target=macos previews work on any machine. Each build
// brings only its own look: Windows its bundled fonts, macOS its system-font
// stylesheet (both are scoped by html[data-platform], so a dev server can load
// the two side by side).
const WindowsWorkbench = import.meta.env.VITE_TARGET_PLATFORM === "windows" || import.meta.env.VITE_TARGET_PLATFORM === "macos" || import.meta.env.DEV
  ? lazy(() => Promise.all([
    import("../platform/windows/workbench/WindowsWorkbench"),
    import.meta.env.VITE_TARGET_PLATFORM === "windows" || import.meta.env.DEV ? import("../platform/windows/workbench/windowsFonts.css") : null,
    import.meta.env.VITE_TARGET_PLATFORM === "macos" || import.meta.env.DEV ? import("../platform/macos/mac-workbench.css") : null,
  ]).then(([module]) => ({ default: module.WindowsWorkbench })))
  : null;

const AndroidChatShell = import.meta.env.DEV || import.meta.env.VITE_TARGET_PLATFORM === "android" || import.meta.env.VITE_TARGET_PLATFORM === "android-pad"
  ? lazy(() => import("../platform/android/ui/AndroidChatShell").then(module => ({ default: module.AndroidChatShell })))
  : null;

export default function App() {
  const fullscreen = useStudioStore((state) => state.fullscreen);
  const importImageFile = useStudioStore((state) => state.importImageFile);
  const reuseAsSource = useStudioStore((state) => state.reuseAsSource);
  const settingsOpen = useStudioStore((state) => state.settingsOpen);
  const openSettings = useStudioStore((state) => state.openSettings);
  const closeSettings = useStudioStore((state) => state.closeSettings);
  const { isMac, isWindows, isAndroid, platform } = usePlatform();
  const { androidView, setAndroidView } = useAndroidView();
  const { dragHover } = useGlobalImageImport(importImageFile, reuseAsSource);
  const promptImportDialog = useDesktopPromptImport();
  // iOS keeps the older layout; the workbench is for desktop windows.
  const useWorkbench = (isWindows || platform === "macos") && WindowsWorkbench !== null;

  const showChat = !useWorkbench && AndroidChatShell !== null && chatEnabled(isAndroid);
  const [failed, setFailed] = useState(false);
  const ready = useStudioBootstrap(showChat ? setFailed : undefined);
  useGlobalShortcuts({ isMac, enabled: !showChat });

  const gates = useWorkbench ? null : (
    <>
      <CustomAspectRatioGate />
      <CustomSizeGate />
      <UpstreamConfigGate />
      <SettingsPanelGate open={settingsOpen} onClose={closeSettings} />
      {showChat ? null : <HistoryTimelineModal />}
      <ResultDetailGate />
      <SavePromptGate />
      <StarPromptGate />
      <AppUpdateGate />
      <PromptImportGate dialog={promptImportDialog} />
      <RawErrorGate />
    </>
  );

  return (
    <div className="app-root relative">
      {useWorkbench ? (
        <Suspense fallback={null}>
          <WindowsWorkbench fullscreen={fullscreen} promptImport={promptImportDialog} />
        </Suspense>
      ) : showChat && AndroidChatShell ? (
        <Suspense fallback={null}>
          <AndroidChatShell ready={ready} bootstrapFailed={failed}>
            {gates}
            <ToastContainer />
          </AndroidChatShell>
        </Suspense>
      ) : (
        <>
          <div className="liquid-ambient" aria-hidden="true" />
          <WindowsTitleBarGate />
          <AppHeader onOpenSettings={openSettings} />
          <WorkspaceBar />
          <PlatformWorkspace
            fullscreen={fullscreen}
            androidView={androidView}
            onChangeAndroidView={setAndroidView}
          />
          <ToastContainer />
          <FooterBar />
        </>
      )}
      {dragHover ? <DropImportOverlay /> : null}
      {/* The workbench mounts its own versions of these dialogs (WbDialogGates). */}
      {showChat ? null : gates}
    </div>
  );
}
