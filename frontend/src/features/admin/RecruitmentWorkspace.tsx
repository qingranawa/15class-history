import { SearchToolbar } from "@/components/ui/search-toolbar";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { z } from "zod/mini";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "react-router";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/controls";
import {
  EditorQueryState,
  queryData,
  useEditor,
  useEditorQuery,
  writeError,
} from "@/features/editorial/lifecycle";
import { isHighestCommitteeRole } from "@/session/committee-roles";
import { ErrorState } from "@/components/ui/states";
import "./access-workspace.css";
import "./admin-directory-table.css";
import "./recruitment-workspace.css";

const GuardianWorkspace = lazy(() =>
  import("./RecruitmentGuardianWorkspace").then((module) => ({
    default: module.RecruitmentGuardianWorkspace,
  })),
);

const root = "/api/recruitment/admin";
const statuses = z.enum([
  "pending",
  "reviewing",
  "supplement",
  "contact",
  "accepted",
  "rejected",
  "withdrawn",
]);
const applicationLabels: Record<z.infer<typeof statuses>, string> = {
  pending: "待审核",
  reviewing: "审核中",
  supplement: "待补充材料",
  contact: "待进一步沟通",
  accepted: "已通过",
  rejected: "未通过",
  withdrawn: "已撤回",
};
const positions = z.enum(["collector", "writer", "reviewer", "publicity"]);
const roleLabels: Record<string, string> = {
  collector: "执书委员",
  writer: "执笔委员",
  reviewer: "审定委员",
  publicity: "宣传委员",
  undecided: "暂未确定",
};
const hiring = z.enum(["recruiting", "paused", "closed", "pending"]);
const hiringLabels: Record<z.infer<typeof hiring>, string> = {
  recruiting: "正在招募",
  paused: "暂缓招募",
  closed: "停止招募",
  pending: "待确认",
};
const position = z.object({
  id: positions,
  name: z.string(),
  description: z.string(),
  duties: z.array(z.string()),
  requirements: z.array(z.string()),
  collaboration: z.string(),
  workload: z.nullable(z.string()),
  status: hiring,
});
const contact = z.object({
  id: z.string(),
  title: z.string(),
  name: z.string(),
  wechat: z.string(),
  public: z.boolean(),
  consent_confirmed: z.boolean(),
});
const configSchema = z.object({
  open: z.boolean(),
  requested_open: z.boolean(),
  revision: z.int().check(z.nonnegative()),
  roles: z.array(position),
  contacts: z.array(contact),
  recruitment_email: z.nullable(z.string()),
  privacy_notice: z.string(),
  notice_version: z.string(),
  readiness: z.object({ ready: z.boolean(), missing: z.array(z.string()) }),
});
const workflowActions = {
  accept_intake: "登记受理",
  assign: "分派审核人员",
  request_supplement: "要求补充材料",
  contact: "进入交流确认",
  approve: "审核通过",
  reject: "审核未获通过",
  feedback: "正式反馈",
  resume: "恢复审核",
  withdraw: "撤回并擦除申请资料",
} as const;
const workflowAction = z.enum(
  Object.keys(workflowActions) as [
    keyof typeof workflowActions,
    ...(keyof typeof workflowActions)[],
  ],
);
const handlersSchema = z.object({
  items: z.array(
    z.object({
      id: z.int().check(z.positive()),
      username: z.string(),
      role: z.string(),
    }),
  ),
});
const row = z.object({
  application_id: z.string(),
  name: z.string(),
  role_id: z.string(),
  email: z.string(),
  status: statuses,
  workflow_status: z.optional(statuses),
  assigned_to: z.nullish(z.int().check(z.positive())),
  assigned_username: z.nullish(z.string()),
  allowed_actions: z.optional(z.array(z.string())),
  mail_status: z.enum(["pending", "sent", "failed"]),
  mail_detail: z.optional(
    z.enum([
      "not_attempted",
      "sending",
      "queued",
      "unknown",
      "delivered",
      "rejected",
      "cancelled",
    ]),
  ),
  created_at: z.string(),
  updated_at: z.string(),
  expires_at: z.optional(z.string()),
  revision: z.int().check(z.nonnegative()),
});
const detailSchema = z.extend(row, {
  wechat: z.nullish(z.string()),
  role_understanding: z.nullish(z.string()),
  materials: z.nullish(z.string()),
  messages: z.optional(
    z.array(
      z.object({
        id: z.union([z.int(), z.string()]),
        kind: z.string(),
        text: z.string(),
        at: z.string(),
      }),
    ),
  ),
  timeline: z.optional(
    z.array(
      z.object({
        action: z.string(),
        status: z.nullish(statuses),
        at: z.string(),
      }),
    ),
  ),
  reason: z.string(),
  experience: z.nullish(z.string()),
  notes: z.nullish(z.string()),
  mail_attempts: z.int().check(z.nonnegative()),
  review_note: z.nullish(z.string()),
  internal_note: z.nullish(z.string()),
  history: z.array(
    z.object({
      action: z.string(),
      status: z.nullish(z.string()),
      at: z.string(),
      actor_id: z.nullish(z.int()),
    }),
  ),
});
const listSchema = z.object({
  items: z.array(row),
  total: z.int().check(z.nonnegative()),
  page: z.int().check(z.positive()),
  page_size: z.int().check(z.positive()),
});
type Config = z.infer<typeof configSchema>;
type Detail = z.infer<typeof detailSchema>;
type Position = z.infer<typeof position>;
type Contact = z.infer<typeof contact>;
const mailLabel = (status: string, detail?: string) => {
  if (detail === "unknown") return "投递结果待核对";
  if (detail === "sending") return "发送中";
  if (detail === "queued") return "待发送";
  if (detail === "delivered") return "已投递";
  if (detail === "rejected") return "投递失败";
  if (detail === "not_attempted") return "待发送";
  if (detail === "cancelled") return "已取消";
  const labels: Record<string, string> = {
    pending: "待发送",
    queued: "待发送",
    sending: "发送中",
    sent: "已投递",
    failed: "投递失败",
    blocked: "待配置",
    disabled: "未启用",
    unconfigured: "待配置",
  };
  return labels[status] ?? "待核对";
};
const readinessLabels: Record<string, string> = {
  deployment_approval: "生产启用审批",
  security_secret: "服务端安全配置",
  verified_mail_configuration: "已批准邮件服务及受理邮箱",
  approved_privacy_notice: "个人信息处理说明审批",
  approved_retention_policy: "保存期限及处置规则审批",
  recruiting_role: "至少一项岗位处于招募状态",
};
const actions: Record<string, string> = {
  submit: "提交申请",
  submitted: "提交申请",
  review: "更新审核",
  reviewed: "更新审核",
  withdrawn: "撤回申请",
  retry_mail: "重试邮件",
  mail_sent: "邮件已投递",
  mail_failed: "邮件投递失败",
  mail_result: "邮件投递结果",
  mail_retry: "邮件重试",
  ...workflowActions,
  supplement_request: "要求补充材料",
  supplement: "申请人补充材料",
  decision: "审核决定",
};

function useSave(editor: ReturnType<typeof useEditor>) {
  const {
    runPending,
    write,
    beginFormSave,
    commitFormSave,
    hasNewerFormChanges,
    refreshQueries,
  } = editor;
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string }>();
  async function run<T>(
    path: string,
    method: "PUT" | "POST",
    body: object,
    revision: number,
    form: HTMLFormElement | undefined,
    readback: () => Promise<T | undefined>,
  ): Promise<T | undefined> {
    if (lock.current || stale) return undefined;
    const submitted = beginFormSave(form);
    lock.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      return await runPending(async () => {
        await write(path, method, body, revision, true);
        const verified = await readback();
        if (!verified) throw new Error("操作结果尚待核对");
        if (hasNewerFormChanges(submitted) || !commitFormSave(submitted)) {
          setStale(true);
          setNotice({
            error: true,
            text: "提交时的内容已核对，后续修改未保存。请保留草稿并核对后继续。",
          });
          return undefined;
        }
        setNotice({
          error: false,
          text: "已重新读取最新内容，请核对后再提交。",
        });
        refreshQueries();
        return verified;
      });
    } catch (error) {
      setStale(true);
      // Error messages are intentionally generic; do not reflect submitted
      // contact details, private application text or server error payloads.
      const message = writeError(error);
      setNotice({
        error: true,
        text:
          message === "请检查填写内容。"
            ? message
            : "未能确认操作结果。请先重新读取，核对最新内容与投递状态。",
      });
      return undefined;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function verifiedReload() {
    setStale(false);
    setNotice({ error: false, text: "已重新读取最新内容，请核对后再提交。" });
  }
  function failedReload() {
    setStale(true);
    setNotice({ error: true, text: "重新读取失败，请稍后重试。" });
  }
  return {
    run,
    busy,
    stale,
    notice,
    verifiedReload,
    failedReload,
    invalid: (text: string) => setNotice({ error: true, text }),
  };
}

function Feedback({
  notice,
}: {
  notice: ReturnType<typeof useSave>["notice"];
}) {
  return notice ? (
    <p role={notice.error ? "alert" : "status"}>{notice.text}</p>
  ) : null;
}

function ReviewForm({
  current,
  reload,
  close,
}: {
  current: Detail;
  reload: () => Promise<Detail | undefined>;
  close: () => void;
}) {
  const editor = useEditor();
  const { markDirty, clearDirty, confirmDiscard, runPending, beginFormSave } =
    editor;
  const formRef = useRef<HTMLFormElement>(null);
  const [initial, setInitial] = useState(current);
  const [action, setAction] = useState<keyof typeof workflowActions | "">("");
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");
  const [assignee, setAssignee] = useState("");
  // Keep the submitted form's option set stable during read-back. The current
  // revision still locks the form immediately if server permissions change.
  const allowed = (initial.allowed_actions ?? []).filter(
    (item): item is keyof typeof workflowActions =>
      Object.hasOwn(workflowActions, item),
  );
  const actionAllowed = !!action && allowed.includes(action);
  const requiresMessage = [
    "request_supplement",
    "contact",
    "approve",
    "reject",
    "feedback",
    "withdraw",
  ].includes(action);
  const handlers = useEditorQuery(
    ["recruitment", "handlers"],
    root + "/handlers",
    handlersSchema,
    action === "assign" && actionAllowed,
    0,
  );
  const save = useSave(editor);
  const [reloading, setReloading] = useState(false);
  const locked =
    save.busy ||
    save.stale ||
    reloading ||
    initial.revision !== current.revision;
  const path =
    root + "/applications/" + encodeURIComponent(current.application_id);
  const terminal = (initial.workflow_status ?? initial.status) === "withdrawn";
  const changed = !!action || !!message || !!note || !!assignee;
  function reset(next: Detail) {
    setInitial(next);
    setAction("");
    setMessage("");
    setNote("");
    setAssignee("");
  }
  async function refresh(discard: boolean, afterRevision?: number) {
    if (reloading || (discard && !confirmDiscard(true))) return;
    setReloading(true);
    const next = await runPending(reload);
    setReloading(false);
    if (
      next &&
      (afterRevision === undefined || next.revision > afterRevision)
    ) {
      clearDirty();
      reset(next);
      save.verifiedReload();
    } else save.failedReload();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || terminal || !actionAllowed) return;
    if (requiresMessage && !message.trim()) {
      save.invalid("请填写向申请人公开的处理内容。");
      return;
    }
    if (
      action === "assign" &&
      (!handlers.isSuccess ||
        !handlers.data.items.some((item) => String(item.id) === assignee))
    ) {
      save.invalid("请从服务器核准的人员中选择。");
      return;
    }
    if (
      ["approve", "reject"].includes(action) &&
      !window.confirm(
        "确认记录本次审核结果？审核通过不自动任命成员，也不授予任何权限。",
      )
    )
      return;
    if (
      action === "withdraw" &&
      !window.confirm(
        "确认依照现行制度撤回并擦除申请人姓名、联系方式及申请资料？此操作不可恢复。",
      )
    )
      return;
    const body: Record<string, unknown> = { action };
    if (action === "assign") body.assigned_to = Number(assignee);
    if (requiresMessage) body.message = message.trim();
    if (note.trim()) body.internal_note = note.trim();
    const revision = initial.revision;
    const verified = await save.run(
      path + "/workflow",
      "PUT",
      body,
      revision,
      event.currentTarget,
      async () => {
        const next = await reload();
        if (
          !next ||
          next.application_id !== initial.application_id ||
          next.revision <= revision
        )
          return undefined;
        const expected = (
          {
            accept_intake: "reviewing",
            request_supplement: "supplement",
            contact: "contact",
            approve: "accepted",
            reject: "rejected",
            resume: "reviewing",
            withdraw: "withdrawn",
          } as const
        )[
          action as
            | "accept_intake"
            | "request_supplement"
            | "contact"
            | "approve"
            | "reject"
            | "resume"
            | "withdraw"
        ];
        if (expected && (next.workflow_status ?? next.status) !== expected)
          return undefined;
        if (action === "assign" && next.assigned_to !== Number(assignee))
          return undefined;
        if (
          requiresMessage &&
          action !== "withdraw" &&
          !next.messages?.some((row) => row.text === message.trim())
        )
          return undefined;
        return next;
      },
    );
    if (verified) reset(verified);
  }
  return (
    <>
      <section
        className="recruitment-admin__workbench-section"
        aria-labelledby="recruitment-applicant-info"
      >
        <h3 id="recruitment-applicant-info">申请资料</h3>
        <dl className="recruitment-admin__detail">
          <dt>申请编号</dt>
          <dd>{current.application_id}</dd>
          <dt>申请人</dt>
          <dd>{current.name}</dd>
          <dt>联系邮箱</dt>
          <dd>{current.email}</dd>
          <dt>微信号</dt>
          <dd>{current.wechat || "未填写"}</dd>
          <dt>意向岗位</dt>
          <dd>{roleLabels[current.role_id] ?? "未知岗位"}</dd>
          <dt>当前状态</dt>
          <dd>
            {applicationLabels[current.workflow_status ?? current.status]}
          </dd>
          <dt>审核人员</dt>
          <dd>
            {current.assigned_to
              ? current.assigned_username || `账号 #${current.assigned_to}`
              : "未分派"}
          </dd>
          <dt>申请时间</dt>
          <dd>{current.created_at}</dd>
          {current.expires_at && (
            <>
              <dt>
                {["accepted", "rejected", "withdrawn"].includes(
                  current.workflow_status ?? current.status,
                )
                  ? "保存期限"
                  : "办理复核提醒"}
              </dt>
              <dd>
                {current.expires_at}
                {!["accepted", "rejected", "withdrawn"].includes(
                  current.workflow_status ?? current.status,
                ) &&
                  Date.parse(current.expires_at) <= Date.now() &&
                  " · 请及时复核或联系申请人，不自动结案"}
              </dd>
            </>
          )}
          <dt>申请理由</dt>
          <dd className="editorial-prose">{current.reason}</dd>
          <dt>个人经历与特长</dt>
          <dd className="editorial-prose">{current.experience || "未填写"}</dd>
          <dt>岗位理解</dt>
          <dd className="editorial-prose">
            {current.role_understanding || "未填写"}
          </dd>
          <dt>相关材料说明</dt>
          <dd className="editorial-prose">{current.materials || "未填写"}</dd>
          <dt>其他说明</dt>
          <dd className="editorial-prose">{current.notes || "未填写"}</dd>
          <dt>邮件投递</dt>
          <dd>
            {mailLabel(current.mail_status, current.mail_detail)} · 尝试{" "}
            {current.mail_attempts} 次
          </dd>
        </dl>
      </section>
      <div className="recruitment-admin__actions">
        <Button
          type="button"
          variant="outline"
          disabled={
            locked ||
            changed ||
            terminal ||
            !["not_attempted", "rejected"].includes(current.mail_detail ?? "")
          }
          onClick={() => {
            if (!window.confirm("确认重试发送申请受理通知？")) return;
            void (async () => {
              const revision = initial.revision;
              const verified = await save.run(
                path + "/retry-mail",
                "POST",
                {},
                revision,
                formRef.current ?? undefined,
                async () => {
                  const next = await reload();
                  return next &&
                    next.application_id === initial.application_id &&
                    next.revision > revision
                    ? next
                    : undefined;
                },
              );
              if (verified) reset(verified);
            })();
          }}
        >
          重试通知邮件
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={save.busy || reloading}
          onClick={() => void refresh(true)}
        >
          重新读取
        </Button>
      </div>
      <form
        key={initial.revision}
        ref={formRef}
        className="recruitment-admin__form"
        onSubmit={(event) => void submit(event)}
      >
        <h3>审核办理</h3>
        <p>
          仅展示服务器当前授权的操作。审核通过不自动任命或授予权限；向申请人的正式反馈不等同于邮件投递成功。
        </p>
        {!allowed.length && <p>当前没有服务端核准的审核操作。</p>}
        {!!allowed.length && (
          <label>
            办理动作
            <Select
              aria-label="办理动作"
              value={action}
              disabled={locked || terminal}
              onChange={({ currentTarget }) => {
                // The Radix option notification occurs after its trigger value
                // changes. Do not mistake choosing the initial action for a
                // request to discard an existing draft's content.
                if ((message || note || assignee) && !confirmDiscard()) return;
                const next = workflowAction.safeParse(currentTarget.value);
                setAction(
                  next.success && allowed.includes(next.data) ? next.data : "",
                );
                setMessage("");
                setNote("");
                setAssignee("");
                if (formRef.current) beginFormSave(formRef.current);
                clearDirty();
                markDirty();
              }}
            >
              <option value="">请选择</option>
              {allowed.map((code) => (
                <option key={code} value={code}>
                  {workflowActions[code]}
                </option>
              ))}
            </Select>
          </label>
        )}
        {action === "assign" && (
          <label>
            审核人员
            <Select
              required
              aria-label="审核人员"
              value={assignee}
              disabled={locked || !handlers.isSuccess}
              onChange={({ currentTarget }) => {
                setAssignee(currentTarget.value);
                markDirty();
              }}
            >
              <option value="">请选择</option>
              {handlers.isSuccess &&
                handlers.data.items.map((item) => (
                  <option key={item.id} value={String(item.id)}>
                    {item.username} · 账号 #{item.id}
                  </option>
                ))}
            </Select>
            {handlers.isError && (
              <p role="alert">无法读取审核人员，暂不能分派。</p>
            )}
          </label>
        )}
        {requiresMessage && (
          <label>
            向申请人公开的正式内容
            <Textarea
              required
              value={message}
              maxLength={2000}
              rows={4}
              autoComplete="off"
              disabled={locked || terminal}
              onChange={(e) => {
                setMessage(e.currentTarget.value);
                markDirty();
              }}
            />
          </label>
        )}
        {!!action && (
          <label>
            内部备注
            <Textarea
              value={note}
              maxLength={2000}
              rows={4}
              autoComplete="off"
              disabled={locked || terminal}
              onChange={(e) => {
                setNote(e.currentTarget.value);
                markDirty();
              }}
            />
          </label>
        )}
        <Feedback notice={save.notice} />
        {initial.revision !== current.revision && (
          <p role="alert">申请已变化，请重新读取并核对后再修改。</p>
        )}
        <div className="recruitment-admin__actions">
          <Button
            type="button"
            variant="outline"
            disabled={save.busy || reloading}
            onClick={close}
          >
            关闭
          </Button>
          <Button
            type="submit"
            disabled={
              locked ||
              terminal ||
              !actionAllowed ||
              (action === "assign" && !assignee)
            }
          >
            {save.busy ? "处理中…" : "提交办理操作"}
          </Button>
        </div>
      </form>
      <section
        className="recruitment-admin__workbench-section"
        aria-labelledby="recruitment-exchange"
      >
        <h3 id="recruitment-exchange">申请人可查看的正式交流</h3>
        {current.messages?.length ? (
          <ol className="recruitment-admin__history">
            {current.messages.map((entry) => (
              <li key={entry.id}>
                {entry.at} · {actions[entry.kind] ?? "交流记录"}
                <p className="editorial-prose">{entry.text}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p>暂无正式交流。</p>
        )}
      </section>
      <section
        className="recruitment-admin__workbench-section"
        aria-labelledby="recruitment-internal"
      >
        <h3 id="recruitment-internal">既有审核结果及内部备注</h3>
        <p className="editorial-prose">
          {current.review_note || "暂无既有结果"}
        </p>
        <p className="editorial-prose">
          {current.internal_note || "暂无内部备注"}
        </p>
      </section>
      <section
        className="recruitment-admin__workbench-section"
        aria-labelledby="recruitment-timeline"
      >
        <h3 id="recruitment-timeline">办理时间线</h3>
        {current.timeline?.length ? (
          <ol className="recruitment-admin__history">
            {current.timeline.map((entry, index) => (
              <li key={index}>
                {entry.at} · {actions[entry.action] ?? "状态更新"}
                {entry.status ? ` · ${applicationLabels[entry.status]}` : ""}
              </li>
            ))}
          </ol>
        ) : (
          <p>暂无办理时间线。</p>
        )}
      </section>
      <section
        className="recruitment-admin__workbench-section"
        aria-labelledby="recruitment-history"
      >
        <h3 id="recruitment-history">完整审核操作记录</h3>
        {current.history.length === 0 ? (
          <p>暂无审核操作。</p>
        ) : (
          <ol className="recruitment-admin__history">
            {current.history.map((event, index) => (
              <li key={index}>
                {event.at} · {actions[event.action] ?? "状态更新"}
                {event.status
                  ? " · " +
                    (Object.hasOwn(applicationLabels, event.status)
                      ? applicationLabels[
                          event.status as keyof typeof applicationLabels
                        ]
                      : ["mail_result", "mail_retry"].includes(event.action)
                        ? mailLabel("", event.status)
                        : "历史状态待核实")
                  : ""}
                {event.actor_id != null ? " · 操作账号 #" + event.actor_id : ""}
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}

function ApplicationDetail({ id, close }: { id: string; close: () => void }) {
  const { confirmDiscard, identity, epoch, read } = useEditor();
  const query = useQuery({
    queryKey: ["editor", identity.id, epoch, "recruitment-private-detail", id],
    queryFn: ({ signal }) =>
      read(root + "/applications/" + encodeURIComponent(id), detailSchema, {
        signal,
      }),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
    networkMode: "always",
  });
  const previous = queryData(query);
  const current = previous?.application_id === id ? previous : undefined;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [id]);
  const closeDetail = () => {
    if (confirmDiscard()) close();
  };
  return (
    <section
      className="editorial-panel recruitment-admin__workbench"
      aria-labelledby="recruitment-detail-heading"
    >
      <header className="recruitment-admin__workbench-header">
        <div>
          <h2 id="recruitment-detail-heading" ref={heading} tabIndex={-1}>
            招募申请详情
          </h2>
          <p>仅授权主任级账户可阅；请勿复制或传播申请人个人信息。</p>
        </div>
        <Button type="button" variant="outline" onClick={closeDetail}>
          返回申请列表
        </Button>
      </header>
      <div className="recruitment-admin__dialog">
        {current ? (
          <ReviewForm
            current={current}
            close={closeDetail}
            reload={async () => {
              const result = await query.refetch();
              return result.isSuccess ? result.data : undefined;
            }}
          />
        ) : (
          <EditorQueryState query={query} label="申请详情" />
        )}
      </div>
    </section>
  );
}

function Applications() {
  const { search: locationSearch } = useLocation();
  const requested = new URLSearchParams(locationSearch).get("status");
  const [status, setStatus] = useState(
    requested && Object.hasOwn(applicationLabels, requested) ? requested : "",
  );
  const [role, setRole] = useState("");
  const [applied, setApplied] = useState("");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const returnId = useRef<string | null>(null);
  const returnTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!selected && returnId.current) returnTrigger.current?.focus();
  }, [selected]);
  const params = new URLSearchParams({
    page: String(page),
    page_size: "20",
    sort,
  });
  if (status) params.set("status", status);
  if (role) params.set("role_id", role);
  if (applied) params.set("search", applied);
  const { identity, epoch, read } = useEditor();
  const query = useQuery({
    queryKey: [
      "editor",
      identity.id,
      epoch,
      "recruitment-private-list",
      params.toString(),
    ],
    queryFn: ({ signal }) =>
      read(root + "/applications?" + params, listSchema, { signal }),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
    networkMode: "always",
  });
  const data = query.isSuccess ? query.data : undefined;
  const last = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  if (selected)
    return <ApplicationDetail id={selected} close={() => setSelected(null)} />;
  return (
    <section className="editorial-panel access-workspace">
      <h2>申请管理</h2>
      <p>查看招募申请和邮件投递情况，审核操作均保留记录。</p>
      <SearchToolbar
        title="招募申请"
        fields={{
          search: {
            label: "搜索申请编号",
            value: applied,
            maxLength: 40,
            pattern: "[A-Fa-f0-9Pp\\-]*",
          },
          status: {
            label: "筛选申请状态",
            value: status,
            options: [["", "全部状态"], ...Object.entries(applicationLabels)],
          },
          role: {
            label: "筛选意向岗位",
            value: role,
            options: [["", "全部岗位"], ...Object.entries(roleLabels)],
          },
          sort: {
            label: "申请排序",
            value: sort,
            defaultValue: "newest",
            options: [
              ["newest", "最新优先"],
              ["oldest", "最早优先"],
            ],
          },
        }}
        count={data?.total}
        onApply={(next) => {
          setApplied(next.search.trim());
          setStatus(next.status);
          setRole(next.role);
          setSort(next.sort);
          setPage(1);
        }}
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
          >
            刷新
          </Button>
        }
      />
      {!data ? (
        <EditorQueryState query={query} label="申请列表" />
      ) : (
        <>
          {query.isError && <p role="alert">最新读取失败，请刷新核对。</p>}
          <div
            className="access-workspace__scroll admin-directory-table recruitment-admin__table"
            role="region"
            aria-label="招募申请列表"
            tabIndex={0}
          >
            <table role="table">
              <thead role="rowgroup">
                <tr role="row">
                  {[
                    "申请编号",
                    "申请人",
                    "意向岗位",
                    "申请状态",
                    "审核人员",
                    "邮件投递",
                    "申请时间",
                    "操作",
                  ].map((label) => (
                    <th role="columnheader" scope="col" key={label}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {data.items.map((entry) => (
                  <tr role="row" key={entry.application_id}>
                    <td
                      role="cell"
                      className="admin-directory-table__numeric recruitment-admin__application-id"
                    >
                      <span
                        className="recruitment-admin__field"
                        aria-hidden="true"
                      >
                        申请编号
                      </span>
                      {entry.application_id}
                    </td>
                    <td role="cell">
                      <span
                        className="recruitment-admin__field"
                        aria-hidden="true"
                      >
                        申请人
                      </span>
                      {entry.name}
                    </td>
                    <td role="cell">
                      <span
                        className="recruitment-admin__field"
                        aria-hidden="true"
                      >
                        意向岗位
                      </span>
                      {roleLabels[entry.role_id] ?? "未知岗位"}
                    </td>
                    <td role="cell">
                      <span
                        className="recruitment-admin__field"
                        aria-hidden="true"
                      >
                        申请状态
                      </span>
                      {applicationLabels[entry.workflow_status ?? entry.status]}
                    </td>
                    <td role="cell">
                      <span
                        className="recruitment-admin__field"
                        aria-hidden="true"
                      >
                        审核人员
                      </span>
                      {entry.assigned_to
                        ? entry.assigned_username ||
                          `账号 #${entry.assigned_to}`
                        : "未分派"}
                    </td>
                    <td role="cell">
                      <span
                        className="recruitment-admin__field"
                        aria-hidden="true"
                      >
                        邮件投递
                      </span>
                      {mailLabel(entry.mail_status, entry.mail_detail)}
                    </td>
                    <td role="cell">
                      <span
                        className="recruitment-admin__field"
                        aria-hidden="true"
                      >
                        申请时间
                      </span>
                      {entry.created_at}
                    </td>
                    <td role="cell" className="recruitment-admin__row-actions">
                      <Button
                        variant="outline"
                        size="sm"
                        type="button"
                        ref={
                          returnId.current === entry.application_id
                            ? returnTrigger
                            : undefined
                        }
                        onClick={() => {
                          returnId.current = entry.application_id;
                          setSelected(entry.application_id);
                        }}
                      >
                        查看与审核
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.items.length === 0 && (
              <p className="access-workspace__empty">当前筛选没有申请。</p>
            )}
          </div>
          <nav
            className="recruitment-admin__pagination"
            aria-label="申请列表分页"
          >
            <span role="status">
              共 {data.total} 份申请 · 第 {data.page}/{last} 页
            </span>
            <Button
              type="button"
              variant="outline"
              disabled={page <= 1 || query.isFetching}
              onClick={() => setPage((n) => n - 1)}
            >
              上一页
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={page >= last || query.isFetching}
              onClick={() => setPage((n) => n + 1)}
            >
              下一页
            </Button>
            {page > last && (
              <Button
                variant="outline"
                type="button"
                onClick={() => setPage(last)}
              >
                返回最后一页
              </Button>
            )}
          </nav>
        </>
      )}
    </section>
  );
}

function ConfigForm({
  current,
  reload,
}: {
  current: Config;
  reload: () => Promise<Config | undefined>;
}) {
  const editor = useEditor();
  const { markDirty, clearDirty, confirmDiscard, runPending } = editor;
  const [base, setBase] = useState(current.revision);
  const [draft, setDraft] = useState(current);
  const [reloadGeneration, setReloadGeneration] = useState(0);
  const save = useSave(editor);
  const [reloading, setReloading] = useState(false);
  const locked =
    save.busy || save.stale || reloading || base !== current.revision;
  function update<K extends keyof Config>(key: K, value: Config[K]) {
    setDraft((old) => ({ ...old, [key]: value }));
    markDirty();
  }
  function updateRole(id: Position["id"], patch: Partial<Position>) {
    update(
      "roles",
      draft.roles.map((role) =>
        role.id === id ? { ...role, ...patch } : role,
      ),
    );
  }
  function updateContact(id: string, patch: Partial<Contact>) {
    update(
      "contacts",
      draft.contacts.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    );
  }
  async function refresh(discard: boolean) {
    if (reloading || (discard && !confirmDiscard(true))) return;
    setReloading(true);
    const latest = await runPending(reload);
    setReloading(false);
    if (latest) {
      setBase(latest.revision);
      setDraft(latest);
      setReloadGeneration((n) => n + 1);
      clearDirty();
      save.verifiedReload();
    } else save.failedReload();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked) return;
    if (
      draft.requested_open &&
      !draft.readiness.ready &&
      !window.confirm(
        "当前开通条件尚未全部满足。保存仅登记申请开放意向，实际入口以服务端状态为准。",
      )
    )
      return;
    if (
      draft.roles.some((r) =>
        [r.duties, r.requirements].some(
          (list) => list.length > 8 || list.some((v) => v.length > 200),
        ),
      )
    ) {
      save.invalid("岗位职责与任职条件各最多8项，每项200字符。");
      return;
    }
    if (
      draft.privacy_notice.trim() !== current.privacy_notice &&
      draft.notice_version.trim() === current.notice_version
    ) {
      save.invalid("修改个人信息处理说明时，请同步更新说明版本。");
      return;
    }
    const payload = {
      open: draft.requested_open,
      roles: draft.roles.map((role) => ({
        ...role,
        description: role.description.trim(),
        collaboration: role.collaboration.trim(),
        duties: role.duties.map((x) => x.trim()),
        requirements: role.requirements.map((x) => x.trim()),
        workload: role.workload?.trim() ?? null,
      })),
      contacts: draft.contacts.map((c) => ({
        ...c,
        name: c.name.trim(),
        wechat: c.wechat.trim(),
        public: c.public && c.consent_confirmed,
      })),
      recruitment_email: draft.recruitment_email?.trim() || null,
      privacy_notice: draft.privacy_notice.trim(),
      notice_version: draft.notice_version.trim(),
    };
    const verified = await save.run(
      root + "/config",
      "PUT",
      payload,
      base,
      event.currentTarget,
      async () => {
        const latest = await reload();
        if (
          !latest ||
          latest.revision <= base ||
          latest.requested_open !== payload.open ||
          latest.recruitment_email !== payload.recruitment_email ||
          latest.privacy_notice !== payload.privacy_notice ||
          latest.notice_version !== payload.notice_version ||
          JSON.stringify(latest.roles) !== JSON.stringify(payload.roles) ||
          JSON.stringify(latest.contacts) !== JSON.stringify(payload.contacts)
        )
          return undefined;
        return latest;
      },
    );
    if (verified) {
      setBase(verified.revision);
      setDraft(verified);
      setReloadGeneration((n) => n + 1);
    }
  }
  return (
    <form
      key={reloadGeneration}
      className="recruitment-admin__form"
      onSubmit={(e) => void submit(e)}
    >
      <p role="status">线上申请入口：{current.open ? "已开放" : "未开放"}</p>
      {!current.readiness.ready && (
        <section aria-label="尚未满足的开通条件">
          <p>开通条件待齐：</p>
          <ul>
            {current.readiness.missing.map((reason) => (
              <li key={reason}>{readinessLabels[reason] ?? reason}</li>
            ))}
          </ul>
        </section>
      )}
      <fieldset disabled={locked}>
        <legend>受理设置</legend>
        <label className="recruitment-admin__check">
          <Checkbox
            checked={draft.requested_open}
            onChange={(e) => update("requested_open", e.currentTarget.checked)}
          />
          申请入口开放意向
        </label>
        <label>
          招募受理邮箱
          <Input
            type="email"
            autoComplete="off"
            maxLength={254}
            value={draft.recruitment_email ?? ""}
            onChange={(e) => update("recruitment_email", e.currentTarget.value)}
          />
        </label>
        <label>
          个人信息处理说明
          <Textarea
            maxLength={4000}
            value={draft.privacy_notice}
            rows={5}
            onChange={(e) => update("privacy_notice", e.currentTarget.value)}
          />
        </label>
        <label>
          说明版本
          <Input
            maxLength={80}
            value={draft.notice_version}
            onChange={(e) => update("notice_version", e.currentTarget.value)}
          />
        </label>
        <h3>岗位配置</h3>
        <p>
          岗位职责与任职条件须以委员会现行组织制度为依据，不得新增职权或擅自变更任命程序。
        </p>
        {draft.roles.map((role) => (
          <section className="editorial-form__section" key={role.id}>
            <h4>{roleLabels[role.id]}</h4>
            <p>
              当前实际入口：
              {current.open &&
              current.roles.find((item) => item.id === role.id)?.status ===
                "recruiting"
                ? "可受理该岗位申请"
                : "未开放"}
              ；以下设置保存后生效。
            </p>
            <label>
              岗位招募状态（独立控制）
              <Select
                aria-label={roleLabels[role.id] + "招募状态"}
                value={role.status}
                onChange={({ currentTarget }) => {
                  const p = hiring.safeParse(currentTarget.value);
                  if (p.success) updateRole(role.id, { status: p.data });
                }}
              >
                {Object.entries(hiringLabels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              简介
              <Textarea
                rows={2}
                required
                maxLength={400}
                value={role.description}
                onChange={(e) =>
                  updateRole(role.id, { description: e.currentTarget.value })
                }
              />
            </label>
            <label>
              职责（每行一项）
              <Textarea
                rows={4}
                defaultValue={role.duties.join("\n")}
                key={base + ":" + reloadGeneration + ":duties:" + role.id}
                onChange={(e) =>
                  updateRole(role.id, {
                    duties: e.currentTarget.value
                      .split("\n")
                      .map((x) => x.trim())
                      .filter(Boolean),
                  })
                }
              />
            </label>
            <label>
              任职条件（每行一项）
              <Textarea
                rows={4}
                defaultValue={role.requirements.join("\n")}
                key={base + ":" + reloadGeneration + ":requirements:" + role.id}
                onChange={(e) =>
                  updateRole(role.id, {
                    requirements: e.currentTarget.value
                      .split("\n")
                      .map((x) => x.trim())
                      .filter(Boolean),
                  })
                }
              />
            </label>
            <label>
              所属组织与协作关系
              <Textarea
                rows={2}
                maxLength={300}
                value={role.collaboration}
                onChange={(e) =>
                  updateRole(role.id, { collaboration: e.currentTarget.value })
                }
              />
            </label>
            <label>
              预计工作量（可不填）
              <Input
                maxLength={100}
                value={role.workload ?? ""}
                onChange={(e) =>
                  updateRole(role.id, {
                    workload: e.currentTarget.value || null,
                  })
                }
              />
            </label>
          </section>
        ))}
        <h3>负责人与咨询方式</h3>
        <p>
          仅在获得本人明确公开同意并留存依据后，才可公开联系方式。更改姓名或微信号会撤销原公开确认。
        </p>
        {draft.contacts.map((c) => (
          <section className="editorial-form__section" key={c.id}>
            <h4>{c.title}</h4>
            <label>
              负责人姓名
              <Input
                autoComplete="off"
                maxLength={80}
                value={c.name}
                onChange={(e) =>
                  updateContact(c.id, {
                    name: e.currentTarget.value,
                    public: false,
                    consent_confirmed: false,
                  })
                }
              />
            </label>
            <label>
              微信号
              <Input
                autoComplete="off"
                maxLength={80}
                value={c.wechat}
                onChange={(e) =>
                  updateContact(c.id, {
                    wechat: e.currentTarget.value,
                    public: false,
                    consent_confirmed: false,
                  })
                }
              />
            </label>
            <label className="recruitment-admin__check">
              <Checkbox
                checked={c.consent_confirmed}
                onChange={(e) =>
                  updateContact(c.id, {
                    consent_confirmed: e.currentTarget.checked,
                    public: e.currentTarget.checked && c.public,
                  })
                }
              />
              已取得本人公开同意并留存依据
            </label>
            <label className="recruitment-admin__check">
              <Checkbox
                checked={c.public}
                disabled={!c.consent_confirmed}
                onChange={(e) =>
                  updateContact(c.id, { public: e.currentTarget.checked })
                }
              />
              公开联系方式
            </label>
          </section>
        ))}
      </fieldset>
      <Feedback notice={save.notice} />
      {base !== current.revision && (
        <p role="alert">配置已变化，请重新读取并核对。</p>
      )}
      <div className="recruitment-admin__actions">
        <Button
          type="button"
          variant="outline"
          disabled={save.busy || reloading}
          onClick={() => void refresh(true)}
        >
          重新读取配置
        </Button>
        <Button type="submit" disabled={locked}>
          {save.busy ? "保存中…" : "保存招募配置"}
        </Button>
      </div>
    </form>
  );
}
function Configuration() {
  const query = useEditorQuery(
    ["recruitment", "config"],
    root + "/config",
    configSchema,
    true,
    0,
  );
  const current = queryData(query);
  return (
    <section className="editorial-panel">
      <h2>招募配置</h2>
      {current ? (
        <ConfigForm
          current={current}
          reload={async () => {
            const fresh = await query.refetch();
            return fresh.isSuccess ? fresh.data : undefined;
          }}
        />
      ) : (
        <EditorQueryState query={query} label="招募配置" />
      )}
    </section>
  );
}
export function RecruitmentWorkspace() {
  const { identity, epoch, confirmDiscard } = useEditor();
  const [tab, setTab] = useState<"applications" | "configuration" | "guardian">(
    "applications",
  );
  if (!isHighestCommitteeRole(identity.role))
    return <ErrorState title="无权访问招募管理" />;
  const choose = (next: typeof tab) => {
    if (tab !== next && confirmDiscard()) setTab(next);
  };
  return (
    <div className="recruitment-admin">
      <header className="admin-workspace-heading">
        <h1>招募管理</h1>
        <p>申请审核与招募配置。受理不等于成员任命。</p>
      </header>
      <div className="editorial-tabs" aria-label="招募管理分区">
        <Button
          type="button"
          variant={tab === "applications" ? "default" : "outline"}
          aria-pressed={tab === "applications"}
          onClick={() => choose("applications")}
        >
          申请管理
        </Button>
        <Button
          type="button"
          variant={tab === "configuration" ? "default" : "outline"}
          aria-pressed={tab === "configuration"}
          onClick={() => choose("configuration")}
        >
          招募配置
        </Button>
        <Button
          type="button"
          variant={tab === "guardian" ? "default" : "outline"}
          aria-pressed={tab === "guardian"}
          onClick={() => choose("guardian")}
        >
          监护核验
        </Button>
      </div>
      {tab === "applications" ? (
        <Applications />
      ) : tab === "configuration" ? (
        <Configuration />
      ) : (
        <Suspense fallback={<p role="status">正在打开监护核验…</p>}>
          <GuardianWorkspace key={`${identity.id}:${epoch}`} />
        </Suspense>
      )}
    </div>
  );
}
