import { useLayoutEffect, useId, useRef, type ReactNode } from "react";
import { Button } from "./button";
import "@/styles/dialog.css";

export type DialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  presentation?: "default" | "reader";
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
  const titleId = useId();
  const descriptionId = useId();

  const reader = presentation === "reader";

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (!open) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className={reader ? "ui-dialog archive-reader" : "ui-dialog"}
      data-slot="dialog"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onOpenChange(false);
      }}
      onClick={(event) => {
        if (!reader && event.target === event.currentTarget) onOpenChange(false);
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
            {reader ? <><span aria-hidden="true">←</span> 返回</> : <span aria-hidden="true">×</span>}
          </Button>
        </header>
        <div className="ui-dialog__content">{children}</div>
      </section>
    </dialog>
  );
}
