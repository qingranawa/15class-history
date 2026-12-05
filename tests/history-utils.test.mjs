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
test('shared reader creates safe nodes for links, legacy tags and untrusted HTML', async () => {
  const previous = globalThis.document;
  const node = (tag, text = '') => ({ tag, text, children: [], style: {}, append(...children) { this.children.push(...children); } });
  globalThis.document = {
    createDocumentFragment: () => node('fragment'),
    createTextNode: text => node('#text', text),
    createElement: tag => node(tag),
  };
  try {
    const readerSource = await readFile(new URL('../history/js/ui/reading-content.js', import.meta.url), 'utf8');
    const { readingContent } = await import('data:text/javascript;base64,' + Buffer.from(readerSource).toString('base64'));
    const result = readingContent('[b]粗[/b] **强** [safe](https://example.invalid) [bad](javascript:alert) <img src=x onerror=alert(1)>');
    const nodes = [];
    const walk = item => { nodes.push(item); for (const child of item.children) walk(child); };
    walk(result);
    assert.equal(nodes.filter(item => item.tag === 'strong').length, 2);
    assert.equal(nodes.filter(item => item.tag === 'a').length, 1);
    assert.equal(nodes.find(item => item.tag === 'a').href, 'https://example.invalid/');
    assert.equal(nodes.find(item => item.tag === 'a').rel, 'noopener noreferrer');
    assert.equal(nodes.filter(item => item.tag === 'img').length, 0);
    assert.ok(nodes.some(item => item.tag === '#text' && item.text.includes('[bad](javascript:alert)')));
    assert.ok(nodes.some(item => item.tag === '#text' && item.text.includes('<img src=x')));
    const start = performance.now();
    readingContent('['.repeat(40000));
    readingContent('[a]('.repeat(10000));
    assert.ok(performance.now() - start < 1000, 'malformed link input is processed without quadratic backtracking');
  } finally { globalThis.document = previous; }
});
