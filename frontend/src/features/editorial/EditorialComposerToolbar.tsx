import type { ReactNode, Ref } from "react";
import "./editorial-composer-toolbar.css";

export function EditorialComposerToolbar({
  title,
  returnAction,
  submitAction,
  titleRef,
}: {
  title: string;
  returnAction?: ReactNode;
  submitAction: ReactNode;
  titleRef?: Ref<HTMLHeadingElement> | undefined;
}) {
  return (
    <header className="record-editor__toolbar">
      <div className="record-editor__navigation">
        {returnAction}
        <h3 ref={titleRef} tabIndex={titleRef ? -1 : undefined}>
          {title}
        </h3>
      </div>
      {submitAction}
    </header>
  );
}
