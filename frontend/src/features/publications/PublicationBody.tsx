import type { ReactNode } from "react";
import { Link } from "react-router";

function safeInternalLink(value: string) {
  if (!value || /[\s\\\u0000-\u001f\u007f]/u.test(value)) return null;
  if (value.startsWith("#"))
    return /^#[\p{L}\p{N}_-]+$/u.test(value) ? value : null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  try {
    const url = new URL(value, "https://publication.invalid");
    if (
      url.origin !== "https://publication.invalid" ||
      url.username ||
      url.password ||
      /[\\\u0000-\u001f]/u.test(decodeURIComponent(url.pathname))
    )
      return null;
    if (
      [...url.searchParams.keys()].some((key) =>
        /token|password|secret|credential|code|ticket/iu.test(key),
      )
    )
      return null;
    if (url.hash && !/^#[\p{L}\p{N}_-]+$/u.test(decodeURIComponent(url.hash)))
      return null;
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}
function inline(value: string): ReactNode[] {
  const parts: ReactNode[] = [];
  // Text/formatting only. No raw HTML, images, external URLs or embeds.
  const tokens =
    /\[([^\[\]\n]+)\]\(([^)[\n]*)\)|\*\*([^*\n]+)\*\*|`([^`\n]+)`|\*([^*\n]+)\*|\n/gu;
  let cursor = 0;
  for (const match of value.matchAll(tokens)) {
    const i = match.index;
    parts.push(value.slice(cursor, i));
    cursor = i + match[0].length;
    if (match[1] !== undefined) {
      const url = safeInternalLink(match[2] ?? "");
      parts.push(
        url ? (
          url.startsWith("#") ? (
            <a key={i} href={url}>
              {match[1]}
            </a>
          ) : (
            <Link key={i} to={url}>
              {match[1]}
            </Link>
          )
        ) : (
          match[0]
        ),
      );
    } else if (match[3] !== undefined)
      parts.push(<strong key={i}>{match[3]}</strong>);
    else if (match[4] !== undefined)
      parts.push(<code key={i}>{match[4]}</code>);
    else if (match[5] !== undefined) parts.push(<em key={i}>{match[5]}</em>);
    else parts.push(<br key={i} />);
  }
  parts.push(value.slice(cursor));
  return parts;
}
/** Render supported formal Markdown with text-only HTML handling and validated
 * same-site links. React escaping prevents executable markup. */
export function PublicationBody({ value }: { value: string }) {
  const blocks = value
    .replace(/\r\n?/gu, "\n")
    .split(/\n\s*\n/gu)
    .filter(Boolean);
  return (
    <div className="publication-body">
      {blocks.map((block, index) => {
        const heading = block.match(/^(#{1,6})\s+([^\n]+)$/u);
        if (heading) return <h3 key={index}>{inline(heading[2] ?? "")}</h3>;
        const lines = block.split("\n");
        if (lines.every((line) => /^\s*[-*+]\s+/u.test(line)))
          return (
            <ul key={index}>
              {lines.map((line, i) => (
                <li key={i}>{inline(line.replace(/^\s*[-*+]\s+/u, ""))}</li>
              ))}
            </ul>
          );
        if (lines.every((line) => /^\s*\d+\.\s+/u.test(line)))
          return (
            <ol key={index}>
              {lines.map((line, i) => (
                <li key={i}>{inline(line.replace(/^\s*\d+\.\s+/u, ""))}</li>
              ))}
            </ol>
          );
        return (
          <p className="archive-text" key={index}>
            {inline(block)}
          </p>
        );
      })}
    </div>
  );
}
