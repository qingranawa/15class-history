import "./governance.css";
import { useState } from "react";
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

export const isGovernanceLeader = (role: string) =>
  role === "Chairperson" || role === "ExecutiveDeputyChair";

export function RevisionPolicyFields({
  leader,
  onUrgentChange,
}: {
  leader: boolean;
  onUrgentChange?: (urgent: boolean) => void;
}) {
  const [urgent, setUrgent] = useState(false);
  return (
    <section className="editorial-form__section editorial-governance">
      <h3>正式修订程序</h3>
      <p>普通修订须经独立审定；提交申请不会改变已发布原文。</p>
      <label>
        修订理由及依据
        <Textarea name="governanceReason" required maxLength={500} />
      </label>
      {leader && (
        <label className="editorial-check">
          <Checkbox
            name="urgentRevision"
            checked={urgent}
            onChange={(event) => {
              setUrgent(event.currentTarget.checked);
              onUrgentChange?.(event.currentTarget.checked);
            }}
          />{" "}
          先行修订（仅紧急情形）
        </label>
      )}
      {urgent ? (
        <>
          <p role="note">
            先行修订立即改变原文，随后必须提交委员会审议。仅适用于宪章规定的紧急修订。
          </p>
          <label className="editorial-check">
            <Checkbox name="urgentConfirmed" required />{" "}
            本人已确认符合宪章第三十三条的先行修订条件。
          </label>
        </>
      ) : (
        <label className="editorial-check">
          <Checkbox name="majorDispute" /> 属于重大争议，需集体审议
        </label>
      )}
    </section>
  );
}

export function revisionRequest(
  data: FormData,
  changes: object,
  leader: boolean,
  currentAccessLevel?: number,
) {
  const reason = formValue(data, "governanceReason").trim();
  if (!reason) throw new EditorialInputError("请填写修订理由及依据。");
  if (data.has("urgentRevision")) {
    const level = (changes as { accessLevel?: unknown }).accessLevel;
    if (
      typeof level === "number" &&
      currentAccessLevel !== undefined &&
      level < currentAccessLevel
    )
      throw new EditorialInputError(
        "扩大公开范围须经普通独立审定，不适用紧急先行修订。",
      );
    if (!leader || !data.has("urgentConfirmed"))
      throw new EditorialInputError("必须由主任或常务副主任确认先行修订。");
    return {
      urgent: true,
      body: {
        ...changes,
        governance: { mode: "urgent", confirmed: true, reason },
      },
    };
  }
  return {
    urgent: false,
    body: {
      operation: "revise",
      reason,
      major_dispute: data.has("majorDispute"),
      changes,
    },
  };
}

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
}) {
  const version = base.startsWith("/api/record-versions/");
  const operations = {
    revise: version ? "修订阅读版本" : "修订原文",
    delete: version ? "删除阅读版本" : "删除史事",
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
  const save = useSave(refresh);
  return (
    <section className="editorial-form__section editorial-governance">
      <h3>审定及修订程序</h3>
      <p>正式内容按宪章申请、审定、执行；案件不得自行审定。</p>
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
                      ? "提交删除申请"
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
                      <p>删除申请须核验真实制度依据，不会立即删除内容。</p>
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
                    <Button
                      type="button"
                      disabled={save.blocked || !item.changes}
                      onClick={() => {
                        if (
                          !(beforeExecute
                            ? beforeExecute()
                            : confirmDiscard()) ||
                          !window.confirm(
                            "确认执行已审定的" +
                              operations[item.operation] +
                              "？",
                          )
                        )
                          return;
                        void save.run(() =>
                          write(
                            base,
                            item.operation === "delete" ? "DELETE" : "PUT",
                            {
                              ...(item.operation === "delete"
                                ? {}
                                : item.changes),
                              governance_request_id: item.id,
                            },
                            revision,
                          ),
                        );
                      }}
                    >
                      执行已审定{operations[item.operation]}
                    </Button>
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
