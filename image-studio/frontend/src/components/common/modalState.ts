// Every blocking dialog marks itself aria-modal="true" (the shared Modal, the
// Windows workbench dialogs, the Android action sheet). Window-level keyboard
// shortcuts check this so Escape, F, arrows or Ctrl+C typed inside a dialog
// never reach the canvas or start a generation behind it.
export function isModalDialogOpen(): boolean {
  return typeof document !== "undefined" && document.querySelector('[aria-modal="true"]') !== null;
}
