import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { useSession } from "@/session/session-context";
import { RightsTracking } from "@/features/rights/RightsTracking";
import {
  guestRequest,
  noticeSchema,
  ticketHref,
} from "@/features/rights/rights-model";
import "@/features/rights/rights.css";

export function OwnTickets({
  onDirtyChange,
}: {
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { snapshot } = useSession();
  const navigate = useNavigate();
  const notice = useQuery({
    queryKey: ["account-ticket-notice", snapshot.identity?.id, snapshot.epoch],
    queryFn: ({ signal }) =>
      guestRequest("/api/rights", noticeSchema, { signal }),
    retry: false,
    gcTime: 0,
  });
  return (
    <section className="account-panel" aria-label="工单入口">
      <header>
        <div>
          <p className="account-secondary">
            查询本账户提交的工单，了解办理进度与回复。
          </p>
        </div>
        <Button asChild variant="outline">
          <Link to="/rights/ticket">提交工单</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/rights/query">查询工单</Link>
        </Button>
      </header>
      {notice.isError && (
        <p role="status">
          工单受理配置暂不可用；仍可读取账户工单。需要补充材料时，请先重新读取受理配置。{" "}
          <Button
            variant="outline"
            size="sm"
            onClick={() => void notice.refetch()}
          >
            重试
          </Button>
        </p>
      )}
      <div className="rights-page">
        <RightsTracking
          mode="account"
          active
          receipt={null}
          onDirtyChange={onDirtyChange}
          notice={notice.isSuccess ? notice.data : null}
          onAppeal={(caseId) => {
            void navigate(ticketHref("appeal"), {
              state: { appealCase: caseId },
            });
          }}
        />
      </div>
    </section>
  );
}
