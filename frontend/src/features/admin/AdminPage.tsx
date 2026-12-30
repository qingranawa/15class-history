import { Link, useLocation, useNavigationType } from "react-router";
import { useRouteNavigate, useRouteSearch } from "@/app/navigation";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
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

const CommentModerationWorkspace = lazy(() =>
  import("./CommentModerationWorkspace").then(
    ({ CommentModerationWorkspace }) => ({
      default: CommentModerationWorkspace,
    }),
  ),
);

const RecruitmentWorkspace = lazy(() =>
  import("./RecruitmentWorkspace").then(({ RecruitmentWorkspace }) => ({
    default: RecruitmentWorkspace,
  })),
);

const RightsAdminPage = lazy(() =>
  import("./RightsAdminPage").then(({ RightsAdminPage }) => ({
    default: RightsAdminPage,
  })),
);

const RightsPolicyConfig = lazy(() =>
  import("./RightsPolicyConfig").then(({ RightsPolicyConfig }) => ({
    default: RightsPolicyConfig,
  })),
);

const PublicationWorkspace = lazy(() =>
  import("@/features/publications/PublicationWorkspace").then(
    ({ PublicationWorkspace }) => ({ default: PublicationWorkspace }),
  ),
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
    publication_review: z.unknown().nullish(),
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
  const [policyOpen, setPolicyOpen] = useState(false);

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
          : search.tab === "rights"
            ? "tickets"
            : search.tab;
  const active =
    permitted.flatMap((group) => group.links).find(({ id }) => id === requested)
      ?.id ??
    (search.tab === "published" && roleAtLeast(identity.role, "Reviewer")
      ? "published"
      : "dashboard");
  const showPolicy = active === "tickets" && directors && policyOpen;
  useEffect(() => {
    if (active !== "tickets" || !directors) {
      setPolicyOpen(false);
    }
  }, [active, directors]);
  const location = useLocation();
  const navigationType = useNavigationType();
  const main = useRef<HTMLElement>(null);
  const positions = useRef(new Map<string, number>());
  const view =
    active === "system" && search.tab === "logs"
      ? "logs"
      : active === "records" && search.tab === "published"
        ? "published"
        : active;
  const previousView = useRef(view);
  const previousLocation = useRef(location.key);
  function rememberScroll() {
    if (!main.current) return;
    const saved = positions.current;
    saved.set(previousLocation.current, main.current.scrollTop);
    if (saved.size > 64) {
      const oldest = saved.keys().next().value;
      if (oldest !== undefined) saved.delete(oldest);
    }
  }
  useLayoutEffect(() => {
    const node = main.current;
    if (!node) return;
    const changed = previousView.current !== view;
    previousView.current = view;
    previousLocation.current = location.key;
    if (!changed) return; // Filters within a workbench retain its position.
    const top =
      navigationType === "POP" ? (positions.current.get(location.key) ?? 0) : 0;
    node.scrollTop = top;
    if (node.scrollTop === top) return;
    // A returning lazy workspace may still show a shorter loading skeleton.
    // Restore after its content mounts, but never override the user's input.
    let observer: MutationObserver | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    const cancel = () => {
      observer?.disconnect();
      if (timer !== undefined) clearTimeout(timer);
      cancelAnimationFrame(frame);
      node.removeEventListener("wheel", cancel);
      node.removeEventListener("touchstart", cancel);
      node.removeEventListener("keydown", cancel);
      node.removeEventListener("pointerdown", cancel);
    };
    observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        node.scrollTop = top;
        if (node.scrollTop === top) cancel();
      });
    });
    observer.observe(node, { childList: true, subtree: true });
    timer = setTimeout(cancel, 3000);
    node.addEventListener("wheel", cancel, { passive: true });
    node.addEventListener("touchstart", cancel, { passive: true });
    node.addEventListener("keydown", cancel);
    node.addEventListener("pointerdown", cancel, { passive: true });
    return cancel;
  }, [view, location.key, navigationType]);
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
  const hasPendingPublication = !!queryData(review)?.some(
    (row) =>
      row.status === "pending_review" &&
      row.publication_review &&
      row.access_level <= recordManagementLevel(identity),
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
                  onClick={() => {
                    rememberScroll();
                    setOpened(false);
                  }}
                  aria-current={active === id ? "page" : undefined}
                >
                  <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
                  {id === "review" && hasPendingPublication
                    ? "审核与收录"
                    : text}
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
      <a
        className="admin-skip-link"
        href="#admin-main-content"
        tabIndex={0}
        onClick={(event) => {
          event.preventDefault();
          main.current?.focus({ preventScroll: true });
        }}
      >
        跳转到管理工作区
      </a>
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

      {showPolicy && (
        <Suspense fallback={<LoadingState label="正在加载制度配置" />}>
          <RightsPolicyConfig close={() => setPolicyOpen(false)} />
        </Suspense>
      )}

      <main
        id="admin-main-content"
        tabIndex={-1}
        ref={main}
        onScroll={rememberScroll}
        className="admin-main"
        aria-label="管理工作区"
      >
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
          ) : active === "comments" ? (
            <CommentModerationWorkspace />
          ) : active === "recruitment" ? (
            <RecruitmentWorkspace />
          ) : active === "tickets" || active === "reports" ? (
            <RightsAdminPage
              key={active}
              mode={active}
              openPolicy={
                directors && active === "tickets"
                  ? () => setPolicyOpen(true)
                  : undefined
              }
              initialStatus={
                typeof search.status === "string" ? search.status : ""
              }
            />
          ) : active === "announcements" || active === "documents" ? (
            <PublicationWorkspace
              key={active}
              kind={active === "announcements" ? "announcement" : "document"}
            />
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
