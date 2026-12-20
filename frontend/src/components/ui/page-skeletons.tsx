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
      className="page-skeleton page-skeleton--dashboard"
      role="status"
      aria-label="正在加载工作台"
      aria-busy="true"
    >
      <header>
        <Skeleton className="page-skeleton__dashboard-title" />
        <Skeleton className="page-skeleton__dashboard-subtitle" />
      </header>
      <div className="page-skeleton__metrics">
        {Array.from({ length: 5 }, (_, index) => (
          <article key={index}>
            <Skeleton />
            <Skeleton />
            <Skeleton />
          </article>
        ))}
      </div>
      <div className="page-skeleton__dashboard-columns">
        {Array.from({ length: 2 }, (_, index) => (
          <section key={index}>
            <Skeleton />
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
