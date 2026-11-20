// Start current and baseline static servers; screenshots contain synthetic data only.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { PNG } = require('pngjs');
const currentURL = process.env.HISTORY_TEST_URL || 'http://127.0.0.1:8765';
const baselineURL = process.env.HISTORY_BASELINE_URL || 'http://127.0.0.1:8766';
const output = process.env.HISTORY_SCREENSHOT_DIR || path.join(require('node:os').tmpdir(), 'history-visual');
(async () => {
  const { default: pixelmatch } = await import('pixelmatch');
  const executable = process.env.CHROMIUM_PATH || (process.platform === 'linux' && fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({headless:true, ...(executable ? {executablePath:executable} : {}), args:['--no-sandbox']});
  fs.mkdirSync(output, {recursive:true});
  for (const width of [320,360,390,430,768,1024,1440,1920]) {
    const images = [];
    for (const [label, base] of [['baseline',baselineURL],['current',currentURL]]) {
      const page = await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
      await page.route('**/api/**', route => {
        const url = route.request().url();
        const record = {id:1,title:'测试史事',content:'这是用于验证版面的合成正文。'.repeat(8),date:'2026-11-20',grade:'八上'};
        return route.fulfill({json:url.includes('/records?type=zhengshi')?[record]:url.includes('/config/public')?{}:[]});
      });
      await page.goto(`${base}/index.html`);
      await page.locator('.timeline-event-copy').first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      const buffer = await page.screenshot({path:path.join(output,`${width}-${label}.png`)});
      images.push(PNG.sync.read(buffer));
      await page.close();
    }
    const diff = new PNG({width,height:900});
    const count = pixelmatch(images[0].data,images[1].data,diff.data,width,900,{threshold:0.1});
    fs.writeFileSync(path.join(output,`${width}-diff.png`),PNG.sync.write(diff));
    console.log(`${width}: ${(100*count/(width*900)).toFixed(2)}% pixels differ; inspect the images in ${output}`);
  }
  await browser.close();
})().catch(error => {console.error(error);process.exitCode=1});
