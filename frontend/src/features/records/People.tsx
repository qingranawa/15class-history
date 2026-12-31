import { Breadcrumb } from "@/components/shared/Breadcrumb";
import { Link, useNavigate } from "react-router";
import { useRouteNavigate, useRouteSearch } from "@/app/navigation";
import {
  ALL_RECORDS_HREF,
  useArchiveHref,
  useArchiveHistoryState,
} from "./records-navigation";
import { lazy, Suspense, useMemo, useState } from "react";
import {
  updateLegacyViewSearch,
  type LegacySearch,
} from "@/app/legacy-routing";
import { useSession } from "@/session/session-context";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { PeoplePageSkeleton } from "@/components/ui/page-skeletons";
import { currentResult, useArchiveCatalogue, type ArchiveRecord } from "./data";
import { useArchivePeople, type ArchivePerson } from "./archive-people-data";
import type { ArchiveDetail } from "./record-detail-data";
import { withoutRecordReader } from "./model";
import { characterMatcher } from "./record-matches";
import { MasonryList } from "@/components/ui/masonry-list";
import { PersonCard, personDescription as description } from "./PersonCard";
import "./people.css";

import { FieldSelect } from "@/components/ui/select";
import { ArrowDown, ArrowUp, BookOpen, Network, Users } from "lucide-react";

import { Button } from "@/components/ui/button";

const Graph = lazy(() =>
  import("./PeopleGraph").then(({ PeopleGraph }) => ({ default: PeopleGraph })),
);

const QuickPersonEdit = lazy(() =>
  import("@/features/admin/CharactersWorkspace").then(
    ({ QuickPersonEdit }) => ({ default: QuickPersonEdit }),
  ),
);

function PersonCards({
  people,
  directory = false,
}: {
  people: ArchivePerson[];
  directory?: boolean;
}) {
  if (directory) {
    return (
      <MasonryList className="people-masonry">
        {people.map((person) => (
          <PersonCard key={person.id} person={person} directory />
        ))}
      </MasonryList>
    );
  }
  return (
    <ul className="archive-person-grid">
      {people.map((person) => (
        <li key={person.id}>
          <PersonCard person={person} />
        </li>
      ))}
    </ul>
  );
}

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

function PersonOverlay({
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
            <PersonCards people={linked} />
          ) : (
            <p>未识别到相关人物。</p>
          )}
          <PersonOverlay candidates={linked} name={search.readingPerson} />
        </>
      )}
    </section>
  );
}

function sortedPeople(
  people: ArchivePerson[],
  records: ArchiveRecord[],
  sort: string,
  descending: boolean,
) {
  const counts = new Map<number, number>();
  if (sort === "popularity") {
    for (const row of records) {
      const matches = characterMatcher(row);
      for (const person of people) {
        if (matches(person))
          counts.set(person.id, (counts.get(person.id) ?? 0) + 1);
      }
    }
  }
  return [...people].sort((a, b) => {
    const compare =
      sort === "alphabet"
        ? a.name.toLowerCase().localeCompare(b.name.toLowerCase(), "zh-CN")
        : sort === "descLength"
          ? description(a).length - description(b).length
          : (counts.get(a.id) ?? 0) - (counts.get(b.id) ?? 0);
    return descending ? -compare : compare;
  });
}

export function PeopleDirectory({
  search,
  reading,
}: {
  search: LegacySearch;
  reading: boolean;
}) {
  const navigate = useRouteNavigate();
  const [chart, setChart] = useState(false);
  const sort =
    search.sort === "alphabet" || search.sort === "descLength"
      ? search.sort
      : "popularity";
  const descending = search.order !== "asc";
  const peopleQuery = useArchivePeople(true);
  const recordsQuery = useArchiveCatalogue(sort === "popularity");
  const people = currentResult(peopleQuery);
  const records = currentResult(recordsQuery);
  const sorted = useMemo(() => {
    if (!people || (sort === "popularity" && !records)) return;
    return sortedPeople(people, records ?? [], sort, descending);
  }, [people, records, sort, descending]);
  const failed = peopleQuery.isError
    ? peopleQuery
    : sort === "popularity" && recordsQuery.isError
      ? recordsQuery
      : null;

  function openPerson(id: number) {
    const person = people?.find((item) => item.id === id);
    setChart(false);
    if (!person) return;
    void navigate({
      to: "/",
      resetScroll: false,
      state: { archivePersonEntry: id },
      search: (previous) => ({
        ...withoutRecordReader(previous),
        readingPerson: person.name,
      }),
    });
  }

  function change(nextSort: string, reverse: boolean) {
    void navigate({
      to: "/",
      resetScroll: false,
      search: (previous) => ({
        ...updateLegacyViewSearch(withoutRecordReader(previous), "characters"),
        sort: nextSort,
        order: reverse ? "desc" : "asc",
      }),
    });
  }

  return (
    <>
      <div className="archive-sort" role="group" aria-label="人物排序">
        <div className="people-sort__controls">
          <span>排序：</span>
          <FieldSelect
            label="人物排序方式"
            value={sort}
            onChange={(next) => change(next, descending)}
            options={[
              ["popularity", "最热门（涉及史事）"],
              ["alphabet", "首字母"],
              ["descLength", "详情字数"],
            ]}
          />
          <Button
            variant="outline"
            type="button"
            onClick={() => change(sort, !descending)}
          >
            {descending ? <ArrowDown size={16} /> : <ArrowUp size={16} />}
            {descending ? "降序" : "升序"}
          </Button>
        </div>
        <Button
          variant="outline"
          type="button"
          aria-haspopup="dialog"
          onClick={() => setChart(true)}
        >
          <Network size={16} />
          关系图谱
        </Button>
      </div>
      {failed ? (
        <ErrorState
          variant="editorial"
          title="人物加载失败"
          onRetry={() => {
            void failed.refetch();
          }}
        />
      ) : !sorted ? (
        <PeoplePageSkeleton />
      ) : (
        <>
          {sorted.length ? (
            <PersonCards people={sorted} directory />
          ) : (
            <EmptyState
              variant="editorial"
              eyebrow="相关人物 · 档案待续"
              title="尚无相关人物"
              description="当前公开档案中暂无相关人物。"
              action={<Link to={ALL_RECORDS_HREF}>浏览正史</Link>}
            />
          )}
          {!reading && (
            <PersonOverlay name={search.readingPerson} candidates={sorted} />
          )}
        </>
      )}
      {chart && !reading && !search.readingPerson && (
        <Suspense fallback={<LoadingState label="正在打开关系图谱" />}>
          <Graph close={() => setChart(false)} onPerson={openPerson} />
        </Suspense>
      )}
    </>
  );
}
