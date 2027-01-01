import { Breadcrumb } from "@/components/shared/Breadcrumb";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router";
import { AppQueryProvider } from "@/api/query-provider";
import { useSession } from "@/session/session-context";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/controls";
import { LoadingState } from "@/components/ui/states";
import { ApiError } from "@/api/client";
import {
  RecruitmentApplicationForm,
  RecruitmentWithdrawal,
} from "./RecruitmentApplicationForm";
import { RecruitmentGuardianWithdrawal } from "./RecruitmentGuardianConsent";
import {
  applicationIdPattern,
  applicationRoleLabel,
  applicationStatusLabels,
  initialRoles,
  isApplicationRole,
  loadRecruitment,
  recruitmentHistory,
  type ApplicationRole,
  type RecruitmentHistoryDetail,
  type RevokedRecruitmentGuardian,
  type TrackingCredential,
} from "./recruitment-data";
import "@/features/editorial/editorial.css";
import "./join-recruitment.css";

const center = "/joinus/apply";
const myApplications = center + "?view=mine";
const detailPath = (id: string) => center + "/" + encodeURIComponent(id);
function formatDate(value: string) {
  const date = new Date(
    /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(value)
      ? value.replace(" ", "T") + "Z"
      : value,
  );
  return Number.isFinite(date.getTime())
    ? date.toLocaleString("zh-CN", { hour12: false, timeZone: "Asia/Shanghai" })
    : "时间未知";
}
function failure(error: unknown) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status)
    ? "当前申请不可访问，请核对登录账户或凭据。"
    : "未取得服务端结果，请稍后重试。";
}
function loginPath(location: ReturnType<typeof useLocation>) {
  return (
    "/login?redirect=" + encodeURIComponent(location.pathname + location.search)
  );
}
export default function RecruitmentCenter() {
  return (
    <AppQueryProvider>
      <Center />
    </AppQueryProvider>
  );
}

function Center() {
  const [params, setParams] = useSearchParams();
  const { id } = useParams();
  const { snapshot } = useSession();
  const mode = id || params.get("view") === "mine" ? "mine" : "apply";
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = "招募申请中心 · 15班史记";
    heading.current?.focus({ preventScroll: true });
  }, [mode, id]);
  const position = params.get("position");
  const selected = isApplicationRole(position) ? position : "undecided";
  return (
    <div className="editorial-shell editorial-submission join-recruitment recruitment-center">
      <article className="submission-page" aria-label="招募申请中心">
        <header className="submission-header">
          <Breadcrumb
            parents={[
              { label: "加入我们", to: "/joinus" },
              ...(id
                ? [
                    { label: "岗位申请", to: center },
                    { label: "我的申请", to: myApplications },
                  ]
                : []),
            ]}
            current={
              id ? "申请详情" : mode === "mine" ? "我的申请" : "岗位申请"
            }
          />
          <p className="submission-eyebrow" lang="en">
            RECRUITMENT APPLICATION
          </p>
          <h1 ref={heading} tabIndex={-1}>
            {id ? "申请详情" : mode === "mine" ? "我的申请" : "提交加入申请"}
          </h1>
          <p className="submission-intro">
            壹拾伍班班史编纂委员会 · 招募申请中心
          </p>
          <p className="submission-meta">
            <Link to="/principle">阅读编纂宪章 ↗</Link>
          </p>
        </header>
        <nav
          aria-label="招募申请中心功能"
          className="recruitment-center__navigation"
        >
          <Button asChild variant={mode === "apply" ? "default" : "outline"}>
            <Link
              aria-current={mode === "apply" ? "page" : undefined}
              to={
                center +
                (selected !== "undecided" ? "?position=" + selected : "")
              }
            >
              提交申请
            </Link>
          </Button>
          <Button asChild variant={mode === "mine" ? "default" : "outline"}>
            <Link
              aria-current={mode === "mine" ? "page" : undefined}
              to={myApplications}
            >
              我的申请
            </Link>
          </Button>
        </nav>
        {snapshot.status === "restoring" ? (
          <LoadingState label="正在检查登录状态…" />
        ) : mode === "apply" ? (
          <Apply
            key={snapshot.epoch}
            selected={selected}
            choose={(role) =>
              setParams(
                (current) => {
                  const next = new URLSearchParams(current);
                  next.set("position", role);
                  return next;
                },
                { replace: true, preventScrollReset: true },
              )
            }
          />
        ) : (
          <Mine key={snapshot.epoch} id={id} />
        )}
      </article>
    </div>
  );
}

function Apply({
  selected,
  choose,
}: {
  selected: ApplicationRole;
  choose: (value: ApplicationRole) => void;
}) {
  const [revocation, setRevocation] =
    useState<RevokedRecruitmentGuardian | null>(null);
  const [withdrawnApplicationId, setWithdrawnApplicationId] = useState<
    string | null
  >(null);
  const query = useQuery({
    queryKey: ["public-recruitment"],
    queryFn: ({ signal }) => loadRecruitment(signal),
    retry: false,
  });
  const config = query.isSuccess ? query.data : undefined;
  const roles = initialRoles.map(
    (fallback) =>
      config?.roles.find((role) => role.id === fallback.id) ?? fallback,
  );
  return (
    <section aria-label="申请办理">
      <p>
        填写必要申请资料。受理不意味着正式任命，不会自动授予委员会成员权限。
      </p>
      {query.isError && (
        <p role="alert">无法取得最新招募状态；当前不会收集申请资料。</p>
      )}
      {query.isPending ? (
        <LoadingState label="正在核对招募状态…" />
      ) : (
        <RecruitmentApplicationForm
          config={config}
          roles={roles}
          selectedRole={selected}
          guardianRevocation={revocation}
          withdrawnApplicationId={withdrawnApplicationId}
          onRoleChange={choose}
          onRefresh={() => void query.refetch()}
        />
      )}
      <RecruitmentWithdrawal onWithdrawn={setWithdrawnApplicationId} />
      <RecruitmentGuardianWithdrawal onRevoked={setRevocation} />
    </section>
  );
}

function Mine({ id }: { id: string | undefined }) {
  const { snapshot, request } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const authenticated = snapshot.status === "authenticated" && !!request;
  const validId = !!id && applicationIdPattern.test(id);
  const list = useQuery({
    queryKey: ["session", snapshot.epoch, "recruitment-applications", page],
    enabled: authenticated && !id,
    queryFn: ({ signal }) => recruitmentHistory.list(request!, page, signal),
    gcTime: 0,
    retry: false,
  });
  const detail = useQuery({
    queryKey: ["session", snapshot.epoch, "recruitment-application", id],
    enabled: authenticated && validId,
    queryFn: ({ signal }) => recruitmentHistory.detail(request!, id!, signal),
    gcTime: 0,
    retry: false,
  });
  const [trackingId, setTrackingId] = useState(validId ? id! : "");
  const [secret, setSecret] = useState("");
  const [tracked, setTracked] = useState<RecruitmentHistoryDetail | null>(null);
  const [credential, setCredential] = useState<TrackingCredential | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const refreshController = useRef<AbortController | null>(null);
  const trackingGeneration = useRef(0);
  useEffect(
    () => () => {
      active.current?.abort();
      refreshController.current?.abort();
      trackingGeneration.current++;
    },
    [],
  );
  async function lookup(event: FormEvent) {
    event.preventDefault();
    if (active.current) return;
    if (
      !applicationIdPattern.test(trackingId.trim()) ||
      !/^[a-f0-9]{64}$/i.test(secret.trim())
    ) {
      setError("请核对申请编号及受理凭据。");
      return;
    }
    const entered = {
      application_id: trackingId.trim(),
      withdrawal_token: secret.trim(),
    };
    const ctrl = new AbortController();
    refreshController.current?.abort();
    trackingGeneration.current++;
    active.current = ctrl;
    setBusy(true);
    setError("");
    setTracked(null);
    setCredential(null);
    try {
      if (authenticated && request) {
        const claimed = await recruitmentHistory.claim(
          request,
          entered,
          ctrl.signal,
        );
        if (!ctrl.signal.aborted) {
          setSecret("");
          navigate(detailPath(claimed.application_id));
        }
      } else {
        const item = await recruitmentHistory.track(entered, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setTracked(item);
          setCredential(entered);
          setSecret("");
        }
      }
    } catch (cause) {
      if (!ctrl.signal.aborted) setError(failure(cause));
    } finally {
      if (active.current === ctrl) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  async function refreshTracked() {
    if (!credential) return undefined;
    const generation = trackingGeneration.current;
    refreshController.current?.abort();
    const controller = new AbortController();
    refreshController.current = controller;
    try {
      const item = await recruitmentHistory.track(
        credential,
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        trackingGeneration.current !== generation ||
        item.application_id !== credential.application_id
      )
        return undefined;
      setTracked(item);
      return item;
    } catch (cause) {
      if (
        controller.signal.aborted ||
        trackingGeneration.current !== generation
      )
        return undefined;
      if (cause instanceof ApiError && [401, 403, 404].includes(cause.status)) {
        setTracked(null);
        setCredential(null);
      }
      setError(failure(cause));
      return undefined;
    } finally {
      if (refreshController.current === controller)
        refreshController.current = null;
    }
  }

  if (authenticated && id)
    return (
      <section aria-label="本人申请详情">
        <Button asChild variant="outline">
          <Link to={myApplications}>返回申请列表</Link>
        </Button>
        {!validId ||
        (detail.isError &&
          (!detail.data ||
            (detail.error instanceof ApiError &&
              [401, 403, 404].includes(detail.error.status)))) ? (
          <p role="alert">
            {validId ? failure(detail.error) : "申请编号格式无效。"}
          </p>
        ) : detail.isPending ? (
          <LoadingState label="正在读取本人申请…" />
        ) : (
          detail.data && (
            <ApplicationDetail
              item={detail.data}
              credential={null}
              refresh={async () => {
                const result = await detail.refetch();
                return result.isSuccess ? result.data : undefined;
              }}
            />
          )
        )}
      </section>
    );

  return (
    <section className="recruitment-center__history" aria-label="查询我的申请">
      {authenticated ? (
        <>
          <h2>本人申请记录</h2>
          {list.isPending ? (
            <LoadingState label="正在读取本人申请…" />
          ) : list.isError ? (
            <p role="alert">{failure(list.error)}</p>
          ) : (
            list.data && (
              <>
                {list.data.items.length ? (
                  <ul className="recruitment-center__list">
                    {list.data.items.map((item) => (
                      <li key={item.application_id}>
                        <div>
                          <Link to={detailPath(item.application_id)}>
                            {applicationRoleLabel(item.role_id)}
                          </Link>
                          <p className="join-reference">
                            {item.application_id}
                          </p>
                          <p>{formatDate(item.created_at)}</p>
                        </div>
                        <strong>
                          {applicationStatusLabels[item.workflow_status]}
                        </strong>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>当前账户暂无申请记录。</p>
                )}
                <div className="submission-meta">
                  <Button
                    variant="outline"
                    disabled={page === 1}
                    onClick={() => setPage(page - 1)}
                  >
                    上一页
                  </Button>
                  <span>
                    第 {page} 页 · 共 {list.data.total} 项
                  </span>
                  <Button
                    variant="outline"
                    disabled={page * list.data.page_size >= list.data.total}
                    onClick={() => setPage(page + 1)}
                  >
                    下一页
                  </Button>
                </div>
              </>
            )
          )}
          <h2>关联此前的访客申请</h2>
          <p>使用受理时取得的编号和凭据，核验后才可关联到当前账户。</p>
        </>
      ) : (
        <>
          <h2>凭申请编号查询</h2>
          <p>
            未登录时可使用本人受理凭据进行查询。
            <Link to={loginPath(location)}>登录账户</Link>{" "}
            后可查看该账户的全部申请。
          </p>
        </>
      )}
      <form className="join-form" onSubmit={lookup} aria-busy={busy}>
        <div className="join-fields">
          <div className="join-field">
            <label htmlFor="track-id">申请编号</label>
            <Input
              id="track-id"
              required
              maxLength={80}
              value={trackingId}
              autoComplete="off"
              disabled={busy}
              onChange={(event) => setTrackingId(event.currentTarget.value)}
            />
          </div>
          <div className="join-field">
            <label htmlFor="track-secret">受理凭据</label>
            <Input
              id="track-secret"
              required
              type="password"
              maxLength={64}
              value={secret}
              autoComplete="off"
              disabled={busy}
              onChange={(event) => setSecret(event.currentTarget.value)}
            />
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={busy}>
          {busy ? "正在核验…" : authenticated ? "核验并关联申请" : "查询申请"}
        </Button>
      </form>
      {tracked && credential && (
        <ApplicationDetail
          key={tracked.application_id}
          item={tracked}
          credential={credential}
          refresh={refreshTracked}
        />
      )}
    </section>
  );
}

function ApplicationDetail({
  item,
  credential,
  refresh,
}: {
  item: RecruitmentHistoryDetail;
  credential: TrackingCredential | null;
  refresh: () => Promise<RecruitmentHistoryDetail | undefined>;
}) {
  const { request } = useSession();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [unverified, setUnverified] = useState(false);
  const active = useRef<AbortController | null>(null);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function change(action: "supplement" | "withdraw") {
    if (active.current || unverified || !item.allowed_actions.includes(action))
      return;
    if (action === "supplement" && !text.trim()) {
      setError("请填写本次需要补充的内容。");
      return;
    }
    const body = JSON.stringify([action, text.trim(), item.revision]);
    if (attempt.current?.body !== body)
      attempt.current = { body, key: crypto.randomUUID() };
    const ctrl = new AbortController();
    active.current = ctrl;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await recruitmentHistory.change(
        credential ? null : request,
        item,
        action,
        text.trim(),
        credential,
        attempt.current.key,
        ctrl.signal,
      );
      if (!ctrl.signal.aborted) {
        const latest = await refresh();
        if (
          !latest ||
          latest.application_id !== item.application_id ||
          latest.revision <= item.revision ||
          (action === "withdraw"
            ? latest.workflow_status !== "withdrawn"
            : !latest.messages.some((message) => message.text === text.trim()))
        ) {
          setUnverified(true);
          setError(
            "操作已返回，最新办理状态尚待核对。内容已保留，请刷新申请状态。",
          );
          return;
        }
        setNotice(action === "withdraw" ? "申请已撤回。" : "补充材料已登记。");
        setText("");
        setConfirmWithdraw(false);
        attempt.current = null;
      }
    } catch (cause) {
      if (!ctrl.signal.aborted) {
        setError(
          cause instanceof ApiError && cause.status === 409
            ? "申请状态已变化，已重新读取，请核对后重试。"
            : failure(cause),
        );
        if (cause instanceof ApiError && cause.status === 409) await refresh();
      }
    } finally {
      if (active.current === ctrl) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  async function refreshLatest() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    try {
      const next = await refresh();
      if (!next || controller.signal.aborted) return;
      setUnverified(false);
      setError("");
      if (next.workflow_status === "withdrawn") {
        setText("");
        setConfirmWithdraw(false);
        attempt.current = null;
      } else if (
        text.trim() &&
        next.messages.some((message) => message.text === text.trim())
      ) {
        setText("");
        attempt.current = null;
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <section className="recruitment-center__detail" aria-label="申请办理详情">
      <h2>{applicationRoleLabel(item.role_id)}</h2>
      <dl className="recruitment-center__metadata">
        <dt>申请编号</dt>
        <dd className="join-reference">{item.application_id}</dd>
        <dt>当前状态</dt>
        <dd>{applicationStatusLabels[item.workflow_status]}</dd>
        <dt>提交时间</dt>
        <dd>{formatDate(item.created_at)}</dd>
        <dt>更新时间</dt>
        <dd>{formatDate(item.updated_at)}</dd>
        {item.expires_at && (
          <>
            <dt>
              {["accepted", "rejected", "withdrawn"].includes(
                item.workflow_status,
              )
                ? "保存期限"
                : "办理复核提醒（不自动结案）"}
            </dt>
            <dd>{formatDate(item.expires_at)}</dd>
          </>
        )}
      </dl>
      {item.workflow_status !== "withdrawn" && (
        <details className="join-withdrawal">
          <summary>查看本人原申请资料</summary>
          <dl className="recruitment-center__metadata">
            {(
              [
                ["姓名", item.name],
                ["联系邮箱", item.email],
                ["微信号", item.wechat],
                ["申请理由", item.reason],
                ["经历与特长", item.experience],
                ["岗位理解", item.role_understanding],
                ["必要材料说明", item.materials],
                ["其他说明", item.notes],
              ] as const
            )
              .filter(([, value]) => !!value)
              .map(([label, value]) => (
                <div
                  key={label}
                  className="recruitment-center__submitted-field"
                >
                  <dt>{label}</dt>
                  <dd className="recruitment-center__text">{value}</dd>
                </div>
              ))}
          </dl>
        </details>
      )}
      {item.review_note && (
        <section>
          <h3>审核反馈</h3>
          <p className="recruitment-center__text">{item.review_note}</p>
        </section>
      )}
      <section aria-label="办理时间线">
        <h3>办理时间线</h3>
        {item.timeline.length ? (
          <ol className="recruitment-center__list">
            {item.timeline.map((event, index) => (
              <li key={index}>
                <span>{applicationStatusLabels[event.status]}</span>
                <time dateTime={event.at}>{formatDate(event.at)}</time>
              </li>
            ))}
          </ol>
        ) : (
          <p>暂无办理记录。</p>
        )}
      </section>
      {!!item.messages.length && (
        <section aria-label="补充材料与反馈">
          <h3>补充材料与反馈</h3>
          <ul className="recruitment-center__messages">
            {item.messages.map((message) => (
              <li key={message.id}>
                <p className="recruitment-center__text">{message.text}</p>
                <time dateTime={message.at}>{formatDate(message.at)}</time>
              </li>
            ))}
          </ul>
        </section>
      )}
      {item.allowed_actions.includes("supplement") && (
        <form
          className="join-form"
          onSubmit={(event) => {
            event.preventDefault();
            void change("supplement");
          }}
          aria-busy={busy}
        >
          <div className="join-field">
            <label htmlFor="supplement-text">补充材料</label>
            <Textarea
              id="supplement-text"
              required
              maxLength={4000}
              rows={5}
              disabled={busy}
              value={text}
              onChange={(event) => setText(event.currentTarget.value)}
            />
          </div>
          <p>
            仅提供本次审核要求的必要文本，不提交证件、他人资料或其他敏感信息。
          </p>
          <Button type="submit" disabled={busy || unverified}>
            提交补充材料
          </Button>
        </form>
      )}
      {item.allowed_actions.includes("withdraw") && (
        <div className="join-actions">
          {confirmWithdraw ? (
            <>
              <span>确认撤回此申请？</span>
              <Button
                type="button"
                disabled={busy || unverified}
                onClick={() => void change("withdraw")}
              >
                确认撤回
              </Button>
              <Button
                variant="outline"
                type="button"
                disabled={busy}
                onClick={() => setConfirmWithdraw(false)}
              >
                取消
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              disabled={busy || unverified}
              onClick={() => setConfirmWithdraw(true)}
            >
              撤回申请
            </Button>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <Button
        variant="outline"
        onClick={() => void refreshLatest()}
        disabled={busy}
      >
        刷新申请状态
      </Button>
    </section>
  );
}
