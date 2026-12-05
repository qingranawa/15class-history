import { spawnSync } from 'node:child_process';

for (const browser of ['chromium', 'firefox', 'webkit']) {
  process.stdout.write(`Running editorial workflow in ${browser}\n`);
  const result = spawnSync(process.execPath, ['tests/editorial-workflows.cjs'], {
    env: { ...process.env, PLAYWRIGHT_BROWSER: browser },
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
