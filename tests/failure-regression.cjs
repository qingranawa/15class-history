const fs = require('node:fs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const baseURL = process.env.HISTORY_TEST_URL || 'http://127.0.0.1:8765';
(async () => {
  const executable = process.env.CHROMIUM_PATH || (process.platform === 'linux' && fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({headless:true, ...(executable ? {executablePath:executable} : {}), args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:320,height:800}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', route => route.fulfill({status:503,json:{error:'测试：服务暂不可用'}}));
  await page.route('https://cdn.jsdelivr.net/**', route => route.abort());
  await page.goto(`${baseURL}/index.html`);
  await page.getByText(/最新数据暂时不可用/).waitFor();
  await page.locator('[data-type="stats"]').click();
  await page.getByText(/图表加载失败/).waitFor();
  assert.ok(await page.locator('#statsSummary').count());
  await page.locator('[data-type="characters"]').click();
  const dialog = new Promise(resolve => page.once('dialog', async event => { const message=event.message(); await event.dismiss(); resolve(message); }));
  await page.locator('#graphToggleBtn').click();
  assert.match(await dialog, /图谱组件加载失败/);
  assert.equal(await page.locator('#graphModal').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
  await page.close();

  const malformed = await browser.newPage();
  await malformed.route('**/api/**', route => {
    const url = route.request().url();
    return route.fulfill({json:url.includes('/characters') ? {} : url.includes('/config/public') ? {} : []});
  });
  await malformed.goto(`${baseURL}/index.html`);
  await malformed.getByText(/最新数据暂时不可用/).waitFor();
  assert.ok(await malformed.evaluate(() => window.historyData.records.length > 0), 'fallback data must remain intact');
  await malformed.close();

  const restricted = await browser.newPage();
  const restrictedErrors = [];
  restricted.on('pageerror', error => restrictedErrors.push(error.message));
  await restricted.addInitScript(() => { Object.defineProperty(window, 'localStorage', {get() {throw new DOMException('blocked', 'SecurityError');}}); });
  await restricted.route('**/api/**', route => route.fulfill({json:route.request().url().includes('/config/public') ? {} : []}));
  await restricted.goto(`${baseURL}/index.html`);
  await restricted.locator('.error-state').waitFor();
  assert.deepEqual(restrictedErrors, []);
  await restricted.close();
  await browser.close();
  console.log('API fallback and dependency failure regressions passed');
})().catch(error => { console.error(error); process.exitCode=1; });
