import type { ReactNode } from "react";

type Tag = "b" | "l" | "=" | "poem";
type Node = string | { tag: Tag; children: Node[] };

function parse(value: string): Node[] {
  const input = value.replace(/\r\n?/g, "\n");
  const root: Node[] = [];
  const stack = [{ children: root, tag: "" as Tag | "" }];
  const tags = /\[(\/?)(b|l|=|poem)\]/g;
  let start = 0;
  for (const match of input.matchAll(tags)) {
    const current = stack[stack.length - 1]!;
    current.children.push(input.slice(start, match.index));
    start = match.index + match[0].length;
    const tag = match[2] as Tag;
    if (!match[1] && stack.length < 65) {
      stack.push({ tag, children: [] });
    } else if (match[1] && stack.length > 1 && current.tag === tag) {
      stack.pop();
      stack[stack.length - 1]!.children.push({ tag, children: current.children });
    } else {
      current.children.push(match[0]);
    }
  }
  stack[stack.length - 1]!.children.push(input.slice(start));
  while (stack.length > 1) {
    const { tag, children } = stack.pop()!;
    const parent = stack[stack.length - 1]!.children;
    parent.push(`[${tag}]`);
    for (const child of children) parent.push(child);
  }
  return root;
}

function safeLink(value: string) {
  try {
    if (/\s/.test(value)) return undefined;
    const url = new URL(value);
    if (url.username || url.password || !["http:", "https:"].includes(url.protocol)) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

function inline(value: string): ReactNode[] {
  const result: ReactNode[] = [];
  const tokens = /\[([^\[\]\n]+)\]\(([^)[\n]*)\)|\*\*([^*\n]+)\*\*|`([^`\n]+)`|\n+/g;
  let start = 0;
  for (const match of value.matchAll(tokens)) {
    const index = match.index;
    result.push(value.slice(start, index));
    start = index + match[0].length;
    if (match[1] !== undefined) {
      const url = safeLink(match[2] ?? "");
      result.push(url ? <a key={index} href={url} target="_blank" rel="noopener noreferrer">{match[1]}</a> : match[0]);
    } else if (match[3] !== undefined) {
      result.push(<strong key={index}>{match[3]}</strong>);
    } else if (match[4] !== undefined) {
      result.push(<code key={index}>{match[4]}</code>);
    } else if (match[0].length > 1) {
      result.push(
        <span
          key={index}
          className="archive-text__paragraph-gap"
          aria-hidden="true"
        />,
      );
    } else {
      result.push(<br key={index} />);
    }
  }
  result.push(value.slice(start));
  return result;
}

function render(nodes: Node[]): ReactNode {
  return nodes.map((node, i) => {
    if (typeof node === "string") return inline(node).map((child, j) =>
      typeof child === "string" ? child : <span key={`${i}:${j}`}>{child}</span>);
    const parts = render(node.children);
    switch (node.tag) {
      case "b": return <strong key={i}>{parts}</strong>;
      case "l": return <em key={i}>{parts}</em>;
      case "=": return <div key={i} className="archive-text-center">{parts}</div>;
      case "poem": return <div key={i} className="archive-poem">{parts}</div>;
    }
  });
}

export function RecordText({ value }: { value: string }) {
  return <div className="archive-text">{render(parse(value))}</div>;
}
