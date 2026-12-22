import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { test } from "node:test";

const root = fileURLToPath(new URL("../frontend/", import.meta.url));

test("the Vite shell refers only to in-repository app entry and static assets", async () => {
  const html = await readFile(path.join(root, "index.html"), "utf8");
  const entries = [];
  for (const match of html
    .replace(/<!--[\s\S]*?-->/g, "")
    .matchAll(/\b(?:href|src)\s*=\s*["']([^"']+)["']/g)) {
    const locator = match[1];
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(locator)) continue;
    const relative = locator.split(/[?#]/, 1)[0].replace(/^\//, "");
    assert.ok(relative && !relative.includes(".."));
    assert.doesNotMatch(relative, /^(?:history\/|js\/|css\/|data\.js$)/i);
    const target = path.join(
      root,
      relative.startsWith("src/") ? relative : path.join("public", relative),
    );
    await access(target);
    entries.push(relative);
  }
  assert.ok(
    entries.includes("src/main.tsx"),
    "Vite must mount the React app entry",
  );
});

test("Cloudflare only intercepts known static historical links, not the API namespace", async () => {
  const text = await readFile(path.join(root, "public/_redirects"), "utf8");
  const sources = new Set();
  for (const line of text.split("\n")) {
    const value = line.trim();
    if (!value || value.startsWith("#")) continue;
    const [source, target, status] = value.split(/\s+/);
    assert.match(source, /^\/(?:history\/?|(?:history\/)?[a-z]+\.html)$/);
    assert.ok(!sources.has(source));
    sources.add(source);
    assert.ok(["/", "/account", "/principle"].includes(target));
    assert.ok(["200", "301", "308"].includes(status));
  }
  assert.equal(sources.size, 22);
});

test("the retired independent frontend cannot remain in source", async () => {
  await assert.rejects(access(path.join(root, "../history")), {
    code: "ENOENT",
  });
});
