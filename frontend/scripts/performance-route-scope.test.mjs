import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { analyzeViteBuild } from "./performance-graph.mjs";

test("already-loaded shell imports do not turn sibling routes into nested downloads", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "phase4-route-scope-"));
  try {
    fs.mkdirSync(path.join(root, ".vite"));
    fs.writeFileSync(
      path.join(root, "index.html"),
      '<script type="module" src="/app.js"></script>',
    );
    for (const entry of ["app", "archive", "editorial", "reader", "preview"]) {
      fs.writeFileSync(path.join(root, entry + ".js"), entry);
    }
    fs.writeFileSync(
      path.join(root, ".vite/manifest.json"),
      JSON.stringify({
        "index.html": {
          file: "app.js",
          isEntry: true,
          src: "index.html",
          dynamicImports: ["archive", "editorial"],
        },
        archive: {
          file: "archive.js",
          imports: ["index.html"],
          dynamicImports: ["reader"],
        },
        editorial: {
          file: "editorial.js",
          imports: ["index.html"],
          dynamicImports: ["preview"],
        },
        reader: { file: "reader.js", imports: ["archive"] },
        preview: { file: "preview.js", imports: ["editorial"] },
      }),
    );
    const routes = analyzeViteBuild(root).dynamicRoutes;
    assert.deepEqual(
      routes.map(({ path: lineage }) => lineage),
      [
        ["archive"],
        ["archive", "reader"],
        ["editorial"],
        ["editorial", "preview"],
      ],
    );
    assert.deepEqual(routes[1].files, ["archive.js", "reader.js"]);
    assert.deepEqual(routes[3].files, ["editorial.js", "preview.js"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// This approval applies to the exact dynamic feature module, not its name pattern.
test("only the reviewed header Motion manifest entry may use the special chunk limits", async () => {
  const { reviewedHeaderMotionChunkLimit } =
    await import("./check-business-performance-candidate.mjs");
  const config = JSON.parse(
    fs.readFileSync(
      new URL("../performance-business-budget.candidate.json", import.meta.url),
    ),
  );
  const key = "src/components/shared/header-motion-dom-layout.ts";
  const file = "assets/header-motion-dom-layout-example.js";
  const manifest = {
    [key]: { src: key, file, isDynamicEntry: true },
    other: { file: "assets/unrelated.js", isDynamicEntry: true },
  };
  const raw = "largestAsyncChunkRawBytes";
  const gzip = "largestAsyncChunkGzipBytes";
  const brotli = "largestAsyncChunkBrotliBytes";
  assert.equal(
    reviewedHeaderMotionChunkLimit(config, manifest, file, raw),
    114000,
  );
  assert.equal(
    reviewedHeaderMotionChunkLimit(config, manifest, file, gzip),
    40000,
  );
  assert.equal(
    reviewedHeaderMotionChunkLimit(config, manifest, file, brotli),
    36500,
  );
  assert.equal(
    reviewedHeaderMotionChunkLimit(
      config,
      manifest,
      "assets/unrelated.js",
      raw,
    ),
    88064,
  );
  assert.equal(
    reviewedHeaderMotionChunkLimit(
      config,
      { other: { file, isDynamicEntry: true } },
      file,
      gzip,
    ),
    28850,
  );
  assert.equal(
    reviewedHeaderMotionChunkLimit(
      config,
      { [key]: { ...manifest[key], isDynamicEntry: false } },
      file,
      brotli,
    ),
    25970,
  );
  assert.equal(
    reviewedHeaderMotionChunkLimit(
      config,
      { ...manifest, duplicate: { file } },
      file,
      raw,
    ),
    88064,
  );
});

test("account Motion ceiling applies only to the three exact approved metrics", async () => {
  const { reviewedRouteLimit } =
    await import("./check-business-performance-candidate.mjs");
  const config = JSON.parse(
    fs.readFileSync(
      new URL("../performance-business-budget.candidate.json", import.meta.url),
    ),
  );
  const account = [
    "src/routes/account.tsx",
    "src/features/account/AccountPage.tsx",
  ];
  const own = [...account, "src/features/account/OwnTickets.tsx"];
  const totp = [
    ...account,
    "src/features/account/security/SecurityWorkspace.tsx",
    "src/features/account/security/TotpQr.tsx",
  ];
  const raw = "largestDynamicRouteRawBytes";
  const gzip = "largestDynamicRouteGzipBytes";
  const br = "largestDynamicRouteBrotliBytes";
  assert.equal(reviewedRouteLimit(config, own, gzip), 136100);
  assert.equal(reviewedRouteLimit(config, own, br), 119000);
  assert.equal(reviewedRouteLimit(config, own, raw), 401450);
  assert.equal(reviewedRouteLimit(config, totp, gzip), 137400);
  assert.equal(reviewedRouteLimit(config, totp, br), 120450);
  assert.equal(reviewedRouteLimit(config, totp, raw), 399700);
  const unrelatedFeature = [
    ...account,
    "src/features/account/account-motion-feature.ts",
  ];
  assert.equal(reviewedRouteLimit(config, unrelatedFeature, raw), 398000);
  assert.equal(reviewedRouteLimit(config, unrelatedFeature, gzip), 134500);
  assert.equal(reviewedRouteLimit(config, unrelatedFeature, br), 118000);
  assert.equal(reviewedRouteLimit(config, [...own, "unrelated"], gzip), 134500);
  const tampered = structuredClone(config);
  tampered.reviewedAccountMotionHeadroom.routes[0].limits[gzip]++;
  assert.throws(
    () => reviewedRouteLimit(tampered, own, gzip),
    /unreviewed account Motion/,
  );
});
