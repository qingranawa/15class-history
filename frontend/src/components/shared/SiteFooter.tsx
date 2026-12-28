import { Link } from "react-router";
import { volumeIdentity } from "./volume-identity";
import "./site-footer.css";

const links = [
  ["/principle", "编纂宪章"],
  ["/contribute", "投稿指南"],
  ["/joinus", "加入我们"],
  ["/guide", "使用指南"],
  ["/mcp-connect", "MCP 接入"],
] as const;

export function SiteFooter({ inert }: { inert: boolean }) {
  return (
    <footer className="site-footer site-footer--functional" inert={inert}>
      <nav aria-label="其他信息">
        <ul className="site-footer__links">
          {links.map(([path, label]) => (
            <li key={path}>
              <Link className="text-link" to={path}>
                {label}
              </Link>
            </li>
          ))}
          <li>
            <a
              className="text-link"
              href="/documents/principle.pdf#page=5"
              title="编纂宪章第三章：入史者的权利（PDF）"
            >
              权利保障
            </a>
          </li>
          <li>
            <a
              className="text-link"
              href="https://github.com/qingranawa/15class-history"
            >
              GitHub
            </a>
          </li>
        </ul>
      </nav>
      <p>
        © {new Date().getFullYear()} {volumeIdentity.committee}
      </p>
    </footer>
  );
}
