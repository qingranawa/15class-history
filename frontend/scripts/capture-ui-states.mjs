import { chromium, expect } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { visualResponse } from './visual-fixtures.mjs';

const origin = process.env.UI_REVIEW_URL ?? 'http://127.0.0.1:4174';
const output = new URL('../.ui-review/states/', import.meta.url);
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
const results = [];
for (const [width, height] of [[395, 651], [1440, 900]]) {
  for (const colorScheme of ['dark', 'light']) {
    const page = await browser.newPage({ viewport: { width, height }, colorScheme });
    let state = 'normal';
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    await page.route((url) => url.origin === origin && url.pathname.startsWith('/api/'), async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/records' && state === 'loading') { await pending; }
      if (path === '/api/records' && state === 'error') return route.fulfill({ status: 503, json: { error: '验收故障' } });
      const data = visualResponse(route.request().url());
      return route.fulfill({ status: data === undefined ? 404 : 200, json: data ?? { error: '未找到验收数据' } });
    });
    async function shot(name) {
      await page.screenshot({ path: fileURLToPath(new URL(`${name}-${width}-${colorScheme}.png`, output)), animations: 'disabled' });
    }
    state = 'loading';
    await page.goto(`${origin}/?view=zhengshi`);
    await expect(page.getByRole('status', { name: '正在加载史事' })).toBeVisible();
    await page.getByRole('status', { name: '正在加载史事' }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot('loading');
    state = 'normal'; release();
    await expect(page.getByRole('link', { name: /开篇记.*阅读全文/ })).toBeVisible();
    await page.getByRole('link', { name: /开篇记.*阅读全文/ }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot('normal');
    await page.goto(`${origin}/?view=topics`);
    await expect(page.getByRole('heading', { name: '此卷尚无专题' })).toBeVisible();
    await page.getByRole('heading', { name: '此卷尚无专题' }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot('empty');
    state = 'error';
    await page.goto(`${origin}/?view=stats`);
    await expect(page.getByRole('alert')).toContainText('统计加载失败');
    await page.getByRole('alert').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot('error');
    state = 'normal';
    await page.getByRole('button', { name: '重试' }).click();
    await expect(page.getByRole('tab', { name: '人物榜' })).toBeVisible();
    await page.goto(`${origin}/history/login.html?redirect=%2Faccount`);
    await expect(page).toHaveURL(/\/login\?redirect=/);
    await expect(page.getByRole('heading', { name: '15班史记' })).toBeVisible();
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await page.getByRole('button', { name: '显示密码' }).click();
    await expect(page.locator('input[name=password]')).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: '隐藏密码' }).click();
    const dimensions = await page.evaluate(() => ({ width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth, height: document.documentElement.clientHeight,
      scrollHeight: document.documentElement.scrollHeight }));
    results.push({ viewport: `${width}x${height}`, colorScheme, login: dimensions });
    await page.close();
  }
}
await browser.close();
await writeFile(new URL('results.json', output), JSON.stringify(results, null, 2));
console.log('浏览器状态及登录交互检查完成。');
