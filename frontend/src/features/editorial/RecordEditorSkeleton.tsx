import { Skeleton } from "@/components/ui/states";
import "./record-editor-skeleton.css";
export function RecordEditorSkeleton() {
  return (
    <div
      className="record-editor-skeleton"
      role="status"
      aria-label="正在读取稿件编辑表单"
      aria-busy="true"
    >
      <Skeleton className="record-editor-skeleton__heading" />
      <div className="record-editor-skeleton__basics">
        {[0, 1, 2, 3].map((n) => (
          <Skeleton
            key={n}
            className={
              n === 0
                ? "record-editor-skeleton__title"
                : "record-editor-skeleton__field"
            }
          />
        ))}
      </div>
      <div className="record-editor-skeleton__body">
        <Skeleton className="record-editor-skeleton__page" />
        <Skeleton className="record-editor-skeleton__page record-editor-skeleton__preview" />
      </div>
      <Skeleton className="record-editor-skeleton__field" />
    </div>
  );
}
