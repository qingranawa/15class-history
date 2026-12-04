import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readdir, readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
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

test('standalone editorial URLs redirect while authorized app entry modes remain gated', async () => {
  const entry = await readFile(resolve(root, 'js/editorial-entry.js'), 'utf8');
  const evaluateEntry = search => {
    let destination = null;
    const window = { location: { search, replace: value => { destination = value; } } };
    runInNewContext(entry, { URLSearchParams, window });
    return { allowed: window.editorialEntryAllowed, destination,
      embedded: window.editorialEmbedded, own: window.editorialOwnMode };
  };
  assert.deepEqual(evaluateEntry(''), { allowed: false, destination: 'index.html', embedded: false, own: false });
  assert.deepEqual(evaluateEntry('?tab=committee'), { allowed: false, destination: 'index.html', embedded: false, own: false });
  assert.deepEqual(evaluateEntry('?embedded=1'), { allowed: true, destination: null, embedded: true, own: false });
  assert.deepEqual(evaluateEntry('?own=1&tab=biography'), { allowed: true, destination: null, embedded: false, own: true });

  const editorial = await readFile(resolve(root, 'js/editorial.js'), 'utf8');
  assert.match(editorial, /if \(window\.editorialEntryAllowed\) createEditorial\(document\);/);
  assert.match(editorial, /currentUser = options\.user \|\| await api\("\/auth\/me"\)/,
    'entry modes still resolve the user and role from the server');
  assert.match(editorial, /function manager\(\) \{ return !ownMode &&/,
    'own mode cannot expose management tools');
  const [home, admin, auth] = await Promise.all([
    readFile(resolve(root, 'index.html'), 'utf8'),
    readFile(resolve(root, 'js/admin.js'), 'utf8'),
    readFile(resolve(root, 'auth.js'), 'utf8'),
  ]);
  assert.doesNotMatch(home, /href="editorial\.html"/, 'the homepage has no public workbench link');
  assert.match(admin, /window\.mountEditorial\([^\n]*admin: true, user: currentUser/, 'the backend mounts the role-checked management mode');
  assert.match(auth, /editorial\.html\?tab=biography&own=1/, 'members keep the own-biography route');
});
