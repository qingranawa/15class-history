import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import {
  EditorQueryState,
  useEditorQuery,
} from "@/features/editorial/lifecycle";
import {
  adminRoot,
  adminTab,
  displayDate,
  kinds,
  summarySchema,
  type PublicationKind,
} from "./publication-admin-data";
import "./publication-admin.css";

export function PublicationDashboard() {
  const query = useEditorQuery(
    ["publication-dashboard"],
    adminRoot + "/summary",
    summarySchema,
    true,
    0,
  );
  return (
    <section
      className="dashboard-panel publication-dashboard"
      aria-labelledby="publication-dashboard-title"
    >
      <h2 id="publication-dashboard-title">公告与文件发布</h2>
      {query.isSuccess ? (
        <>
          <div className="publication-dashboard-grid">
            {(Object.keys(kinds) as PublicationKind[]).map((kind) => {
              const counts = query.data.counts[kind],
                tab = adminTab(kind);
              return (
                <section key={kind} aria-label={kinds[kind] + "待办"}>
                  <h3>{kinds[kind]}管理</h3>
                  <ul>
                    <li>
                      <Link to={"/admin?tab=" + tab + "&status=pending_review"}>
                        待审核 · {counts.pending_review ?? 0}
                      </Link>
                    </li>
                    <li>
                      <Link to={"/admin?tab=" + tab + "&status=approved"}>
                        待发布（已审核） · {counts.approved ?? 0}
                      </Link>
                    </li>
                    <li>
                      <Link to={"/admin?tab=" + tab + "&status=scheduled"}>
                        定时发布 · {counts.scheduled ?? 0}
                      </Link>
                    </li>
                  </ul>
                  <div className="publication-actions">
                    <Button asChild variant="outline" size="sm">
                      <Link to={"/admin?tab=" + tab}>进入管理</Link>
                    </Button>
                    {query.data.capabilities.create && (
                      <Button asChild size="sm">
                        <Link to={"/admin?tab=" + tab + "&action=create"}>
                          新建{kinds[kind]}草稿
                        </Link>
                      </Button>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
          {!query.data.capabilities.publish_enabled && (
            <p className="publication-muted">正式发布授权尚未启用。</p>
          )}
          <h3>最近发布</h3>
          {query.data.recent.some((item) => item.published_at) ? (
            <ul className="publication-history">
              {query.data.recent
                .filter((item) => item.published_at)
                .map((item) => (
                  <li key={item.id}>
                    <Link to={"/admin?tab=" + adminTab(item.kind)}>
                      {item.title}
                    </Link>{" "}
                    <small>
                      {kinds[item.kind]} · {displayDate(item.published_at)}
                    </small>
                  </li>
                ))}
            </ul>
          ) : (
            <p>暂无已发布记录。</p>
          )}
        </>
      ) : (
        <EditorQueryState query={query} label="公告与文件概览" />
      )}
    </section>
  );
}
