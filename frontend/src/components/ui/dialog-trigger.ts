const FOCUSABLE_TRIGGER = "button,a[href],input,select,textarea,summary,[tabindex]:not([tabindex='-1'])";
let lastPointerTrigger: { element: HTMLElement; timestamp: number } | null = null;

if (typeof document !== "undefined") {
  // Safari/WebKit does not focus buttons or links on pointer activation, so
  // remember the invoking control from the app entry, before lazy dialogs load.
  document.addEventListener("pointerdown", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest("dialog[open]")) return;
    const trigger = target.closest<HTMLElement>(FOCUSABLE_TRIGGER);
    if (trigger) lastPointerTrigger = { element: trigger, timestamp: Date.now() };
  }, true);
}

export function takeRecentDialogTrigger(): HTMLElement | null {
  const current = lastPointerTrigger;
  lastPointerTrigger = null;
  return current && Date.now() - current.timestamp < 10_000 && current.element.isConnected
    ? current.element : null;
}
