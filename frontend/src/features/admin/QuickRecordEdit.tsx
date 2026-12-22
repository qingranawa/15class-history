import { Link } from "react-router";
import { createRouteSearch, useRouteSearch } from "@/app/navigation";
import { withoutRecordReader } from "@/features/records/model";

export function QuickRecordEdit({ id }: { id: number }) {
  const previous = useRouteSearch();
  const search = createRouteSearch({
    ...withoutRecordReader(previous),
    tab: "records",
    editRecord: id,
  });
  return (
    <Link className="text-link" to={`/admin${search}`}>
      在后台编辑史事
    </Link>
  );
}
