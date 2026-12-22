import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = (file) => fileURLToPath(new URL(file, import.meta.url));
const negative = process.env.LAYOUT_PROBE_TEST === "1";
const engines = (
  process.env.PLAYWRIGHT_BROWSER ||
  process.env.PLAYWRIGHT_BROWSERS ||
  "chromium"
)
  .split(",")
  .map((engine) => engine.trim());
assert.ok(
  new Set(engines).size === engines.length &&
    engines.every((engine) =>
      ["chromium", "firefox", "webkit"].includes(engine),
    ),
  "invalid browser for the React layout gate",
);

const legacyWidth = process.env.UI_MATRIX_WIDTH;
const legacyScheme = process.env.UI_MATRIX_SCHEME;
const defaultWidths = [320, 390, 768, 1440];
const widths =
  process.env.LAYOUT_WIDTHS ||
  (legacyWidth && legacyWidth !== "all"
    ? legacyWidth
    : defaultWidths.join(","));
const viewports =
  process.env.LAYOUT_VIEWPORTS ||
  widths
    .split(",")
    .map((width) => `${width.trim()}x${process.env.UI_MATRIX_HEIGHT || "900"}`)
    .join(",");
const schemes =
  process.env.LAYOUT_SCHEMES ||
  (legacyScheme && legacyScheme !== "all" ? legacyScheme : "light,dark");

for (const engine of engines) {
  const result = spawnSync(
    process.execPath,
    [
      script(
        negative
          ? "./test-react-layout-probe.mjs"
          : "./run-react-visual-regression.mjs",
      ),
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        REACT_VISUAL_ENGINE: engine,
        ...(negative
          ? {}
          : {
              REACT_VISUAL_CHECK_LAYOUT: "1",
              LAYOUT_VIEWPORTS: viewports,
              VISUAL_PAGES: process.env.LAYOUT_PAGES || "all",
              VISUAL_THEMES: schemes,
            }),
      },
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    break;
  }
}
