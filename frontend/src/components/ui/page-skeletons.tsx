import { Skeleton } from "./states";
import "@/styles/page-skeletons.css";

export function PeoplePageSkeleton() {
  return (
    <div
      className="page-skeleton page-skeleton--people"
      role="status"
      aria-label="正在加载人物"
      aria-busy="true"
    >
      {Array.from({ length: 6 }, (_, index) => (
        <article key={index}>
          <Skeleton className="page-skeleton__person-name" />
          <Skeleton className="page-skeleton__person-meta" />
          <Skeleton className="page-skeleton__person-line" />
          <Skeleton className="page-skeleton__person-line page-skeleton__person-line--short" />
        </article>
      ))}
    </div>
  );
}

export function ArchiveListSkeleton({ grid }: { grid: boolean }) {
  return (
    <div
      className={`archive-listing-skeleton${grid ? " archive-listing-skeleton--grid" : ""}`}
      role="status"
      aria-label="正在加载史事"
      aria-busy="true"
    >
      {Array.from({ length: 4 }, (_, index) => (
        <article
          className={`archive-listing-skeleton__card archive-listing-skeleton__card--${index % 3}`}
          key={index}
        >
          <Skeleton className="archive-listing-skeleton__date" />
          <Skeleton className="archive-listing-skeleton__title" />
          <Skeleton className="archive-listing-skeleton__line" />
          {index !== 1 && (
            <Skeleton className="archive-listing-skeleton__line archive-listing-skeleton__line--short" />
          )}
          <Skeleton className="archive-listing-skeleton__commentary" />
        </article>
      ))}
    </div>
  );
}

export function ArchiveStatsSkeleton() {
  return (
    <div
      className="page-skeleton page-skeleton--stats"
      role="status"
      aria-label="正在统计公开史事"
      aria-busy="true"
    >
      <div className="page-skeleton__stats-metrics">
        {Array.from({ length: 4 }, (_, index) => (
          <article key={index}>
            <Skeleton />
            <Skeleton />
          </article>
        ))}
      </div>
      <section>
        <Skeleton />
        <div>
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} />
          ))}
        </div>
      </section>
    </div>
  );
}

export function ChapterPageSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div
      className="page-skeleton page-skeleton--chapters"
      role="status"
      aria-label="正在加载栏目内容"
      aria-busy="true"
    >
      {Array.from({ length: rows }, (_, index) => (
        <article key={index}>
          <Skeleton className="page-skeleton__chapter-heading" />
          <Skeleton className="page-skeleton__chapter-line" />
          <Skeleton className="page-skeleton__chapter-line" />
          {index % 2 === 0 && (
            <Skeleton className="page-skeleton__chapter-line page-skeleton__chapter-line--short" />
          )}
        </article>
      ))}
    </div>
  );
}

export function DashboardPageSkeleton() {
  return (
    <div
      className="page-skeleton page-skeleton--dashboard dashboard-overview"
      role="status"
      aria-label="正在加载工作台"
      aria-busy="true"
    >
      <header>
        <Skeleton className="page-skeleton__dashboard-title" />
        <Skeleton className="page-skeleton__dashboard-subtitle" />
      </header>
      <div className="dashboard-metrics">
        {Array.from({ length: 6 }, (_, index) => (
          <div
            key={index}
            className={
              index === 0
                ? "dashboard-metric dashboard-metric--featured"
                : "dashboard-metric"
            }
          >
            <Skeleton className="dashboard-skeleton__label" />
            <Skeleton className="dashboard-skeleton__number" />
          </div>
        ))}
      </div>
      <div className="dashboard-grid">
        <section className="dashboard-panel dashboard-panel--grades">
          <Skeleton className="dashboard-skeleton__label" />
          <div className="dashboard-skeleton__bars">
            {[32, 54, 80, 26, 48, 12].map((height, index) => (
              <svg
                aria-hidden="true"
                key={index}
                viewBox="0 0 40 100"
                preserveAspectRatio="none"
              >
                <rect
                  x="5"
                  y={100 - height}
                  width="30"
                  height={height}
                  rx="2"
                />
              </svg>
            ))}
          </div>
          <Skeleton />
        </section>
        <section className="dashboard-panel dashboard-panel--categories">
          <Skeleton className="dashboard-skeleton__label" />
          <div className="dashboard-donut">
            <Skeleton className="dashboard-skeleton__ring" />
            <div className="dashboard-legend">
              <Skeleton />
              <Skeleton />
              <Skeleton />
            </div>
          </div>
        </section>
        {Array.from({ length: 2 }, (_, index) => (
          <section key={index} className="dashboard-panel">
            <Skeleton className="dashboard-skeleton__label" />
            <Skeleton />
            <Skeleton />
            <Skeleton />
          </section>
        ))}
      </div>
    </div>
  );
}

export function TablePageSkeleton({ rows = 5, label = "正在加载数据表格", className = "" }: { rows?: number; label?: string; className?: string }) {
  return (
    <div
      className={`page-skeleton page-skeleton--table${className ? ` ${className}` : ""}`}
      role="status"
      aria-label={label}
      aria-busy="true"
    >
      <div className="page-skeleton__table-head">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} />
        ))}
      </div>
      {Array.from({ length: rows }, (_, row) => (
        <div className="page-skeleton__table-row" key={row}>
          {Array.from({ length: 4 }, (_, col) => (
            <Skeleton key={col} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function AccountPageSkeleton() {
  return (
    <div
      className="page-skeleton page-skeleton--account"
      role="status"
      aria-label="正在加载账户资料"
      aria-busy="true"
    >
      <Skeleton className="page-skeleton__account-title" />
      {Array.from({ length: 3 }, (_, index) => (
        <article key={index}>
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </article>
      ))}
    </div>
  );
}
