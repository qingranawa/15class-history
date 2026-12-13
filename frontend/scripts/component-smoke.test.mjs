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
