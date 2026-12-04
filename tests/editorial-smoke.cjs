const fs = require('node:fs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const baseURL = process.env.HISTORY_TEST_URL || 'http://127.0.0.1:8765';

(async () => {
  const executable = process.env.CHROMIUM_PATH || (process.platform === 'linux' && fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({ headless: true, ...(executable ? { executablePath: executable } : {}), args: ['--no-sandbox'] });
  for (const width of [320, 390, 768, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => localStorage.setItem('admin_token', 'test-token'));
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/**', route => route.fulfill({ json: route.request().url().includes('/auth/me')
      ? { id: 1, username: 'synthetic-committee', role: 'SupervisorGeneral', accessLevel: 4, rosterVerified: false }
      : [] }));
    await page.goto(`${baseURL}/editorial.html?embedded=1`);
    await page.locator('[data-tab="committee"]').waitFor();
    await page.locator('#editorForm').waitFor();
    await page.locator('[data-tab="access"]').click();
    await page.getByText('批量调整史事等级').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `page overflow at ${width}px`);
    assert.deepEqual(errors, []);
    console.log(`editorial ${width}: passed`);
    await page.close();
  }
  const publicPage = await browser.newPage({ viewport: { width: 320, height: 850 } });
  publicPage.setDefaultTimeout(8000);
  await publicPage.addInitScript(() => localStorage.setItem('site_token', 'synthetic-member'));
  await publicPage.route('**/api/**', route => {
    const url = route.request().url();
    const data = url.includes('/auth/me')
      ? { id: 2, username: 'synthetic-member', role: 'user', accessLevel: 0 }
      : url.includes('/biographies/me')
        ? { id: 1, revision: 1, title: 'Synthetic own biography', body: 'private test biography', related_record_ids: [], character_id: null, access_level: 0, status: 'published' }
        : [];
    return route.fulfill({ json: data });
  });
  await publicPage.goto(`${baseURL}/editorial.html?own=1&tab=biography`);
  await publicPage.locator('[data-tab="biography"]').waitFor();
  await publicPage.getByText('Synthetic own biography').waitFor();
  assert.equal(await publicPage.locator('[data-tab]').count(), 1, 'own mode exposes only the member biography tab');
  assert.equal(await publicPage.locator('#editorForm').count(), 1, 'authenticated member reaches their own biography editor');
  await publicPage.close();
  await browser.close();
})().catch(error => { console.error(error); process.exitCode = 1; });
