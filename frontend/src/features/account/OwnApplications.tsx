import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { useSession } from "@/session/session-context";
import {
  recruitmentHistory,
  applicationRoleLabel,
  applicationStatusLabels,
} from "@/features/information/recruitment-data";
import { Panel, dateLabel } from "./account-panel";
export default function OwnApplications() {
  const { snapshot, request } = useSession();
  const [params, setParams] = useSearchParams();
  const pageValue = Number(params.get("applicationPage") ?? "1");
  const page = Number.isSafeInteger(pageValue) && pageValue > 0 ? pageValue : 1;
  const setPage = (value: number) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value === 1) next.delete("applicationPage");
        else next.set("applicationPage", String(value));
        return next;
      },
      { preventScrollReset: true },
    );
  const query = useQuery({
    queryKey: [
      "account",
      "recruitment",
      snapshot.identity?.id,
      snapshot.epoch,
      page,
    ],
    enabled: !!request && snapshot.status === "authenticated",
    queryFn: ({ signal }) => recruitmentHistory.list(request!, page, signal),
    gcTime: 0,
    retry: false,
    networkMode: "always",
  });
  const data = query.isSuccess ? query.data : undefined;
  return (
    <Panel
      heading="申请记录"
      description="本人岗位申请的进度与审核结果。"
      caption={
        <Button asChild variant="outline">
          <Link to="/joinus/apply">提交新申请</Link>
        </Button>
      }
    >
      {query.isError ? (
        <ErrorState
          title="岗位申请读取失败"
          onRetry={() => void query.refetch()}
        />
      ) : !data ? (
        <LoadingState label="正在读取岗位申请" />
      ) : !data.items.length ? (
        <EmptyState title="暂无本人申请记录" />
      ) : (
        <>
          <ul className="account-submission-list">
            {data.items.map((item) => (
              <li key={item.application_id} className="account-submission">
                <div className="account-submission-top">
                  <time dateTime={item.created_at}>
                    {dateLabel(item.created_at)}
                  </time>
                  <span className="account-decision">
                    {applicationStatusLabels[item.workflow_status]}
                  </span>
                </div>
                <h3>{applicationRoleLabel(item.role_id)}</h3>
                <p className="account-secondary">
                  最近更新：{dateLabel(item.updated_at)}
                </p>
                <Link
                  className="text-link"
                  to={
                    "/joinus/apply/" + encodeURIComponent(item.application_id)
                  }
                >
                  查看申请详情与反馈
                </Link>
              </li>
            ))}
          </ul>
          {data.total > data.page_size && (
            <div className="account-setting-row">
              <Button
                variant="outline"
                disabled={page <= 1 || query.isFetching}
                onClick={() => setPage(page - 1)}
              >
                上一页
              </Button>
              <span>
                第 {page} 页 · 共 {data.total} 项
              </span>
              <Button
                variant="outline"
                disabled={
                  page * data.page_size >= data.total || query.isFetching
                }
                onClick={() => setPage(page + 1)}
              >
                下一页
              </Button>
            </div>
          )}
        </>
      )}
      <p className="account-secondary">
        <Link className="text-link" to="/joinus/apply?view=mine">
          关联此前访客申请
        </Link>
      </p>
    </Panel>
  );
}
