import { lazy, Suspense } from "react";
import { LoadingState } from "@/components/ui/states";
import { useSelectedRecordDetail } from "./record-detail-data";

const Reader = lazy(() =>
  import("./ArchiveReader").then(({ ArchiveReader }) => ({
    default: ArchiveReader,
  })),
);

// This entry exists only after a real reader selection/bookmark. Its live query
// retains the original session/epoch guard while the larger reading UI arrives.
export function ArchiveReaderEntry({
  id,
  close,
}: {
  id: number;
  close: () => void;
}) {
  const query = useSelectedRecordDetail(id);
  return (
    <Suspense fallback={<LoadingState label="正在打开阅读页" />}>
      <Reader id={id} close={close} query={query} />
    </Suspense>
  );
}
