import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../history');
test('local HTML links and scripts point to files', async () => {
  const missing = [];
  for (const name of (await readdir(root)).filter(name => name.endsWith('.html'))) {
    const source = await readFile(resolve(root, name), 'utf8');
    const html = source.replace(/<!--[\s\S]*?-->/g, '');
    for (const match of html.matchAll(/\b(?:href|src)\s*=\s*["']([^"']+)["']/g)) {
      const value = match[1];
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#|\/)/i.test(value) || value.includes('${')) continue;
      const local = value.split(/[?#]/)[0];
      if (!local) continue;
      try { await access(resolve(root, local)); } catch { missing.push(`${name}: ${value}`); }
    }
  }
  assert.deepEqual(missing, []);
});
