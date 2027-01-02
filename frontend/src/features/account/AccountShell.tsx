import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useLocation, useNavigationType } from "react-router";
import { useQuery } from "@tanstack/react-query";
import {
  BadgeCheck,
  Bell,
  BookUser,
  ChevronRight,
  ClipboardList,
  FileText,
  KeyRound,
  LayoutDashboard,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/states";
import { isStaffRole, roleLabel } from "@/session/staff-roles";
import type { SessionIdentity } from "@/session/session-manager";
import { useSession } from "@/session/session-context";
import { publicOAuthCanonicalManagement } from "./return-url";
import { useMySubmissions } from "./account-data";

export const groups: {
  title: string;
  items: { tab: string; label: string; icon: LucideIcon }[];
}[] = [
  {
    title: "账户与安全",
    items: [
      { tab: "identity", label: "班级身份", icon: BadgeCheck },
      { tab: "security", label: "账户安全", icon: ShieldCheck },
      { tab: "apps", label: "应用授权", icon: KeyRound },
    ],
  },
  {
    title: "编纂事务",
    items: [
      { tab: "submissions", label: "我的投稿", icon: FileText },
      { tab: "applications", label: "岗位申请", icon: ClipboardList },
      { tab: "tickets", label: "我的工单", icon: BookUser },
      { tab: "notifications", label: "消息通知", icon: Bell },
    ],
  },
];
export const accountTabs = [
  "overview",
  ...groups.flatMap((group) => group.items.map((item) => item.tab)),
];
export function accountLabel(tab: string) {
  return tab === "overview"
    ? "账户概览"
    : (groups.flatMap((group) => group.items).find((item) => item.tab === tab)
        ?.label ?? "账户概览");
}

export function accountHref(tab: string, search = "") {
  const params = new URLSearchParams(search);
  params.set("tab", tab);
  params.delete("mcp_link");
  params.delete("ticket");
  params.delete("credential");
  params.delete("grant");
  params.delete("security");
  return "/account?" + params;
}

export function SettingsGroup({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="settings-group">
      <h2>{title}</h2>
      <ul className="settings-group-list">{children}</ul>
    </section>
  );
}
export function SettingsRow({
  to,
  label,
  icon: Icon,
  value,
  active,
}: {
  to: string;
  label: string;
  icon: LucideIcon;
  value?: string | undefined;
  active?: boolean;
}) {
  const summaryId = useId();
  return (
    <li className="settings-row">
      <Link
        to={to}
        aria-current={active ? "page" : undefined}
        aria-label={label}
        aria-describedby={value ? summaryId : undefined}
      >
        <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
        <span className="settings-row-label">{label}</span>
        {value && (
          <span className="settings-summary" id={summaryId}>
            {value}
          </span>
        )}
        <ChevronRight
          className="account-nav-arrow"
          size={16}
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}
export function AccountProfile({
  identity,
  to,
  active = false,
}: {
  identity: Readonly<SessionIdentity>;
  to?: string;
  active?: boolean;
}) {
  const content = (
    <>
      <span aria-hidden="true" className="account-avatar">
        {Array.from(identity.username)[0]?.toUpperCase() ?? "?"}
      </span>
      <span className="account-profile-text">
        {to ? (
          <strong>{identity.username}</strong>
        ) : (
          <h2>{identity.username}</h2>
        )}
        <span>{roleLabel(identity.role)}</span>
        <span className="account-profile-status">
          班级身份{identity.rosterVerified ? "已认证" : "未认证"}
        </span>
      </span>
      {to && <ChevronRight size={18} aria-hidden="true" />}
    </>
  );
  return to ? (
    <Link
      className="account-profile account-profile-link"
      aria-label="账户概览"
      to={to}
      aria-current={active ? "page" : undefined}
    >
      {content}
    </Link>
  ) : (
    <div className="account-profile">{content}</div>
  );
}

// Summaries are based only on verified returned data. Do not estimate totals from partial pages.
const credentials = z.array(
  z.object({ revoked_at: z.number().nullable(), expires_at: z.number() }),
);
const publicGrants = z.object({
  enabled: z.boolean(),
  grants: z.array(
    z.object({
      revoked: z.boolean(),
      expires_at: z.number(),
      client_available: z.boolean(),
    }),
  ),
});
const statuses = z.object({
  total: z.number(),
  items: z.array(
    z.object({
      status: z.string(),
      display_status: z.string().optional(),
      workflow_status: z.string().optional(),
    }),
  ),
});
const notices = z.object({
  total: z.number(),
  items: z.array(z.object({ read_at: z.string().nullable() })),
});
function useAccountSummaries(enabled: boolean) {
  const { snapshot, request } = useSession();
  const own = useMySubmissions(enabled);
  const query = useQuery({
    queryKey: [
      "account",
      "directory-summary",
      snapshot.identity?.id,
      snapshot.epoch,
    ],
    enabled: !!request && enabled && snapshot.status === "authenticated",
    retry: false,
    staleTime: 0,
    gcTime: 0,
    networkMode: "always",
    queryFn: async ({ signal }) => {
      const opts = { signal };
      const [mcp, oauth, applications, tickets, messages] =
        await Promise.allSettled([
          request!("/api/plugin-credentials", credentials, opts),
          publicOAuthCanonicalManagement(window.location.hostname)
            ? Promise.reject(new Error("alternate origin"))
            : request!("/api/mcp/public/grants", publicGrants, opts),
          request!(
            "/api/recruitment/my/applications?page=1&page_size=20",
            statuses,
            opts,
          ),
          request!("/api/rights/mine?page=1&page_size=20", statuses, opts),
          request!(
            "/api/publications/notices?page=1&page_size=20",
            notices,
            opts,
          ),
        ]);
      const result: Record<string, string> = {};
      const now = Date.now() / 1000;
      if (
        mcp.status === "fulfilled" &&
        oauth.status === "fulfilled" &&
        oauth.value.enabled
      ) {
        result.apps =
          String(
            mcp.value.filter(
              (row) => row.revoked_at === null && row.expires_at > now,
            ).length +
              oauth.value.grants.filter(
                (row) =>
                  !row.revoked && row.expires_at > now && row.client_available,
              ).length,
          ) + " 项授权";
      }
      if (
        applications.status === "fulfilled" &&
        applications.value.items.length === applications.value.total
      ) {
        const active = applications.value.items.filter((row) =>
          ["pending", "reviewing", "contact", "supplement"].includes(
            row.workflow_status ?? row.status,
          ),
        ).length;
        if (active) result.applications = active + " 项办理中";
      }
      if (
        tickets.status === "fulfilled" &&
        tickets.value.items.length === tickets.value.total
      ) {
        const active = tickets.value.items.filter((row) =>
          [
            "pending",
            "accepted",
            "processing",
            "supplement",
            "execution",
            "feedback",
          ].includes(row.display_status ?? row.status),
        ).length;
        if (active) result.tickets = active + " 件办理中";
      }
      if (
        messages.status === "fulfilled" &&
        messages.value.items.length === messages.value.total
      ) {
        const unread = messages.value.items.filter(
          (row) => !row.read_at,
        ).length;
        if (unread) result.notifications = unread + " 条未读";
      }
      return result;
    },
  });
  const pending = own.isSuccess
    ? own.data.filter((row) => !row.decision || row.decision === "pending")
        .length
    : 0;
  return {
    ...(query.isSuccess ? query.data : {}),
    ...(pending ? { submissions: pending + " 篇待处理" } : {}),
    identity: snapshot.identity?.rosterVerified ? "已认证" : "未认证",
  } as Record<string, string>;
}

export function AccountShell({
  identity,
  selectedTab,
  directory,
  children,
  workRef,
  onSignOut,
}: {
  identity: Readonly<SessionIdentity>;
  selectedTab: string;
  directory: boolean;
  children: ReactNode;
  workRef: React.RefObject<HTMLDivElement | null>;
  onSignOut: () => void;
}) {
  const { search, key } = useLocation();
  const navType = useNavigationType();
  const summaries = useAccountSummaries(directory);
  const [returning, setReturning] = useState(false);
  const directoryScroll = useRef(0);
  const previous = useRef(directory);
  useEffect(() => {
    if (!directory) return;
    const record = () => {
      directoryScroll.current = window.scrollY;
    };
    window.addEventListener("scroll", record, { passive: true });
    return () => window.removeEventListener("scroll", record);
  }, [directory]);
  useLayoutEffect(() => {
    if (directory && !previous.current) {
      setReturning(true);
      if (navType !== "POP" && window.matchMedia("(max-width: 640px)").matches)
        requestAnimationFrame(() =>
          window.scrollTo(0, directoryScroll.current),
        );
    } else if (!directory) setReturning(false);
    previous.current = directory;
  }, [directory, navType, key]);
  return (
    <div className="account-center-layout" data-returning={returning}>
      <nav className="account-center-nav" aria-label="个人事务分类">
        <AccountProfile
          identity={identity}
          to={accountHref("overview", search)}
          active={selectedTab === "overview"}
        />
        {groups.map((group) => (
          <SettingsGroup key={group.title} title={group.title}>
            {group.items.map((item) => (
              <SettingsRow
                key={item.tab}
                {...item}
                to={accountHref(item.tab, search)}
                value={summaries[item.tab]}
                active={selectedTab === item.tab}
              />
            ))}
          </SettingsGroup>
        ))}
        {isStaffRole(identity.role) && (
          <SettingsGroup title="委员会事务">
            <SettingsRow to="/admin" label="管理后台" icon={LayoutDashboard} />
          </SettingsGroup>
        )}
        <div className="account-danger-group">
          <Button type="button" variant="ghost" onClick={onSignOut}>
            退出登录
          </Button>
        </div>
      </nav>
      <div
        className="account-center-work"
        ref={workRef}
        tabIndex={-1}
        key={selectedTab}
      >
        {children}
      </div>
    </div>
  );
}

export function SettingsSkeleton() {
  return (
    <section
      className="account-page account-center account-skeleton"
      role="status"
      aria-label="正在加载账户资料"
      aria-busy="true"
    >
      <Skeleton className="account-skeleton-title" />
      <div className="account-center-layout">
        <div className="account-skeleton-nav">
          <Skeleton className="account-skeleton-profile" />
          {groups.map((group) => (
            <div key={group.title}>
              {group.items.map((item) => (
                <Skeleton key={item.tab} className="account-skeleton-row" />
              ))}
            </div>
          ))}
        </div>
        <div className="account-skeleton-content">
          <Skeleton className="account-skeleton-profile" />
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="account-skeleton-row" />
          ))}
        </div>
      </div>
    </section>
  );
}
