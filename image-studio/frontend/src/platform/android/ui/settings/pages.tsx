import { lazy, Suspense } from "react";
import { create } from "zustand";
import { AppearanceSettings } from "../library/AppearanceSettings";

const ChatSettings = lazy(() => import("./ChatSettings").then(m => ({ default: m.ChatSettings })));

// Settings and appearance are full pages opened from the drawer. They live in
// the shell, not inside the drawer, so closing the drawer never strands them on
// the back stack.
type Page = "settings" | "appearance" | undefined;
const usePage = create<{ page: Page }>(() => ({ page: undefined }));
export const openSettingsPage = () => usePage.setState({ page: "settings" });
export const openAppearancePage = () => usePage.setState({ page: "appearance" });
const close = () => usePage.setState({ page: undefined });

export function SettingsPages() {
  const page = usePage(s => s.page);
  if (page === "appearance") return <AppearanceSettings onClose={close} />;
  if (page === "settings") return <Suspense fallback={null}><ChatSettings onClose={close} /></Suspense>;
  return null;
}
