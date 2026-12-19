import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/features",
);
const components = path.resolve(root, "../components");
const forbidden = /<(button|select|textarea|input)\b/g;
const violations = [];

async function walk(directory, shared = false) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) await walk(target, shared);
    else if (/\.tsx?$/.test(entry.name)) {
      const source = await readFile(target, "utf8");
      for (const match of source.matchAll(
        shared ? /<(select)\b/g : forbidden,
      )) {
        const line = source.slice(0, match.index).split("\n").length;
        violations.push(
          `${path.relative(root, target)}:${line} uses <${match[1]}> directly`,
        );
      }
    }
  }
}

await walk(root);
await walk(components, true);
if (violations.length) {
  console.error(
    `业务组件需使用共享控件，发现 ${violations.length} 处：\n${violations.join("\n")}`,
  );
  process.exitCode = 1;
} else {
  console.log(
    "UI component usage check passed. Native controls are limited to shared UI primitives.",
  );
}
