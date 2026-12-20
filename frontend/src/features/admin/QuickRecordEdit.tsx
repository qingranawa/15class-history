import { Link } from "@tanstack/react-router";
import { withoutRecordReader } from "@/features/records/model";

export function QuickRecordEdit({ id }: { id: number }) {
  return (
    <Link
      className="text-link"
      to="/admin"
      preload={false}
      search={(previous) => ({
        ...withoutRecordReader(previous),
        tab: "records",
        editRecord: id,
      })}
    >
      在后台编辑史事
    </Link>
  );
}
