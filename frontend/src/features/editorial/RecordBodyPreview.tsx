import { RecordText } from "@/features/records/RecordText";
import type { ReactNode } from "react";

/** 史事编辑器与素材预览共用正文格式和空状态。 */
export function RecordBodyPreview({
  value,
  label = "正文实时预览",
  heading = "实时预览",
  reading = false,
  children,
}: {
  value: string;
  label?: string;
  heading?: string;
  reading?: boolean;
  children?: ReactNode;
}) {
  return (
    <section
      className={
        reading
          ? "editorial-record-preview editorial-record-preview--reading"
          : "editorial-record-preview"
      }
      aria-label={label}
    >
      <h4>{heading}</h4>
      {value ? (
        <RecordText value={value} />
      ) : (
        <p className="editorial-record-preview__empty">暂无正文。</p>
      )}
      {children}
    </section>
  );
}
