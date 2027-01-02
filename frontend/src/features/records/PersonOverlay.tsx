import { Breadcrumb } from "@/components/shared/Breadcrumb";
import { Link, useNavigate } from "react-router";
import { useRouteNavigate } from "@/app/navigation";
import { useArchiveHref, useArchiveHistoryState } from "./records-navigation";
import { lazy, Suspense, useMemo } from "react";
import { useSession } from "@/session/session-context";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { currentResult, useArchiveCatalogue } from "./data";
import type { ArchivePerson } from "./archive-people-data";
import { withoutRecordReader } from "./model";
import { characterMatcher } from "./record-matches";
import { personDescription as description } from "./PersonCard";
import { BookOpen } from "lucide-react";
import "./people.css";

const QuickPersonEdit = lazy(() =>
  import("@/features/admin/CharactersWorkspace").then(
    ({ QuickPersonEdit }) => ({ default: QuickPersonEdit }),
  ),
);

function PersonRecords({ person }: { person: ArchivePerson }) {
  const href = useArchiveHref();
  const query = useArchiveCatalogue();
  const catalogue = currentResult(query);
  const records = useMemo(
    () => catalogue?.filter((row) => characterMatcher(row)(person)),
    [catalogue, person],
  );
  if (query.isError) {
    return (
      <ErrorState
        title="相关史事加载失败"
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
  if (!records) return <LoadingState label="正在读取相关史事" />;
  if (!records.length) return <p>未发现相关史事。</p>;
  const sequence = records.map(({ id }) => id);
  return (
    <ul className="archive-person-records">
      {records.map((row) => (
        <li key={row.id}>
          <Link
            to={href((previous) => ({
              ...withoutRecordReader(previous),
              readingRecord: row.id,
            }))}
            preventScrollReset
            state={{
              archiveReaderEntry: row.id,
              archiveReaderNeighbors: { sequence },
            }}
          >
            {row.title}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function PersonOverlay({
  name,
  candidates,
}: {
  name: unknown;
  candidates: ArchivePerson[];
}) {
  const { snapshot } = useSession();
  const supervisor = [
    "SupervisorGeneral",
    "DeputySupervisor",
    "Chairperson",
    "ExecutiveDeputyChair",
  ].includes(snapshot.identity?.role ?? "");
  const navigate = useRouteNavigate();
  const back = useNavigate();
  const { archivePersonEntry: entry } = useArchiveHistoryState();
  if (typeof name !== "string" || !name) return null;
  const matches = candidates.filter((item) => item.name === name);
  // Only restore a person belonging to this record. Ambiguous names in old
  // links must not be guessed; in-app entries also carry the selected ID.
  const person = entry
    ? matches.find((item) => item.id === entry)
    : matches.length === 1
      ? matches[0]
      : undefined;

  function close() {
    if (entry) void back(-1);
    else
      void navigate({
        to: "/",
        replace: true,
        resetScroll: false,
        search: (previous) => {
          const next = { ...previous };
          delete next.readingPerson;
          return next;
        },
      });
  }

  return (
    <Dialog
      open
      title="人物详情"
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      {person ? (
        <article className="archive-person-detail">
          <Breadcrumb
            parents={[{ label: "相关人物", to: "/?view=characters" }]}
            current={person.name}
          />
          <h3>{person.name}</h3>
          {supervisor && (
            <Suspense fallback={null}>
              <QuickPersonEdit id={person.id} />
            </Suspense>
          )}
          {!!person.nicknames?.length && (
            <p className="archive-aliases">{person.nicknames.join(" · ")}</p>
          )}
          <p>
            <strong>性别：</strong>
            {person.gender || "未知"}
          </p>
          <p>
            <strong>第一次入史年龄：</strong>
            {person.firstAge || person.first_age || "不详"}
          </p>
          <p>
            <strong>特征：</strong>
            {person.traits || "无"}
          </p>
          {description(person) && (
            <p className="archive-person-description">{description(person)}</p>
          )}
          <section aria-label="出现的史事">
            <h4>
              <BookOpen size={16} aria-hidden="true" /> 出现的史事
            </h4>
            <PersonRecords person={person} />
          </section>
        </article>
      ) : (
        <EmptyState title="人物暂不可访问" />
      )}
    </Dialog>
  );
}
