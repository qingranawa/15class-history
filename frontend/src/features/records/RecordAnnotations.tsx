import type { ReactNode } from "react";

/** Reading annotations share their column and typesetting without changing the
 * underlying record/version text or the reader's keyboard focus boundary. */
export function RecordAnnotations({
  commentary,
  notes,
  notesTitle = "史官注释",
}: {
  commentary?: ReactNode;
  notes?: ReactNode;
  notesTitle?: string;
}) {
  if (!commentary && !notes) return null;
  return (
    <div className="archive-reader-annotations">
      {commentary && (
        <section className="archive-reader-annotation" aria-label="史评">
          <h4 className="archive-reader-annotation__title">史评</h4>
          {commentary}
        </section>
      )}
      {notes && (
        <section
          className="archive-reader-annotation archive-reader-annotation--notes"
          aria-label={notesTitle}
        >
          <h4 className="archive-reader-annotation__title">{notesTitle}</h4>
          {notes}
        </section>
      )}
    </div>
  );
}
