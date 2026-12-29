import { lazy, Suspense, useRef, useState, type FormEvent } from "react";
import { z } from "zod/mini";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";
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
  "contact",
  "accepted",
  "rejected",
  "withdrawn",
]);
const applicationLabels: Record<z.infer<typeof statuses>, string> = {
  pending: "待审核",
  reviewing: "审核中",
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
const row = z.object({
  application_id: z.string(),
  name: z.string(),
  role_id: z.string(),
  email: z.string(),
  status: statuses,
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
  revision: z.int().check(z.nonnegative()),
});
const detailSchema = z.extend(row, {
  wechat: z.nullish(z.string()),
  reason: z.string(),
  experience: z.nullish(z.string()),
  notes: z.nullish(z.string()),
  mail_attempts: z.int().check(z.nonnegative()),
  review_note: z.nullish(z.string()),
  internal_note: z.nullish(z.string()),
  history: z.array(
    z.object({
      action: z.string(),
      status: z.nullish(statuses),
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
  withdraw: "撤回申请",
  withdrawn: "撤回申请",
  retry_mail: "重试邮件",
  mail_sent: "邮件已投递",
  mail_failed: "邮件投递失败",
};

function useSave() {
  const { runPending, write, clearDirty } = useEditor();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string }>();
  async function run(
    path: string,
    method: "PUT" | "POST",
    body: object,
    revision?: number,
  ) {
    if (lock.current || stale) return false;
    lock.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      await runPending(() => write(path, method, body, revision));
      clearDirty();
      setNotice({ error: false, text: "操作已受理，正在重新读取最新状态。" });
      return true;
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
      return false;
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
  const { markDirty, clearDirty, confirmDiscard } = useEditor();
  const [initial, setInitial] = useState(current);
  const [status, setStatus] = useState(current.status);
  const [review, setReview] = useState(current.review_note ?? "");
  const [note, setNote] = useState(current.internal_note ?? "");
  const save = useSave();
  const [reloading, setReloading] = useState(false);
  const locked =
    save.busy ||
    save.stale ||
    reloading ||
    initial.revision !== current.revision;
  const path =
    root + "/applications/" + encodeURIComponent(current.application_id);
  const terminal = initial.status === "withdrawn";
  const decided =
    initial.status === "accepted" || initial.status === "rejected";
  const changed =
    status !== initial.status ||
    review !== (initial.review_note ?? "") ||
    note !== (initial.internal_note ?? "");
  function reset(next: Detail) {
    setInitial(next);
    setStatus(next.status);
    setReview(next.review_note ?? "");
    setNote(next.internal_note ?? "");
    clearDirty();
  }
  async function refresh(discard: boolean) {
    if (reloading || (discard && !confirmDiscard(true))) return;
    setReloading(true);
    const next = await reload();
    setReloading(false);
    if (next) {
      reset(next);
      save.verifiedReload();
    } else save.failedReload();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || terminal || !changed) return;
    if (
      status !== initial.status &&
      ["accepted", "rejected", "withdrawn"].includes(status) &&
      !window.confirm(
        status === "withdrawn"
          ? "确认撤回并擦除申请人的姓名、联系方式和申请内容？此操作不可恢复。"
          : "确认记录本次审核结果？申请通过不会自动任命或授予任何权限。",
      )
    )
      return;
    if (
      await save.run(
        path + "/review",
        "PUT",
        {
          status,
          review_note: review.trim(),
          internal_note: note.trim(),
        },
        initial.revision,
      )
    )
      await refresh(false);
  }
  return (
    <>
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
        <dt>申请时间</dt>
        <dd>{current.created_at}</dd>
        <dt>申请理由</dt>
        <dd className="editorial-prose">{current.reason}</dd>
        <dt>个人经历与特长</dt>
        <dd className="editorial-prose">{current.experience || "未填写"}</dd>
        <dt>其他说明</dt>
        <dd className="editorial-prose">{current.notes || "未填写"}</dd>
        <dt>邮件投递</dt>
        <dd>
          {mailLabel(current.mail_status, current.mail_detail)} · 尝试{" "}
          {current.mail_attempts} 次
        </dd>
      </dl>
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
              if (
                await save.run(
                  path + "/retry-mail",
                  "POST",
                  {},
                  initial.revision,
                )
              )
                await refresh(false);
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
        className="recruitment-admin__form"
        onSubmit={(event) => void submit(event)}
      >
        <h3>审核意见</h3>
        <p>
          此处记录申请审查结果；成员任命与权限另按编纂宪章及组织管理制度办理。
        </p>
        <label>
          申请状态
          <Select
            aria-label="申请状态"
            value={status}
            disabled={locked || terminal}
            onChange={({ currentTarget }) => {
              const next = statuses.safeParse(currentTarget.value);
              if (next.success) {
                setStatus(next.data);
                markDirty();
              }
            }}
          >
            {Object.entries(applicationLabels)
              .filter(
                ([code]) =>
                  code === initial.status ||
                  (!terminal &&
                    (decided
                      ? ["reviewing", "withdrawn"].includes(code)
                      : code !== "pending")),
              )
              .map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
          </Select>
        </label>
        <label>
          审核意见
          <Textarea
            value={review}
            maxLength={2000}
            rows={4}
            autoComplete="off"
            disabled={locked || terminal}
            onChange={(e) => {
              setReview(e.currentTarget.value);
              markDirty();
            }}
          />
        </label>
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
          <Button type="submit" disabled={locked || terminal || !changed}>
            {save.busy ? "处理中…" : "保存审核结果"}
          </Button>
        </div>
      </form>
      <h3>审核操作记录</h3>
      {current.history.length === 0 ? (
        <p>暂无审核操作。</p>
      ) : (
        <ol className="recruitment-admin__history">
          {current.history.map((event, index) => (
            <li key={index}>
              {event.at} · {actions[event.action] ?? "状态更新"}
              {event.status ? " · " + applicationLabels[event.status] : ""}
              {event.actor_id != null ? " · 操作账号 #" + event.actor_id : ""}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function ApplicationDetail({ id, close }: { id: string; close: () => void }) {
  const { confirmDiscard } = useEditor();
  const query = useEditorQuery(
    ["recruitment", "detail", id],
    root + "/applications/" + encodeURIComponent(id),
    detailSchema,
    true,
    0,
  );
  const current = queryData(query);
  const closeDialog = () => {
    if (confirmDiscard()) close();
  };
  return (
    <Dialog
      open
      title="招募申请详情"
      description="仅授权主任级账户可阅；请勿复制或传播申请人个人信息。"
      onOpenChange={(open) => {
        if (!open) closeDialog();
      }}
    >
      <div className="recruitment-admin__dialog">
        {current ? (
          <ReviewForm
            current={current}
            close={closeDialog}
            reload={async () => {
              const result = await query.refetch();
              return result.isSuccess ? result.data : undefined;
            }}
          />
        ) : (
          <EditorQueryState query={query} label="申请详情" />
        )}
      </div>
    </Dialog>
  );
}

function Applications() {
  const [status, setStatus] = useState("");
  const [role, setRole] = useState("");
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState("");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const params = new URLSearchParams({
    page: String(page),
    page_size: "20",
    sort,
  });
  if (status) params.set("status", status);
  if (role) params.set("role_id", role);
  if (applied) params.set("search", applied);
  const query = useEditorQuery(
    ["recruitment", "list"],
    root + "/applications?" + params,
    listSchema,
    true,
    0,
  );
  const data = queryData(query);
  const last = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  return (
    <section className="editorial-panel access-workspace">
      <h2>申请管理</h2>
      <p>查看招募申请和邮件投递情况，审核操作均保留记录。</p>
      <form
        className="access-workspace__filters"
        onSubmit={(event) => {
          event.preventDefault();
          setApplied(search.trim());
          setPage(1);
        }}
      >
        <Input
          aria-label="搜索申请编号"
          placeholder="搜索申请编号"
          value={search}
          maxLength={40}
          pattern={"[A-Fa-f0-9Pp\\-]*"}
          autoComplete="off"
          onChange={(e) => setSearch(e.currentTarget.value)}
        />
        <Button type="submit" variant="outline">
          搜索
        </Button>
        <Select
          aria-label="筛选申请状态"
          value={status}
          onChange={({ currentTarget }) => {
            setStatus(currentTarget.value);
            setPage(1);
          }}
        >
          <option value="">全部状态</option>
          {Object.entries(applicationLabels).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        <Select
          aria-label="筛选意向岗位"
          value={role}
          onChange={({ currentTarget }) => {
            setRole(currentTarget.value);
            setPage(1);
          }}
        >
          <option value="">全部岗位</option>
          {Object.entries(roleLabels).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        <Select
          aria-label="申请排序"
          value={sort}
          onChange={({ currentTarget }) => {
            setSort(currentTarget.value);
            setPage(1);
          }}
        >
          <option value="newest">最新优先</option>
          <option value="oldest">最早优先</option>
        </Select>
        <Button
          type="button"
          variant="outline"
          onClick={() => void query.refetch()}
        >
          刷新
        </Button>
      </form>
      {!data ? (
        <EditorQueryState query={query} label="申请列表" />
      ) : (
        <>
          {query.isError && <p role="alert">最新读取失败，请刷新核对。</p>}
          <div
            className="access-workspace__scroll admin-directory-table"
            role="region"
            aria-label="招募申请列表"
            tabIndex={0}
          >
            <table>
              <thead>
                <tr>
                  {[
                    "申请编号",
                    "申请人",
                    "意向岗位",
                    "申请状态",
                    "邮件投递",
                    "申请时间",
                    "操作",
                  ].map((label) => (
                    <th scope="col" key={label}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.items.map((entry) => (
                  <tr key={entry.application_id}>
                    <td className="admin-directory-table__numeric">
                      {entry.application_id}
                    </td>
                    <td>{entry.name}</td>
                    <td>{roleLabels[entry.role_id] ?? "未知岗位"}</td>
                    <td>{applicationLabels[entry.status]}</td>
                    <td>{mailLabel(entry.mail_status, entry.mail_detail)}</td>
                    <td>{entry.created_at}</td>
                    <td>
                      <Button
                        variant="outline"
                        size="sm"
                        type="button"
                        onClick={() => setSelected(entry.application_id)}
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
          <nav className="recruitment-admin__actions" aria-label="申请列表分页">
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
      {selected && (
        <ApplicationDetail id={selected} close={() => setSelected(null)} />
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
  const { markDirty, clearDirty, confirmDiscard } = useEditor();
  const [base, setBase] = useState(current.revision);
  const [draft, setDraft] = useState(current);
  const [reloadGeneration, setReloadGeneration] = useState(0);
  const save = useSave();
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
    const latest = await reload();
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
      roles: draft.roles,
      contacts: draft.contacts.map((c) => ({
        ...c,
        public: c.public && c.consent_confirmed,
      })),
      recruitment_email: draft.recruitment_email?.trim() || null,
      privacy_notice: draft.privacy_notice.trim(),
      notice_version: draft.notice_version.trim(),
    };
    if (await save.run(root + "/config", "PUT", payload, base))
      await refresh(false);
  }
  return (
    <form className="recruitment-admin__form" onSubmit={(e) => void submit(e)}>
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
            <label>
              招募状态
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
      <header className="admin-dashboard">
        <h1>招募管理</h1>
        <p>申请审核与招募配置。受理不等于成员任命。</p>
      </header>
      <div className="editorial-tabs" aria-label="招募管理分区">
        <Button
          type="button"
          variant="outline"
          aria-pressed={tab === "applications"}
          onClick={() => choose("applications")}
        >
          申请管理
        </Button>
        <Button
          type="button"
          variant="outline"
          aria-pressed={tab === "configuration"}
          onClick={() => choose("configuration")}
        >
          招募配置
        </Button>
        <Button
          type="button"
          variant="outline"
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
