const fs = require('node:fs');
// Start a local static server rooted at history/ before running this test.
const { chromium, firefox, webkit } = require('playwright');
const baseURL = process.env.HISTORY_TEST_URL || 'http://127.0.0.1:8765';
const availableBrowsers = [
  ['chromium', chromium, { ...(process.env.CHROMIUM_PATH || (process.platform === 'linux' && fs.existsSync('/usr/bin/chromium')) ? { executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' } : {}), args: ['--no-sandbox'] }],
  ['firefox', firefox, {}],
  ['webkit', webkit, {}],
];
const requestedEngines = process.env.HISTORY_TEST_ENGINES?.split(',').map(name => name.trim()).filter(Boolean);
const browsers = requestedEngines
  ? availableBrowsers.filter(([name]) => requestedEngines.includes(name))
  : availableBrowsers;

(async () => {
  let failures = 0;
  let testedEngines = 0;
  for (const [name, engine, options] of browsers) {
    let browser;
    try {
      browser = await engine.launch({ headless: true, ...options });
    } catch (error) {
      console.log(name, 'unavailable:', error.message.split('\n')[0]);
      continue;
    }
    testedEngines++;
    for (const width of [320, 360, 390, 430, 768, 1024, 1440, 1920]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/api/**', route => {
        const url = route.request().url();
        const record = { id: 1, title: '测试史事', content: '[b]正文[/b]' + '长篇正文测试'.repeat(250), date: '2026-11-20', grade: '八上' };
        const character = { name: '测试人物', nicknames: [], desc: '档案' };
        const body = url.includes('/records?type=zhengshi') ? [record]
          : url.includes('/characters') ? [character]
          : url.includes('/config/public') ? {} : [];
        return route.fulfill({ json: body });
      });
      try {
        await page.goto(`${baseURL}/index.html`, { waitUntil: 'domcontentloaded' });
        const checkSortAlignment = async container => {
          const geometry = await page.locator(container).evaluate(node => {
            const select = node.querySelector('select').getBoundingClientRect();
            const button = node.querySelector('.sort-order-btn').getBoundingClientRect();
            return { selectHeight: select.height, buttonHeight: button.height, topDelta: Math.abs(select.top - button.top) };
          });
          if (Math.abs(geometry.selectHeight - 44) > 1 || Math.abs(geometry.buttonHeight - 44) > 1 || geometry.topDelta > 1) {
            throw new Error('Sort control alignment: ' + JSON.stringify(geometry));
          }
        };
        const card = page.locator('.timeline-event-copy').first();
        await card.waitFor({ timeout: 10000 });
        await checkSortAlignment('#recordSortContainer');
        const preview = card.locator('.content');
        await page.waitForFunction(() => document.querySelector('.timeline-event-copy .content')?.classList.contains('is-overflowing'));
        if ((await preview.textContent()).endsWith('……')) throw new Error('Artificial ellipsis');
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
        await card.focus();
        await page.keyboard.press('Enter');
        await page.locator('#recordModal:not(.hidden)').waitFor();
        const backgroundInert = await page.locator('#mainContent').evaluate(node => node.inert);
        const reader = page.locator('#recordModal');
        const geometry = await reader.evaluate(node => {
          const box = node.getBoundingClientRect();
          const scroll = node.querySelector('.record-reader__scroll');
          const toolbar = node.querySelector('.record-reader__toolbar');
          const before = toolbar.getBoundingClientRect().top;
          scroll.scrollTop = scroll.scrollHeight;
          return {
            fullscreen: Math.abs(box.left) < 1 && Math.abs(box.top) < 1 && Math.abs(box.width - innerWidth) < 1 && Math.abs(box.height - innerHeight) < 1,
            scrollable: scroll.scrollTop > 0,
            fixedToolbar: Math.abs(toolbar.getBoundingClientRect().top - before) < 1,
            noOverlay: !node.querySelector('.modal-overlay')
          };
        });
        if (Object.values(geometry).some(value => !value)) throw new Error(JSON.stringify(geometry));
        await page.keyboard.press('Escape');
        const closed = await page.locator('#recordModal').evaluate(node => node.classList.contains('hidden'));
        const focus = await card.evaluate(node => node === document.activeElement);
        await page.locator('#viewFilterToggle').click();
        await page.locator('[data-type="characters"]').click();
        if (await page.locator('#viewFilter').evaluate(node => node.open)) throw new Error('Filter did not close');
        if (!(await page.locator('#viewFilterCurrent').innerText()).includes('人物')) throw new Error('Filter label did not update');
        await page.locator('.character-card').first().waitFor();
        await checkSortAlignment('#characterSortContainer');
        await page.goBack();
        await page.locator('.timeline-event-copy').first().waitFor();
        if (overflow || !backgroundInert || !closed || !focus || errors.length) {
          throw new Error(JSON.stringify({ overflow, backgroundInert, closed, focus, errors }));
        }
        console.log(`${name} ${width}: passed`);
      } catch (error) {
        failures++;
        console.error(`${name} ${width}: failed`, error.message);
      } finally {
        await page.close();
      }
    }
    await browser.close();
  }
  const minimumEngines = requestedEngines ? new Set(requestedEngines).size : 2;
  if (testedEngines < minimumEngines) {
    console.error(`Only ${testedEngines} browser engine(s) available; ${minimumEngines} were requested.`);
    failures++;
  }
  if (failures) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
