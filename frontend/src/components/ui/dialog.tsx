import {
  useCallback,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "./button";
import { X } from "lucide-react";
import { takeRecentDialogTrigger } from "./dialog-trigger";
import { SelectPortalContext } from "./select-portal";
import "@/styles/dialog.css";

const FOCUSABLE_TRIGGER =
  "button,a[href],input,select,textarea,summary,[tabindex]:not([tabindex='-1'])";

export type DialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  presentation?: "default" | "reader" | "drawer" | "editor";
  children: ReactNode;
};

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  presentation = "default",
  children,
}: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [portalContainer, setPortalContainer] =
    useState<HTMLDialogElement | null>(null);
  const attachDialog = useCallback((element: HTMLDialogElement | null) => {
    dialogRef.current = element;
    setPortalContainer(element);
  }, []);
  const openerRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  const reader = presentation === "reader";

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (!open) return;
    const active = document.activeElement;
    const pointerTrigger = takeRecentDialogTrigger();
    // Safari/WebKit does not reliably return focus after a programmatic
    // close during React unmount. Record a real invoking control, but never
    // steal focus from body for direct-link dialogs or from a newer modal.
    const activeTrigger =
      active instanceof HTMLElement &&
      active !== document.body &&
      !dialog.contains(active) &&
      active.matches(FOCUSABLE_TRIGGER)
        ? active
        : null;
    openerRef.current = activeTrigger ?? pointerTrigger;
    dialog.showModal();
    return () => {
      const opener = openerRef.current;
      openerRef.current = null;
      if (dialog.open) dialog.close();
      if (!opener) return;
      queueMicrotask(() => {
        if (document.querySelector("dialog[open]")) return;
        const current = document.activeElement;
        const currentControl =
          current instanceof HTMLElement &&
          !dialog.contains(current) &&
          current.matches(FOCUSABLE_TRIGGER);
        if (opener.isConnected && !currentControl)
          opener.focus({ preventScroll: true });
      });
    };
  }, [open]);

  return (
    <dialog
      ref={attachDialog}
      className={
        reader
          ? "ui-dialog archive-reader"
          : presentation === "drawer"
            ? "ui-dialog ui-dialog--drawer"
            : presentation === "editor"
              ? "ui-dialog ui-dialog--record-editor"
              : "ui-dialog"
      }
      data-slot="dialog"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onOpenChange(false);
      }}
      onClick={(event) => {
        if (!reader && event.target === event.currentTarget)
          onOpenChange(false);
      }}
    >
      <section className="ui-dialog__panel">
        <header className="ui-dialog__header">
          <div>
            <h2 id={titleId} className="ui-dialog__title">
              {title}
            </h2>
            {description && (
              <p id={descriptionId} className="ui-dialog__description">
                {description}
              </p>
            )}
          </div>
          <Button
            aria-label={reader ? "返回" : "关闭对话框"}
            className="ui-dialog__close"
            size={reader ? "default" : "icon"}
            variant="ghost"
            onClick={() => onOpenChange(false)}
            type="button"
          >
            {reader ? (
              <>
                <span aria-hidden="true">←</span> 返回
              </>
            ) : (
              <X size={20} aria-hidden="true" />
            )}
          </Button>
        </header>
        <div className="ui-dialog__content">
          <SelectPortalContext.Provider value={portalContainer}>
            {children}
          </SelectPortalContext.Provider>
        </div>
      </section>
    </dialog>
  );
}
