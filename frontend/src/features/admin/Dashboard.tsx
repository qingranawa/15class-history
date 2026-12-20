import { Link } from "@tanstack/react-router";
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
import { auditActionLabel } from "./audit-labels";
import type { LucideIcon } from "lucide-react";

const recordsSchema = z.array(
  z.object({
    id: z.number(),
    title: z.string(),
    status: z.string(),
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
}: {
  label: string;
  value: number;
  icon: LucideIcon;
  tab?: string;
}) {
  const content = (
    <>
      <Icon size={20} aria-hidden="true" />
      <span>{label}</span>
      <strong>{value}</strong>
    </>
  );
  return tab ? (
    <Link to="/admin" search={{ tab }}>
      {content}
    </Link>
  ) : (
    <div>{content}</div>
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
  const canReadLogs = isHighestCommitteeRole(identity.role);
  const logs = useEditorQuery(
    ["dashboard-logs"],
    "/api/logs?limit=5",
    logsSchema,
    canReadLogs,
  );
  const visible = queryData(records)?.filter(
    (row) => row.access_level <= effectiveContentAccessLevel(identity),
  );
  const personRows = queryData(people);
  const materialRows = queryData(materials);
  const recent = visible
    ?.filter((row) => row.updated_at)
    .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))
    .slice(0, 5);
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
      value: visible.filter((r) => r.status === "pending_review").length,
      icon: ClipboardCheck,
      tab: "review",
    },
    {
      label: "草稿",
      value: visible.filter((r) => r.status === "draft").length,
      icon: FilePenLine,
      tab: "drafts",
    },
  ];
  if (!visible && !records.isError) return <DashboardPageSkeleton />;
  return (
    <div className="admin-dashboard">
      <header>
        <h1>工作台</h1>
        <p>编纂工作概览</p>
      </header>
      <section aria-labelledby="dashboard-overview">
        <h2 id="dashboard-overview">档案概览</h2>
        {!visible ? (
          <EditorQueryState query={records} label="史事概览" />
        ) : (
          <div className="admin-metrics">
            {metrics?.map(({ label, value, icon, tab }) => (
              <Metric
                key={label}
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
      <div className="admin-dashboard__columns">
        <section>
          <h2>待办事项</h2>
          {visible && roleAtLeast(identity.role, "Reviewer") ? (
            <p>
              <Link to="/admin" search={{ tab: "review" }}>
                待审核稿件 ·{" "}
                {visible.filter((r) => r.status === "pending_review").length}
              </Link>
            </p>
          ) : visible ? (
            <p>暂无可处理的审核事项。</p>
          ) : (
            <EditorQueryState query={records} label="待办事项" />
          )}
          {materialRows && (
            <p>
              <Link to="/admin" search={{ tab: "materials" }}>
                待处理投稿 ·{" "}
                {
                  materialRows.filter(
                    (r) => !r.decision || r.decision === "pending",
                  ).length
                }
              </Link>
            </p>
          )}
        </section>
        <section>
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
        <section>
          <h2>
            <CalendarDays size={18} /> 学期收录
          </h2>
          {visible ? (
            <dl>
              {LEGACY_GRADES.map((grade) => (
                <div key={grade}>
                  <dt>{grade}</dt>
                  <dd>{visible.filter((r) => r.grade === grade).length}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <EditorQueryState query={records} label="学期统计" />
          )}
        </section>
        <section>
          <h2>栏目收录</h2>
          {visible ? (
            <dl>
              {[
                ["zhengshi", "正史"],
                ["waishi", "外史"],
                ["xishi", "戏史"],
              ].map(([type, label]) => (
                <div key={type}>
                  <dt>{label}</dt>
                  <dd>{visible.filter((r) => r.type === type).length}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <EditorQueryState query={records} label="栏目统计" />
          )}
        </section>
        <section>
          <h2>快捷操作</h2>
          <div className="admin-dashboard__actions">
            {roleAtLeast(identity.role, "DraftWriter") && (
              <Button asChild variant="outline">
                <Link to="/admin" search={{ tab: "drafts", action: "create" }}>
                  撰写史事
                </Link>
              </Button>
            )}
            <Button asChild variant="outline">
              <Link to="/admin" search={{ tab: "materials", action: "create" }}>
                上传素材
              </Link>
            </Button>
            {roleAtLeast(identity.role, "Reviewer") && (
              <Button asChild variant="outline">
                <Link to="/admin" search={{ tab: "review" }}>
                  审核稿件
                </Link>
              </Button>
            )}
            {roleAtLeast(identity.role, "SupervisorGeneral") && (
              <Button asChild variant="outline">
                <Link
                  to="/admin"
                  search={{ tab: "characters", action: "create" }}
                >
                  添加人物
                </Link>
              </Button>
            )}
          </div>
        </section>
      </div>
      {canReadLogs && (
        <section>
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
