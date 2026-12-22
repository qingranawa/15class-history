import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

test("shadcn-style Button renders its shared variants and native attributes", async () => {
  const vite = await createServer({
    configFile: path.join(projectRoot, "vite.config.ts"),
    root: projectRoot,
    server: { middlewareMode: true },
    appType: "custom",
  });

  try {
    const { Button } = await vite.ssrLoadModule(
      "/src/components/ui/button.tsx",
    );
    const html = renderToStaticMarkup(
      createElement(
        Button,
        { variant: "outline", size: "sm", "aria-label": "foundation-button" },
        "基础组件",
      ),
    );
    assert.match(html, /data-slot="button"/);
    assert.match(html, /aria-label="foundation-button"/);
    assert.match(html, /border-border/);
    assert.match(html, /min-h-8/);
    assert.match(html, /基础组件/);
  } finally {
    await vite.close();
  }
});

test("shared status, dialog and application providers render accessible semantics", async () => {
  const vite = await createServer({
    configFile: path.join(projectRoot, "vite.config.ts"),
    root: projectRoot,
    server: { middlewareMode: true },
    appType: "custom",
  });

  try {
    const { LoadingState, EmptyState, ErrorState } = await vite.ssrLoadModule(
      "/src/components/ui/states.tsx",
    );
    const { Dialog } = await vite.ssrLoadModule(
      "/src/components/ui/dialog.tsx",
    );
    const { AppProviders } = await vite.ssrLoadModule("/src/app/providers.tsx");

    const stateMarkup = renderToStaticMarkup(
      createElement(
        "div",
        null,
        createElement(LoadingState, { label: "正在加载合成内容" }),
        createElement(EmptyState, { title: "当前没有内容" }),
        createElement(ErrorState, { title: "读取失败" }),
        createElement(Dialog, {
          open: false,
          onOpenChange: () => {},
          title: "详情对话框",
          children: createElement("p", null, "对话框内容"),
        }),
      ),
    );
    assert.match(stateMarkup, /role="status" aria-busy="true"/);
    assert.match(stateMarkup, /aria-labelledby="[^\"]+"/);
    assert.match(stateMarkup, /role="alert"/);
    assert.match(stateMarkup, /data-slot="dialog"/);
    assert.match(stateMarkup, /aria-labelledby="[^"]+"/);

    const providersMarkup = renderToStaticMarkup(
      createElement(
        AppProviders,
        null,
        createElement("main", null, "React provider tree"),
      ),
    );
    assert.match(providersMarkup, /React provider tree/);
    assert.doesNotMatch(providersMarkup, /aria-label="通知"/);
  } finally {
    await vite.close();
  }
});

test("RecordText keeps nested, deep and long archive formatting literal where required", async () => {
  const vite = await createServer({
    configFile: path.join(projectRoot, "vite.config.ts"),
    root: projectRoot,
    server: { middlewareMode: true },
    appType: "custom",
  });

  try {
    const { RecordText } = await vite.ssrLoadModule(
      "/src/features/records/RecordText.tsx",
    );
    const render = (value) =>
      renderToStaticMarkup(createElement(RecordText, { value }));
    const ordinary = render(
      "[b]粗[l]斜[/l][/b]\n**强** [链接](https://example.invalid) [非网页](mailto:synthetic@example.invalid) <x>",
    );
    assert.match(ordinary, /<strong>粗<em>斜<\/em><\/strong>/);
    assert.match(ordinary, /<strong>强<\/strong>/);
    assert.match(
      ordinary,
      /href="https:\/\/example\.invalid\/" target="_blank" rel="noopener noreferrer"/,
    );
    assert.match(ordinary, /\[非网页\]\(mailto:synthetic@example\.invalid\)/);
    assert.doesNotMatch(ordinary, /href="mailto:/);
    assert.match(ordinary, /&lt;x&gt;/);
    assert.doesNotMatch(ordinary, /<x>/);

    const deep = render("[b]".repeat(10_000) + "<x>" + "[/b]".repeat(10_000));
    const renderedDepth = (deep.match(/<strong>/g) ?? []).length;
    assert.ok(renderedDepth > 0 && renderedDepth <= 64);
    assert.equal((deep.match(/<\/strong>/g) ?? []).length, renderedDepth);
    assert.equal(
      deep.replace(/<[^>]+>/g, ""),
      "[b]".repeat(10_000 - renderedDepth) +
        "&lt;x&gt;" +
        "[/b]".repeat(10_000 - renderedDepth),
    );

    const inputs = ["[".repeat(40_000), "[a](".repeat(10_000)];
    const start = performance.now();
    const rendered = inputs.map(render);
    const elapsed = performance.now() - start;
    assert.ok(
      elapsed < 1_000,
      `Long incomplete archive formatting took ${elapsed.toFixed(1)}ms`,
    );
    assert.deepEqual(
      rendered,
      inputs.map((input) => `<div class="archive-text">${input}</div>`),
    );
  } finally {
    await vite.close();
  }
});
