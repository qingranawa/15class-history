import { Breadcrumb } from "@/components/shared/Breadcrumb";
import { Link, useLocation } from "react-router";
import { useRouteNavigate, useRouteSearch } from "@/app/navigation";
import { lazy, Suspense, useCallback, useEffect, useRef } from "react";
import { editorialEntryMode, type LegacySearch } from "@/app/legacy-routing";
import { EmptyState, LoadingState } from "@/components/ui/states";
import { appBrowserCredentials } from "@/session/browser-credentials";
import { permissionLabel } from "@/session/staff-roles";
import { useSession } from "@/session/session-context";
import { EditorProvider, roleAtLeast, useEditor } from "./lifecycle";
import { LifecyclePanel, type LifecycleTab } from "./EditorialEntry";
import { editorialNavigation } from "./navigation";
import "./editorial.css";

const tabs = editorialNavigation as ((typeof editorialNavigation)[number] & {
  id: LifecycleTab;
})[];
const managementTabs = new Set(["roster", "access"]);
const SubmitPage = lazy(() =>
  import("./Materials").then((module) => ({ default: module.SubmitPage })),
);

function loginUrl(location: {
  pathname: string;
  search: string;
  hash: string;
}) {
  const returnPath = location.pathname + location.search + location.hash;
  return `/login?redirect=${encodeURIComponent(returnPath)}`;
}

export function SubmitRoute() {
  const { snapshot } = useSession();
  const location = useLocation();
  const form = useRef<HTMLFormElement>(null);
  // A quick history return can keep the currently rendered form mounted
  // while a lazy destination is loading. Discard fields when confirmed.
  const discardDraft = useCallback(() => form.current?.reset(), []);
  useEffect(() => {
    document.title = "提交草稿 · 15班史记";
  }, []);
  return (
    <div className="editorial-shell editorial-submission">
      <Breadcrumb current="提交草稿" />
      {snapshot.status === "restoring" ? (
        <LoadingState label="正在检查登录状态…" />
      ) : snapshot.identity ? (
        <EditorProvider key={snapshot.epoch} onNavigationDiscard={discardDraft}>
          <Suspense fallback={<LoadingState label="正在加载投稿表单" />}>
            <SubmitPage formRef={form} />
          </Suspense>
        </EditorProvider>
      ) : (
        <article className="submission-page">
          <header className="submission-header">
            <p className="submission-eyebrow" lang="en">
              MANUSCRIPT SUBMISSION
            </p>
            <h1>
              提交草稿<span>。</span>
            </h1>
            <p className="submission-intro">
              记录你所见、所闻、所经历的班级往事。
            </p>
          </header>
          <p>
            投稿需要登录。
            <Link className="text-link" to={loginUrl(location)}>
              登录账户
            </Link>
          </p>
        </article>
      )}
    </div>
  );
}

function Workbench({ own, search }: { own: boolean; search: LegacySearch }) {
  const { identity } = useEditor();
  const location = useLocation();
  const navigate = useRouteNavigate();
  const available = tabs.filter((entry) =>
    roleAtLeast(identity.role, entry.role),
  );
  const selected = available.find(
    ({ id }) => id === (search.tab === "relations" ? "drafts" : search.tab),
  );
  const defaultTab =
    available.find(({ id }) => id === "committee") ?? available[0];
  const tab = own ? "biography" : (selected?.id ?? defaultTab?.id);

  function updateYear(filters: {
    year: string;
    semester: string;
    source: string;
  }) {
    void navigate({
      to: "/editorial",
      resetScroll: false,
      replace: true,
      search: (previous) => {
        const next: LegacySearch = { ...previous };
        for (const [key, value] of Object.entries(filters)) {
          if (value) next[key] = value;
          else delete next[key];
        }
        return next;
      },
    });
  }
  function tabLink(current: LifecycleTab) {
    const query = new URLSearchParams(location.search);
    query.set("tab", current);
    query.delete("year");
    query.delete("semester");
    query.delete("source");
    return `/editorial?${query}`;
  }
  return (
    <div className="editorial-shell">
      <header className="editorial-header">
        <Breadcrumb
          parents={[
            {
              label: own ? "个人事务中心" : "管理工作台",
              to: own ? "/account" : "/admin",
            },
          ]}
          current={own ? "本人列传" : "编纂工作台"}
        />
        <h1>{own ? "本人列传" : "编纂工作台"}</h1>
        <p>
          {identity.username} · {own ? "班级身份" : identity.role} ·{" "}
          {own
            ? `班级访问等级 Lv.${identity.accessLevel}`
            : permissionLabel(identity.role, identity.accessLevel)}
        </p>
      </header>
      {!own && (
        <nav className="editorial-tabs" aria-label="编纂栏目">
          {available.map(({ id: value, label: title, icon: Icon }) => (
            <Link
              key={value}
              to={tabLink(value)}
              aria-current={value === tab ? "page" : undefined}
            >
              <Icon size={20} strokeWidth={1.75} aria-hidden="true" /> {title}
            </Link>
          ))}
        </nav>
      )}
      {!own &&
      typeof search.tab === "string" &&
      managementTabs.has(search.tab) ? (
        <section className="editorial-panel">
          <h2>管理工作台入口</h2>
          <p>名册与访问等级属于管理工作台，不在编纂内容入口处理。</p>
          <Link className="text-link" to={`/admin?tab=${search.tab}`}>
            前往管理工作台
          </Link>
        </section>
      ) : tab ? (
        <Suspense fallback={<LoadingState label="正在加载编纂栏目" />}>
          <LifecyclePanel
            key={tab}
            tab={tab}
            own={own}
            search={search}
            updateYear={updateYear}
          />
        </Suspense>
      ) : (
        <EmptyState title="没有权限打开此工作区。" />
      )}
    </div>
  );
}

export function EditorialEntry() {
  const { snapshot } = useSession();
  const location = useLocation();
  const search = useRouteSearch();
  const mode = editorialEntryMode(location.pathname, location.search);
  const embedded = mode === "embedded";
  const own = mode === "own";
  useEffect(() => {
    document.title = own ? "本人列传 · 15班史记" : "编纂工作台 · 15班史记";
  }, [own]);
  if (
    embedded
      ? !appBrowserCredentials.isAdminScope()
      : !own || !appBrowserCredentials.isSiteScope()
  )
    return null;
  if (snapshot.status === "restoring")
    return <LoadingState label="正在验证编纂身份" />;
  if (!snapshot.identity)
    return (
      <section className="editorial-shell editorial-panel">
        <Breadcrumb
          parents={[
            {
              label: own ? "个人事务中心" : "管理工作台",
              to: own ? "/account" : "/admin",
            },
          ]}
          current={own ? "本人列传" : "编纂工作台"}
        />
        <h1>{own ? "本人列传" : "编纂工作台"}</h1>
        <p>
          {own
            ? "需要登录站点账户。"
            : "请通过管理工作台登录。该入口不会采用站点账户的凭据。"}
        </p>
        <Link className="text-link" to={own ? loginUrl(location) : "/admin"}>
          {own ? "登录账户" : "管理工作台"}
        </Link>
      </section>
    );
  return (
    <EditorProvider key={snapshot.epoch}>
      <Workbench own={own} search={search} />
    </EditorProvider>
  );
}
