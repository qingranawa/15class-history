import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const source = await readFile(new URL('../history/js/utils.js', import.meta.url), 'utf8');
const { formatContent, formatCalendarDate, calendarDateKey, sortByDate } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
test('calendar dates do not shift and invalid dates are rejected', () => {
  assert.equal(formatCalendarDate('2026-11-20'), '2026年11月20日');
  assert.equal(formatCalendarDate('2026-02-30'), '');
  assert.equal(formatCalendarDate('1'), '');
  assert.equal(formatCalendarDate('2026-02-30T12:00:00Z'), '');
  assert.equal(calendarDateKey('invalid'), null);
  assert.equal(calendarDateKey('2026-11-20'), 20261120);
  assert.deepEqual(sortByDate([{date:'2026-11-20'}, {date:'2026-11-18'}]).map(x => x.date), ['2026-11-18', '2026-11-20']);
});
test('untrusted content is escaped and supported tags nest', () => {
  assert.equal(formatContent('[b]粗[l]斜[/l][/b]\n<img src=x onerror=alert(1)>'), '<strong>粗<em>斜</em></strong><br>&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(formatContent('[unknown]<script>[/unknown]'), '[unknown]&lt;script&gt;[/unknown]');
  assert.equal(formatContent('" onmouseover="alert(1)'), '&quot; onmouseover=&quot;alert(1)');
});
test('deep and long input terminates safely', () => {
  const result = formatContent('[b]'.repeat(10000) + '<x>' + '[/b]'.repeat(10000));
  assert.ok(result.includes('&lt;x&gt;'));
});
