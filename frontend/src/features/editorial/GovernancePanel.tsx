import "./governance.css";
import { useRef, useState, type ReactNode } from "react";
import { ApiError } from "@/api/client";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/controls";
import {
  EditorialInputError,
  EditorQueryState,
  queryData,
  roleAtLeast,
  useEditor,
  useEditorQuery,
} from "./lifecycle";
import { SafeForm, formValue } from "./SectionForms";
import { useSave } from "./record-workspace-common";

import { isGovernanceLeader } from "./GovernanceRevisionFields";

const requestSchema = z.object({
  id: z.string(),
  operation: z.enum(["revise", "delete", "publish"]),
  status: z.enum([
    "pending",
    "approved",
    "rejected",
    "executed",
    "follow_up_pending",
    "follow_up_reviewed",
    "stale",
  ]),
  base_revision: z.number(),
  revision: z.number(),
  reason: z.string().nullish(),
  decision_reference: z.string().nullish(),
  major_dispute: z.union([z.boolean(), z.number()]),
  requester_id: z.number().nullish(),
  reviewer_id: z.number().nullish(),
  changes: z.record(z.string(), z.unknown()).nullish(),
  execution_revision: z.number().nullish(),
  execution_sha256: z.string().nullish(),
  follow_up_result: z
    .enum(["confirmed", "requires_revision", "not_confirmed"])
    .nullish(),
});
const schema = z.object({ items: z.array(requestSchema) });
type Request = z.infer<typeof requestSchema>;
type DeletionIntent = {
  base: string;
  id: string;
  decisionRevision: number;
  revision: number;
  reference: string | null | undefined;
  phase: "confirm" | "cancelled" | "confirmed";
};

const states = {
  pending: "待独立审定",
  approved: "审定通过 · 待执行",
  rejected: "未通过",
  executed: "已执行",
  follow_up_pending: "先行修订 · 待后续审议",
  follow_up_reviewed: "后续审议已登记",
  stale: "基准改变 · 已失效",
};
const followUpLabels = {
  confirmed: "确认本次先行修订",
  requires_revision: "要求进一步修订",
  not_confirmed: "不予确认",
};
const fields: Record<string, string> = {
  title: "标题",
  content: "正文",
  body: "正文",
  notes: "史官注释",
  honorific: "史评",
  commentary: "史评",
  grade: "学期",
  type: "分类",
  date: "史事日期",
  eventDate: "发生日期",
  accessLevel: "访问等级",
  status: "发布状态",
  name: "版本名称",
  sortOrder: "显示顺序",
  related_character_ids: "关联人物",
  relatedCharacterIds: "关联人物",
  relatedRecordIds: "关联史事",
};
function Candidate({
  item,
  current,
}: {
  item: Request;
  current: Record<string, unknown>;
}) {
  if (!item.changes || !Object.keys(item.changes).length) return null;
  return (
    <details>
      <summary>查看拟变更内容</summary>
      {Object.entries(item.changes).map(([key, value]) => {
        const previous = current[key];
        if (JSON.stringify(previous) === JSON.stringify(value)) return null;
        const display = (entry: unknown) =>
          Array.isArray(entry)
            ? `关联对象（记录标识）：${entry.join("、") || "无"}`
            : entry == null
              ? "无"
              : String(entry);
        return (
          <section key={key}>
            <h5>{fields[key] ?? "关联对象变更"}</h5>
            {previous !== undefined && (
              <p className="editorial-prose">变更前：{display(previous)}</p>
            )}
            <p className="editorial-prose">拟变更：{display(value)}</p>
          </section>
        );
      })}
    </details>
  );
}
export function GovernancePanel({
  base,
  revision,
  current,
  canRequestDelete = false,
  canRequestPublish = false,
  canExecute,
  refresh,
  beforeExecute,
  protection,
  renderDeletionConfirmation,
}: {
  base: string;
  revision: number;
  current: Record<string, unknown>;
  canRequestDelete?: boolean;
  canRequestPublish?: boolean;
  canExecute: boolean;
  refresh: () => Promise<unknown>;
  beforeExecute?: () => boolean;
  protection?: { value: number; max: number } | undefined;
  renderDeletionConfirmation?: (controls: {
    confirmed: () => void;
    cancel: () => void;
  }) => ReactNode;
}) {
  const version = base.startsWith("/api/record-versions/");
  const committee = base.startsWith("/api/committee-history/");
  const operations = {
    revise: version ? "修订阅读版本" : committee ? "修订委员会史" : "修订原文",
    delete: version ? "删除阅读版本" : committee ? "归档委员会史" : "删除史事",
    publish: version ? "发布阅读版本" : "发布委员会史",
  };
  const { identity, write, markDirty, confirmDiscard } = useEditor();
  const query = useEditorQuery(["governance"], base + "/governance", schema);
  const [request, setRequest] = useState<
    "delete" | "publish" | "protect" | null
  >(null);
  const items = queryData(query)?.items;
  const leader = isGovernanceLeader(identity.role);
  const reviewer = roleAtLeast(identity.role, "Reviewer");
  const reload = async () => {
    await query.refetch({ throwOnError: true });
  };
  const formalRecord =
    !!renderDeletionConfirmation && /^\/api\/records\/\d+$/.test(base);
  const executing = useRef<DeletionIntent | null>(null);
  const [deletionIntent, setDeletionIntent] = useState<DeletionIntent | null>(
    null,
  );
  const intendedDecision =
    deletionIntent && items?.find((item) => item.id === deletionIntent.id);
  const intentStale =
    !!deletionIntent &&
    (deletionIntent.base !== base ||
      deletionIntent.revision !== revision ||
      !intendedDecision ||
      intendedDecision.status !== "approved" ||
      intendedDecision.operation !== "delete" ||
      !intendedDecision.changes ||
      Object.keys(intendedDecision.changes).length !== 0 ||
      intendedDecision.revision !== deletionIntent.decisionRevision ||
      intendedDecision.base_revision !== revision ||
      intendedDecision.decision_reference !== deletionIntent.reference ||
      !canExecute);
  const save = useSave(refresh, false, (error) => {
    const intent = executing.current;
    executing.current = null;
    if (
      intent &&
      error instanceof ApiError &&
      error.status === 401 &&
      error.code === "REAUTH_REQUIRED" &&
      error.reauthPurpose === "data_delete"
    ) {
      setDeletionIntent(intent);
      return true;
    }
    return false;
  });
  return (
    <section className="editorial-form__section editorial-governance">
      <h3>审定及修订程序</h3>
      <p>正式内容按宪章申请、审定、执行；案件不得自行审定。</p>
      {committee && (
        <p>
          归档不等于依法擦除。归档只移出当前展示及管理列表，保留档案及相关历史记录。涉及个人信息的擦除要求须另行受理并核实准确目标；目前尚无委员会史专用擦除接口。
        </p>
      )}
      {items === undefined ? (
        <EditorQueryState query={query} label="审定记录" />
      ) : (
        <>
          <div className="editorial-actions">
            <Button
              type="button"
              variant="ghost"
              disabled={query.isFetching || save.busy}
              onClick={() => {
                if (confirmDiscard()) void query.refetch();
              }}
            >
              刷新审定记录
            </Button>
            {protection && protection.max > protection.value && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  if (confirmDiscard()) setRequest("protect");
                }}
              >
                收紧公开范围
              </Button>
            )}
            {canRequestDelete && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  if (confirmDiscard()) setRequest("delete");
                }}
              >
                申请{operations.delete}
              </Button>
            )}
            {canRequestPublish && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  if (confirmDiscard()) setRequest("publish");
                }}
              >
                提交发布审定
              </Button>
            )}
          </div>
          {request && (
            <>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  if (confirmDiscard()) setRequest(null);
                }}
              >
                取消当前申请
              </Button>
              <SafeForm
                key={request}
                dirty={markDirty}
                label={
                  request === "protect"
                    ? "确认收紧公开范围"
                    : request === "delete"
                      ? committee
                        ? "提交归档申请"
                        : "提交删除申请"
                      : "提交发布申请"
                }
                cancel={() => {
                  if (confirmDiscard()) setRequest(null);
                }}
                save={async (data) => {
                  if (request === "protect") {
                    const level = Number(formValue(data, "protectionLevel"));
                    if (
                      !protection ||
                      !data.has("protectionConfirmed") ||
                      !Number.isInteger(level) ||
                      level <= protection.value ||
                      level > protection.max
                    )
                      throw new EditorialInputError(
                        "只能选择更严格且在当前权限范围内的访问等级。",
                      );
                    await write(base, "PUT", { accessLevel: level }, revision);
                    await refresh();
                    return;
                  }
                  const reason = formValue(data, "reason").trim();
                  if (!reason)
                    throw new EditorialInputError("请填写申请理由。");
                  await write(
                    base + "/governance",
                    "POST",
                    {
                      operation: request,
                      reason,
                      major_dispute: data.has("majorDispute"),
                      changes:
                        request === "publish" ? { status: "published" } : {},
                    },
                    revision,
                  );
                  await reload();
                }}
                after={() => setRequest(null)}
              >
                {request === "protect" && protection ? (
                  <>
                    <p>
                      仅收紧公开范围以保护权益，不改变正文及发布状态；日后扩大公开须按正常程序独立审定。
                    </p>
                    <label>
                      更严格的访问等级
                      <Select
                        name="protectionLevel"
                        defaultValue={String(protection.value + 1)}
                      >
                        {Array.from(
                          {
                            length: Math.max(
                              0,
                              protection.max - protection.value,
                            ),
                          },
                          (_, index) => protection.value + 1 + index,
                        ).map((level) => (
                          <option key={level} value={String(level)}>
                            Lv.{level}
                          </option>
                        ))}
                      </Select>
                    </label>
                    <label className="editorial-check">
                      <Checkbox name="protectionConfirmed" required />{" "}
                      确认仅实施上述保护性限制。
                    </label>
                  </>
                ) : (
                  <>
                    <label>
                      申请理由及依据
                      <Textarea name="reason" required maxLength={500} />
                    </label>
                    {request === "delete" && (
                      <p>
                        {committee
                          ? "归档申请须核验真实制度依据，不会立即移除内容，也不属于依法擦除。"
                          : "删除申请须核验真实制度依据，不会立即删除内容。"}
                      </p>
                    )}
                    <label className="editorial-check">
                      <Checkbox name="majorDispute" />{" "}
                      重大争议或较大影响需集体审议
                    </label>
                  </>
                )}
              </SafeForm>
            </>
          )}
          {intentStale && (
            <p role="alert">
              目标史事或批准决定已变化，原身份确认不得继续执行。
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setDeletionIntent(null);
                  void query.refetch();
                }}
              >
                清除原确认并重新核对
              </Button>
            </p>
          )}
          {!items.length && <p>暂无审定记录。</p>}
          {items.map((item) => {
            const independent = item.requester_id !== identity.id;
            const collective =
              !!item.major_dispute || item.status === "follow_up_pending";
            const canReview =
              reviewer &&
              independent &&
              (item.status === "follow_up_pending"
                ? item.reviewer_id !== identity.id
                : (!collective && item.operation !== "delete") || leader);
            const stale = item.base_revision !== revision;
            const expired =
              item.status === "stale" ||
              (stale &&
                (item.status === "pending" || item.status === "approved"));
            const activeIntent =
              deletionIntent?.base === base && deletionIntent.id === item.id
                ? deletionIntent
                : null;
            const followUp = item.status === "follow_up_pending";
            const bound =
              typeof item.execution_revision === "number" &&
              typeof item.execution_sha256 === "string" &&
              /^[a-f0-9]{64}$/i.test(item.execution_sha256);
            return (
              <section
                key={item.id + ":" + item.revision}
                className="editorial-form__section"
              >
                <h4>
                  {operations[item.operation]} · {states[item.status]}
                </h4>
                {!expired && item.reason && (
                  <p className="editorial-prose">{item.reason}</p>
                )}
                <p>申请基准修订：{item.base_revision}</p>
                {item.decision_reference && (
                  <p>审议依据：{item.decision_reference}</p>
                )}
                {typeof item.execution_revision === "number" && (
                  <p>
                    实际执行修订：{item.execution_revision}
                    {item.execution_sha256 && (
                      <span title={item.execution_sha256}>
                        {" "}
                        · 内容摘要 {item.execution_sha256.slice(0, 12)}…
                      </span>
                    )}
                  </p>
                )}
                {item.follow_up_result && (
                  <p>
                    正式后续审议结果：{followUpLabels[item.follow_up_result]}
                    。进一步修订须另行办理。
                  </p>
                )}
                {expired ? (
                  <p role="alert">
                    申请基准已过期，不再展示过期拟改内容；请重新申请。
                  </p>
                ) : (
                  <Candidate item={item} current={current} />
                )}
                {followUp && !bound && (
                  <p role="alert">
                    缺少已执行修订绑定信息，暂不能登记后续审议。
                  </p>
                )}
                {(item.status === "pending" || followUp) &&
                  canReview &&
                  !expired &&
                  (!followUp || bound) && (
                    <SafeForm
                      dirty={markDirty}
                      label={
                        item.status === "follow_up_pending"
                          ? "登记正式后续审议"
                          : "登记审定结果"
                      }
                      save={async (data) => {
                        const reference = formValue(
                          data,
                          "decisionReference",
                        ).trim();
                        if (
                          item.status === "pending" &&
                          !["approve", "reject"].includes(
                            formValue(data, "action"),
                          )
                        )
                          throw new EditorialInputError("请选择明确审定结果。");
                        const outcome = formValue(data, "outcome");
                        if (
                          followUp &&
                          (!bound || !Object.hasOwn(followUpLabels, outcome))
                        )
                          throw new EditorialInputError(
                            "请选择实际后续审议结果并核实已执行修订。",
                          );
                        if (
                          !reference ||
                          !data.has("reviewConfirmed") ||
                          (collective && !data.has("collectiveConfirmed"))
                        )
                          throw new EditorialInputError(
                            "请填写真实审定依据并确认实际程序。",
                          );
                        await write(
                          base +
                            "/governance/" +
                            item.id +
                            (item.status === "follow_up_pending"
                              ? "/follow-up"
                              : "/review"),
                          "PUT",
                          {
                            ...(item.status === "pending"
                              ? { action: formValue(data, "action") }
                              : {
                                  outcome,
                                  execution_revision: item.execution_revision,
                                  execution_sha256: item.execution_sha256,
                                }),
                            decision_reference: reference,
                            review_confirmed: true,
                            collective_confirmed: data.has(
                              "collectiveConfirmed",
                            ),
                          },
                          item.revision,
                        );
                        await reload();
                      }}
                    >
                      {item.status === "pending" && (
                        <label>
                          审定结果
                          <Select name="action" defaultValue="unselected">
                            <option value="unselected" disabled>
                              请选择审定结果
                            </option>
                            <option value="approve">通过</option>
                            <option value="reject">不通过</option>
                          </Select>
                        </label>
                      )}
                      {followUp && (
                        <label>
                          后续审议结果
                          <Select name="outcome" defaultValue="unselected">
                            <option value="unselected" disabled>
                              请选择实际决定
                            </option>
                            {Object.entries(followUpLabels).map(
                              ([key, label]) => (
                                <option key={key} value={key}>
                                  {label}
                                </option>
                              ),
                            )}
                          </Select>
                        </label>
                      )}
                      <label>
                        实际决定或会议记录依据
                        <Input
                          name="decisionReference"
                          required
                          maxLength={500}
                        />
                      </label>
                      <label className="editorial-check">
                        <Checkbox name="reviewConfirmed" required />{" "}
                        已实际完成独立审查，并核实上述依据。
                      </label>
                      {collective && (
                        <label className="editorial-check">
                          <Checkbox name="collectiveConfirmed" required />{" "}
                          已实际完成委员会集体审议。
                        </label>
                      )}
                    </SafeForm>
                  )}
                {item.status === "approved" &&
                  canExecute &&
                  (stale ? (
                    <p role="alert">
                      目标当前修订已变更，不能执行此申请；请重新申请。
                    </p>
                  ) : (
                    <>
                      <Button
                        type="button"
                        disabled={
                          save.blocked ||
                          !item.changes ||
                          (!!activeIntent &&
                            (intentStale || activeIntent.phase !== "confirmed"))
                        }
                        onClick={() => {
                          if (
                            !(beforeExecute
                              ? beforeExecute()
                              : confirmDiscard()) ||
                            !window.confirm(
                              committee && item.operation === "delete"
                                ? "确认依审定决定归档委员会史？此操作将移出当前列表并保留历史档案，不等于个人信息擦除。"
                                : "确认执行已审定的" +
                                    operations[item.operation] +
                                    "？",
                            )
                          )
                            return;
                          if (
                            activeIntent &&
                            (intentStale || activeIntent.phase !== "confirmed")
                          )
                            return;
                          void save.run(async () => {
                            // Only this already-approved formal record delete may
                            // enter the server-directed confirmation flow.
                            executing.current =
                              formalRecord &&
                              item.operation === "delete" &&
                              item.status === "approved" &&
                              item.changes &&
                              Object.keys(item.changes).length === 0
                                ? {
                                    base,
                                    id: item.id,
                                    revision,
                                    decisionRevision: item.revision,
                                    reference: item.decision_reference,
                                    phase: "confirm",
                                  }
                                : null;
                            if (deletionIntent && !activeIntent)
                              setDeletionIntent(null);
                            await write(
                              base,
                              item.operation === "delete" ? "DELETE" : "PUT",
                              {
                                ...(item.operation === "delete"
                                  ? {}
                                  : item.changes),
                                governance_request_id: item.id,
                              },
                              revision,
                            );
                            executing.current = null;
                            if (activeIntent) setDeletionIntent(null);
                          });
                        }}
                      >
                        执行已审定{operations[item.operation]}
                      </Button>
                      {activeIntent &&
                        !intentStale &&
                        activeIntent.phase === "confirm" &&
                        renderDeletionConfirmation?.({
                          confirmed: () =>
                            setDeletionIntent({
                              ...activeIntent,
                              phase: "confirmed",
                            }),
                          cancel: () =>
                            setDeletionIntent({
                              ...activeIntent,
                              phase: "cancelled",
                            }),
                        })}
                      {activeIntent &&
                        !intentStale &&
                        activeIntent.phase === "cancelled" && (
                          <p role="status">
                            未完成身份确认，原删除决定保留。{" "}
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() =>
                                setDeletionIntent({
                                  ...activeIntent,
                                  phase: "confirm",
                                })
                              }
                            >
                              重新确认身份
                            </Button>
                          </p>
                        )}
                      {activeIntent &&
                        !intentStale &&
                        activeIntent.phase === "confirmed" && (
                          <p role="status">
                            身份确认已完成，尚未删除史事。请核对原目标和批准决定，再主动确认执行。
                          </p>
                        )}
                    </>
                  ))}
              </section>
            );
          })}
          {save.note}
        </>
      )}
    </section>
  );
}
