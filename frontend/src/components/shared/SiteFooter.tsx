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
          <p className="site-footer__brand">
            <span className="site-brand__number">
              {volumeIdentity.title.slice(0, 2)}
            </span>
            {volumeIdentity.title.slice(2)}
          </p>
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
          className="text-link site-footer__github"
          href="https://github.com/qingran-meow/15class-history"
        >
          {/* Primer Octicons mark-github-16; exact upstream path, MIT.
              https://github.com/primer/octicons/blob/main/icons/mark-github-16.svg
              Blob: 0e55a8ef2db1913cb35f81ae09ffdb58b5422319 */}
          <img
            src="/assets/github-mark-0e55a8ef.svg"
            width={16}
            height={16}
            alt=""
            loading="lazy"
            decoding="async"
          />
          GitHub
        </a>
      </div>
    </footer>
  );
}
