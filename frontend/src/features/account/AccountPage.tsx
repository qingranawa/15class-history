import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { permissionLabel } from "@/session/committee-roles";
import { useSession } from "@/session/session-context";
import { savedPassword, useMySubmissions } from "./account-data";
import { accountError } from "./account-errors";
import { useLocalRequest } from "./use-local-request";
import "./account.css";

const roleLabels = new Map(Object.entries({
  user: "普通用户",
  MaterialCollector: "执书委员",
  DraftWriter: "执笔委员",
  Reviewer: "审定委员",
  SupervisorGeneral: "总监制委员",
  DeputySupervisor: "总副监制委员",
  Chairperson: "主任委员",
  ExecutiveDeputyChair: "常务副主任委员",
}));
const decisionLabels = new Map([
  ["pending", "待处理"], ["accepted", "已采纳"], ["rejected", "未采纳"],
]);
const dateFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "numeric", day: "numeric" });
const examNoPattern = /^04242515(?:0[1-9]|[1-5][0-9]|60)$/;
const activationResponse = z.object({
  message: z.string(),
  rosterVerified: z.literal(true),
  rosterIdentity: z.object({ examNo: z.string(), legalName: z.string() }),
});
const rosterIdentityResponse = z.object({
  rosterVerified: z.boolean(),
  rosterIdentity: z
    .object({ examNo: z.string(), legalName: z.string() })
    .nullable(),
});

function dateLabel(value: string | null | undefined) {
  if (!value) return "时间未知";
  const stamp = /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(value)
    ? value.replace(" ", "T") + "Z" : value;
  const date = new Date(stamp);
  return Number.isNaN(date.getTime()) ? "时间未知" : dateFormat.format(date);
}

function excerpt(value: string | null | undefined) {
  const text = value?.replace(/\s+/g, " ").trim() ?? "";
  return text.length > 120 ? text.slice(0, 120) + "…" : text || "未填写正文";
}

function Panel({ heading, number, description, children, caption }: {
  heading: string; number: string; description: string; children: ReactNode; caption?: ReactNode;
}) {
  const id = `personal-panel-${number}`;
  return (
    <section className="account-panel" aria-labelledby={id}>
      <header>
        <span className="account-panel-number" aria-hidden="true">{number}</span>
        <div><h2 id={id}>{heading}</h2><p className="account-secondary">{description}</p></div>
        {caption}
      </header>
      {children}
    </section>
  );
}

function OwnSubmissions() {
  const query = useMySubmissions();
  const rows = query.isSuccess && !query.isFetching ? query.data : undefined;
  return (
    <Panel heading="我的投稿" number="02" description="查看编委会对你提交的内容建议的处理结果。"
      caption={rows && <span className="account-decision">{rows.length} 条</span>}
    >
      {query.isError ? (
        <ErrorState title="投稿记录加载失败" onRetry={() => { void query.refetch(); }} />
      ) : !rows ? (
        <LoadingState label="正在加载投稿记录" />
      ) : !rows.length ? (
        <EmptyState
          title="还没有投稿" description="提交你的第一条班级史事建议吧。"
          action={<a className="text-link" href="/submit.html">去提交草稿</a>}
        />
      ) : (
        <ul className="account-submission-list" aria-label="我的投稿记录">
          {rows.map((row) => {
            const decision = row.decision && decisionLabels.has(row.decision) ? row.decision : "pending";
            return (
              <li key={row.id}>
                <article className="account-submission">
                  <div className="account-submission-top">
                    <time dateTime={row.created_at ?? ""}>{dateLabel(row.created_at)}</time>
                    <span className="account-decision" data-decision={decision}>{decisionLabels.get(decision)}</span>
                  </div>
                  <h3>{row.title}</h3>
                  <p>{excerpt(row.content)}</p>
                  {row.decision_at && <small>结果更新于 {dateLabel(row.decision_at)}</small>}
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function PasswordForm() {
  const { request } = useSession();
  const operation = useLocalRequest();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!request) return;
    const form = event.currentTarget;
    const controller = operation.begin();
    if (!controller) return;
    const data = new FormData(form);
    const currentPassword = String(data.get("currentPassword") ?? "");
    const newPassword = String(data.get("newPassword") ?? "");
    const confirmation = String(data.get("confirmation") ?? "");
    data.delete("currentPassword");
    data.delete("newPassword");
    data.delete("confirmation");
    form.reset();
    setNotice(null);
    setPending(true);
    try {
      if (!currentPassword || newPassword.length < 6 || newPassword !== confirmation ||
          currentPassword === newPassword) {
        const text = newPassword !== confirmation ? "两次输入的新密码不一致。"
          : currentPassword === newPassword ? "新密码不能与当前密码相同。"
            : "请输入当前密码，新密码至少 6 位。";
        setNotice({ text, error: true });
        return;
      }
      await request("/api/auth/password", savedPassword, {
        method: "PUT", signal: controller.signal,
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (!controller.signal.aborted) setNotice({ text: "密码已更新。" });
    } catch (error) {
      if (!controller.signal.aborted) setNotice({ text: accountError(error, "password"), error: true });
    } finally {
      operation.end(controller);
      if (!controller.signal.aborted) setPending(false);
    }
  }
  return (
    <Panel
      heading="修改密码"
      number="03"
      description="使用当前密码确认身份，再设置新的登录密码。"
    >
      <form
        className="account-form"
        method="post"
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <fieldset disabled={pending || !request}>
          <label>
            当前密码
            <input
              name="currentPassword"
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          <label>
            新密码
            <input
              name="newPassword"
              type="password"
              autoComplete="new-password"
              minLength={6}
              required
            />
          </label>
          <label>
            确认新密码
            <input
              name="confirmation"
              type="password"
              autoComplete="new-password"
              minLength={6}
              required
            />
          </label>
          <Button type="submit" size="lg">
            {pending ? "正在保存…" : "保存新密码"}
          </Button>
        </fieldset>
        {notice && (
          <p
            className="account-notice"
            role={notice.error ? "alert" : "status"}
          >
            {notice.text}
          </p>
        )}
      </form>
    </Panel>
  );
}

function ClassIdentityPanel() {
  const { snapshot, request, refreshIdentity } = useSession();
  const operation = useLocalRequest();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);
  const identity = snapshot.identity;
  const rosterQuery = useQuery({
    queryKey: ["account", "roster-identity", identity?.id, snapshot.epoch],
    enabled: !!identity?.rosterVerified && !!request,
    queryFn: ({ signal }) => {
      if (!request) throw new Error("账户会话不可用");
      return request("/api/auth/roster/identity", rosterIdentityResponse, {
        signal,
      });
    },
  });

  async function activate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!request || snapshot.identity?.rosterVerified) return;
    const form = event.currentTarget;
    const controller = operation.begin();
    if (!controller) return;
    const data = new FormData(form);
    const examNo = String(data.get("examNo") ?? "").trim();
    const legalName = String(data.get("legalName") ?? "").trim();
    const activationCredential = String(data.get("activationCredential") ?? "");
    data.delete("examNo");
    data.delete("legalName");
    data.delete("activationCredential");
    form.reset();
    setPending(true);
    setNotice(null);
    try {
      if (
        !examNoPattern.test(examNo) ||
        !legalName ||
        legalName.length > 80 ||
        activationCredential.length < 24 ||
        activationCredential.length > 200
      ) {
        setNotice({
          text: "请核对完整考号、姓名和一次性激活凭据。",
          error: true,
        });
        return;
      }
      await request("/api/auth/roster/activate", activationResponse, {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({ examNo, legalName, activationCredential }),
      });
      if (!controller.signal.aborted) await refreshIdentity();
    } catch (error) {
      if (!controller.signal.aborted)
        setNotice({ text: accountError(error, "activation"), error: true });
    } finally {
      operation.end(controller);
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <Panel
      heading="班级身份"
      number="02"
      description="绑定本人名册资料；状态由服务器核验并保存。"
    >
      {identity?.rosterVerified ? (
        <div className="account-roster-status" aria-label="本人班级身份">
          <strong>班级身份：已激活</strong>
          {rosterQuery.isLoading ? (
            <LoadingState label="正在读取本人名册信息" />
          ) : rosterQuery.data?.rosterIdentity ? (
            <dl>
              <div>
                <dt>姓名</dt>
                <dd>{rosterQuery.data.rosterIdentity.legalName}</dd>
              </div>
              <div>
                <dt>考号</dt>
                <dd>{rosterQuery.data.rosterIdentity.examNo}</dd>
              </div>
            </dl>
          ) : rosterQuery.isError ? (
            <ErrorState
              title="身份信息暂时无法读取"
              onRetry={() => {
                void rosterQuery.refetch();
              }}
            />
          ) : (
            <p className="account-secondary">
              身份信息暂时无法读取，请重新登录后查看。
            </p>
          )}
        </div>
      ) : (
        <>
          <p className="account-roster-status">班级身份：未激活</p>
          <form
            className="account-form"
            method="post"
            onSubmit={(event) => {
              void activate(event);
            }}
          >
            <fieldset disabled={pending || !request}>
              <label>
                姓名
                <input
                  name="legalName"
                  autoComplete="off"
                  maxLength={80}
                  required
                />
              </label>
              <label>
                考号
                <input
                  name="examNo"
                  inputMode="numeric"
                  autoComplete="off"
                  pattern="04242515(0[1-9]|[1-5][0-9]|60)"
                  maxLength={10}
                  required
                />
              </label>
              <label>
                一次性激活凭据
                <input
                  name="activationCredential"
                  type="password"
                  autoComplete="off"
                  minLength={24}
                  maxLength={200}
                  required
                />
              </label>
              <p className="account-secondary">
                凭据由编纂委员会签发；姓名、考号须与名册完全一致。
              </p>
              <Button type="submit" size="lg">
                {pending ? "正在核验…" : "激活班级身份"}
              </Button>
            </fieldset>
            {notice && (
              <p
                className="account-notice"
                role={notice.error ? "alert" : "status"}
              >
                {notice.text}
              </p>
            )}
          </form>
        </>
      )}
    </Panel>
  );
}

export function AccountPage() {
  const { snapshot } = useSession();
  useEffect(() => { document.title = "账户 · 15班史记"; }, []);
  if (snapshot.status === "restoring") return <LoadingState label="正在验证账户状态…" />;
  const identity = snapshot.identity;
  if (!identity) {
    const current = window.location.pathname + window.location.search + window.location.hash;
    return (
      <section className="account-guard" aria-labelledby="account-title">
        <h1 id="account-title">账户</h1>
        <p>
          账户页需要登录。
          <a
            className="text-link"
            href={`/login.html?redirect=${encodeURIComponent(current)}`}
          >
            登录账户
          </a>
        </p>
      </section>
    );
  }
  return (
    <section
      className="account-page"
      aria-labelledby="account-title"
      key={`${identity.id}:${snapshot.epoch}`}
    >
      <header className="account-header">
        <div>
          <p className="account-kicker">个人档案</p>
          <h1 id="account-title">账户</h1>
          <p className="account-secondary">
            管理你的登录信息，查看提交给班史编纂委员会的内容建议。
          </p>
        </div>
        <div
          className="account-identity"
          role="group"
          aria-label="当前账户信息"
        >
          <span>当前用户</span>
          <strong>{identity.username}</strong>
          <small>
            {roleLabels.get(identity.role) ?? identity.role} ·{" "}
            {permissionLabel(identity.role, identity.accessLevel)}
          </small>
        </div>
      </header>
      {identity.rosterVerified && (
        <aside className="account-biography" aria-label="本人列传">
          <a className="text-link" href="/editorial.html?tab=biography&own=1">
            编辑本人列传
          </a>
        </aside>
      )}
      <div className="account-grid">
        <ClassIdentityPanel />
        <PasswordForm />
        <OwnSubmissions />
      </div>
    </section>
  );
}
