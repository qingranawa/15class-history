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
const requestedWidth = process.env.UI_MATRIX_WIDTH?.trim();
const widths =
  requestedWidth && requestedWidth !== "all"
    ? [Number(requestedWidth)]
    : [320, 375, 390, 430, 768, 1440];
assert.ok(
  widths.every((width) => Number.isInteger(width) && width > 0),
  `invalid UI_MATRIX_WIDTH: ${process.env.UI_MATRIX_WIDTH}`,
);
const matrixHeight = Number(process.env.UI_MATRIX_HEIGHT || 900);
assert.ok(
  Number.isInteger(matrixHeight) && matrixHeight >= 240 && matrixHeight <= 3000,
  `invalid UI_MATRIX_HEIGHT: ${matrixHeight}`,
);
const requestedScheme = process.env.UI_MATRIX_SCHEME?.trim();
const schemes =
  requestedScheme && requestedScheme !== "all"
    ? [requestedScheme]
    : ["light", "dark"];
assert.ok(
  schemes.every((scheme) => ["light", "dark"].includes(scheme)),
  `invalid UI_MATRIX_SCHEME: ${process.env.UI_MATRIX_SCHEME}`,
);
const record = { id: 10, title: '合成史事', content: '合成史事正文。', grade: '八上', type: 'zhengshi', date: '2026-04-02', status: 'approved', notes: '合成注释', honorific: '', access_level: 0 };
const secondRecord = { ...record, id: 11, title: '第二条合成史事' };
const person = { id: 7, name: '合成人物', nicknames: [], description: '合成人物简介' };
async function installFixture(page, role) {
  const biography = { id: 2, character_id: 7, title: "合成人物列传", body: "合成列传正文。", related_record_ids: [10], revision: 1, status: "published", access_level: 0 };
  if (role !== 'guest') await page.addInitScript(() => { localStorage.setItem('site_token', 'synthetic'); localStorage.setItem('admin_token', 'synthetic'); });
  await page.route('**/data.js*', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: 'var historyData={records:[]};var extraHistory={records:[]};var dramaHistory={records:[]};var characters=[];' }));
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const endpoint = url.pathname.replace(/^\/api/, '');
    let result = [];
    if (endpoint === '/auth/me') {
      if (role === 'guest') return route.fulfill({ status: 401, json: { error: 'synthetic guest' } });
      result = { id: 1, username: 'synthetic-user', role: role === 'admin' ? 'Chairperson' : 'user', accessLevel: role === 'admin' ? 5 : role === 'unverified' ? 0 : 1, rosterVerified: role !== 'unverified' };
    } else if (endpoint === '/characters') result = [person];
    else if (endpoint === '/records') result = url.searchParams.get('type') && url.searchParams.get('type') !== 'zhengshi' ? [] : [record];
    else if (endpoint === '/records/10') result = record;
    else if (endpoint === '/records/10/relations') result = [{ relation_type: '后续', target_record_id: 11, title: secondRecord.title }];
    else if (endpoint === '/records/11') result = secondRecord;
    else if (endpoint === '/biographies') result = [{ id: 2, character_id: 7, person_name: '合成人物', title: '合成人物列传', body: '合成列传正文。', related_record_ids: [10], status: 'published', access_level: 0 }];
    else if (endpoint === '/biographies/me') result = biography;
    else if (endpoint === '/roster/meta') result = { revision: 1, count: 1 };
    else if (endpoint === '/roster') result = [{ exam_no: '0424251558', legal_name: person.name, username: 'synthetic-owner',
      bound_at: '2026-04-02', activation_attempts: 0, revision: 1, character_id: null, biography_id: 2,
      biography_character_id: null, biography_revision: 1 }];
    else if (endpoint === '/roster/0424251558/character') {
      assert.equal(route.request().method(), 'POST');
      assert.deepEqual(route.request().postDataJSON(), { characterId: 7, biographyRevision: 1 });
      assert.equal(route.request().headers()['if-match'], '"1"');
      result = { message: '人物归属已更新', revision: 2 };
    }
    else if (endpoint === '/biographies/2' && route.request().method() === 'PUT') {
      const values = route.request().postDataJSON();
      Object.assign(biography, { title: values.title, body: values.body, revision: biography.revision + 1 });
      result = biography;
    }
    else if (endpoint === '/committee-history') result = [{ id: 3, title: '合成委员会史', event_date: '2026-04-02', body: '合成委员会正文。'.repeat(40), status: 'published', access_level: 0, revision: 1 }, ...(role === 'admin' ? [{ id: 6, title: '第二条委员会史', event_date: '2026-04-03', body: '第二条完整正文', status: 'draft', access_level: 0, revision: 1 }] : [])];
    else if (endpoint === '/committee-history/3') result = { id: 3, title: '合成委员会史', event_date: '2026-04-02', body: '合成委员会正文。'.repeat(40), status: 'published', access_level: 0 };
    else if (endpoint === '/timeline') result = [
      { id: 6, title: '合成委员会史', event_date: '2025-04-02', source_type: 'committee_history', source_id: 3, summary: '合成来源摘要' },
      { id: 4, title: record.title, event_date: record.date, source_type: 'record', source_id: 10, summary: '合成年表摘要' },
    ].filter(item => !url.searchParams.get('source') || item.source_type === url.searchParams.get('source'));
    else if (endpoint === '/topics') result = [{ id: 5, title: '合成专题', summary: '合成专题简介。', status: 'published', access_level: 0, records: [record] }];
    else if (endpoint === '/config') result = {};
    return route.fulfill({ status: 200, json: result });
  });
}
async function capture(page, name, modal = false) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(async () => {
    const finite = document.getAnimations().filter(animation => animation.playState === 'running' && Number.isFinite(animation.effect?.getComputedTiming().endTime));
    await Promise.race([
      Promise.all(finite.map(animation => animation.finished.catch(() => {}))),
      new Promise(resolve => setTimeout(resolve, 1500)),
    ]);
  });
  const options = { path: path.join(output, name), animations: 'disabled' };
  if (modal) await page.locator('#sectionReader').screenshot(options);
  else await page.screenshot({ ...options, fullPage: true });
}
async function verifyBiographyDisplay(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
  const body = '[b]传统加粗[/b] **加粗** `代码` [链接](https://example.invalid/) [邮件](mailto:writer@example.invalid) [l]传统斜体[/l]\n下一行 <script>blocked</script>';
  try {
    await installFixture(page, 'guest');
    await page.route('**/api/biographies', route => route.fulfill({ status: 200, json: [
      { id: 8, character_id: null, title: '合成独立标题', body, status: 'published' },
    ] }));
    await page.goto(`${base}/?view=biographies`);
    const card = page.locator('[data-open-kind="biography"][data-open-id="8"]');
    await page.getByRole('heading', { name: '待核验的历史列传' }).waitFor();
    await card.getByRole('heading', { name: '合成独立标题' }).waitFor();
    await capture(page, `${engine}-unverified-history.png`);
    assert.match(await card.textContent(), /合成独立标题/);
    await card.click();
    const detail = page.locator('#sectionReader:not(.hidden)');
    await detail.waitFor();
    assert.equal(await detail.locator('strong').count(), 2, 'legacy tags and Markdown bold render');
    assert.equal(await detail.locator('code').textContent(), '代码');
    assert.equal(await detail.locator('a[href="https://example.invalid/"]').count(), 1);
    assert.equal(await detail.locator('a').count(), 1, 'unsupported destinations remain text');
    assert.match(await detail.locator('.content').textContent(), /\[邮件\]\(mailto:writer@example.invalid\)/);
    assert.equal(await detail.locator('em').textContent(), '传统斜体');
    assert.equal(await detail.locator('script').count(), 0, 'raw HTML is not executed');
    assert.match(await detail.locator('.content').textContent(), /<script>blocked<\/script>/);
    assert.ok(await detail.locator('.content br').count() > 0, 'line breaks are retained');
    await page.route('**/api/records/10', route => route.fulfill({ json: { ...record, content: body } }));
    await page.goto(`${base}/?view=timeline`);
    await page.locator('[data-items] [data-open-kind="record"]').first().click();
    const recordBody = page.locator('#recordModal:not(.hidden) #modalDetailCard .content');
    await recordBody.waitFor();
    assert.equal(await recordBody.locator('strong').count(), 2, 'ordinary record shares the content renderer');
    assert.equal(await recordBody.locator('a[href="https://example.invalid/"]').count(), 1);
    assert.equal(await recordBody.locator('script').count(), 0);
    assert.match(await recordBody.textContent(), /<script>blocked<\/script>/);
    console.log(`${engine} unbound biography and safe content: passed`);
  } finally { await page.close(); }
}
async function verifyRecordFailure(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
  let releaseFirst;
  const firstGate = new Promise(resolve => { releaseFirst = resolve; });
  let firstStarted;
  const started = new Promise(resolve => { firstStarted = resolve; });
  let requests = 0;
  try {
    await installFixture(page, 'guest');
    await page.route('**/api/records/10', async route => {
      requests += 1;
      if (requests === 1) { firstStarted(); await firstGate; return route.fulfill({ status: 503, json: { error: 'synthetic failure' } }); }
      if (requests === 3) return route.fulfill({ status: 503, json: { error: 'synthetic failure' } });
      return route.fulfill({ status: 200, json: record });
    });
    await page.goto(`${base}/?view=timeline`);
    const card = page.locator('[data-items] [data-open-kind="record"]').first();
    await card.waitFor();
    const original = await card.textContent();
    await card.click();
    await started;
    await card.click();
    await page.locator('#recordModal:not(.hidden)').waitFor();
    const lateFailure = page.waitForResponse(response => response.url().endsWith('/api/records/10') && response.status() === 503);
    releaseFirst();
    await lateFailure;
    await page.locator('#recordModal .record-reader__back').click();
    await page.locator('#recordModal').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => !new URL(location.href).searchParams.has('readingRecord'));
    assert.equal(await card.textContent(), original, 'late failure does not replace card text');
    assert.equal(await page.locator('.reading-record-error').count(), 0, 'late failure does not show an error');
    await card.click();
    const error = page.locator('.reading-record-error[role="status"]');
    await error.waitFor();
    assert.equal(await card.textContent(), original, 'current failure preserves date, title and summary');
    await card.click();
    await page.locator('#recordModal:not(.hidden)').waitFor();
    assert.equal(await error.count(), 0, 'retry clears the error and opens the reader');
    console.log(`${engine} record failure race and retry: passed`);
  } finally { releaseFirst(); await page.close(); }
}
async function verifyRelatedLoadRetry(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
  let attempts = 0;
  try {
    await installFixture(page, 'guest');
    await page.route('**/api/records/10', route => {
      attempts += 1;
      return attempts === 1 ? route.fulfill({ status: 503, json: { error: 'synthetic failure' } }) : route.fulfill({ json: record });
    });
    await page.goto(`${base}/?view=biographies`);
    const card = page.locator('[data-open-kind="biography"]').first();
    const original = await card.textContent();
    await card.click();
    const related = page.locator('#sectionReader [data-related]');
    await related.getByText('部分关联史事加载失败。').waitFor();
    assert.equal(await card.textContent(), original, 'failed related request preserves original card');
    await related.getByRole('button', { name: '重试' }).click();
    await related.getByRole('button', { name: record.title, exact: true }).waitFor();
    assert.equal(attempts, 2, 'retry requests the related record again');
  } finally { await page.close(); }
}
async function verifyPartialRelatedLoadRetry(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
  let firstRequests = 0, secondRequests = 0;
  try {
    await installFixture(page, 'guest');
    await page.route('**/api/biographies', route => route.fulfill({ json: [{ id: 2, character_id: 7,
      person_name: '合成人物', title: '合成人物列传', body: '正文', related_record_ids: [10, 11], status: 'published' }] }));
    await page.route('**/api/records/10', route => { firstRequests++; return route.fulfill({ json: record }); });
    await page.route('**/api/records/11', route => {
      secondRequests++;
      return secondRequests === 1 ? route.fulfill({ status: 503, json: { error: 'synthetic failure' } }) : route.fulfill({ json: secondRecord });
    });
    await page.goto(`${base}/?view=biographies`);
    await page.locator('[data-open-kind="biography"]').first().click();
    const related = page.locator('#sectionReader [data-related]');
    await related.getByRole('button', { name: record.title, exact: true }).waitFor();
    await related.getByRole('button', { name: '重试' }).click();
    await related.getByRole('button', { name: secondRecord.title }).waitFor();
    assert.equal(await related.getByRole('button', { name: record.title, exact: true }).count(), 1, 'previously loaded card remains');
    assert.equal(firstRequests, 1, 'retry only loads failed associations');
    assert.equal(secondRequests, 2);
  } finally { await page.close(); }
}
function contrastRatio(color, background) {
  const luminance = css => {
    const rgb = css.match(/\d+(?:\.\d+)?/g).slice(0, 3).map(value => Number(value) / 255)
      .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
  };
  const a = luminance(color), b = luminance(background);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}
async function assertButtonContrast(button) {
  const colors = await button.evaluate(node => {
    const css = getComputedStyle(node);
    return { foreground: css.color, background: css.backgroundColor };
  });
  assert.ok(contrastRatio(colors.foreground, colors.background) >= 4.5, 'primary action contrast');
}
async function verifyRelatedRecord(page) {
  const button = page.locator('#sectionReader [data-related] button');
  await button.waitFor();
  await button.evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => {}))); });
  const style = await button.evaluate(node => {
    const css = getComputedStyle(node);
    return { color: css.color, background: css.backgroundColor, opacity: Number(css.opacity), disabled: node.disabled };
  });
  assert.ok(contrastRatio(style.color, style.background) >= 4.5, 'related record text contrast');
  assert.equal(style.opacity, 1, 'related record animation is finished');
  assert.equal(style.disabled, false, 'related record is interactive');
  await page.locator('#sectionReader .record-reader__back').focus();
  await page.keyboard.press('Tab');
  assert.equal(await button.evaluate(node => document.activeElement === node), true, 'keyboard reaches related record');
  assert.notEqual(await button.evaluate(node => getComputedStyle(node).outlineStyle), 'none', 'keyboard focus is visible');
}
async function verifyMemberAndAdmin(browser, scheme, width, prefix) {
  const unverified = await browser.newPage({
    viewport: { width, height: matrixHeight },
    colorScheme: scheme,
  });
  try {
    await installFixture(unverified, 'unverified');
    await unverified.goto(`${base}/?view=biographies`);
    await unverified.locator('[data-open-kind="biography"]').first().waitFor();
    assert.equal(await unverified.locator('.reading-section .reading-own-entry').count(), 0, 'unverified user has no own-biography entry');
  } finally { await unverified.close(); }
  const member = await browser.newPage({
    viewport: { width, height: matrixHeight },
    colorScheme: scheme,
  });
  try {
    await installFixture(member, 'member');
    await member.goto(`${base}/?view=biographies`);
    const columnEntry = member.locator('.reading-section').getByRole('link', { name: '编辑本人列传' });
    await columnEntry.waitFor();
    assert.equal(await columnEntry.getAttribute('href'), 'editorial.html?tab=biography&own=1');
    await member.goto(`${base}/account.html`);
    const entry = member.getByRole('link', { name: '编辑本人列传' });
    await entry.waitFor();
    await capture(member, `${prefix}-member-account.png`);
    await entry.click();
    await member.waitForLoadState('load');
    await member.locator('#editorForm textarea[name="body"]').waitFor();
    assert.equal(await member.getByRole('heading', { name: '本人列传', exact: true }).count(), 1, 'one page title');
    assert.equal(await member.locator('#tabs').isVisible(), false, 'no redundant single-tab navigation');
    assert.equal(await member.getByRole('link', { name: '返回账户', exact: true }).isVisible(), true, 'account return is visible');
    const writingArea = member.locator('#editorForm textarea[name="body"]');
    const writingHeight = await writingArea.evaluate(node => node.getBoundingClientRect().height);
    assert.ok(writingHeight >= 240, `comfortable writing area: ${writingHeight}px`);
    const fieldColors = await writingArea.evaluate(node => { const style = getComputedStyle(node); return [style.borderTopColor, style.backgroundColor]; });
    assert.ok(contrastRatio(...fieldColors) >= 3, 'writing field boundary contrast');
    await member.locator('#showMyBiographyRevisions').click();
    await member.locator('#biographyRevisions').getByText('暂无修订记录。').waitFor();
    assert.equal(await member.locator('#biographyRevisions h2').evaluate(node => document.activeElement === node), true, 'revision result receives focus');
    assert.equal(await member.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'own editor does not overflow');
    await assertButtonContrast(member.locator('#editorForm button[type="submit"]'));
    await capture(member, `${prefix}-member-edit.png`);
    await member.locator('#editorForm textarea[name="body"]').fill('合成本人编辑正文');
    await member.route('**/api/biographies/2', route => route.request().method() === 'PUT'
      ? route.fulfill({ status: 503, json: { error: '合成保存失败' } }) : route.fallback());
    await member.locator('#editorForm button[type="submit"]').click();
    await member.locator('#notice.error').getByText('合成保存失败').waitFor();
    assert.equal(await member.locator('#workspace').evaluate(node => node.inert), false, 'failed save unlocks workspace');
    assert.equal(await member.locator('#editorForm textarea[name="body"]').inputValue(), '合成本人编辑正文', 'failed save preserves text');
    await member.unroute('**/api/biographies/2');
    let releaseSave;
    const saveGate = new Promise(resolve => { releaseSave = resolve; });
    const holdSave = async route => {
      if (route.request().method() === 'PUT') await saveGate;
      await route.fallback();
    };
    await member.route('**/api/biographies/2', holdSave);
    const save = member.waitForResponse(response => response.url().endsWith('/api/biographies/2') && response.request().method() === 'PUT');
    try {
      await member.locator('#editorForm button[type="submit"]').click();
      await member.locator('#workspace[aria-busy="true"]').waitFor();
      assert.equal(await member.locator('#workspace').evaluate(node => node.inert), true, 'workspace is locked while saving');
    } finally { releaseSave(); }
    assert.equal((await save).status(), 200, 'member biography save succeeds');
    await member.unroute('**/api/biographies/2', holdSave);
    await member.waitForFunction(() => document.querySelector('#notice')?.textContent === '已保存');
    await member.locator('#workspace[aria-busy="true"]').waitFor({ state: 'detached' });
    await member.reload();
    await member.waitForFunction(() => document.querySelector('#editorForm textarea[name="body"]')?.value === '合成本人编辑正文');
    assert.equal(await member.locator('[data-tab="roster"]').count(), 0, 'member has no roster controls');
    await member.goto(`${base}/admin.html`);
    await member.locator('#loginPage').waitFor({ state: 'visible' });
    assert.equal(await member.locator('#adminApp').isVisible(), false, 'member is denied management');
  } finally { await member.close(); }

  const admin = await browser.newPage({
    viewport: { width, height: matrixHeight },
    colorScheme: scheme,
  });
  try {
    await installFixture(admin, 'admin');
    await admin.goto(`${base}/admin.html`);
    const nav = admin.locator('#sidebarNav [data-nav="committee"]');
    await nav.waitFor({ state: 'attached' });
    const toggle = admin.locator('[data-sidebar-toggle]');
    if (await toggle.isVisible()) {
      assert.equal(await admin.locator('#adminSidebar').evaluate(el => el.inert), true, 'closed sidebar is inert');
      if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
      await admin.waitForFunction(() => document.querySelector('#adminSidebar').getBoundingClientRect().left >= -1);
      const header = await admin.locator('.sidebar-header').boundingBox(), menu = await toggle.boundingBox();
      assert.ok(header.y >= menu.y + menu.height, 'menu does not overlap sidebar heading');
    }
    const headingBox = await admin.locator('.sidebar-header h2').boundingBox();
    const identityBox = await admin.locator('#sidebarUser').boundingBox();
    assert.ok(headingBox && identityBox && identityBox.y >= headingBox.y + headingBox.height, 'identity appears below committee title');
    await capture(admin, `${prefix}-admin-navigation.png`);
    await admin.locator('#sidebarNav [data-nav="roster"]').click();
    const identitySelect = admin.locator('[data-character-select="0424251558"]');
    await identitySelect.waitFor();
    await identitySelect.selectOption('7');
    await capture(admin, `${prefix}-admin-roster.png`);
    const confirmIdentity = admin.waitForEvent('dialog').then(dialog => dialog.accept());
    const identitySave = admin.waitForResponse(response => response.url().endsWith('/roster/0424251558/character') && response.request().method() === 'POST');
    await admin.locator('[data-bind-character="0424251558"]').click();
    await confirmIdentity;
    assert.equal((await identitySave).status(), 200, 'verified roster association saves');
    await admin.waitForFunction(() => !document.querySelector('#workspace[aria-busy=true]'));
    if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
    const semanticColors = await admin.evaluate(() => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const classes = ['status-draft', 'status-pending_review', 'status-approved', 'status-rejected', 'btn-success', 'toast-success', 'toast-error'];
      const result = classes.map(className => {
        const node = document.createElement('span'); node.className = className; host.appendChild(node);
        const css = getComputedStyle(node); return [className, css.color, css.backgroundColor];
      });
      host.remove(); return result;
    });
    for (const [name, foreground, background] of semanticColors) assert.ok(contrastRatio(foreground, background) >= 4.5, `${name} contrast`);
    await nav.click();
    const picker = admin.locator('#editorForm [data-association-picker="relatedRecordIds"]');
    await picker.waitFor();
    const preview = admin.locator('.editorial-card__preview').first();
    const previewBounds = await preview.evaluate(node => ({ height: node.clientHeight, full: node.scrollHeight, line: parseFloat(getComputedStyle(node).lineHeight) }));
    assert.ok(previewBounds.height <= previewBounds.line * 3 + 2 && previewBounds.full > previewBounds.height, 'long administrative preview is limited to three lines');
    await capture(admin, `${prefix}-admin-preview.png`);
    await admin.locator('[data-edit="3"]').click();
    assert.equal(await admin.locator('#editorForm textarea[name="body"]').inputValue(), '合成委员会正文。'.repeat(40), 'editing preserves complete text');
    assert.equal(await admin.locator('#editorForm input[name="title"]').evaluate(node => document.activeElement === node), true, 'edit focuses form');
    const body = admin.locator('#editorForm textarea[name="body"]');
    await body.fill('必须保留的未保存正文');
    const rejectSwitch = admin.waitForEvent('dialog').then(dialog => dialog.dismiss());
    await admin.locator('[data-edit="6"]').click();
    await rejectSwitch;
    assert.equal(await body.inputValue(), '必须保留的未保存正文', 'cancel preserves unsaved text');
    const acceptSwitch = admin.waitForEvent('dialog').then(dialog => dialog.accept());
    await admin.locator('[data-edit="6"]').click();
    await acceptSwitch;
    assert.equal(await body.inputValue(), '第二条完整正文', 'confirmed switch loads next record');
    await admin.locator('[data-edit="3"]').click();
    assert.equal(await body.inputValue(), '合成委员会正文。'.repeat(40), 'switching back restores original');
    await admin.locator('[data-new-entry]').click();
    assert.equal(await body.inputValue(), '', 'new entry is empty');
    assert.equal(await admin.locator('#editorForm').evaluate(form => form.dataset.id ?? null), null, 'new entry has no previous target');
    await assertButtonContrast(admin.locator('#editorForm button[type="submit"]'));
    await admin.locator('#editorForm button[type="submit"]').hover();
    await assertButtonContrast(admin.locator('#editorForm button[type="submit"]'));
    await admin.locator('[data-picker-search="relatedRecordIds"]').fill('合成史事');
    await picker.selectOption('10');
    assert.equal(await admin.locator('#editorForm input[name="relatedRecordIds"]').inputValue(), '10', 'admin picker selection');
    await capture(admin, `${prefix}-admin-associations.png`);
    if (scheme === 'dark') assert.equal(await admin.locator('#editorForm select[name="status"]').evaluate(el => getComputedStyle(el).colorScheme), 'dark');
    await admin.locator('#editorForm [data-picked="relatedRecordIds"] button').click();
    assert.equal(await admin.locator('#editorForm input[name="relatedRecordIds"]').inputValue(), '', 'admin removes association');
    const confirm = admin.waitForEvent('dialog').then(dialog => { assert.equal(dialog.type(), 'confirm'); return dialog.dismiss(); });
    if (await toggle.isVisible()) await toggle.click();
    await admin.locator('#sidebarNav [data-nav="topics"]').click();
    await confirm;
    assert.equal(await admin.locator('#editorForm [data-association-picker="relatedRecordIds"]').count(), 1, 'cancel keeps editor');
    if (await toggle.isVisible()) await toggle.click();
    assert.equal(await admin.locator('iframe[title="编纂管理"]').count(), 0, 'real management workspace');
    assert.equal(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'admin page does not overflow');
  } finally { await admin.close(); }
}
(async () => {
  fs.mkdirSync(output, { recursive: true });
  const executable = engine === 'chromium' && fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined;
  const browser = await kind.launch({ headless: true, ...(executable ? { executablePath: executable } : {}), ...(engine === 'chromium' ? { args: ['--no-sandbox'] } : {}) });
  let failures = 0;
  try {
    await verifyBiographyDisplay(browser);
    if (process.env.BIOGRAPHY_DISPLAY_ONLY === '1') return;
    await verifyRecordFailure(browser);
    await verifyRelatedLoadRetry(browser);
    await verifyPartialRelatedLoadRetry(browser);
    if (process.env.RECORD_FAILURE_ONLY === '1') return;
    for (const scheme of schemes) for (const width of widths) {
      const page = await browser.newPage({
        viewport: { width, height: matrixHeight },
        colorScheme: scheme,
      });
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      try {
          await installFixture(page, "guest");
          // DOMContentLoaded is too early: auth.js still loads API/config before initHistory().
          await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
          // Wait for the app's existing readiness flag before asserting responsive state.
          await page.waitForFunction(() => window._historyInitialized === true);
          const openFilter = async () => {
            const toggle = page.locator("#viewFilterToggle");
            const panel = page.locator(".view-filter-panel");
            const details = page.locator("#viewFilter");
            const desktopState = await details.evaluate((details) => ({
              innerWidth,
              clientWidth: document.documentElement.clientWidth,
              visualViewportWidth: window.visualViewport?.width,
              desktopMediaMatches:
                window.matchMedia("(min-width: 768px)").matches,
              open: details.open,
              openAttribute: details.hasAttribute("open"),
              historyInitialized: window._historyInitialized === true,
            }));
            await page.evaluate(
              () => new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(resolve)),
              ),
            );
            if (!desktopState.desktopMediaMatches) {
              assert.equal(
                await toggle.isVisible(),
                true,
                `compact filter toggle is visible at requested ${width}px: ${JSON.stringify(desktopState)}`,
              );
              // WebKit can briefly report the disclosure as open while the
              // 768px scrollbar/media-query boundary reconciles after layout.
              // If the panel is not actually usable, perform a real click and
              // verify the live disclosure state after settling.
              for (let attempt = 0; attempt < 3 && !(await panel.isVisible()); attempt += 1) {
                if (await details.evaluate((element) => element.open)) {
                  await page.evaluate(
                    () => new Promise((resolve) =>
                      requestAnimationFrame(() => requestAnimationFrame(resolve)),
                    ),
                  );
                  if (await panel.isVisible()) break;
                  if (await details.evaluate((element) => element.open)) continue;
                }
                await toggle.click();
                await page.waitForFunction(
                  () => document.querySelector("#viewFilter")?.open === true,
                  null,
                  { timeout: 1000 },
                );
                await page.evaluate(
                  () => new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                  ),
                );
              }
            } else {
              const styles = await page
                .locator("#viewFilter")
                .evaluate((details) => {
                  const summary = details.querySelector(":scope > summary");
                  const panel = details.querySelector(".view-filter-panel");
                  return {
                    summaryDisplay: summary
                      ? getComputedStyle(summary).display
                      : null,
                    panelDisplay: panel
                      ? getComputedStyle(panel).display
                      : null,
                  };
                });
              assert.equal(
                desktopState.open,
                true,
                `desktop filter disclosure is open at requested ${width}px: ${JSON.stringify({ ...desktopState, ...styles })}`,
              );
            }
            await page.evaluate(
              () =>
                new Promise((resolve) =>
                  requestAnimationFrame(() => requestAnimationFrame(resolve)),
                ),
            );
            const panelVisible = await panel.isVisible();
            const finalState = await details.evaluate((details) => {
              const panel = details.querySelector(".view-filter-panel");
              const style = panel ? getComputedStyle(panel) : null;
              const rect = panel?.getBoundingClientRect();
              return {
                innerWidth,
                clientWidth: document.documentElement.clientWidth,
                desktopMediaMatches:
                  window.matchMedia("(min-width: 768px)").matches,
                open: details.open,
                openAttribute: details.hasAttribute("open"),
                panelDisplay: style?.display ?? null,
                panelVisibility: style?.visibility ?? null,
                panelRect: rect
                  ? {
                      x: rect.x,
                      y: rect.y,
                      width: rect.width,
                      height: rect.height,
                    }
                  : null,
              };
            });
            assert.equal(
              panelVisible,
              true,
              `filter panel is available at requested ${width}px: ${JSON.stringify({ ...desktopState, ...finalState })}`,
            );
          };
        const select = async (type) => {
          await openFilter();
          await page.locator(`[data-type="${type}"]`).click();
        };
        const prefix = `${engine}-${scheme}-${width}`;
        await openFilter();
        if (engine === "webkit" && width === 768) {
          const button = page.locator('[data-type="biographies"]');
          const targetVisible = await button.isVisible();
          const diagnostic = await page
            .locator("#viewFilter")
            .evaluate((details) => {
              const summary = details.querySelector(":scope > summary");
              const panel = details.querySelector(".view-filter-panel");
              const target = panel?.querySelector('[data-type="biographies"]');
              const describe = (element) => {
                if (!element) return null;
                const style = getComputedStyle(element);
                const rect = element.getBoundingClientRect();
                return {
                  display: style.display,
                  visibility: style.visibility,
                  opacity: style.opacity,
                  position: style.position,
                  clipPath: style.clipPath,
                  rect: {
                    x: rect.x,
                    y: rect.y,
                    width: rect.width,
                    height: rect.height,
                  },
                };
              };
              const rect = target?.getBoundingClientRect();
              const hit =
                rect &&
                document.elementFromPoint(
                  rect.x + rect.width / 2,
                  rect.y + rect.height / 2,
                );
              return {
                innerWidth,
                clientWidth: document.documentElement.clientWidth,
                visualViewportWidth: window.visualViewport?.width,
                desktopMediaMatches:
                  window.matchMedia("(min-width: 768px)").matches,
                detailsOpen: details.open,
                summary: describe(summary),
                panel: describe(panel),
                button: describe(target),
                centerHit: hit
                  ? `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ""}`
                  : null,
              };
            });
          console.log(
            `webkit ${scheme} 768 filter diagnostic: ${JSON.stringify({ targetVisible, ...diagnostic })}`,
          );
        }
        await capture(page, `${prefix}-filter.png`);
        await select("biographies");
        await page.locator('[data-open-kind="biography"]').first().waitFor();
        assert.equal(
          await page.locator(".reading-section .reading-own-entry").count(),
          0,
          "guest has no own-biography entry",
        );
        await page.locator("[data-person-search]").fill("合成人物");
        assert.equal(
          await page.locator('[data-open-kind="biography"]').count(),
          1,
        );
        await page.locator("[data-person-sort]").selectOption("title");
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          true,
          "biography directory does not overflow",
        );
        await capture(page, `${prefix}-people.png`);
        await page.locator('[data-open-kind="biography"]').first().click();
        await page.locator("#sectionReader:not(.hidden)").waitFor();
        await verifyRelatedRecord(page);
        await capture(page, `${prefix}-biography.png`, true);
        await page.goBack();
        await page.locator("#sectionReader").waitFor({ state: "hidden" });
        assert.equal(
          await page.locator("[data-person-search]").inputValue(),
          "合成人物",
        );
        assert.equal(
          await page.locator("[data-person-sort]").inputValue(),
          "title",
        );
        assert.equal(
          await page
            .locator('[data-open-kind="biography"]')
            .evaluate((el) => el === document.activeElement),
          true,
          "focus returns to biography",
        );
        await page.goForward();
        await page.locator("#sectionReader:not(.hidden)").waitFor();
        await page.locator("#sectionReader .record-reader__back").click();
        await page.waitForFunction(
          () => !new URL(location.href).searchParams.has("reading"),
        );
        await select("committee");
        await page
          .locator('[data-open-kind="committee"] .content.is-truncated')
          .waitFor();
        await capture(page, `${prefix}-committee-preview.png`);
        await page.locator('[data-open-kind="committee"]').first().click();
        await page.locator("#sectionReader:not(.hidden)").waitFor();
        await capture(page, `${prefix}-committee.png`, true);
        await page.locator("#sectionReader .record-reader__back").click();
        await page.waitForFunction(
          () => !new URL(location.href).searchParams.has("reading"),
        );
        await select("timeline");
        await page.locator("form[data-filter]").waitFor();
        const yearGroups = page.locator("[data-items] .reading-year");
        await yearGroups.first().waitFor();
        assert.deepEqual(
          await yearGroups.locator("h2").allTextContents(),
          ["2025年", "2026年"],
          "timeline is grouped in chronological years",
        );
        assert.deepEqual(
          await page.locator("[data-items] .reading-source").allTextContents(),
          ["来源：委员会史", "来源：史事"],
        );
        await page
          .locator('form[data-filter] select[name="source"]')
          .selectOption("record");
        const filtered = page.waitForResponse(
          (response) =>
            response.url().includes("/api/timeline?") &&
            new URL(response.url()).searchParams.get("source") === "record",
        );
        await page.locator('form[data-filter] button[type="submit"]').click();
        assert.equal((await filtered).status(), 200);
        await page.waitForFunction(
          () =>
            document.querySelectorAll("[data-items] .reading-source").length ===
            1,
        );
        assert.deepEqual(
          await page.locator("[data-items] .reading-source").allTextContents(),
          ["来源：史事"],
        );
        await page.locator('form[data-filter] button[type="reset"]').click();
        await page.waitForFunction(
          () =>
            document.querySelectorAll("[data-items] .reading-source").length ===
            2,
        );
        const timelineRecord = page
          .locator('[data-open-kind="record"]')
          .first();
        await timelineRecord.scrollIntoViewIfNeeded();
        await timelineRecord.waitFor();
        await page.waitForFunction(
          () =>
            Number(
              getComputedStyle(
                document.querySelector('[data-open-kind="record"]'),
              ).opacity,
            ) === 1,
        );
        await capture(page, `${prefix}-timeline.png`);
        await select("topics");
        await page.locator('[data-open-kind="topic"]').first().click();
        await page.locator("#sectionReader:not(.hidden)").waitFor();
        const topicRecord = page
          .locator('#sectionReader [data-open-kind="record"]')
          .first();
        await topicRecord.scrollIntoViewIfNeeded();
        await page.waitForFunction(
          () =>
            Number(
              getComputedStyle(
                document.querySelector(
                  '#sectionReader [data-open-kind="record"]',
                ),
              ).opacity,
            ) === 1,
        );
        await capture(page, `${prefix}-topic.png`, true);
        await topicRecord.click();
        await page.locator("#recordModal:not(.hidden)").waitFor();
        const deepLink = page.url();
        assert.ok(
          await page.evaluate(
            () =>
              Number(
                getComputedStyle(document.querySelector("#recordModal")).zIndex,
              ) >
              Number(
                getComputedStyle(document.querySelector("#sectionReader"))
                  .zIndex,
              ),
          ),
          "record reader above section reader",
        );
        const relation = page.locator("#modalRelationsGrid button").first();
        await relation.click();
        await page.waitForFunction(
          () =>
            new URL(location.href).searchParams.get("readingRecord") === "11" &&
            document.querySelector("#recordModal")?.dataset.recordId === "11",
        );
        await page.goBack();
        await page.waitForFunction(
          () =>
            new URL(location.href).searchParams.get("readingRecord") === "10" &&
            document.querySelector("#recordModal:not(.hidden)")?.dataset
              .recordId === "10",
        );
        await page.goBack();
        await page.locator("#recordModal").waitFor({ state: "hidden" });
        await page.locator("#sectionReader:not(.hidden)").waitFor();
        assert.equal(
          await topicRecord.evaluate((el) => el === document.activeElement),
          true,
          "topic record focus restored",
        );
        await page.goto(deepLink, { waitUntil: "domcontentloaded" });
        await page.locator("#recordModal:not(.hidden)").waitFor();
        let release;
        const gate = new Promise((resolve) => {
          release = resolve;
        });
        await page.route("**/api/records/11", async (route) => {
          await gate;
          await route.fulfill({ json: secondRecord });
        });
        const pending = page.waitForRequest(
          (request) => new URL(request.url()).pathname === "/api/records/11",
        );
        await relation.click();
        await pending;
        await page.locator("#recordModal .record-reader__back").click();
        const late = page.waitForResponse(
          (response) => new URL(response.url()).pathname === "/api/records/11",
        );
        release();
        await late;
        await page.unroute("**/api/records/11");
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            ),
        );
        assert.equal(
          await page.locator("#recordModal").isVisible(),
          false,
          "late relation cannot reopen a closed reader",
        );
        await page.waitForFunction(
          () => !new URL(location.href).searchParams.has("readingRecord"),
        );
        await page.locator("#sectionReader:not(.hidden)").waitFor();
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          true,
          "no horizontal page overflow",
        );
        assert.deepEqual(errors, []);
        await verifyMemberAndAdmin(browser, scheme, width, prefix);
        console.log(`${engine} ${scheme} ${width}: public flow passed`);
      } catch (error) { failures += 1; console.error(`${engine} ${scheme} ${width}: ${error.message}`); }
      finally { await page.close(); }
    }
  } finally { await browser.close(); }
  if (failures) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
