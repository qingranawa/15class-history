import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const selected = (process.env.PLAYWRIGHT_BROWSERS ?? "chromium,firefox,webkit")
  .split(",")
  .map((name) => name.trim());
assert.ok(
  selected.length > 0 &&
    new Set(selected).size === selected.length &&
    selected.every((browser) =>
      ["chromium", "firefox", "webkit"].includes(browser),
    ),
  "unsupported editorial browser selection",
);
for (const browser of selected) {
  process.stdout.write(`Running React editorial workflow in ${browser}\n`);
  const result = spawnSync("npm", ["run", "test:editorial-workflow"], {
    env: { ...process.env, REACT_TEST_ENGINES: browser },
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
