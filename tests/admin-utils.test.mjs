import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
const source = await readFile(new URL('../history/js/admin-utils.js', import.meta.url), 'utf8');
const context = { window: {}, URL, location: { href: 'https://example.test/admin.html' } };
runInNewContext(source, context);
const { safeFileUrl, escAttr, fmtDate } = context.window.adminUtils;
test('admin URL handling only permits HTTP(S)', () => {
  assert.equal(safeFileUrl('javascript:alert(1)'), '#');
  assert.equal(safeFileUrl('/document'), 'https://example.test/document');
});
test('admin attribute escaping and date fallbacks are safe', () => {
  assert.equal(escAttr('"<test>\''), '&quot;&lt;test&gt;&#39;');
  assert.equal(fmtDate('2026-11-20'), '2026-11-20');
  assert.equal(fmtDate('<bad>'), '&lt;bad&gt;');
});
