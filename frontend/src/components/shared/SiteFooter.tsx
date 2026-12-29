import { Link } from "react-router";
import { volumeIdentity } from "./volume-identity";
import "./site-footer.css";

const groups = [
  {
    id: "editorial",
    title: "编纂事务",
    links: [
      ["/principle", "编纂宪章"],
      ["/contribute", "投稿指南"],
      ["/joinus", "加入我们"],
    ],
  },
  {
    id: "support",
    title: "服务与支持",
    links: [
      ["/guide", "使用指南"],
      ["/rights", "权利保障"],
      ["/mcp-connect", "MCP 接入"],
    ],
  },
] as const;

export function SiteFooter({ inert }: { inert: boolean }) {
  return (
    <footer className="site-footer site-footer--functional" inert={inert}>
      <div className="site-footer__grid">
        <div className="site-footer__identity">
          <p className="site-footer__brand">{volumeIdentity.verticalTitle}</p>
          <p>秉笔直书，存史留真。</p>
          <p>{volumeIdentity.committee}</p>
        </div>
        <nav className="site-footer__navigation" aria-label="其他信息">
          {groups.map(({ id, title, links }) => (
            <section key={id}>
              <h2 id={`footer-${id}`}>{title}</h2>
              <ul
                className="site-footer__links"
                aria-labelledby={`footer-${id}`}
                role="list"
              >
                {links.map(([path, label]) => (
                  <li key={path}>
                    <Link className="text-link" to={path}>
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </nav>
      </div>
      <div className="site-footer__bottom">
        <p>
          © {new Date().getFullYear()} {volumeIdentity.committee}
        </p>
        <a
          className="text-link"
          href="https://github.com/qingranawa/15class-history"
        >
          GitHub
        </a>
      </div>
    </footer>
  );
}
