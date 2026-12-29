import { useNavigate } from "react-router";
import { useRouteNavigate, useRouteSearch } from "@/app/navigation";
import { useArchiveHistoryState } from "./records-navigation";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { isKnownLegacyView } from "@/app/legacy-routing";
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
  parseRecordId,
  withoutRecordReader,
} from "./model";
import "./archive-home.css";
import "./archive-catalog.css";

import { Button } from "@/components/ui/button";
import { Shuffle } from "lucide-react";

const VolumeHeader = lazy(() =>
  import("./VolumeHeader").then(({ VolumeHeader }) => ({
    default: VolumeHeader,
  })),
);

const DeferredVolumeFooter = lazy(() => import("./DeferredVolumeFooter"));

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
const ArchiveTerms = lazy(() =>
  import("./ArchiveFilters").then((module) => ({
    default: module.ArchiveTerms,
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

export default function ArchiveHome() {
  const { snapshot } = useSession();
  const search = useRouteSearch();
  const navigate = useRouteNavigate();
  const back = useNavigate();
  const { archiveReaderEntry: originEntry } = useArchiveHistoryState();
  const archiveBrowser = useRef<HTMLElement>(null);
  const bookmarkReturn = useRef<number | undefined>(undefined);
  const useConfiguredGrade =
    !isKnownLegacyView(search.view) ||
    (search.view === "grade" && !isLegacyGrade(search.grade));
  const readingId = parseRecordId(search.readingRecord);
  const [mountedVolumeHeader, setMountedVolumeHeader] =
    useState<HTMLElement | null>(null);
  const bookVisible = !readingId || !!mountedVolumeHeader;
  const configuration = usePublicResource(
    useConfiguredGrade || (bookVisible && search.view !== "grade"),
    "public-grade",
    publicGrade,
  ).result;
  const grade =
    configuration.phase === "ready"
      ? configuration.data.defaultGrade
      : DEFAULT_GRADE;
  const state = getArchiveView(search, grade);
  const needsGrade = useConfiguredGrade && configuration.phase === "loading";
  const volumeGrade = state.grade ?? grade;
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
    // The lazy cover changes the height above the timeline when a direct
    // reader closes. Restore the bookmark only once its actual DOM is mounted.
    if (state.readingId !== undefined || !mountedVolumeHeader) return;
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
  }, [standaloneTimeline, state.readingId, mountedVolumeHeader]);

  function close() {
    if (originEntry === state.readingId) {
      void back(-1);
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
      <Reader key={state.readingId} id={state.readingId} close={close} />
    </Suspense>
  );

  return (
    <div className="archive-home">
      {bookVisible && (
        <Suspense
          fallback={
            <div className="volume-header-placeholder" aria-hidden="true" />
          }
        >
          <VolumeHeader grade={volumeGrade} ref={setMountedVolumeHeader} />
        </Suspense>
      )}
      {signedIn ? (
        <Suspense fallback={null}>
          <ScopedBanner />
        </Suspense>
      ) : (
        <CommemorationBanner
          item={commemoration.phase === "ready" ? commemoration.data : null}
        />
      )}
      <section className="archive-catalog" aria-label="卷目">
        <header className="archive-catalog__heading">
          <p lang="en">CONTENTS</p>
          <h2>卷目</h2>
        </header>
        <Suspense
          fallback={
            <div className="archive-filter-loading" aria-hidden="true" />
          }
        >
          <ArchiveFilters state={state} />
        </Suspense>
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
        {(state.view === "grade" ||
          state.view === "zhengshi" ||
          ((hasSorting || state.view === "latest") && !needsGrade)) && (
          <div className="archive-catalog__controls">
            {(state.view === "grade" || state.view === "zhengshi") && (
              <Suspense
                fallback={
                  <div className="archive-terms-loading" aria-hidden="true" />
                }
              >
                <ArchiveTerms state={state} />
              </Suspense>
            )}
            {(hasSorting || state.view === "latest") && !needsGrade && (
              <Suspense
                fallback={
                  <div
                    className="archive-ordering-loading"
                    aria-hidden="true"
                  />
                }
              >
                <RecordOrdering
                  state={state}
                  layoutOnly={state.view === "latest"}
                />
              </Suspense>
            )}
          </div>
        )}
      </section>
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
            description="当前栏目暂无可用内容。"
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
      {bookVisible && (
        <Suspense
          fallback={
            <div className="volume-footer-placeholder" aria-hidden="true" />
          }
        >
          <DeferredVolumeFooter grade={volumeGrade} />
        </Suspense>
      )}
      <BackToTop />
    </div>
  );
}
