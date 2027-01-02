import type { Ref } from "react";
import type { LegacyGrade } from "@/app/legacy-routing";
import { volumeIdentity as book } from "@/components/shared/volume-identity";
import "./volume-cover.css";

export function VolumeHeader({
  grade,
  ref,
}: {
  grade: LegacyGrade | undefined;
  ref?: Ref<HTMLElement>;
}) {
  return (
    <section
      ref={ref}
      className="archive-hero volume-header volume-cover"
      aria-label="卷首"
    >
      <p className="volume-header__class">{book.className}</p>
      <p className="volume-header__seal">{book.seal}</p>
      <h1 aria-label={book.title}>
        <span className="volume-header__number-box">
          <span className="volume-header__number-strut" aria-hidden="true" />
          <span className="volume-header__number">
            {book.title.slice(0, 2)}
          </span>
        </span>
        {book.title.slice(2)}
      </h1>
      <p className="volume-header__english" lang="en">
        {book.englishTitle}
      </p>
      <p className="volume-header__edition">
        {grade ? `${grade}卷` : "学期待确认"}
      </p>
      <p className="volume-header__subtitle">
        {book.span} · {book.motto}
      </p>
      <p className="volume-header__purpose">{book.purpose}</p>
      <div className="volume-header__imprint">
        <span>{book.committee}</span>
        <span>{book.era}</span>
      </div>
    </section>
  );
}
