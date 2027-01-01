import { useState } from "react";
import { Link } from "react-router";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import {
  EditorQueryState,
  queryData,
  useEditor,
  useEditorQuery,
} from "./lifecycle";
import {
  governanceRequestSchema,
  governanceStates,
  GovernanceCandidate,
  GovernanceDecisionForm,
} from "./GovernancePanel";
import "./governance.css";

const inboxSchema = z.object({
  items: z.array(
    z.object({
      targetType: z.enum(["record", "record_version", "committee_history"]),
      targetId: z.number().int().positive(),
      title: z.string(),
      parentRecordId: z.number().int().positive().nullable(),
      currentRevision: z.number().int().nonnegative(),
      currentAccessLevel: z.number().int().min(0).max(6),
      canReview: z.boolean(),
      item: governanceRequestSchema,
    }),
  ),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  hasMore: z.boolean(),
});
const apiBase = {
  record: "/api/records/",
  record_version: "/api/record-versions/",
  committee_history: "/api/committee-history/",
} as const;
const operationLabel = {
  revise: "修订申请",
  delete: "删除或归档申请",
  publish: "发布申请",
} as const;

export default function GovernanceInbox() {
  const { confirmDiscard } = useEditor();
  const [page, setPage] = useState(1);
  const query = useEditorQuery(
    ["governance-inbox", page],
    `/api/records/governance-inbox?page=${page}&pageSize=20`,
    inboxSchema,
  );
  const inbox = queryData(query);
  const reload = () => query.refetch({ throwOnError: true });
  function move(next: number) {
    if (confirmDiscard()) setPage(next);
  }
  return (
    <section
      aria-label="治理审议队列"
      className="editorial-form__section editorial-governance"
    >
      <h3>治理审议队列</h3>
      <p>
        正式入史内容的修订、删除或发布审议，以及先行修订的后续审议。通过审议后仍须由获准人员正式执行，不会自动改变原文。
      </p>
      <Button
        type="button"
        variant="ghost"
        disabled={query.isFetching}
        onClick={() => {
          if (confirmDiscard()) void query.refetch();
        }}
      >
        刷新审议队列
      </Button>
      {query.isError || !inbox ? (
        <EditorQueryState query={query} label="治理审议队列" />
      ) : (
        <>
          {inbox.items.length === 0 && (
            <EmptyState title="暂无待办理的治理事项。" />
          )}
          {inbox.items.map(
            ({
              targetType,
              targetId,
              title,
              parentRecordId,
              currentAccessLevel,
              canReview,
              item,
            }) => {
              const base = apiBase[targetType] + targetId;
              const followUp = item.status === "follow_up_pending";
              const bound =
                typeof item.execution_revision === "number" &&
                typeof item.execution_sha256 === "string" &&
                /^[a-f0-9]{64}$/i.test(item.execution_sha256);
              const targetLink =
                targetType === "committee_history"
                  ? "/admin?tab=committee"
                  : `/admin?tab=records&editRecord=${parentRecordId ?? targetId}`;
              return (
                <section
                  className="editorial-form__section"
                  key={`${item.id}:${item.revision}`}
                  aria-label={title}
                >
                  <h4>{title}</h4>
                  <p>
                    {operationLabel[item.operation]} ·{" "}
                    {governanceStates[item.status]}
                  </p>
                  {item.reason && (
                    <p className="editorial-prose">{item.reason}</p>
                  )}
                  <p>申请基准修订：{item.base_revision}</p>
                  {item.decision_reference && (
                    <p>审议依据：{item.decision_reference}</p>
                  )}
                  {item.status !== "stale" && (
                    <GovernanceCandidate
                      item={item}
                      current={{ accessLevel: currentAccessLevel }}
                    />
                  )}
                  {followUp && !bound && (
                    <p role="alert">缺少实际执行绑定，暂不能登记后续审议。</p>
                  )}
                  {canReview &&
                    (item.status === "pending" || (followUp && bound)) && (
                      <GovernanceDecisionForm
                        base={base}
                        item={item}
                        reload={reload}
                      />
                    )}
                  {item.status === "approved" && (
                    <p>
                      审定通过，尚未执行。请在目标的正式治理面板按原批准内容执行。
                    </p>
                  )}
                  <Link
                    className="text-link"
                    to={targetLink}
                    onClick={(event) => {
                      if (!confirmDiscard()) event.preventDefault();
                    }}
                  >
                    打开目标办理 →
                  </Link>
                </section>
              );
            },
          )}
          {(page > 1 || inbox.hasMore) && (
            <div className="editorial-actions">
              <Button
                type="button"
                variant="outline"
                disabled={page === 1 || query.isFetching}
                onClick={() => move(page - 1)}
              >
                上一页
              </Button>
              <span>
                第 {inbox.page} 页 · {inbox.total} 项
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={!inbox.hasMore || query.isFetching}
                onClick={() => move(page + 1)}
              >
                下一页
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
