import { spawnSync } from "node:child_process";

const selected = process.env.PLAYWRIGHT_BROWSERS?.split(",")
  .map((name) => name.trim())
  .filter(Boolean) ?? ["chromium", "firefox", "webkit"];
if (
  selected.some(
    (browser) => !["chromium", "firefox", "webkit"].includes(browser),
  )
) {
  throw new Error(`Unsupported browser selection: ${selected.join(", ")}`);
}

for (const browser of selected) {
  process.stdout.write(`Running editorial workflow in ${browser}\n`);
  const result = spawnSync(
    process.execPath,
    ["tests/editorial-workflows.cjs"],
    {
      env: { ...process.env, PLAYWRIGHT_BROWSER: browser },
      stdio: "inherit",
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
