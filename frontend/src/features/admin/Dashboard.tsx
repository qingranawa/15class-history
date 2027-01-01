import { Link } from "react-router";
import {
  BookOpen,
  CalendarDays,
  ClipboardCheck,
  FilePenLine,
  FolderOpen,
  Users,
  CheckCircle2,
} from "lucide-react";
import { z } from "zod";
import { ApiError } from "@/api/client";
import { LEGACY_GRADES } from "@/app/legacy-routing";
import {
  EditorQueryState,
  queryData,
  roleAtLeast,
  useEditor,
  useEditorQuery,
} from "@/features/editorial/lifecycle";
import {
  effectiveContentAccessLevel,
  isHighestCommitteeRole,
} from "@/session/committee-roles";
import { Button } from "@/components/ui/button";
import { DashboardPageSkeleton } from "@/components/ui/page-skeletons";
import { listSchema } from "./rights-admin-data";
import { auditActionLabel } from "./audit-labels";
import "./dashboard.css";
import { PublicationDashboard } from "@/features/publications/PublicationDashboard";
import type { LucideIcon } from "lucide-react";

const recruitmentStats = z.object({
  counts: z.object({
    pending: z.number().int().nonnegative(),
    reviewing: z.number().int().nonnegative(),
    supplement: z.number().int().nonnegative(),
    contact: z.number().int().nonnegative(),
    accepted: z.number().int().nonnegative(),
    rejected: z.number().int().nonnegative(),
    withdrawn: z.number().int().nonnegative(),
  }),
  total: z.number().int().nonnegative(),
});
const recordsSchema = z.array(
  z.object({
    id: z.number(),
    title: z.string(),
    status: z.string(),
    publication_review: z.unknown().nullish(),
    access_level: z.number(),
    grade: z.string().nullish(),
    type: z.string().nullish(),
    updated_at: z.string().nullish(),
  }),
);
const peopleSchema = z.array(z.object({ id: z.number() }));
const materialsSchema = z.array(
  z.object({
    id: z.number(),
    status: z.string(),
    decision: z.string().nullish(),
  }),
);
const logsSchema = z.array(
  z.object({
    id: z.number(),
    action: z.string(),
    created_at: z.string().nullish(),
  }),
);

function Metric({
  label,
  value,
  icon: Icon,
  tab,
  featured = false,
}: {
  label: string;
  value: number;
  icon: LucideIcon;
  tab?: string;
  featured?: boolean;
}) {
  const content = (
    <>
      <span className="dashboard-metric__label">
        {label}
        <Icon size={18} aria-hidden="true" />
      </span>
      <strong>{value}</strong>
    </>
  );
  const className = featured
    ? "dashboard-metric dashboard-metric--featured"
    : "dashboard-metric";
  return tab ? (
    <Link className={className} to={`/admin?tab=${encodeURIComponent(tab)}`}>
      {content}
    </Link>
  ) : (
    <div className={className}>{content}</div>
  );
}

type ChartDatum = { label: string; value: number };

function GradeChart({ data }: { data: ChartDatum[] }) {
  const max = Math.max(1, ...data.map(({ value }) => value));
  return (
    <dl className="dashboard-bars" aria-label="各学期收录数量">
      {data.map(({ label, value }) => (
        <div key={label} className="dashboard-bar">
          <dt>{label}</dt>
          <dd>
            <strong>{value}</strong>
            <span aria-hidden="true" className="dashboard-bar__track">
              <svg
                viewBox="0 0 40 100"
                preserveAspectRatio="none"
                focusable="false"
              >
                <rect
                  x="5"
                  y={100 - (value / max) * 100}
                  width="30"
                  height={(value / max) * 100}
                  rx="1.5"
                />
              </svg>
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function CategoryChart({ data }: { data: ChartDatum[] }) {
  const total = data.reduce((sum, { value }) => sum + value, 0);
  let offset = 0;
  return (
    <div className="dashboard-donut">
      <div className="dashboard-donut__graphic">
        <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
          <circle
            className="dashboard-donut__track"
            cx="60"
            cy="60"
            r="46"
            fill="none"
            strokeWidth="18"
          />
          {data.map(({ label, value }, index) => {
            const length = total ? (value / total) * 100 : 0;
            const start = offset;
            offset += length;
            return value > 0 ? (
              <circle
                key={label}
                className={`dashboard-category--${index}`}
                cx="60"
                cy="60"
                r="46"
                fill="none"
                strokeWidth="18"
                pathLength="100"
                strokeDasharray={`${length} ${100 - length}`}
                strokeDashoffset={-start}
                transform="rotate(-90 60 60)"
              />
            ) : null;
          })}
        </svg>
        <div className="dashboard-donut__total">
          <strong>{total}</strong>
          <span>栏目合计</span>
        </div>
      </div>
      <dl className="dashboard-legend" aria-label="各栏目收录数量">
        {data.map(({ label, value }, index) => (
          <div key={label}>
            <dt>
              <span
                aria-hidden="true"
                className={`dashboard-category--${index}`}
              />
              {label}
            </dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

type TaskRequest = {
  isSuccess: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
};
function deniedTask(error: unknown) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}
function TaskCount({
  label,
  href,
  query,
  value,
}: {
  label: string;
  href: string;
  query: TaskRequest;
  value?: number | undefined;
}) {
  if (deniedTask(query.error))
    return (
      <p className="dashboard-task-status">
        <strong>{label}</strong>
        <small>当前账号未获此事项的办理授权。</small>
      </p>
    );
  return (
    <div className="dashboard-task-status">
      {query.isSuccess ? (
        <Link to={href}>
          {label} · {value === undefined ? "统计字段暂未提供" : value}
        </Link>
      ) : (
        <>
          <strong>{label}</strong>
          <small>
            {query.isError ? "统计请求失败，数量未确认" : "正在核实数量…"}
          </small>
        </>
      )}
      {query.isError && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => void query.refetch()}
        >
          重试{label}
        </Button>
      )}
    </div>
  );
}
const intakeStatusSchema = z.object({ open: z.boolean() });
function IntakeStatus({
  label,
  query,
  open,
  manageHref,
}: {
  label: string;
  query: TaskRequest;
  open?: boolean | undefined;
  manageHref?: string | undefined;
}) {
  const summary =
    query.isSuccess && open !== undefined
      ? open
        ? "已开放新申请"
        : "新申请未配置或暂未开放"
      : query.isError
        ? "无法核实当前受理配置"
        : "正在核实受理配置…";
  return (
    <p className="dashboard-intake-status">
      <small>
        {label} · {summary}
      </small>
      {query.isSuccess && !open && manageHref && (
        <Link to={manageHref}>查看配置</Link>
      )}
      {query.isError && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => void query.refetch()}
        >
          重试{label}配置
        </Button>
      )}
    </p>
  );
}

export function Dashboard() {
  const { identity } = useEditor();
  const records = useEditorQuery(
    ["dashboard-records"],
    "/api/records",
    recordsSchema,
  );
  const people = useEditorQuery(
    ["dashboard-people"],
    "/api/characters",
    peopleSchema,
  );
  const materials = useEditorQuery(
    ["dashboard-materials"],
    "/api/materials",
    materialsSchema,
  );
  const canHandleTickets = roleAtLeast(identity.role, "SupervisorGeneral");
  const pendingTickets = useEditorQuery(
    ["dashboard-ticket-count"],
    "/api/rights/admin/cases?category=non_report&status=pending&page=1&page_size=1",
    listSchema,
    canHandleTickets,
    0,
  );
  const activeReports = useEditorQuery(
    ["dashboard-report-count"],
    "/api/rights/admin/cases?category=report&page=1&page_size=1",
    listSchema,
    canHandleTickets,
    0,
  );
  const canReadLogs = isHighestCommitteeRole(identity.role);
  const rightsIntake = useEditorQuery(
    ["dashboard-rights-intake"],
    "/api/rights",
    intakeStatusSchema,
    canHandleTickets,
    0,
  );
  const recruitmentIntake = useEditorQuery(
    ["dashboard-recruitment-intake"],
    "/api/recruitment",
    intakeStatusSchema,
    canReadLogs,
    0,
  );
  const recruitment = useEditorQuery(
    ["dashboard-recruitment"],
    "/api/recruitment/admin/statistics",
    recruitmentStats,
    canReadLogs,
    0,
  );
  const logs = useEditorQuery(
    ["dashboard-logs"],
    "/api/logs?limit=5",
    logsSchema,
    canReadLogs,
  );
  const visible = (records.isError ? undefined : queryData(records))?.filter(
    (row) => row.access_level <= effectiveContentAccessLevel(identity),
  );
  const personRows = people.isError ? undefined : queryData(people);
  const materialRows = materials.isError ? undefined : queryData(materials);
  const recent = visible
    ?.filter((row) => row.updated_at)
    .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))
    .slice(0, 5);
  const pendingPublication =
    visible?.filter(
      (r) => r.status === "pending_review" && r.publication_review,
    ).length ?? 0;
  const metrics = visible && [
    {
      label: "史事总数",
      value: visible.length,
      icon: BookOpen,
      tab: "records",
    },
    {
      label: "已发布",
      value: visible.filter((r) => r.status === "approved").length,
      icon: CheckCircle2,
      tab: "published",
    },
    {
      label: "待审核",
      value: visible.filter(
        (r) => r.status === "pending_review" && !r.publication_review,
      ).length,
      icon: ClipboardCheck,
      tab: "review",
    },
    ...(pendingPublication
      ? [
          {
            label: "待正式收录",
            value: pendingPublication,
            icon: BookOpen,
            tab: "review",
          },
        ]
      : []),
    {
      label: "草稿",
      value: visible.filter((r) => r.status === "draft").length,
      icon: FilePenLine,
      tab: "drafts",
    },
  ];
  if (!visible && !records.isError) return <DashboardPageSkeleton />;
  return (
    <div className="dashboard-overview">
      <header className="admin-workspace-heading">
        <h1>工作台</h1>
        <p>编纂工作概览</p>
      </header>
      <section aria-labelledby="dashboard-overview">
        <h2 id="dashboard-overview" className="dashboard-overview__sr-only">
          档案概览
        </h2>
        {!visible ? (
          <EditorQueryState query={records} label="史事概览" />
        ) : (
          <div className="dashboard-metrics">
            {metrics?.map(({ label, value, icon, tab }) => (
              <Metric
                key={label}
                featured={tab === "records"}
                label={label}
                value={value}
                icon={icon}
                {...((tab === "records" || tab === "published") &&
                !roleAtLeast(identity.role, "SupervisorGeneral")
                  ? {}
                  : (tab === "review" &&
                        !roleAtLeast(identity.role, "Reviewer")) ||
                      (tab === "drafts" &&
                        !roleAtLeast(identity.role, "DraftWriter"))
                    ? {}
                    : { tab })}
              />
            ))}
            {personRows && (
              <Metric
                label="相关人物"
                value={personRows.length}
                icon={Users}
                {...(roleAtLeast(identity.role, "SupervisorGeneral")
                  ? { tab: "characters" }
                  : {})}
              />
            )}
            {materialRows && (
              <Metric
                label="素材"
                value={materialRows.length}
                icon={FolderOpen}
                tab="materials"
              />
            )}
          </div>
        )}
        {people.isError && <EditorQueryState query={people} label="人物统计" />}
        {materials.isError && (
          <EditorQueryState query={materials} label="素材统计" />
        )}
      </section>
      <div className="dashboard-grid">
        <section className="dashboard-panel dashboard-panel--tasks">
          <h2>待办事项</h2>
          {visible && roleAtLeast(identity.role, "Reviewer") ? (
            <p>
              <Link to="/admin?tab=review">
                待审核稿件 ·{" "}
                {
                  visible.filter(
                    (r) =>
                      r.status === "pending_review" && !r.publication_review,
                  ).length
                }
              </Link>
            </p>
          ) : visible ? (
            <p>暂无可处理的审核事项。</p>
          ) : (
            <EditorQueryState query={records} label="待办事项" />
          )}
          {pendingPublication > 0 && roleAtLeast(identity.role, "Reviewer") && (
            <p>
              <Link to="/admin?tab=review">
                审核通过待正式收录 · {pendingPublication}
              </Link>
            </p>
          )}
          {materialRows && (
            <p>
              <Link to="/admin?tab=materials">
                待处理投稿 ·{" "}
                {
                  materialRows.filter(
                    (r) => !r.decision || r.decision === "pending",
                  ).length
                }
              </Link>
            </p>
          )}
          {canHandleTickets && (
            <>
              <TaskCount
                label="待受理工单"
                href="/admin?tab=tickets&status=pending"
                query={pendingTickets}
                value={
                  pendingTickets.isSuccess
                    ? pendingTickets.data.total
                    : undefined
                }
              />
              <TaskCount
                label="待处理举报"
                href="/admin?tab=reports"
                query={activeReports}
                value={
                  activeReports.isSuccess
                    ? activeReports.data.statistics.active
                    : undefined
                }
              />
              <p>
                工单及举报待办仅统计本人获授权且不需回避的事项。本人提交的事项可在{" "}
                <Link to="/account?tab=tickets">我的工单</Link> 查询进度。
              </p>
              <IntakeStatus
                label="权利保障受理"
                query={rightsIntake}
                open={
                  rightsIntake.isSuccess ? rightsIntake.data.open : undefined
                }
                manageHref={canReadLogs ? "/admin?tab=tickets" : undefined}
              />
            </>
          )}
          {canReadLogs && (
            <>
              <TaskCount
                label="待受理招募申请"
                href="/admin?tab=recruitment&status=pending"
                query={recruitment}
                value={
                  recruitment.isSuccess
                    ? recruitment.data.counts.pending
                    : undefined
                }
              />
              <TaskCount
                label="待办理招募申请"
                href="/admin?tab=recruitment"
                query={recruitment}
                value={
                  recruitment.isSuccess
                    ? recruitment.data.counts.reviewing +
                      recruitment.data.counts.supplement +
                      recruitment.data.counts.contact
                    : undefined
                }
              />
              <IntakeStatus
                label="招募受理"
                query={recruitmentIntake}
                open={
                  recruitmentIntake.isSuccess
                    ? recruitmentIntake.data.open
                    : undefined
                }
                manageHref="/admin?tab=recruitment"
              />
            </>
          )}
          <h3>快捷操作</h3>
          <div className="dashboard-actions">
            {roleAtLeast(identity.role, "DraftWriter") && (
              <Button asChild variant="outline">
                <Link to="/admin?tab=drafts&action=create">撰写史事</Link>
              </Button>
            )}
            <Button asChild variant="outline">
              <Link to="/admin?tab=materials&action=create">登记素材</Link>
            </Button>
            {roleAtLeast(identity.role, "Reviewer") && (
              <Button asChild variant="outline">
                <Link to="/admin?tab=review">审核稿件</Link>
              </Button>
            )}
            {roleAtLeast(identity.role, "SupervisorGeneral") && (
              <Button asChild variant="outline">
                <Link to="/admin?tab=characters&action=create">添加人物</Link>
              </Button>
            )}
          </div>
        </section>
        <section className="dashboard-panel dashboard-panel--grades">
          <h2>
            <CalendarDays size={18} aria-hidden="true" /> 学期收录
          </h2>
          {visible ? (
            <GradeChart
              data={LEGACY_GRADES.map((grade) => ({
                label: grade,
                value: visible.filter((r) => r.grade === grade).length,
              }))}
            />
          ) : (
            <EditorQueryState query={records} label="学期统计" />
          )}
        </section>
        <section className="dashboard-panel dashboard-panel--categories">
          <h2>栏目收录</h2>
          {visible ? (
            <CategoryChart
              data={(
                [
                  ["zhengshi", "正史"],
                  ["waishi", "外史"],
                  ["xishi", "戏史"],
                ] as const
              ).map(([type, label]) => ({
                label,
                value: visible.filter((r) => r.type === type).length,
              }))}
            />
          ) : (
            <EditorQueryState query={records} label="栏目统计" />
          )}
        </section>
        <section className="dashboard-panel dashboard-panel--recent">
          <h2>最近更新</h2>
          {recent ? (
            recent.length ? (
              <ul>
                {recent.map((row) => (
                  <li key={row.id}>
                    {row.title} <small>{row.updated_at}</small>
                  </li>
                ))}
              </ul>
            ) : (
              <p>暂无更新记录。</p>
            )
          ) : (
            <EditorQueryState query={records} label="最近更新" />
          )}
        </section>
      </div>
      {canReadLogs && <PublicationDashboard />}
      {canReadLogs && (
        <section className="dashboard-panel dashboard-panel--logs">
          <h2>最近操作日志</h2>
          {queryData(logs) ? (
            <ul>
              {queryData(logs)?.map((row) => (
                <li key={row.id}>
                  {auditActionLabel(row.action)} <small>{row.created_at}</small>
                </li>
              ))}
            </ul>
          ) : (
            <EditorQueryState query={logs} label="操作日志" />
          )}
        </section>
      )}
    </div>
  );
}
