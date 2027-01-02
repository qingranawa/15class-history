import type { LegacyGrade } from "@/app/legacy-routing";
import { volumeIdentity as book } from "@/components/shared/volume-identity";
import "./volume-footer.css";

export function VolumeFooter({ grade }: { grade: LegacyGrade | undefined }) {
  return (
    <div className="volume-footer volume-cover">
      <div className="volume-footer__frame">
        <div className="volume-footer__composition">
          <h2 className="volume-footer__title">{book.verticalTitle}</h2>
          <p className="volume-footer__committee">{book.committee}</p>
          <p className="volume-footer__edition">
            {grade ? `${grade}卷` : "学期待确认"}
          </p>
          <div className="volume-footer__side">
            <p className="volume-footer__seal">{book.era}</p>
            <p className="volume-footer__motto">{book.motto}</p>
          </div>
        </div>
      </div>
      <p className="volume-footer__caption">
        {book.span} · {book.medium}
      </p>
    </div>
  );
}
