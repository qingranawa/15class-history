import { useEffect, useRef, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import {
  ChevronRight,
  Clock3,
  Fingerprint,
  KeyRound,
  Link2,
  ListChecks,
  Mail,
  Monitor,
  ShieldCheck,
  Smartphone,
  type LucideIcon,
} from "lucide-react";
import "./security-layout.css";

import {
  securityViews,
  securityViewFromSearch,
  securityViewLink,
  type SecurityView,
} from "./security-navigation";
export {
  securityViewFromSearch,
  securityViewLabel,
  securityViewLink,
  type SecurityView,
} from "./security-navigation";

const icons: Record<SecurityView, LucideIcon> = {
  password: KeyRound,
  passkeys: Fingerprint,
  totp: Smartphone,
  recovery: ListChecks,
  email: Mail,
  social: Link2,
  sessions: Monitor,
  trusted: ShieldCheck,
  activity: Clock3,
};
export type SecuritySummary = {
  /** Only server-derived status or an explicit loading/error state. */
  status?: ReactNode;
  /** Optional short explanatory copy, never fabricated device or session data. */
  secondary?: ReactNode;
  attention?: boolean;
};

const groups: ReadonlyArray<{
  id: string;
  title: string;
  views: readonly SecurityView[];
}> = [
  {
    id: "identity",
    title: "登录与身份验证",
    views: ["password", "passkeys", "totp", "recovery", "email", "social"],
  },
  {
    id: "devices",
    title: "设备与会话",
    views: ["sessions", "trusted"],
  },
  {
    id: "events",
    title: "近期安全活动",
    views: ["activity"],
  },
];

/** Non-navigation row for actual records and server-authorized actions. */
export function SecurityRow({
  title,
  detail,
  children,
  icon: Icon,
  status,
}: {
  title: ReactNode;
  detail?: ReactNode;
  children?: ReactNode;
  icon?: LucideIcon;
  status?: ReactNode;
}) {
  return (
    <li className="security-item security-detail-row">
      {Icon && (
        <span className="security-detail-row-icon" aria-hidden="true">
          <Icon size={19} strokeWidth={1.65} />
        </span>
      )}
      <div className="security-item-main">
        <strong>{title}</strong>
        {detail != null && <p className="account-secondary">{detail}</p>}
      </div>
      {(status != null || children != null) && (
        <div className="security-actions">
          {status != null && (
            <span className="security-detail-status">{status}</span>
          )}
          {children}
        </div>
      )}
    </li>
  );
}

/**
 * Presentation-only account security navigation. Data and actions remain owned
 * by SecurityWorkspace; changing URL sections does not remount its auth state.
 * Omitting unavailable sections keeps their entry points out of the directory.
 */
export function SecurityWorkspaceLayout({
  summaries,
  sections,
  introAction,
  recentVerification,
  activityPreview,
}: {
  summaries: Partial<Record<SecurityView, SecuritySummary>>;
  sections: Partial<Record<SecurityView, ReactNode>>;
  introAction?: ReactNode;
  recentVerification?: ReactNode;
  activityPreview?: ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const requested = securityViewFromSearch(params);
  const resolved =
    requested && summaries[requested] && sections[requested] != null
      ? requested
      : null;
  const previous = useRef<SecurityView | null>(resolved);
  const directory = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLDivElement>(null);

  // An unavailable or malformed deep link must not imply an active feature.
  useEffect(() => {
    if (params.has("security") && !resolved) {
      const next = new URLSearchParams(params);
      next.delete("security");
      setParams(next, { replace: true, preventScrollReset: true });
    }
  }, [params, resolved, setParams]);

  useEffect(() => {
    if (previous.current === resolved) return;
    const oldView = previous.current;
    previous.current = resolved;
    if (resolved) detail.current?.focus({ preventScroll: true });
    else if (oldView) {
      directory.current
        ?.querySelector<HTMLElement>(`[data-security-view="${oldView}"]`)
        ?.focus({ preventScroll: true });
    }
  }, [resolved]);

  if (resolved) {
    const entry = securityViews[resolved];
    const Icon = icons[resolved];
    return (
      <div
        ref={detail}
        tabIndex={-1}
        className="security-layout security-detail"
        aria-label={entry.title + "详情"}
      >
        <header className="security-detail-intro">
          <span className="security-directory-icon" aria-hidden="true">
            <Icon size={23} strokeWidth={1.65} />
          </span>
          <p>{entry.description}</p>
        </header>
        {resolved === "passkeys" && recentVerification}
        {sections[resolved]}
      </div>
    );
  }

  return (
    <div ref={directory} className="security-layout security-directory">
      <header className="security-directory-intro">
        <p>管理登录方式、设备和账户安全记录。</p>
        {introAction && (
          <div className="security-directory-intro-action">{introAction}</div>
        )}
      </header>
      {recentVerification}
      {groups.map((group) => {
        const visible = group.views.filter(
          (view) => summaries[view] && sections[view] != null,
        );
        if (!visible.length) return null;
        const headingId = `security-directory-group-${group.id}`;
        return (
          <section
            key={group.id}
            className="security-directory-group"
            aria-labelledby={headingId}
          >
            <h2 id={headingId}>{group.title}</h2>
            {group.id === "events" && activityPreview != null && (
              <div className="security-directory-preview">
                {activityPreview}
              </div>
            )}
            <ul>
              {visible.map((view) => {
                const summary = summaries[view]!;
                const entry = securityViews[view];
                const Icon = icons[view];
                return (
                  <li key={view}>
                    <Link
                      to={securityViewLink(view)}
                      preventScrollReset
                      data-security-view={view}
                      className="security-directory-link"
                    >
                      <span
                        className="security-directory-icon"
                        aria-hidden="true"
                      >
                        <Icon size={21} strokeWidth={1.65} />
                      </span>
                      <span className="security-directory-label">
                        <span className="security-directory-title">
                          {entry.title}
                        </span>
                        {summary.secondary != null && (
                          <span className="security-directory-secondary">
                            {summary.secondary}
                          </span>
                        )}
                      </span>
                      {summary.status != null && (
                        <span
                          className={`security-directory-status${summary.attention ? " security-directory-status-attention" : ""}`}
                        >
                          {summary.status}
                        </span>
                      )}
                      <ChevronRight
                        size={17}
                        strokeWidth={1.7}
                        className="security-directory-chevron"
                        aria-hidden="true"
                      />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
