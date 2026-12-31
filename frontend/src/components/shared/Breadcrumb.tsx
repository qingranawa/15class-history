import { Link } from "react-router";
import "./breadcrumb.css";

export type BreadcrumbItem = {
  label: string;
  to: string;
  onClick?: (() => void) | undefined;
};
/** Explicit information architecture, rather than deriving labels from URL segments. */
export function Breadcrumb({
  parents = [],
  current,
  className = "",
  mobileParentOnly = false,
}: {
  parents?: BreadcrumbItem[];
  current: string;
  className?: string;
  mobileParentOnly?: boolean;
}) {
  return (
    <nav
      className={`site-breadcrumb ${mobileParentOnly ? "site-breadcrumb--mobile-parent" : ""} ${className}`}
      aria-label="面包屑"
    >
      <ol>
        {[{ label: "首页", to: "/" }, ...parents].map(
          ({ label, to, onClick }, index) => (
            <li key={`${to}:${index}`}>
              <Link to={to} title={label} onClick={onClick}>
                {label}
              </Link>
              <i aria-hidden="true" />
            </li>
          ),
        )}
        <li className="site-breadcrumb__current">
          <span aria-current="page" title={current}>
            {current}
          </span>
        </li>
      </ol>
    </nav>
  );
}
