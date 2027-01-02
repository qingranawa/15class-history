import { Breadcrumb } from "@/components/shared/Breadcrumb";
import { Link } from "react-router";
import { useArchiveHref, useArchiveHistoryState } from "./records-navigation";
import { Dialog } from "@/components/ui/dialog";
import { lazy, Suspense, useEffect, useState } from "react";
import { useSession } from "@/session/session-context";
import { ArrowLeft, ArrowRight } from "lucide-react";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  Skeleton,
} from "@/components/ui/states";
import { ApiError } from "@/api/client";
import { currentResult } from "./data";
import {
  useRecordDetail,
  type useSelectedRecordDetail,
} from "./record-detail-data";
import { RecordRelations } from "./RecordRelations";
import { RecordVersions } from "./RecordVersions";
import "./archive-reader.css";

const RecordPeople = lazy(() =>
  import("./People").then(({ RecordPeople }) => ({ default: RecordPeople })),
);

const ShareRecord = lazy(() =>
  import("./ShareRecord").then(({ ShareRecord }) => ({ default: ShareRecord })),
);
const OnlineComments = lazy(() =>
  import("./LocalComments").then(({ OnlineComments }) => ({
    default: OnlineComments,
  })),
);
const QuickRecordEdit = lazy(() =>
  import("@/features/admin/QuickRecordEdit").then(({ QuickRecordEdit }) => ({
    default: QuickRecordEdit,
  })),
);

function ReadingProgress() {
  const [value, setValue] = useState(0);
  useEffect(() => {
    const dialog = document.querySelector<HTMLDialogElement>(
      "dialog.archive-reader[open]",
    );
    if (!dialog) return;
    const update = () => {
      const range = dialog.scrollHeight - dialog.clientHeight;
      setValue(
        range > 0
          ? Math.min(
              100,
              Math.max(0, Math.round((dialog.scrollTop / range) * 100)),
            )
          : 0,
      );
    };
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    update();
    dialog.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(schedule);
    observer?.observe(dialog);
    const content = dialog.querySelector(".ui-dialog__content");
    if (content) observer?.observe(content);
    return () => {
      dialog.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <div
      className="archive-reading-progress"
      role="progressbar"
      aria-label="阅读进度"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
    >
      <span style={{ width: `${value}%` }} />
    </div>
  );
}

function ReaderSkeleton() {
  return (
    <div
      className="archive-reader-skeleton"
      role="status"
      aria-label="正在读取史事"
      aria-busy="true"
    >
      <Skeleton className="archive-reader-skeleton__title" />
      <div className="archive-reader-skeleton__meta">
        <Skeleton />
        <Skeleton />
        <Skeleton />
      </div>
      <div className="archive-reader-skeleton__body">
        {["a", "b", "c", "d", "e", "f"].map((key, index) => (
          <Skeleton
            key={key}
            className={`archive-reader-skeleton__line archive-reader-skeleton__line--${index % 3}`}
          />
        ))}
      </div>
      <Skeleton className="archive-reader-skeleton__commentary" />
      <Skeleton className="archive-reader-skeleton__notes" />
    </div>
  );
}

function NeighborLink({
  id,
  direction,
  previousId,
  nextId,
  sequence,
}: {
  id: number | undefined;
  direction: "previous" | "next";
  previousId?: number | undefined;
  nextId?: number | undefined;
  sequence?: number[] | undefined;
}) {
  const directionIcon =
    direction === "previous" ? (
      <ArrowLeft size={15} aria-hidden="true" />
    ) : (
      <ArrowRight size={15} aria-hidden="true" />
    );
  if (!id)
    return (
      <span
        className="archive-reader-neighbor is-disabled"
        aria-disabled="true"
      >
        <span className="archive-reader-neighbor__label">
          <small>{direction === "previous" ? "上一篇" : "下一篇"}</small>
          {directionIcon}
        </span>
        <span>{direction === "previous" ? "已到篇首" : "已到篇末"}</span>
      </span>
    );
  return (
    <NeighborLinkTarget
      id={id}
      direction={direction}
      previousId={previousId}
      nextId={nextId}
      sequence={sequence}
    />
  );
}

function NeighborLinkTarget({
  id,
  direction,
  previousId,
  nextId,
  sequence,
}: {
  id: number;
  direction: "previous" | "next";
  previousId?: number | undefined;
  nextId?: number | undefined;
  sequence?: number[] | undefined;
}) {
  const href = useArchiveHref();
  const directionIcon =
    direction === "previous" ? (
      <ArrowLeft size={15} aria-hidden="true" />
    ) : (
      <ArrowRight size={15} aria-hidden="true" />
    );
  const query = useRecordDetail(id);
  const detail = currentResult(query);
  if (!detail || query.isError)
    return (
      <span
        className="archive-reader-neighbor is-disabled"
        aria-disabled="true"
      >
        <span className="archive-reader-neighbor__label">
          <small>{direction === "previous" ? "上一篇" : "下一篇"}</small>
          {directionIcon}
        </span>
        <span>暂不可访问</span>
      </span>
    );
  return (
    <Link
      className="archive-reader-neighbor"
      to={href((previous) => ({ ...previous, readingRecord: id }))}
      replace
      preventScrollReset
      onClick={(event) => {
        const approval = new Event("archive-reader-before-change", {
          cancelable: true,
        });
        window.dispatchEvent(approval);
        if (approval.defaultPrevented) event.preventDefault();
      }}
      state={{
        archiveReaderEntry: id,
        archiveReaderNeighbors: {
          ...(previousId ? { previousId } : {}),
          ...(nextId ? { nextId } : {}),
          ...(sequence ? { sequence } : {}),
        },
      }}
    >
      <span className="archive-reader-neighbor__label">
        <small>{direction === "previous" ? "上一篇" : "下一篇"}</small>
        {directionIcon}
      </span>
      <span>{detail.record.title}</span>
    </Link>
  );
}

function NeighborNavigation({
  currentId,
  previousId,
  nextId,
  sequence,
}: {
  currentId: number;
  previousId?: number | undefined;
  nextId?: number | undefined;
  sequence?: number[] | undefined;
}) {
  const index = sequence?.indexOf(currentId) ?? -1;
  const resolvedPreviousId = index >= 0 ? sequence?.[index - 1] : previousId;
  const resolvedNextId = index >= 0 ? sequence?.[index + 1] : nextId;
  return (
    <nav className="archive-reader-neighbors" aria-label="连续阅读">
      <NeighborLink
        id={resolvedPreviousId}
        direction="previous"
        previousId={index > 1 ? sequence?.[index - 2] : undefined}
        nextId={currentId}
        sequence={sequence}
      />
      <NeighborLink
        id={resolvedNextId}
        direction="next"
        previousId={currentId}
        nextId={index >= 0 ? sequence?.[index + 2] : undefined}
        sequence={sequence}
      />
    </nav>
  );
}

export function ArchiveReader({
  id,
  close,
  query,
}: {
  id: number;
  close: () => void;
  query: ReturnType<typeof useSelectedRecordDetail>;
}) {
  const { snapshot } = useSession();
  const supervisor = [
    "SupervisorGeneral",
    "DeputySupervisor",
    "Chairperson",
    "ExecutiveDeputyChair",
  ].includes(snapshot.identity?.role ?? "");
  const result = currentResult(query);
  const { archiveReaderNeighbors: routeNeighbors } = useArchiveHistoryState();
  const sequence = routeNeighbors?.sequence;
  const routeIndex = sequence?.indexOf(id) ?? -1;
  const previousId =
    routeIndex >= 0 ? sequence?.[routeIndex - 1] : routeNeighbors?.previousId;
  const nextId =
    routeIndex >= 0 ? sequence?.[routeIndex + 1] : routeNeighbors?.nextId;
  const restricted =
    query.error instanceof ApiError && [401, 403].includes(query.error.status);
  const missing = query.error instanceof ApiError && query.error.status === 404;
  return (
    <Dialog
      title="史事详情"
      presentation="reader"
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <ReadingProgress />
      <Breadcrumb
        className="archive-record-breadcrumb"
        parents={
          result
            ? [
                {
                  label: { zhengshi: "正史", waishi: "外史", xishi: "戏史" }[
                    result.record.type
                  ],
                  to: "/?view=" + result.record.type,
                },
              ]
            : []
        }
        current={result?.record.title ?? "史事详情"}
      />
      {result ? (
        <>
          <RecordVersions
            detail={result}
            editEntry={
              supervisor ? (
                <Suspense fallback={null}>
                  <QuickRecordEdit key={id} id={id} />
                </Suspense>
              ) : undefined
            }
          />
          <div className="archive-reader-supplements">
            <Suspense fallback={<LoadingState label="正在加载人物" />}>
              <RecordPeople detail={result} />
            </Suspense>
            <RecordRelations id={result.record.id} />
            {result.record.access_level === 0 && (
              <Suspense fallback={null}>
                <ShareRecord key={`${snapshot.epoch}:${id}`} recordId={id} />
              </Suspense>
            )}
            <Suspense fallback={null}>
              <OnlineComments
                key={`${snapshot.epoch}:${id}:${query.dataUpdatedAt}`}
                detail={result}
              />
            </Suspense>
          </div>
          <NeighborNavigation
            currentId={id}
            previousId={previousId}
            nextId={nextId}
            sequence={sequence}
          />
          <nav className="archive-reader-links" aria-label="阅读页辅助导航">
            <Link to="/principle">编纂宪章</Link>
            <Link to="/joinus">加入我们</Link>
            <Link to={`/rights/ticket/objection?record=${result.record.id}`}>
              权利保障与异议举报
            </Link>
          </nav>
        </>
      ) : query.isFetching || query.isPending ? (
        <ReaderSkeleton />
      ) : restricted ? (
        <ErrorState
          title="当前账户无权访问此史事"
          description="请登录适用账户后重试。"
          recovery={<Link to="/login">登录账户</Link>}
        />
      ) : missing ? (
        <EmptyState
          title="史事暂不可访问"
          description="该记录可能已被移除或调整可见范围。"
        />
      ) : (
        <ErrorState
          title="史事加载失败"
          onRetry={() => {
            void query.refetch();
          }}
        />
      )}
    </Dialog>
  );
}
