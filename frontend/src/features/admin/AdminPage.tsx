import { useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { ApiError } from "@/api/client";
import { canSignOutWithUnsavedWork } from "@/app/before-session-exit";
import { isLegacyPagePath, type LegacySearch } from "@/app/legacy-routing";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/states";
import { accountError } from "@/features/account/account-errors";
import { registerAccount } from "@/features/account/account-registration";
import { useLocalRequest } from "@/features/account/use-local-request";
import type { LifecycleTab } from "@/features/editorial/EditorialEntry";
import {
  EditorProvider, EditorQueryState, queryData, roleAtLeast, useEditor, useEditorQuery,
} from "@/features/editorial/lifecycle";
import { appBrowserCredentials } from "@/session/browser-credentials";
import { isStaffRole } from "@/session/staff-roles";
import {
  effectiveContentAccessLevel,
  isHighestCommitteeRole,
} from "@/session/committee-roles";
import { useSession } from "@/session/session-context";
import "@/features/editorial/editorial.css";
import "./admin.css";

const LifecyclePanel = lazy(() => import("@/features/editorial/EditorialEntry").then((module) => ({ default: module.LifecyclePanel })));
const AllRecords = lazy(() => import("@/features/editorial/RecordWorkspace").then((module) => ({ default: module.RecordWorkspace })));
const CharactersWorkspace = lazy(() => import("./CharactersWorkspace").then((module) => ({ default: module.CharactersWorkspace })));
const RosterWorkspace = lazy(() => import("./RosterWorkspace").then((module) => ({ default: module.RosterWorkspace })));
const SystemWorkspace = lazy(() => import("./SystemWorkspace").then((module) => ({ default: module.SystemWorkspace })));

const groups = [
  ["概览", [["dashboard", "工作台", "📊", "MaterialCollector"]]],
  ["史事管理", [
    ["records", "全部史事", "📜", "SupervisorGeneral"], ["materials", "素材", "📁", "MaterialCollector"],
    ["drafts", "草稿", "✍️", "DraftWriter"], ["review", "待审核", "🔍", "Reviewer"],
    ["characters", "相关人物", "👥", "SupervisorGeneral"],
  ]],
  ["编纂管理", [
    ["committee", "委员会史", "📚", "DraftWriter"], ["biography", "列传管理", "📚", "DraftWriter"],
    ["timeline", "大事年表", "📚", "DraftWriter"], ["relations", "史事关联", "📚", "DraftWriter"],
    ["topics", "专题史", "📚", "DraftWriter"], ["commemorations", "纪念日", "📚", "DraftWriter"],
  ]],
  ["组织与权限", [
    ["roster", "班级名册", "👥", "SupervisorGeneral"], ["users", "职员管理", "👤", "SupervisorGeneral"],
    ["access", "访问等级", "🔐", "SupervisorGeneral"], ["system", "系统设置", "⚙️", "directors"],
  ]],
] as const;
const titles = new Map([
  ["MaterialCollector", "执书委员"], ["DraftWriter", "执笔委员"], ["Reviewer", "审定委员"],
  ["SupervisorGeneral", "总监制委员"], ["DeputySupervisor", "总副监制委员"],
  ["Chairperson", "主任委员"], ["ExecutiveDeputyChair", "常务副主任委员"],
]);
const counts = z.array(z.object({
  status: z.string(), access_level: z.number().int().min(0).max(5),
}));

function AdminLogin() {
  const { signInAdmin } = useSession();
  const operation = useLocalRequest();
  const [registration, setRegistration] = useState(false);
  const [pending, setPending] = useState(false);
  const [username, setUsername] = useState("");
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const controller = operation.begin();
    if (!controller) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("username") ?? "").trim();
    const password = String(data.get("password") ?? "");
    data.delete("password");
    form.reset();
    setUsername(name);
    setPending(true);
    setNotice(null);
    try {
      if (registration) {
        if (name.length < 2 || name.length > 50 || /[\u3400-\u4dbf\u4e00-\u9fff]/.test(name)) {
          setNotice({ error: true, text: "用户名须为 2–50 个字符，不能含中文。" });
          return;
        }
        await registerAccount(name, password, controller.signal);
        if (controller.signal.aborted) return;
        setRegistration(false);
        setNotice({ error: false, text: "注册成功。普通账户请从站点入口登录。" });
      } else {
        await signInAdmin(name, password, controller.signal);
      }
    } catch (error) {
      if (!controller.signal.aborted) setNotice({ error: true, text: !registration && error instanceof ApiError && error.status === 403
        ? "管理系统仅限编纂委员，普通账户请从站点入口登录。" : accountError(error, registration ? "register" : "login") });
    } finally {
      operation.end(controller);
      if (!controller.signal.aborted) setPending(false);
    }
  }
  function choose(register: boolean) {
    if (pending || registration === register) return;
    setNotice(null);
    setRegistration(register);
  }
  return (
    <div className="admin-login editorial-shell">
      <section className="editorial-panel" aria-labelledby="admin-login-title">
        <a className="text-link" href="/">← 返回班史</a>
        <h1 id="admin-login-title">15班史记管理系统</h1>
        <p>管理入口使用单独的登录会话。</p>
        <div className="editorial-tabs" role="tablist" aria-label="后台账户操作">
          {[false, true].map((register, index) => (
            <button
              type="button" role="tab" aria-selected={registration === register} tabIndex={registration === register ? 0 : -1}
              key={String(register)} id={`admin-tab-${index}`} aria-controls={`admin-auth-${index}`}
              ref={(node) => { tabs.current[index] = node; }}
              onClick={() => choose(register)}
              onKeyDown={(event) => {
                if (pending || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
                event.preventDefault();
                choose(!register); tabs.current[index === 0 ? 1 : 0]?.focus();
              }}
            >{register ? "注册" : "登录"}</button>
          ))}
        </div>
        {[false, true].map((register, index) => (
          <div key={index} role="tabpanel" id={`admin-auth-${index}`} hidden={register !== registration}
            aria-labelledby={`admin-tab-${index}`}>
            {registration === register && (
              <form className="editorial-form" method="post" onSubmit={(event) => void submit(event)}>
                <fieldset disabled={pending}>
                  <label>用户名<input name="username" autoComplete="username" value={username}
                    onChange={(event) => setUsername(event.currentTarget.value)} autoCapitalize="none" maxLength={50} required /></label>
                  <label>密码<input name="password" type="password" required minLength={register ? 6 : undefined}
                    autoComplete={register ? "new-password" : "current-password"} /></label>
                  {register && <p>建议使用较长且不与其他账户重复的密码。</p>}
                  <Button type="submit" size="lg">{pending ? "处理中…" : register ? "注册新账户" : "登入管理系统"}</Button>
                </fieldset>
              </form>
            )}
          </div>
        ))}
        {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
        <a className="text-link" href="/login.html">站点账户登录</a>
      </section>
    </div>
  );
}

type AdminEditableView = LifecycleTab | "records" | "dashboard" | "characters" | "users" | "roster" | "access" | "system";
function Dashboard({ link }: { link: (tab: AdminEditableView, action?: string) => string }) {
  const { identity } = useEditor();
  const query = useEditorQuery(["dashboard"], "/api/records", counts);
  const rows = queryData(query);
  if (!rows) return <EditorQueryState query={query} label="工作台概览" />;
  const visible = rows.filter(
    (row) => row.access_level <= effectiveContentAccessLevel(identity),
  );
  return (
    <section className="editorial-panel">
      <h1>工作台</h1>
      <p>编纂委员会管理系统</p>
      <dl className="admin-stats">
        {[
          ["史事总数", visible.length],
          ["已发布", visible.filter((row) => row.status === "approved").length],
          ["待审核", visible.filter((row) => row.status === "pending_review").length],
          ["草稿", visible.filter((row) => row.status === "draft").length],
        ].map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
      <h2>快捷操作</h2>
      <div className="editorial-tabs">
        {roleAtLeast(identity.role, "DraftWriter") && <a href={link("drafts", "create")}>撰写新史事</a>}
        {roleAtLeast(identity.role, "MaterialCollector") && <a href={link("materials", "create")}>上传素材</a>}
        {roleAtLeast(identity.role, "Reviewer") && <a href={link("review")}>审核稿件</a>}
      </div>
    </section>
  );
}

function AdminWorkspace() {
  const { identity } = useEditor();
  const { signOut } = useSession();
  const search = useSearch({ strict: false }) as LegacySearch;
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const navigate = useNavigate();
  const toggle = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLElement>(null);
  const [opened, setOpened] = useState(false);
  const [system, setSystem] = useState<"config" | "logs">("config");
  const [loggingOut, setLoggingOut] = useState(false);
  const directors = isHighestCommitteeRole(identity.role);
  const permitted = groups.map(([label, links]) => ({
    label, links: links.filter(([, , , role]) => role === "directors" ? directors : roleAtLeast(identity.role, role)),
  }));
  const requested = search.tab === "published" ? "records" : search.tab === "logs" || search.tab === "config" ? "system" : search.tab;
  const active = permitted.flatMap((group) => group.links).find(([key]) => key === requested)?.[0] ?? "dashboard";
  const review = useEditorQuery(["review-count"], "/api/records?status=pending_review", counts, roleAtLeast(identity.role, "Reviewer"));
  const pending =
    queryData(review)?.filter(
      (row) =>
        row.status === "pending_review" &&
        row.access_level <= effectiveContentAccessLevel(identity),
    ).length ?? 0;
  function nav(tab: AdminEditableView, action?: string) {
    const params = new URLSearchParams({ tab });
    if (action) params.set("action", action);
    return pathname + "?" + params.toString();
  }
  useEffect(() => {
    const breakpoint = window.matchMedia("(max-width: 768px)");
    const onKey = (event: KeyboardEvent) => {
      if (!opened || !breakpoint.matches || event.defaultPrevented ||
        event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setOpened(false);
        toggle.current?.focus();
        return;
      }
      if (event.key !== "Tab") return;
      // While the workspace is inert, do not tab off the open navigation.
      const sidebar = menu.current?.closest("aside");
      const links = sidebar?.querySelectorAll<HTMLElement>("a[href], button:not(:disabled)") ?? [];
      const controls = [toggle.current, ...links].filter(
        (element): element is HTMLElement => !!element?.getClientRects().length,
      );
      const first = controls[0], last = controls.at(-1);
      if (!first || !last) return;
      const active = document.activeElement;
      if (!controls.some((element) => element === active) || active === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    const closeForWidth = () => setOpened(false);
    window.addEventListener("keydown", onKey);
    breakpoint.addEventListener("change", closeForWidth);
    return () => {
      window.removeEventListener("keydown", onKey);
      breakpoint.removeEventListener("change", closeForWidth);
    };
  }, [opened]);
  useEffect(() => { if (opened) menu.current?.querySelector("a")?.focus(); }, [opened]);
  function updateYear(filters: { year: string; semester: string; source: string }) {
    void navigate({ to: pathname.startsWith("/history/") ? "/history/$legacyPath" : "/$legacyPath",
      params: { legacyPath: "admin.html" }, replace: true, resetScroll: false, search: (previous) => {
      const next: LegacySearch = { ...previous };
      for (const [name, value] of Object.entries(filters)) {
        if (value) next[name] = value;
        else delete next[name];
      }
      return next;
    } });
  }

  return (
    <div className="admin-layout editorial-shell">
      <Button ref={toggle} type="button" variant="outline" className="admin-menu-toggle" aria-controls="admin-nav"
        aria-expanded={opened} onClick={() => setOpened((current) => !current)}>
        {opened ? "× 关闭菜单" : "☰ 管理菜单"}
      </Button>
      {opened && <button type="button" tabIndex={-1} className="admin-backdrop" aria-label="关闭管理菜单" onClick={() => {
        setOpened(false); toggle.current?.focus();
      }} />}
      <aside className="admin-sidebar" data-open={opened}>
        <header>
          <a className="text-link" href="/">15班史记</a>
          <p>{identity.username} · {titles.get(identity.role)}</p>
          <Button type="button" variant="outline" disabled={loggingOut} onClick={() => {
            if (!canSignOutWithUnsavedWork()) return;
            setLoggingOut(true); void signOut();
          }}>退出管理</Button>
        </header>
        <nav id="admin-nav" ref={menu} aria-label="管理栏目">
          {permitted.filter(({ links }) => links.length > 0).map(({ label, links }) => (
            <section key={label}>
              <h2>{label}</h2>
              {links.map(([id, text, icon]) => (
                <a key={id} href={nav(id)} aria-current={active === id ? "page" : undefined}>
                  <span aria-hidden="true">{icon} </span>{text}
                  {id === "review" && pending > 0 && <span className="admin-badge">{pending}</span>}
                </a>
              ))}
            </section>
          ))}
        </nav>
      </aside>
      <div className="admin-main" aria-label="管理工作区" inert={opened}>
        <Suspense fallback={<LoadingState label="正在加载管理栏目" />}>
        {active === "dashboard" ? <Dashboard link={nav} />
          : active === "characters" ? <CharactersWorkspace />
          : active === "users" ? <SystemWorkspace mode="users" />
          : active === "roster" || active === "access" ? <RosterWorkspace key={active} mode={active} />
          : active === "system" ? (
            <>
              <div className="editorial-tabs" aria-label="系统设置分区">
                <Button type="button" variant="outline" aria-pressed={system === "config" && search.tab !== "logs"}
                  onClick={() => { window.location.assign(nav("system")); }}>系统设置</Button>
                <Button type="button" variant="outline" aria-pressed={system === "logs" || search.tab === "logs"}
                  onClick={() => setSystem("logs")}>操作日志</Button>
              </div>
              <SystemWorkspace mode={system === "logs" || search.tab === "logs" ? "logs" : "config"} />
            </>
          ) : active === "records" ? <AllRecords key={search.tab === "published" ? "published" : active} mode="all"
              initialStatus={search.tab === "published" ? "approved" : undefined} />
            : <LifecyclePanel key={active} tab={active} search={search} updateYear={updateYear} />}
        </Suspense>
      </div>
    </div>
  );
}

export function AdminPage() {
  const { snapshot } = useSession();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  useEffect(() => { document.title = "15班史记管理系统"; }, []);
  if (!isLegacyPagePath(pathname, "admin.html") || !appBrowserCredentials.isAdminScope()) return null;
  if (snapshot.status === "restoring") return <LoadingState label="正在验证管理账户" />;
  if (!snapshot.identity || !isStaffRole(snapshot.identity.role)) return <AdminLogin />;
  return <EditorProvider key={snapshot.epoch}><AdminWorkspace /></EditorProvider>;
}
