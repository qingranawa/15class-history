import {
  useNavigate,
  useRouter,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { isKnownLegacyView, type LegacySearch } from "@/app/legacy-routing";
import { EmptyState, LoadingState } from "@/components/ui/states";
import {
  ArchiveListSkeleton,
  ArchiveStatsSkeleton,
  ChapterPageSkeleton,
  PeoplePageSkeleton,
} from "@/components/ui/page-skeletons";
import { useSession } from "@/session/session-context";
import { CommemorationBanner } from "./CommemorationBanner";
import { chapterView } from "./model";
import { ArchiveSearchEntry } from "./ArchiveSearchEntry";
import { lazyQuerySurface } from "@/api/lazy-query-surface";
import type { SearchFilter } from "./search-records";
import {
  publicCommemoration,
  publicGrade,
  publicRecords,
  usePublicResource,
} from "./public-home-data";
import {
  DEFAULT_GRADE,
  getArchiveView,
  isLegacyGrade,
  withoutRecordReader,
} from "./model";
import "./archive-home.css";

import { Button } from "@/components/ui/button";
import { Shuffle } from "lucide-react";

const RandomDialog = lazyQuerySurface(() =>
  import("./RandomReading").then((module) => module.RandomDialog),
);
const Reader = lazyQuerySurface(() =>
  import("./ArchiveReader").then((module) => module.ArchiveReader),
);
const Stats = lazyQuerySurface(() =>
  import("./ArchiveStats").then((module) => module.ArchiveStats),
);
const People = lazyQuerySurface(() =>
  import("./People").then((module) => module.PeopleDirectory),
);
const Sections = lazyQuerySurface(() =>
  import("./ReadingSections").then((module) => module.ReadingSections),
);
const ScopedListing = lazyQuerySurface(() =>
  import("./ScopedArchiveQueries").then(
    (module) => module.ScopedArchiveListing,
  ),
);
const ScopedBanner = lazyQuerySurface(() =>
  import("./ScopedArchiveQueries").then((module) => module.ScopedCommemoration),
);
const ArchiveFilters = lazy(() =>
  import("./ArchiveFilters").then((module) => ({
    default: module.ArchiveFilters,
  })),
);
const RecordOrdering = lazy(() =>
  import("./RecordOrdering").then((module) => ({
    default: module.RecordOrdering,
  })),
);
const ArchiveRecordListing = lazy(() =>
  import("./ArchiveRecordListing").then((module) => ({
    default: module.ArchiveRecordListing,
  })),
);

declare module "@tanstack/history" {
  interface HistoryState {
    archiveReaderEntry?: number;
    archiveReaderNeighbors?: {
      previousId?: number;
      nextId?: number;
      sequence?: number[];
    };
  }
}

function RandomEntry({
  reading,
  visible,
}: {
  reading: boolean;
  visible: boolean;
}) {
  const [open, setOpen] = useState(false);
  // The caller keys this entry to the session. Keep input only, never results.
  const [filter, setFilter] = useState<SearchFilter | null>(null);
  useEffect(() => {
    if (reading || !visible) setOpen(false);
  }, [reading, visible]);
  if (!visible) return null;
  return (
    <>
      <Button
        variant="unstyled"
        className="archive-random-trigger"
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Shuffle size={16} aria-hidden="true" /> 随机品读
      </Button>
      {open && !reading && (
        <Suspense fallback={<LoadingState label="正在打开随机品读" />}>
          <RandomDialog
            close={() => setOpen(false)}
            savedFilter={filter}
            setFilter={setFilter}
          />
        </Suspense>
      )}
    </>
  );
}

function BackToTop() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const update = () => setVisible(window.scrollY > 300);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  function returnToTop() {
    if (document.querySelector("dialog[open]")) return;
    document.getElementById("main-content")?.focus({ preventScroll: true });
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    window.scrollTo({ top: 0, behavior: reduced ? "instant" : "smooth" });
  }

  return (
    <Button
      variant="unstyled"
      type="button"
      className="archive-back-to-top"
      aria-label="返回顶部"
      disabled={!visible}
      onClick={returnToTop}
    >
      ↑
    </Button>
  );
}

export function ArchiveHome() {
  const { snapshot } = useSession();
  const search = useSearch({ from: "/" }) as LegacySearch;
  const router = useRouter();
  const navigate = useNavigate({ from: "/" });
  const originEntry = useRouterState({
    select: (state) => state.location.state.archiveReaderEntry,
  });
  const archiveBrowser = useRef<HTMLElement>(null);
  const bookmarkReturn = useRef<number | undefined>(undefined);
  const useConfiguredGrade =
    !isKnownLegacyView(search.view) ||
    (search.view === "grade" && !isLegacyGrade(search.grade));
  const configuration = usePublicResource(
    useConfiguredGrade,
    "public-grade",
    publicGrade,
  ).result;
  const grade =
    configuration.phase === "ready"
      ? configuration.data.defaultGrade
      : DEFAULT_GRADE;
  const state = getArchiveView(search, grade);
  const needsGrade = useConfiguredGrade && configuration.phase === "loading";
  const scope = `${snapshot.epoch}:${snapshot.status}:${snapshot.identity?.id ?? "guest"}`;
  const guest = snapshot.status === "anonymous";
  const signedIn = snapshot.status === "authenticated";
  const guestListing =
    guest &&
    !!state.type &&
    (state.view === "latest" || state.sort !== "characters");
  const type = state.type;
  const loadRecords = useCallback(
    (signal: AbortSignal) =>
      type
        ? publicRecords(type, signal)
        : Promise.reject(new Error("没有可用的史事分类")),
    [type],
  );
  const listing = usePublicResource(
    guestListing,
    `${scope}:${type}`,
    loadRecords,
  );
  const commemoration = usePublicResource(
    guest,
    scope,
    publicCommemoration,
  ).result;
  const chapter = chapterView(state.view);
  const hasSorting = !!state.type && state.view !== "latest";

  useEffect(() => {
    document.title = "15班史记 · 数字班史与档案";
  }, []);

  const standaloneTimeline =
    state.view === "timeline" &&
    search.reading === undefined &&
    search.readingId === undefined;

  useEffect(() => {
    if (!standaloneTimeline) {
      bookmarkReturn.current = undefined;
      return;
    }
    if (state.readingId !== undefined) return;
    const returningId = bookmarkReturn.current;
    bookmarkReturn.current = undefined;
    // Direct bookmarks have no invoking element for the native dialog to restore.
    // Let the reader unmount before focusing, and leave any existing focus alone.
    if (returningId === undefined || document.activeElement !== document.body)
      return;
    const section = archiveBrowser.current;
    const card = section?.querySelector<HTMLAnchorElement>(
      `.chapter-timeline a[data-archive-record-id="${returningId}"]`,
    );
    const heading = section?.querySelector<HTMLElement>(
      ".chapter-section > h2",
    );
    (card ?? heading)?.focus();
  }, [standaloneTimeline, state.readingId]);

  function close() {
    if (originEntry === state.readingId) {
      router.history.back();
      return;
    }
    if (standaloneTimeline) bookmarkReturn.current = state.readingId;
    void navigate({
      to: "/",
      search: withoutRecordReader,
      replace: true,
      resetScroll: false,
    });
  }

  const recordOverlay = state.readingId && (
    <Suspense fallback={<LoadingState label="正在打开阅读页" />}>
      <Reader
        key={state.readingId}
        id={state.readingId}
        close={close}
      />
    </Suspense>
  );

  return (
    <div className="archive-home">
      <header className="archive-hero">
        <div>
          <span className="archive-eyebrow">2025级十五班 · 数字班史</span>
          <h1>15班史记</h1>
          <p>七上至九下 · 英雄志与荒诞事</p>
        </div>
        <div className="archive-hero-aside">
          <span>{chapter ? "当前栏目" : "当前卷"}</span>
          <strong>{state.grade ?? state.label}</strong>
          <p>
            从教室里的第一声喧闹开始，记录每一个名字、每一次事件，以及它们在时间里的位置。
          </p>
        </div>
      </header>
      {signedIn ? (
        <Suspense fallback={null}>
          <ScopedBanner />
        </Suspense>
      ) : (
        <CommemorationBanner
          item={commemoration.phase === "ready" ? commemoration.data : null}
        />
      )}
      <div className="archive-actions">
        <ArchiveSearchEntry
          key={`${snapshot.epoch}:${snapshot.identity?.id ?? "guest"}`}
          reading={
            !!state.readingId || !!search.reading || !!search.readingPerson
          }
        />
        <RandomEntry
          key={scope}
          reading={!!state.readingId}
          visible={state.view !== "characters" && !chapter}
        />
      </div>
      <Suspense
        fallback={<div className="archive-filter-loading" aria-hidden="true" />}
      >
        <ArchiveFilters state={state} />
      </Suspense>
      {(hasSorting || state.view === "latest") && !needsGrade && (
        <Suspense
          fallback={
            <div className="archive-ordering-loading" aria-hidden="true" />
          }
        >
          <RecordOrdering state={state} layoutOnly={state.view === "latest"} />
        </Suspense>
      )}
      <section
        ref={archiveBrowser}
        aria-label={state.label}
        className="archive-browser"
      >
        {chapter ? (
          <Suspense fallback={<ChapterPageSkeleton />}>
            <Sections
              key={chapter}
              view={chapter}
              search={search}
              recordOverlay={recordOverlay}
            />
          </Suspense>
        ) : state.view === "stats" ? (
          <Suspense fallback={<ArchiveStatsSkeleton />}>
            <Stats />
          </Suspense>
        ) : state.view === "characters" ? (
          <Suspense fallback={<PeoplePageSkeleton />}>
            <People search={search} reading={!!state.readingId} />
          </Suspense>
        ) : !state.type ? (
          <EmptyState
            title={state.label}
            description="这部分仍由旧版班史提供，尚未迁入此版。"
          />
        ) : needsGrade || (!guest && !signedIn) ? (
          <ArchiveListSkeleton grid={state.grid} />
        ) : guestListing ? (
          <Suspense fallback={<ArchiveListSkeleton grid={state.grid} />}>
            <ArchiveRecordListing
              state={state}
              loading={listing.result.phase === "loading"}
              error={listing.result.phase === "error"}
              retry={listing.retry}
              data={
                listing.result.phase === "ready"
                  ? { records: listing.result.data, characters: [] }
                  : undefined
              }
            />
          </Suspense>
        ) : (
          <Suspense fallback={<ArchiveListSkeleton grid={state.grid} />}>
            <ScopedListing state={state} />
          </Suspense>
        )}
      </section>
      {!chapter && recordOverlay}
      <BackToTop />
    </div>
  );
}
