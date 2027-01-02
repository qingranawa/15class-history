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
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import {
  ArchiveListSkeleton,
  ArchiveStatsSkeleton,
  ChapterPageSkeleton,
  PeoplePageSkeleton,
} from "@/components/ui/page-skeletons";
import { useSession } from "@/session/session-context";
import { CommemorationBanner } from "./CommemorationBanner";
import { chapterView } from "./model";
import { lazyQuerySurface } from "@/api/lazy-query-surface";
import {
  publicCommemoration,
  publicGrade,
  publicRecords,
  usePublicResource,
} from "./public-home-data";
import {
  getArchiveView,
  isLegacyGrade,
  parseRecordId,
  withoutRecordReader,
} from "./model";
import "./archive-home.css";

import { Button } from "@/components/ui/button";

const VolumeHeader = lazy(() =>
  import("./VolumeHeader").then(({ VolumeHeader }) => ({
    default: VolumeHeader,
  })),
);

const ImportantPublications = lazy(
  () => import("@/features/publications/ImportantPublications"),
);

const DeferredVolumeFooter = lazy(() => import("./DeferredVolumeFooter"));
// A cold bookmark has no interactive catalogue behind its reader. Once the
// homepage's book is mounted, keep the same catalogue through reader visits.
const ArchiveCatalog = lazy(() => import("./ArchiveCatalog"));

const Reader = lazyQuerySurface(() =>
  import("./ArchiveReaderEntry").then((module) => module.ArchiveReaderEntry),
);
const Stats = lazyQuerySurface(() =>
  import("./ArchiveStats").then((module) => module.ArchiveStats),
);
const People = lazyQuerySurface(() =>
  import("./PeopleDirectory").then((module) => module.PeopleDirectory),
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
const ArchiveRecordListing = lazy(() =>
  import("./ArchiveRecordListing").then((module) => ({
    default: module.ArchiveRecordListing,
  })),
);

function BackToTop() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const footer = document.querySelector(".site-footer");
    const intersectsViewport = () => {
      const bounds = footer?.getBoundingClientRect();
      return !!bounds && bounds.top < window.innerHeight && bounds.bottom > 0;
    };
    let footerVisible = intersectsViewport();
    const update = () => {
      if (!observer) footerVisible = intersectsViewport();
      setVisible(window.scrollY > 300 && !footerVisible);
    };
    const observer =
      footer && "IntersectionObserver" in window
        ? new IntersectionObserver(([entry]) => {
            footerVisible = !!entry?.isIntersecting;
            update();
          })
        : null;
    if (footer) observer?.observe(footer);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", update);
    };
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
  // Home-origin readers keep their catalogue even if the lazy volume header
  // has not resolved yet. Only a cold bookmark defers its first mount.
  const [catalogStarted, setCatalogStarted] = useState(() => !readingId);
  useEffect(() => {
    if (!readingId) setCatalogStarted(true);
  }, [readingId]);
  const showCatalog = !readingId || catalogStarted;
  const configurationRead = usePublicResource(
    useConfiguredGrade || (bookVisible && search.view !== "grade"),
    "public-grade",
    publicGrade,
  );
  const configuration = configurationRead.result;
  const grade =
    configuration.phase === "ready"
      ? configuration.data.defaultGrade
      : undefined;
  const state = getArchiveView(search, grade);
  const needsGrade = useConfiguredGrade && configuration.phase !== "ready";
  const configurationError =
    useConfiguredGrade && configuration.phase === "error";
  const configurationRefreshError =
    configuration.phase === "ready" && configuration.refreshError;
  const volumeGrade = state.grade ?? grade;
  const scope = `${snapshot.epoch}:${snapshot.status}:${snapshot.identity?.id ?? "guest"}`;
  const guest = snapshot.status === "anonymous";
  const signedIn = snapshot.status === "authenticated";
  // While identity is still being verified, the only permitted listing is the
  // explicitly credential-free public projection. Scope changes discard it
  // before any authenticated listing is allowed to appear.
  const publicWhileRestoring = snapshot.status === "restoring";
  const guestListing =
    (guest || publicWhileRestoring) &&
    !!state.type &&
    (state.view === "latest" || state.sort !== "characters");
  const type = state.type;
  // Only an explicitly selected semester may narrow this public request.
  // The unconfigured initial view keeps its original read, even when its
  // default semester arrives later. The authenticated catalogue is unchanged.
  const publicGradeFilter =
    search.view === "grade" && isLegacyGrade(search.grade)
      ? search.grade
      : undefined;
  const loadRecords = useCallback(
    (signal: AbortSignal) =>
      type
        ? publicRecords(type, signal, publicGradeFilter)
        : Promise.reject(new Error("没有可用的史事分类")),
    [type, publicGradeFilter],
  );
  const listing = usePublicResource(
    guestListing,
    `${scope}:${type}:${publicGradeFilter ?? "all"}`,
    loadRecords,
  );
  const commemoration = usePublicResource(
    guest,
    scope,
    publicCommemoration,
  ).result;
  const chapter = chapterView(state.view);
  const sectionTitle =
    state.view === "grade" || state.view === "zhengshi"
      ? "正史"
      : state.view === "latest"
        ? "最新"
        : state.view === "stats"
          ? "班史统计"
          : state.label;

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
      ".archive-section-heading",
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
      {bookVisible && (
        <Suspense fallback={null}>
          <ImportantPublications />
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
      {showCatalog && (
        <Suspense
          fallback={
            <div className="archive-catalog-placeholder">
              <LoadingState label="正在打开卷目" />
            </div>
          }
        >
          <ArchiveCatalog
            state={state}
            scope={scope}
            searchKey={`${snapshot.epoch}:${snapshot.identity?.id ?? "guest"}`}
            reading={
              !!state.readingId || !!search.reading || !!search.readingPerson
            }
            randomVisible={state.view !== "characters" && !chapter}
            needsGrade={needsGrade}
          />
        </Suspense>
      )}
      <section
        ref={archiveBrowser}
        aria-label={state.label}
        className="archive-browser"
      >
        <h2
          className="archive-section-heading"
          tabIndex={state.view === "timeline" ? -1 : undefined}
        >
          {sectionTitle}
        </h2>
        {configurationRefreshError && (
          <p className="archive-list-refresh-note" role="status">
            默认学期更新失败，仍显示上次确认的学期。
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={configurationRead.retry}
            >
              重试
            </Button>
          </p>
        )}
        {configurationError ? (
          <ErrorState
            variant="editorial"
            title="默认学期读取失败"
            description="请重试，或选择明确的学期。"
            onRetry={configurationRead.retry}
          />
        ) : chapter ? (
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
        ) : needsGrade || (!guestListing && !guest && !signedIn) ? (
          <ArchiveListSkeleton grid={state.grid} />
        ) : guestListing ? (
          <Suspense fallback={<ArchiveListSkeleton grid={state.grid} />}>
            <ArchiveRecordListing
              state={state}
              loading={listing.result.phase === "loading"}
              error={listing.result.phase === "error"}
              refreshError={
                listing.result.phase === "ready" &&
                !!listing.result.refreshError
              }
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
