import { Link } from "react-router";
import { useRouteNavigate } from "@/app/navigation";
import { ALL_RECORDS_HREF } from "./records-navigation";
import { lazy, Suspense, useMemo, useState } from "react";
import {
  updateLegacyViewSearch,
  type LegacySearch,
} from "@/app/legacy-routing";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { PeoplePageSkeleton } from "@/components/ui/page-skeletons";
import { currentResult, useArchiveCatalogue, type ArchiveRecord } from "./data";
import { useArchivePeople, type ArchivePerson } from "./archive-people-data";
import { withoutRecordReader } from "./model";
import { characterMatcher } from "./record-matches";
import { MasonryList } from "@/components/ui/masonry-list";
import { PersonCard, personDescription as description } from "./PersonCard";
import { PersonOverlay } from "./PersonOverlay";
import "./people.css";

import { FieldSelect } from "@/components/ui/select";
import { ArrowDown, ArrowUp, Network } from "lucide-react";

import { Button } from "@/components/ui/button";

const Graph = lazy(() =>
  import("./PeopleGraph").then(({ PeopleGraph }) => ({ default: PeopleGraph })),
);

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
            <MasonryList className="people-masonry">
              {sorted.map((person) => (
                <PersonCard key={person.id} person={person} directory />
              ))}
            </MasonryList>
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
