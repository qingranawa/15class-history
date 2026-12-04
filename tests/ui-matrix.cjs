// All responses and screenshots in this matrix use synthetic data only.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, firefox, webkit } = require('playwright');
const engine = process.env.PLAYWRIGHT_BROWSER || 'chromium';
const kind = { chromium, firefox, webkit }[engine];
if (!kind) throw new Error(`unsupported engine ${engine}`);
const base = process.env.HISTORY_TEST_URL || 'http://127.0.0.1:8765';
const output = process.env.UI_MATRIX_OUTPUT || '/tmp/15class-ui-matrix';
const widths = process.env.UI_MATRIX_WIDTH ? [Number(process.env.UI_MATRIX_WIDTH)] : [320, 375, 390, 430, 768, 1440];
const schemes = process.env.UI_MATRIX_SCHEME ? [process.env.UI_MATRIX_SCHEME] : ['light', 'dark'];
const record = { id: 10, title: '合成史事', content: '合成史事正文。', grade: '八上', type: 'zhengshi', date: '2026-04-02', status: 'approved', notes: '合成注释', honorific: '', access_level: 0 };
const person = { id: 7, name: '合成人物', nicknames: [], description: '合成人物简介' };
async function installFixture(page, role) {
  if (role !== 'guest') await page.addInitScript(() => { localStorage.setItem('site_token', 'synthetic'); localStorage.setItem('admin_token', 'synthetic'); });
  await page.route('**/data.js*', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: 'var historyData={records:[]};var extraHistory={records:[]};var dramaHistory={records:[]};var characters=[];' }));
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    const endpoint = url.pathname.replace(/^\/api/, '');
    let result = [];
    if (endpoint === '/auth/me') {
      if (role === 'guest') return route.fulfill({ status: 401, json: { error: 'synthetic guest' } });
      result = { id: 1, username: 'synthetic-user', role: role === 'admin' ? 'Chairperson' : 'user', accessLevel: 1, rosterVerified: true };
    } else if (endpoint === '/characters') result = [person];
    else if (endpoint === '/records') result = url.searchParams.get('type') && url.searchParams.get('type') !== 'zhengshi' ? [] : [record];
    else if (endpoint === '/records/10') result = record;
    else if (endpoint === '/biographies') result = [{ id: 2, character_id: 7, title: '合成人物列传', body: '合成列传正文。', related_record_ids: [10], status: 'published', access_level: 0 }];
    else if (endpoint === '/biographies/me') result = { id: 2, character_id: 7, title: '合成人物列传', body: '合成列传正文。', related_record_ids: [10], revision: 1, status: 'published', access_level: 0 };
    else if (endpoint === '/committee-history') result = [{ id: 3, title: '合成委员会史', event_date: '2026-04-02', body: '合成委员会正文。', status: 'published', access_level: 0 }];
    else if (endpoint === '/committee-history/3') result = { id: 3, title: '合成委员会史', event_date: '2026-04-02', body: '合成委员会正文。', status: 'published', access_level: 0 };
    else if (endpoint === '/timeline') result = [{ id: 4, title: record.title, event_date: record.date, source_type: 'record', source_id: 10, summary: '合成年表摘要' }];
    else if (endpoint === '/topics') result = [{ id: 5, title: '合成专题', summary: '合成专题简介。', status: 'published', access_level: 0, records: [record] }];
    else if (endpoint === '/config') result = {};
    return route.fulfill({ status: 200, json: result });
  });
}
(async () => {
  fs.mkdirSync(output, { recursive: true });
  const executable = engine === 'chromium' && fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined;
  const browser = await kind.launch({ headless: true, ...(executable ? { executablePath: executable } : {}), ...(engine === 'chromium' ? { args: ['--no-sandbox'] } : {}) });
  let failures = 0;
  try {
    for (const scheme of schemes) for (const width of widths) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: scheme });
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      try {
        await installFixture(page, 'guest');
        await page.goto(`${base}/`);
        const select = async type => { await page.locator('#viewFilterToggle').click(); await page.locator(`[data-type="${type}"]`).click(); };
        await select('biographies');
        await page.locator('[data-open-kind="biography"]').first().click();
        await page.locator('#sectionReader:not(.hidden)').waitFor();
        await page.locator('#sectionReader').screenshot({ path: path.join(output, `${engine}-${scheme}-${width}-biography.png`) });
        await page.locator('#sectionReader .record-reader__back').click();
        await select('committee');
        await page.locator('[data-open-kind="committee"]').first().waitFor();
        await select('timeline');
        await page.locator('form[data-filter]').waitFor();
        await select('topics');
        await page.locator('[data-open-kind="topic"]').first().click();
        await page.locator('[data-open-kind="record"]').first().click();
        await page.locator('#recordModal:not(.hidden)').waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no horizontal page overflow');
        assert.deepEqual(errors, []);
        console.log(`${engine} ${scheme} ${width}: public flow passed`);
      } catch (error) { failures += 1; console.error(`${engine} ${scheme} ${width}: ${error.message}`); }
      finally { await page.close(); }
    }
  } finally { await browser.close(); }
  if (failures) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
