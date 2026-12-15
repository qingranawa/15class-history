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
