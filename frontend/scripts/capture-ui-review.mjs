import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { visualResponse } from './visual-fixtures.mjs';

const stage = process.argv[2] ?? 'after';
const origin = process.env.UI_REVIEW_URL ?? 'http://127.0.0.1:4174';
const out = new URL(`../.ui-review/${stage}/`, import.meta.url);
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
const measurements = [];
const widths = stage === 'before' ? [[395,651],[1440,900]] : [[320,568],[395,651],[390,844],[768,1024],[1280,720],[1440,900],[1920,1080]];
const views = [['timeline','/?view=timeline'], ['people','/?view=characters'], ['stats','/?view=stats'],
  ['login', stage === 'before' ? '/login.html' : '/login']];
async function makePage(width, height, colorScheme) {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme });
  page.setDefaultTimeout(4000);
  await page.route((url) => url.origin === origin && url.pathname.startsWith('/api/'), async (route) => {
    const response = visualResponse(route.request().url());
    if (response === undefined) return route.fulfill({ status: 404, json: { error: '未找到验收数据' } });
    return route.fulfill({ json: response });
  });
  return page;
}
async function snapshot(page, name) {
  await page.screenshot({ path: fileURLToPath(new URL(`${name}.png`, out)), animations: 'disabled' });
}
for (const [width, height] of widths) {
  for (const theme of ['dark','light']) {
    const page = await makePage(width, height, theme);
    const representative = [395, 1440].includes(width);
    for (const [name, path] of views) {
      await page.goto(origin + path);
      await page.locator('#app-root').waitFor();
      const ready = { timeline: '.chapter-controls', people: '.archive-sort', stats: '.archive-stats', login: stage === 'before' ? '.login-card' : '.auth-layout' }[name];
      await page.locator(ready).waitFor();
      await page.waitForTimeout(250);
      if (representative) {
        const surface = page.locator('.chapter-section, .archive-stats, .archive-person-grid, .archive-sort').first();
        if (name !== 'login' && await surface.count()) await surface.evaluate((element) => window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - 80));
        await snapshot(page, `${name}-${width}-${theme}`);
      }
      const dimensions = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth, scrollHeight: document.documentElement.scrollHeight,
        clientHeight: document.documentElement.clientHeight }));
      measurements.push({ name, width, height, theme, ...dimensions });
      if (!representative) continue;
      if (name === 'timeline') {
        const trigger = page.getByRole('combobox', { name: '学期' });
        if (await trigger.count()) { await trigger.click(); await snapshot(page, `timeline-select-${width}-${theme}`); await page.keyboard.press('Escape'); }
      }
      if (name === 'people') {
        const trigger = page.getByRole('combobox', { name: '人物排序方式' });
        if (await trigger.count()) { await trigger.click(); await snapshot(page, `people-select-${width}-${theme}`); await page.keyboard.press('Escape'); }
      }
      if (name === 'stats') {
        for (const label of ['字数分布','时间分布']) {
          const tab = page.getByRole('tab', { name: label });
          if (await tab.count()) { await tab.click(); await snapshot(page, `stats-${label}-${width}-${theme}`); }
        }
      }
      if (name === 'login') {
        await page.getByRole('tab', { name: '注册' }).click();
        await snapshot(page, `register-${width}-${theme}`);
      }
    }
    if (representative) {
      await page.goto(origin + '/'); await page.waitForTimeout(450);
      const search = page.getByRole('button', { name: /搜索全部史事/ });
      if (await search.count()) {
        await search.click(); await page.waitForTimeout(350);
        await snapshot(page, `search-${width}-${theme}`);
        const category = page.getByRole(stage === 'before' ? 'button' : 'radio', { name: /^(年级|按年级)$/ });
        if (await category.count()) {
          await category.click(); await snapshot(page, `search-category-${width}-${theme}`);
          if (stage !== 'before') {
            const select = page.getByRole('combobox', { name: '筛选学期' });
            await select.click(); await snapshot(page, `search-select-${width}-${theme}`);
            await page.keyboard.press('Escape');
          }
        }
        await page.keyboard.press('Escape');
      }
      const random = page.getByRole('button', { name: /随机品读/ });
      if (await random.count()) { await random.click(); await page.waitForTimeout(350); await snapshot(page, `random-${width}-${theme}`); }
    }
    await page.close();
  }
}
await browser.close();
await writeFile(new URL('measurements.json', out), JSON.stringify(measurements, null, 2));
console.log(`Captured ${stage} in ${out.pathname}`);
