import { useRouteSearch } from "@/app/navigation";
import { useMemo } from "react";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { currentResult } from "./data";
import { useArchivePeople } from "./archive-people-data";
import type { ArchiveDetail } from "./record-detail-data";
import { characterMatcher } from "./record-matches";
import { PersonCard } from "./PersonCard";
import { PersonOverlay } from "./PersonOverlay";
import { Users } from "lucide-react";
import "./people.css";

export function RecordPeople({ detail }: { detail: ArchiveDetail }) {
  const search = useRouteSearch();
  const query = useArchivePeople(true);
  const people = currentResult(query);
  const linked = useMemo(
    () =>
      people?.filter(
        characterMatcher({
          ...detail.record,
          content: detail.version.body,
        }),
      ),
    [detail, people],
  );
  return (
    <section className="archive-record-people" aria-label="本卷相关人物">
      <h4>
        <Users size={16} aria-hidden="true" /> 本卷相关人物
      </h4>
      {query.isError ? (
        <ErrorState
          title="人物加载失败"
          onRetry={() => {
            void query.refetch();
          }}
        />
      ) : !linked ? (
        <LoadingState label="正在加载人物" />
      ) : (
        <>
          {linked.length ? (
            <ul className="archive-person-grid">
              {linked.map((person) => (
                <li key={person.id}>
                  <PersonCard person={person} />
                </li>
              ))}
            </ul>
          ) : (
            <p>未识别到相关人物。</p>
          )}
          <PersonOverlay candidates={linked} name={search.readingPerson} />
        </>
      )}
    </section>
  );
}
