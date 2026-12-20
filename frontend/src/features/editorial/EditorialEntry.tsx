import { useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { lazy, Suspense, useEffect } from "react";
import { ArrowLeft } from "lucide-react";
import { editorialEntryMode, type LegacySearch } from "@/app/legacy-routing";
import { EmptyState, LoadingState } from "@/components/ui/states";
import { appBrowserCredentials } from "@/session/browser-credentials";
import { permissionLabel } from "@/session/staff-roles";
import { useSession } from "@/session/session-context";
import { EditorProvider, roleAtLeast, useEditor } from "./lifecycle";
import "./editorial.css";
import { editorialNavigation } from "./navigation";

const Materials = lazy(() =>
  import("./Materials").then((module) => ({ default: module.Materials })),
);
const SubmitPage = lazy(() =>
  import("./Materials").then((module) => ({ default: module.SubmitPage })),
);
const RecordWorkspace = lazy(() =>
  import("./RecordWorkspace").then((module) => ({
    default: module.RecordWorkspace,
  })),
);
const BiographyWorkspace = lazy(() =>
  import("./SectionWorkspace").then((module) => ({
    default: module.BiographyWorkspace,
  })),
);
const EditorialSection = lazy(() =>
  import("./SectionWorkspace").then((module) => ({
    default: module.EditorialSection,
  })),
);
const TimelineWorkspace = lazy(() =>
  import("./HistoryWorkspace").then((module) => ({
    default: module.TimelineWorkspace,
  })),
);
export type LifecycleTab =
  | "materials"
  | "drafts"
  | "review"
  | "published"
  | "committee"
  | "biography"
  | "timeline"
  | "topics"
  | "commemorations";
const tabs = editorialNavigation as ((typeof editorialNavigation)[number] & {
  id: LifecycleTab;
})[];
const managementTabs = new Set(["roster", "access"]);

function loginUrl(prefix: string) {
  const returnPath =
    window.location.pathname + window.location.search + window.location.hash;
  return `${prefix}login.html?redirect=${encodeURIComponent(returnPath)}`;
}

export function SubmitRoute() {
  const { snapshot } = useSession();
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  const prefix = pathname.startsWith("/history/") ? "/history/" : "/";
  useEffect(() => {
    document.title = "我要投稿 · 15班史记";
  }, []);
  return (
    <div className="editorial-shell editorial-submission">
      {snapshot.status === "restoring" ? (
        <LoadingState label="正在检查登录状态…" />
      ) : snapshot.identity ? (
        <EditorProvider key={snapshot.epoch}>
          <Suspense fallback={<LoadingState label="正在加载投稿表单" />}>
            <SubmitPage />
          </Suspense>
        </EditorProvider>
      ) : (
        <article className="editorial-panel">
          <h1>我要投稿</h1>
          <p>
            投稿需要登录。
            <a className="text-link" href={loginUrl(prefix)}>
              登录账户
            </a>
          </p>
        </article>
      )}
    </div>
  );
}

export function LifecyclePanel({
  tab,
  own = false,
  search,
  updateYear,
}: {
  tab: LifecycleTab;
  own?: boolean;
  search: LegacySearch;
  updateYear: (filter: {
    year: string;
    semester: string;
    source: string;
  }) => void;
}) {
  const { identity, markDirty, clearDirty, confirmDiscard } = useEditor();
  const guard = {
    dirty: markDirty,
    saved: clearDirty,
    discard: confirmDiscard,
  };
  if (own)
    return identity.rosterVerified && identity.accessLevel >= 1 ? (
      <BiographyWorkspace own {...guard} />
    ) : (
      <EmptyState title="仅完成班级身份认证的用户可编辑本人列传。" />
    );
  const entry = tabs.find(({ id }) => id === tab);
  if (!entry || !roleAtLeast(identity.role, entry.role))
    return <EmptyState title="没有权限打开此工作区。" />;
  switch (tab) {
    case "materials":
      return <Materials initialCreate={search.action === "create"} />;
    case "drafts":
    case "review":
    case "published":
      return (
        <RecordWorkspace
          mode={tab}
          initialCreate={search.action === "create"}
        />
      );
    case "biography":
      return <BiographyWorkspace own={false} {...guard} />;
    case "timeline":
      return (
        <TimelineWorkspace search={search} update={updateYear} {...guard} />
      );
    case "committee":
    case "topics":
    case "commemorations":
      return <EditorialSection mode={tab} {...guard} />;
  }
}

function Workbench({
  own,
  search,
  prefix,
}: {
  own: boolean;
  search: LegacySearch;
  prefix: string;
}) {
  const { identity } = useEditor();
  const navigate = useNavigate();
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
      to: prefix === "/history/" ? "/history/$legacyPath" : "/$legacyPath",
      params: { legacyPath: "editorial.html" },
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
    const query = new URLSearchParams(window.location.search);
    query.set("tab", current);
    query.delete("year");
    query.delete("semester");
    query.delete("source");
    return `${prefix}editorial.html?${query}`;
  }
  return (
    <div className="editorial-shell">
      <header className="editorial-header">
        <a className="text-link" href={own ? "/account" : "/admin"}>
          <ArrowLeft size={18} strokeWidth={1.75} aria-hidden="true" />{" "}
          {own ? "返回账户" : "返回管理工作台"}
        </a>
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
            <a
              key={value}
              href={tabLink(value)}
              aria-current={value === tab ? "page" : undefined}
            >
              <Icon size={20} strokeWidth={1.75} aria-hidden="true" /> {title}
            </a>
          ))}
        </nav>
      )}
      {!own &&
      typeof search.tab === "string" &&
      managementTabs.has(search.tab) ? (
        <section className="editorial-panel">
          <h2>管理工作台入口</h2>
          <p>名册与访问等级属于管理工作台，不在编纂内容入口处理。</p>
          <a className="text-link" href={`/admin?tab=${search.tab}`}>
            前往管理工作台
          </a>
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
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  const search = useSearch({ strict: false }) as LegacySearch;
  const prefix = pathname.startsWith("/history/") ? "/history/" : "/";
  const mode = useRouterState({
    select: (state) =>
      editorialEntryMode(state.location.pathname, state.location.searchStr),
  });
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
        <h1>{own ? "本人列传" : "编纂工作台"}</h1>
        <p>
          {own
            ? "需要登录站点账户。"
            : "请通过管理工作台登录。该入口不会采用站点账户的凭据。"}
        </p>
        <a className="text-link" href={own ? loginUrl(prefix) : "/admin"}>
          {own ? "登录账户" : "管理工作台"}
        </a>
      </section>
    );
  return (
    <EditorProvider key={snapshot.epoch}>
      <Workbench own={own} search={search} prefix={prefix} />
    </EditorProvider>
  );
}
