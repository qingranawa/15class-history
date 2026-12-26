import type { FormEvent, FormEventHandler, ReactNode, RefObject } from "react";
import { Button } from "@/components/ui/button";
import { EditorialComposerToolbar } from "./EditorialComposerToolbar";
import "./record-editor.css";

export { EditorialComposerToolbar } from "./EditorialComposerToolbar";
export type ComposerPane = "edit" | "preview";

export function EditorialComposer({
  title,
  onSubmit,
  returnAction,
  submitAction,
  status,
  disabled,
  children,
  formRef,
  onInvalidCapture,
}: {
  title: string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  returnAction?: ReactNode;
  submitAction: ReactNode;
  status?: ReactNode;
  disabled?: boolean;
  children: ReactNode;
  formRef?: RefObject<HTMLFormElement | null>;
  onInvalidCapture?: FormEventHandler<HTMLFormElement>;
}) {
  return (
    <form
      ref={formRef}
      className="editorial-form record-editor"
      onSubmit={onSubmit}
      onInvalidCapture={onInvalidCapture}
    >
      <EditorialComposerToolbar
        title={title}
        returnAction={returnAction}
        submitAction={submitAction}
      />
      {status && <div className="record-editor__status">{status}</div>}
      <fieldset className="record-editor__fields" disabled={disabled}>
        {children}
      </fieldset>
    </form>
  );
}

export function EditorialComposerBody({
  children,
  preview,
  tools,
  pane,
  onPaneChange,
  heading = "正文",
}: {
  children: ReactNode;
  preview: ReactNode;
  tools?: ReactNode;
  pane: ComposerPane;
  onPaneChange: (pane: ComposerPane) => void;
  heading?: string;
}) {
  return (
    <section className="record-editor__section">
      <div className="record-editor__section-heading">
        <h3>{heading}</h3>
        {tools}
      </div>
      <div
        className="record-editor__switch"
        role="group"
        aria-label="正文显示方式"
      >
        <Button
          type="button"
          size="sm"
          variant={pane === "edit" ? "default" : "outline"}
          aria-pressed={pane === "edit"}
          onClick={() => onPaneChange("edit")}
        >
          编辑正文
        </Button>
        <Button
          type="button"
          size="sm"
          variant={pane === "preview" ? "default" : "outline"}
          aria-pressed={pane === "preview"}
          onClick={() => onPaneChange("preview")}
        >
          阅读预览
        </Button>
      </div>
      <div className="record-editor__body-grid" data-pane={pane}>
        <div className="record-editor__entry">{children}</div>
        <section
          className="editorial-record-preview record-editor__preview"
          aria-label="正文实时预览"
        >
          <h4>实时预览</h4>
          {preview}
        </section>
      </div>
    </section>
  );
}
