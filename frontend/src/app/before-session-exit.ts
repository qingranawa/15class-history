export function canSignOutWithUnsavedWork() {
  return window.dispatchEvent(new Event("archive-editor-before-sign-out", { cancelable: true }));
}
