import { Dialog } from "@/components/ui/dialog";
import { lazy, Suspense } from "react";
import { useSession } from "@/session/session-context";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { ApiError } from "@/api/client";
import { currentResult } from "./data";
import { useRecordDetail } from "./record-detail-data";
import { RecordPeople } from "./People";
import { RecordRelations } from "./RecordRelations";
import { RecordVersions } from "./RecordVersions";
import "./archive-reader.css";

const ShareRecord = lazy(() => import("./ShareRecord").then(({ ShareRecord }) => ({ default: ShareRecord })));
const LocalComments = lazy(() => import("./LocalComments").then(({ LocalComments }) => ({ default: LocalComments })));
const QuickRecordEdit = lazy(() => import("@/features/admin/QuickRecordEdit")
  .then(({ QuickRecordEdit }) => ({ default: QuickRecordEdit })));

export function ArchiveReader({ id, close }: { id: number; close: () => void }) {
  const { snapshot } = useSession();
  const supervisor = ["SupervisorGeneral", "DeputySupervisor", "Chairperson", "ExecutiveDeputyChair"].includes(snapshot.identity?.role ?? "");
  const query = useRecordDetail(id);
  const result = currentResult(query);
  const hidden = query.error instanceof ApiError && [401, 403, 404].includes(query.error.status);
  return (
    <Dialog
      title="史事详情"
      presentation="reader"
      open
      onOpenChange={(open) => { if (!open) close(); }}
    >
      {result ? (
        <>
          {supervisor && <Suspense fallback={null}><QuickRecordEdit key={id} id={id} /></Suspense>}
          <RecordVersions detail={result} />
          <RecordPeople detail={result} />
          <RecordRelations id={result.record.id} />
          {result.record.access_level === 0 && (
            <Suspense fallback={null}><ShareRecord key={`${snapshot.epoch}:${id}`} recordId={id} /></Suspense>
          )}
          <Suspense fallback={null}><LocalComments key={`${snapshot.epoch}:${id}:${query.dataUpdatedAt}`} detail={result} /></Suspense>
          <nav className="archive-reader-links" aria-label="阅读页辅助导航">
            <a href="/disclaimer.html">免责声明</a>
            <a href="/joinus.html">加入我们</a>
          </nav>
        </>
      ) : query.isFetching || query.isPending ? (
        <LoadingState label="正在读取史事" />
      ) : hidden ? (
        <EmptyState title="史事暂不可访问" />
      ) : (
        <ErrorState title="史事加载失败" onRetry={() => { void query.refetch(); }} />
      )}
    </Dialog>
  );
}
