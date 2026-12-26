import { Link } from "react-router";
import { useRouteNavigate, useRouteSearch } from "@/app/navigation";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { z } from "zod";

import { canSignOutWithUnsavedWork } from "@/app/before-session-exit";
import { type LegacySearch } from "@/app/legacy-routing";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/states";
import {
  DashboardPageSkeleton,
  TablePageSkeleton,
} from "@/components/ui/page-skeletons";

import type { LifecycleTab } from "@/features/editorial/EditorialEntry";
import {
  EditorProvider,
  queryData,
  roleAtLeast,
  useEditor,
  useEditorQuery,
} from "@/features/editorial/lifecycle";

import { isStaffRole } from "@/session/staff-roles";
import {
  recordManagementLevel,
  isHighestCommitteeRole,
} from "@/session/committee-roles";
import { useSession } from "@/session/session-context";
import { Dialog } from "@/components/ui/dialog";
import "@/features/editorial/editorial.css";
import "./admin.css";
// Dashboard loading skeleton uses the same layout tokens before its module loads.
import "./dashboard.css";

import { Menu } from "lucide-react";
import { adminNavigation } from "@/features/editorial/navigation";

const Dashboard = lazy(() =>
  import("./Dashboard").then(({ Dashboard }) => ({ default: Dashboard })),
);
const AdminLogin = lazy(() =>
  import("@/features/account/LoginPage").then(({ LoginPage }) => ({
    default: LoginPage,
  })),
);
const LifecyclePanel = lazy(() =>
  import("@/features/editorial/EditorialEntry").then((module) => ({
    default: module.LifecyclePanel,
  })),
);
const AllRecords = lazy(() =>
  import("@/features/editorial/RecordWorkspace").then((module) => ({
    default: module.RecordWorkspace,
  })),
);
const CharactersWorkspace = lazy(() =>
  import("./CharactersWorkspace").then((module) => ({
    default: module.CharactersWorkspace,
  })),
);
const RosterWorkspace = lazy(() =>
  import("./RosterWorkspace").then((module) => ({
    default: module.RosterWorkspace,
  })),
);
const SystemWorkspace = lazy(() =>
  import("./SystemWorkspace").then((module) => ({
    default: module.SystemWorkspace,
  })),
);

const titles = new Map([
  ["MaterialCollector", "执书委员"],
  ["DraftWriter", "执笔委员"],
  ["Reviewer", "审定委员"],
  ["SupervisorGeneral", "总监制委员"],
  ["DeputySupervisor", "总副监制委员"],
  ["Chairperson", "主任委员"],
  ["ExecutiveDeputyChair", "常务副主任委员"],
]);
const counts = z.array(
  z.object({
    status: z.string(),
    access_level: z.number().int().min(0).max(6),
  }),
);

function AdminWorkspace() {
  const { identity } = useEditor();
  const { signOut } = useSession();
  const search = useRouteSearch();

  const navigate = useRouteNavigate();
  const toggle = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState(false);

  const [loggingOut, setLoggingOut] = useState(false);
  const directors = isHighestCommitteeRole(identity.role);
  const permitted = adminNavigation.map(({ label, items }) => ({
    label,
    links: items.filter(({ role }) =>
      role === "directors" ? directors : roleAtLeast(identity.role, role),
    ),
  }));
  const requested =
    search.tab === "published"
      ? "records"
      : search.tab === "relations"
        ? "drafts"
        : search.tab === "logs" || search.tab === "config"
          ? "system"
          : search.tab;
  const active =
    permitted.flatMap((group) => group.links).find(({ id }) => id === requested)
      ?.id ??
    (search.tab === "published" && roleAtLeast(identity.role, "Reviewer")
      ? "published"
      : "dashboard");
  const requestedEditId =
    typeof search.editRecord === "number" ||
    typeof search.editRecord === "string"
      ? Number(search.editRecord)
      : NaN;
  const initialRecordId =
    Number.isSafeInteger(requestedEditId) && requestedEditId > 0
      ? requestedEditId
      : undefined;
  const review = useEditorQuery(
    ["review-count"],
    "/api/records?status=pending_review",
    counts,
    roleAtLeast(identity.role, "Reviewer"),
  );
  const pending =
    queryData(review)?.filter(
      (row) =>
        row.status === "pending_review" &&
        row.access_level <= recordManagementLevel(identity),
    ).length ?? 0;
  useEffect(() => {
    const breakpoint = window.matchMedia("(max-width: 768px)");
    const closeForWidth = () => setOpened(false);
    breakpoint.addEventListener("change", closeForWidth);
    return () => breakpoint.removeEventListener("change", closeForWidth);
  }, []);
  function updateYear(filters: {
    year: string;
    semester: string;
    source: string;
  }) {
    void navigate({
      to: "/admin",
      replace: true,
      resetScroll: false,
      search: (previous) => {
        const next: LegacySearch = { ...previous };
        for (const [name, value] of Object.entries(filters)) {
          if (value) next[name] = value;
          else delete next[name];
        }
        return next;
      },
    });
  }

  const sidebarContent = (
    <>
      <header>
        <Link className="text-link" to="/">
          15班史记
        </Link>
        <p>
          {identity.username} · {titles.get(identity.role) ?? "编纂委员"}
        </p>
        <Button
          type="button"
          variant="outline"
          disabled={loggingOut}
          onClick={() => {
            if (!canSignOutWithUnsavedWork()) return;
            setLoggingOut(true);
            void signOut();
          }}
        >
          退出管理
        </Button>
      </header>
      <nav aria-label="管理栏目">
        {permitted
          .filter(({ links }) => links.length > 0)
          .map(({ label, links }) => (
            <section key={label}>
              <h2>{label}</h2>
              {links.map(({ id, label: text, icon: Icon }) => (
                <Link
                  key={id}
                  to={`/admin?tab=${id}`}
                  onClick={() => setOpened(false)}
                  aria-current={active === id ? "page" : undefined}
                >
                  <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
                  {text}
                  {id === "review" && pending > 0 && (
                    <span className="admin-badge">{pending}</span>
                  )}
                </Link>
              ))}
            </section>
          ))}
      </nav>
    </>
  );
  return (
    <div className="admin-layout">
      <Button
        ref={toggle}
        type="button"
        variant="outline"
        className="admin-menu-toggle"
        aria-haspopup="dialog"
        aria-expanded={opened}
        onClick={() => setOpened(true)}
      >
        <Menu size={20} aria-hidden="true" />
        管理菜单
      </Button>
      <aside className="admin-sidebar">{sidebarContent}</aside>
      <Dialog
        open={opened}
        title="管理菜单"
        presentation="drawer"
        onOpenChange={setOpened}
      >
        {opened && (
          <div className="admin-sidebar admin-sidebar--drawer">
            {sidebarContent}
          </div>
        )}
      </Dialog>

      <main className="admin-main" aria-label="管理工作区">
        <Suspense
          fallback={
            active === "dashboard" ? (
              <DashboardPageSkeleton />
            ) : (
              <TablePageSkeleton rows={4} />
            )
          }
        >
          {active === "dashboard" ? (
            <Dashboard />
          ) : active === "characters" ? (
            <CharactersWorkspace initialCreate={search.action === "create"} />
          ) : active === "users" ? (
            <SystemWorkspace mode="users" />
          ) : active === "roster" || active === "access" ? (
            <RosterWorkspace key={active} mode={active} />
          ) : active === "system" ? (
            <>
              <div className="editorial-tabs" aria-label="系统设置分区">
                <Button
                  type="button"
                  variant="outline"
                  aria-pressed={search.tab !== "logs"}
                  onClick={() => {
                    void navigate({ to: "/admin", search: { tab: "system" } });
                  }}
                >
                  系统设置
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  aria-pressed={search.tab === "logs"}
                  onClick={() => {
                    void navigate({ to: "/admin", search: { tab: "logs" } });
                  }}
                >
                  操作日志
                </Button>
              </div>
              <SystemWorkspace
                mode={search.tab === "logs" ? "logs" : "config"}
              />
            </>
          ) : active === "records" ? (
            <AllRecords
              key={search.tab === "published" ? "published" : active}
              mode="all"
              initialRecordId={initialRecordId}
              initialStatus={
                search.tab === "published" ? "approved" : undefined
              }
            />
          ) : (
            <LifecyclePanel
              key={active}
              tab={active as LifecycleTab}
              search={search}
              updateYear={updateYear}
            />
          )}
        </Suspense>
      </main>
    </div>
  );
}

export function AdminPage() {
  const { snapshot } = useSession();
  useEffect(() => {
    document.title = "15班史记管理系统";
  }, []);

  if (snapshot.status === "restoring" && !snapshot.fault)
    return <LoadingState label="正在验证管理账户" />;
  if (!snapshot.identity || !isStaffRole(snapshot.identity.role))
    return (
      <Suspense fallback={<LoadingState label="正在加载管理登录" />}>
        <AdminLogin mode="admin" />
      </Suspense>
    );
  return (
    <EditorProvider key={snapshot.epoch}>
      <AdminWorkspace />
    </EditorProvider>
  );
}
