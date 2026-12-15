const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium, firefox, webkit } = require('playwright');
const browserName = process.env.PLAYWRIGHT_BROWSER || 'chromium';
const browserType = { chromium, firefox, webkit }[browserName];
if (!browserType) throw new Error(`Unsupported PLAYWRIGHT_BROWSER: ${browserName}`);
const baseURL = process.env.HISTORY_TEST_URL || 'http://127.0.0.1:8765';

function apiFixture() {
  const log = [];
  const requestLogs = new WeakMap();
  const state = {
    committee: [{ id: 1, revision: 1, title: 'Synthetic committee record', event_date: '2026-04-02', body: 'synthetic body', notes: '', commentary: '',
      related_record_ids: [10], related_character_ids: [7], access_level: 0, status: 'draft' }],
    biographies: [{ id: 1, revision: 1, title: 'Synthetic biography', body: 'synthetic biography body', related_record_ids: [10], character_id: null,
      access_level: 0, status: 'published' }],
    biographyRevisions: [{ id: 1, editor_kind: 'owner', editor_name: 'Synthetic author', created_at: '2026-04-02',
      snapshot: JSON.stringify({ title: 'Synthetic biography revision', body: 'synthetic biography history' }) }],
    timeline: [{ id: 1, revision: 1, source_type: 'record', source_id: 10, title: 'Synthetic event', event_date: '2026-04-02', importance: 2, summary: 'synthetic summary' }],
    versions: [{ id: 1, revision: 1, record_id: 10, name: '原文', body: 'synthetic original', notes: '', commentary: '',
      access_level: 0, status: 'published', is_default: 1, default_revision: 1, sort_order: 0 }],
    relations: [],
    topics: [{ id: 1, revision: 1, title: 'Synthetic topic', summary: 'synthetic summary', cover_image: '', access_level: 0, status: 'published',
      sort_mode: 'chronology', display_order: 0, records: [{ id: 10 }] }],
    commemorations: [{ id: 1, revision: 1, title: 'Synthetic commemoration', month: 4, day: 2, event_year: 2026, description: '',
      related_record_ids: [10], related_topic_ids: [1], access_level: 0, enabled: 1, yearsSince: 0 }],
    roster: [],
    rosterRevision: 1,
    defaultVersionId: 1,
    defaultVersionRevision: 1,
    users: [{ id: 2, revision: 1, username: 'synthetic-user', role: 'user', access_level: 0, roster_exam_no: null }],
    records: [
      { id: 10, title: 'SYNTHETIC-PUBLIC-RECORD', date: '2026-04-02', access_level: 0 },
      { id: 11, title: 'Synthetic related event', date: '2026-04-03', access_level: 0 },
      { id: 12, title: 'Synthetic draft to edit', grade: '八上', type: 'zhengshi', date: '2026-04-02', status: 'draft',
        author_id: 1, access_level: 2, content: 'synthetic draft body', honorific: '', notes: '' },
    ],
  };
  const respond = async (route, status, body) => {
    const requestLog = requestLogs.get(route);
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (requestLog) {
      requestLog.responseStatus = status;
      requestLog.responseCompleted = true;
    }
  };
  const handler = async route => {
    const request = route.request();
    const url = new URL(request.url());
    const endpoint = url.pathname.replace(/^\/api/, '');
    const method = request.method();
    const body = request.postDataJSON?.() || {};
    log.push({ method, endpoint: `${endpoint}${url.search}`, body,
      idempotencyKey: request.headers()['idempotency-key'], ifMatch: request.headers()['if-match'] });
    requestLogs.set(route, log.at(-1));

    if (endpoint === '/auth/me' && method === 'GET') return respond(route, 200,
      { id: 1, username: 'synthetic-chair', role: 'Chairperson', accessLevel: 0 });
    if (endpoint === '/committee-history' && method === 'GET') return respond(route, 200, state.committee);
    if (endpoint === '/committee-history' && method === 'POST') {
      state.committee.push({ id: 2, revision: 1, ...body, event_date: body.eventDate, related_record_ids: body.relatedRecordIds,
        related_character_ids: body.relatedCharacterIds, access_level: body.accessLevel, status: body.status });
      return respond(route, 201, { id: 2 });
    }
    if (endpoint.startsWith('/committee-history/') && method === 'PUT') {
      const id = Number(endpoint.split('/').at(-1));
      state.committee = state.committee.map(item => item.id === id ? { ...item, revision: item.revision + 1, ...body, event_date: body.eventDate,
        related_record_ids: body.relatedRecordIds, related_character_ids: body.relatedCharacterIds, access_level: body.accessLevel } : item);
      return respond(route, 200, { message: 'saved' });
    }
    if (endpoint === '/biographies' && method === 'GET') return respond(route, 200, state.biographies);
    if (endpoint === '/characters' && method === 'GET') return respond(route, 200, [{ id: 7, name: 'Synthetic person' }]);
    if (endpoint === '/biographies/1/revisions' && method === 'GET') return respond(route, 200, state.biographyRevisions);
    if (endpoint.startsWith('/biographies/') && method === 'PUT') return respond(route, 200, { message: 'saved' });
    if (endpoint.startsWith('/timeline') && method === 'GET') return respond(route, 200, state.timeline);
    if (endpoint === '/timeline' && method === 'POST') return respond(route, 201, { message: 'saved' });
    if (endpoint === '/records/10/versions' && method === 'GET') return respond(route, 200, state.versions);
    if (endpoint === '/records/10/versions' && method === 'POST') {
      state.versions.push({ id: 2, revision: 1, record_id: 10, ...body, access_level: body.accessLevel,
        sort_order: body.sortOrder, is_original: 0, is_default: 0, default_revision: state.defaultVersionRevision });
      return respond(route, 201, { id: 2 });
    }
    if (endpoint === '/record-versions/2' && method === 'PUT') {
      state.versions = state.versions.map(version => version.id === 2 ? { ...version, revision: version.revision + 1, ...body, sort_order: body.sortOrder } : version);
      return respond(route, 200, { message: 'saved' });
    }
    if (endpoint === '/record-versions/2' && method === 'DELETE') {
      state.versions = state.versions.filter(version => version.id !== 2);
      if (state.defaultVersionId === 2) {
        state.defaultVersionId = 1;
        state.defaultVersionRevision += 1;
      }
      state.versions = state.versions.map(version => ({ ...version, is_default: version.id === state.defaultVersionId ? 1 : 0,
        default_revision: state.defaultVersionRevision }));
      return respond(route, 200, { message: 'deleted' });
    }
    if (endpoint === '/records/10/default-version' && method === 'PUT') {
      if (request.headers()['if-match'] !== `"${state.defaultVersionRevision}"`) {
        return respond(route, 409, { error: 'default version revision conflict', currentRevision: state.defaultVersionRevision });
      }
      state.defaultVersionId = body.versionId;
      state.defaultVersionRevision += 1;
      state.versions = state.versions.map(version => ({ ...version, is_default: version.id === state.defaultVersionId ? 1 : 0,
        default_revision: state.defaultVersionRevision }));
      return respond(route, 200, { recordId: 10, versionId: state.defaultVersionId, revision: state.defaultVersionRevision });
    }
    if (endpoint === '/records/10/relations' && method === 'GET') return respond(route, 200, state.relations);
    if (endpoint === '/records/10/relations' && method === 'POST') {
      state.relations.push({ id: 1, revision: 1, target_record_id: body.targetRecordId, relation_type: body.relationType, title: 'Synthetic related event' });
      return respond(route, 201, { message: 'saved' });
    }
    if (endpoint === '/relations/1' && method === 'DELETE') {
      state.relations = [];
      return respond(route, 200, { message: 'deleted' });
    }
    if (endpoint === '/topics' && method === 'GET') return respond(route, 200, state.topics);
    if (endpoint === '/topics' && method === 'POST') {
      state.topics.push({ id: 2, revision: 1, ...body, access_level: body.accessLevel, records: body.recordIds.map(id => ({ id })) });
      return respond(route, 201, { id: 2 });
    }
    if (endpoint.startsWith('/topics/') && method === 'PUT') return respond(route, 200, { message: 'saved' });
    if (endpoint === '/commemorations' && method === 'GET') return respond(route, 200, state.commemorations);
    if (endpoint === '/commemorations' && method === 'POST') {
      state.commemorations.push({ id: 2, revision: 1, ...body, event_year: body.eventYear, related_record_ids: body.relatedRecordIds,
        related_topic_ids: body.relatedTopicIds, access_level: body.accessLevel, yearsSince: 0 });
      return respond(route, 201, { id: 2 });
    }
    if (endpoint.startsWith('/commemorations/') && method === 'PUT') return respond(route, 200, { message: 'saved' });
    if (endpoint === '/roster/meta' && method === 'GET') {
      return respond(route, 200, { revision: state.rosterRevision, count: state.roster.length });
    }
    if (endpoint === '/roster' && method === 'GET') return respond(route, 200, state.roster);
    if (endpoint === '/roster' && method === 'POST') {
      if (request.headers()['if-match'] !== `"${state.rosterRevision}"`) {
        return respond(route, 409, { error: 'roster revision conflict', currentRevision: state.rosterRevision });
      }
      state.roster = body.entries.map(entry => ({ exam_no: entry.examNo, legal_name: entry.legalName,
        activation_attempts: 0, bound_at: null, revision: 1 }));
      state.rosterRevision += 1;
      return respond(route, 200, {
        issuedCount: body.entries.length,
        skippedCount: 0,
        revision: state.rosterRevision,
        issued: body.entries.map(entry => ({ examNo: entry.examNo, legalName: entry.legalName,
          activationCredential: 'synthetic-one-time-credential' })),
      });
    }
    if (endpoint === '/users' && method === 'GET') return respond(route, 200, state.users);
    if (/^\/users\/\d+\/access-level$/.test(endpoint) && method === 'PUT') {
      const id = Number(endpoint.split('/')[2]);
      const user = state.users.find(row => row.id === id);
      if (!user) return respond(route, 404, { error: 'user not found' });
      if (request.headers()['if-match'] !== `"${user.revision}"`) {
        return respond(route, 409, { error: 'user revision conflict', currentRevision: user.revision });
      }
      user.access_level = body.accessLevel;
      user.revision += 1;
      return respond(route, 200, { id, message: 'saved', accessLevel: user.access_level, revision: user.revision });
    }
    if (endpoint.startsWith('/records') && method === 'GET') return respond(route, 200, state.records);
    if (endpoint === '/records' && method === 'POST') {
      const id = 13;
      state.records.push({ id, ...body, status: body.status || 'draft', author_id: 1, access_level: body.accessLevel || 0 });
      return respond(route, 201, { id, message: 'saved' });
    }
    if (/^\/records\/\d+$/.test(endpoint) && method === 'PUT') {
      const id = Number(endpoint.split('/')[2]);
      state.records = state.records.map(row => row.id === id ? { ...row, ...body, access_level: body.accessLevel ?? row.access_level } : row);
      return respond(route, 200, { message: 'saved' });
    }
    if (endpoint === '/records/access-level' && method === 'PUT') return respond(route, 200, { updated: body.recordIds.length });
    return respond(route, 404, { error: `Unexpected synthetic route: ${method} ${endpoint}` });
  };
  return { log, state, handler };
}

async function waitForLog(fixture, predicate, description) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const match = fixture.log.find(
      (item) =>
        item.responseCompleted &&
        item.responseStatus >= 200 &&
        item.responseStatus < 300 &&
        predicate(item),
    );
    if (match) return match;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const summarize = (item) => ({
    method: item.method,
    endpoint: item.endpoint,
    body: item.body,
    ifMatch: item.ifMatch,
    responseStatus: item.responseStatus,
    responseCompleted: item.responseCompleted,
  });
  const observed = fixture.log.filter(predicate).map(summarize);
  const recent = fixture.log.slice(-5).map(summarize);
  console.error(
    "Recent synthetic API requests:",
    fixture.log.slice(-8).map(summarize),
  );
  throw new Error(
    `Timed out waiting for successful synthetic API request: ${description}; matching=${JSON.stringify(observed)}; recent=${JSON.stringify(recent)}`,
  );
}

async function selectAdminSection(page, id) {
  const toggle = page.locator('[data-sidebar-toggle]');
  const link = page.locator(`#sidebarNav [data-nav="${id}"]`);
  await link.waitFor({ state: "attached" });
  await page.waitForFunction(() => !document.querySelector("#workspace[aria-busy=true]"));
  if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await link.click();
}

async function verifyReaderAndAdmin(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
  const record = { id: 10, title: 'Synthetic reading event', content: 'Synthetic event body', grade: '八上', type: 'zhengshi', date: '2026-04-02', status: 'approved', notes: '', honorific: '' };
  const character = { id: 7, name: 'Synthetic person', nicknames: [], description: '' };
  let role = 'user';
  await page.addInitScript(() => { localStorage.setItem('site_token', 'synthetic'); localStorage.setItem('admin_token', 'synthetic'); });
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()); const endpoint = url.pathname.replace(/^\/api/, '');
    let data = [];
    if (endpoint === '/auth/me') data = { id: 1, username: 'synthetic', role, accessLevel: 1, rosterVerified: true };
    else if (endpoint === '/biographies') data = [{ id: 2, character_id: 7, person_name: 'Synthetic person', title: 'Synthetic biography', body: 'Synthetic biography body', status: 'published' }];
    else if (endpoint === '/biographies/me') data = { id: 2, title: 'Synthetic biography', body: 'Synthetic biography body', related_record_ids: [], revision: 1, status: 'published', access_level: 0 };
    else if (endpoint === '/characters') data = [character];
    else if (endpoint === '/committee-history') data = [{ id: 3, title: 'Synthetic committee', body: 'Synthetic committee body', status: 'published' }];
    else if (endpoint === '/timeline') data = [{ id: 4, title: record.title, event_date: record.date, source_type: 'record', source_id: 10 }];
    else if (endpoint === '/topics') data = [{ id: 5, title: 'Synthetic topic', summary: 'Synthetic topic summary', status: 'published', records: [record] }];
    else if (endpoint === '/records/10') data = record;
    else if (endpoint === '/records') data = url.searchParams.get('type') && url.searchParams.get('type') !== 'zhengshi' ? [] : [record];
    else if (endpoint === '/config') data = {};
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  });
  try {
    await page.goto(`${baseURL}/`);
    const select = async type => { await page.locator('#viewFilterToggle').click(); await page.locator(`.extra-btn[data-type="${type}"]`).click(); };
    await select('biographies');
    await page.getByRole('heading', { name: 'Synthetic person' }).waitFor();
    await page.locator('[data-open-kind="biography"]').first().click();
    await page.locator('#sectionReader').getByText('Synthetic biography body').waitFor();
    await page.locator('#sectionReader .record-reader__back').click();
    await page.waitForFunction(() => !new URL(location.href).searchParams.has('reading'));
    await select('committee'); await page.getByRole('heading', { name: 'Synthetic committee' }).waitFor();
    await select('timeline'); await page.getByRole('heading', { name: record.title }).waitFor();
    const openRecord = async () => {
      await page.locator('[data-open-kind="record"]:visible').first().click();
      const modal = page.locator('#recordModal:not(.hidden)'); await modal.waitFor();
      const full = await modal.evaluate(node => { const r = node.getBoundingClientRect(); return Math.abs(r.width-innerWidth)<1 && Math.abs(r.height-innerHeight)<1; });
      assert.equal(full, true, 'record opens in the existing full-screen reader');
      await modal.getByRole('button', { name: '返回', exact: true }).click();
      await page.locator('#recordModal').waitFor({ state: 'hidden' });
      await page.waitForFunction(() => !new URL(location.href).searchParams.has('readingRecord'));
    };
    await openRecord();
    await select('topics'); await page.locator('[data-open-kind="topic"]').first().click(); await openRecord();
    await page.locator('#sectionReader .record-reader__back').click();
    await page.waitForFunction(() => !new URL(location.href).searchParams.has('reading'));
    for (const type of ['zhengshi', 'waishi', 'xishi']) { await select(type); assert.equal(await page.locator(`.extra-btn[data-type="${type}"]`).evaluate(node => node.classList.contains('active')), true); }
    await page.goto(`${baseURL}/admin.html`); await page.locator('#loginPage').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#adminApp').isVisible(), false, 'ordinary user is denied the management panel');
    role = 'DraftWriter';
    await page.evaluate(() => localStorage.setItem('admin_token', 'synthetic'));
    await page.goto(`${baseURL}/admin.html`); await page.locator('[data-nav="committee"]').waitFor({ state: 'attached' });
    assert.equal(await page.locator('[data-nav="roster"]').count(), 0);
    assert.equal(await page.locator('[data-nav="access"]').count(), 0);
    await selectAdminSection(page, 'committee');
    await page.locator('#workspace').getByRole('heading', { name: '委员会史', exact: true }).waitFor();
    assert.equal(await page.locator('iframe[title="编纂管理"]').count(), 0, 'editor is part of the real admin page');
    console.log(`${browserName} narrow reader and admin access: passed`);
  } finally { await page.close(); }
}

(async () => {
  const executableEnv = `${browserName.toUpperCase()}_PATH`;
  const executable = process.env[executableEnv] || (browserName === 'chromium' && process.env.CHROMIUM_PATH) ||
    (browserName === 'chromium' && process.platform === 'linux' && fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await browserType.launch({ headless: true, ...(executable ? { executablePath: executable } : {}),
    ...(browserName === 'chromium' ? { args: ['--no-sandbox'] } : {}) });
  try {
    await verifyReaderAndAdmin(browser);
    for (const width of [390, 1440]) {
      const fixture = apiFixture();
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(8000);
      await page.addInitScript(() =>
        localStorage.setItem("admin_token", "synthetic-only"),
      );
      const errors = [];
      let activationDialog = "";
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("dialog", async (dialog) => {
        activationDialog = dialog.message();
        await dialog.accept();
      });
      await page.route("**/api/**", fixture.handler);
      await page.goto(`${baseURL}/admin.html`);
      await page
        .locator('#sidebarNav [data-nav="committee"]')
        .waitFor({ state: "attached" });
      await selectAdminSection(page, "committee");
      const committeeTab = page.locator('#sidebarNav [data-nav="committee"]');
      assert.equal(
        await committeeTab.getAttribute("aria-current"),
        "page",
        "current admin navigation is identified",
      );
      assert.equal(
        await page.locator('iframe[title="编纂管理"]').count(),
        0,
        "management runs inside the admin page",
      );
      const committeePicker = page.locator(
        '#editorForm [data-association-picker="relatedRecordIds"]',
      );
      await committeePicker.waitFor();
      assert.equal(
        await committeePicker.locator("option").count(),
        fixture.state.records.length,
        "association options come only from the permission-filtered records API response",
      );
      const committeeOptions = await committeePicker
        .locator("option")
        .evaluateAll((options) => options.map((option) => option.textContent));
      assert.deepEqual(
        committeeOptions,
        [...committeeOptions].sort((left, right) =>
          left.localeCompare(right, "zh-CN"),
        ),
        "history choices are ordered by title, then date",
      );
      assert.equal(
        committeeOptions.some((label) => label.includes("RESTRICTED-ONLY")),
        false,
        "the picker does not add records outside the API response",
      );
      await committeePicker.selectOption("10");
      assert.equal(
        await page
          .locator('#editorForm input[name="relatedRecordIds"]')
          .inputValue(),
        "10",
        "the accessible picker remains compatible with the CSV field",
      );
      await page
        .locator('#workspace form#editorForm input[name="title"]')
        .fill("Synthetic committee created");
      await page
        .locator('#workspace form#editorForm input[name="eventDate"]')
        .fill("2026-04-02");
      await page
        .locator('#workspace form#editorForm textarea[name="body"]')
        .fill("synthetic committee text");
      await page
        .locator('#workspace form#editorForm textarea[name="notes"]')
        .fill("synthetic note");
      await page
        .locator('#workspace form#editorForm textarea[name="commentary"]')
        .fill("synthetic review");
      await page
        .locator(
          '#workspace form#editorForm [data-association-picker="relatedCharacterIds"]',
        )
        .selectOption("7");
      await page
        .locator('#workspace form#editorForm select[name="status"]')
        .selectOption("published");
      await page
        .locator('#workspace form#editorForm button[type="submit"]')
        .click();
      await page.getByText("Synthetic committee created").waitFor();
      const committeePost = await waitForLog(
        fixture,
        (item) =>
          item.endpoint === "/committee-history" && item.method === "POST",
        "POST /committee-history",
      );
      assert.equal(committeePost.body.relatedRecordIds[0], 10);
      assert.equal(committeePost.body.relatedCharacterIds[0], 7);
      assert.equal(committeePost.body.status, "published");
      await page.locator('#workspace button[data-edit="1"]').click();
      assert.equal(
        await page
          .locator('#workspace form#editorForm input[name="relatedRecordIds"]')
          .inputValue(),
        "10",
      );
      assert.equal(
        await page
          .locator(
            '#workspace form#editorForm [data-association-picker="relatedRecordIds"] option:checked',
          )
          .count(),
        1,
        "editing prefills the permission-filtered picker",
      );
      assert.equal(
        await page
          .locator(
            '#workspace form#editorForm input[name="relatedCharacterIds"]',
          )
          .inputValue(),
        "7",
      );
      await page
        .locator('#workspace form#editorForm input[name="title"]')
        .fill("Synthetic committee updated");
      await page
        .locator('#workspace form#editorForm button[type="submit"]')
        .click();
      const committeeUpdate = await waitForLog(
        fixture,
        (item) =>
          item.endpoint === "/committee-history/1" && item.method === "PUT",
        "PUT /committee-history/1",
      );
      assert.equal(committeeUpdate.ifMatch, '"1"');
      assert.deepEqual(committeeUpdate.body.relatedRecordIds, [10]);
      assert.deepEqual(committeeUpdate.body.relatedCharacterIds, [7]);

      await selectAdminSection(page, "biography");
      await page.locator('#workspace button[data-revisions="1"]').click();
      await page
        .locator("#biographyRevisions")
        .getByText("Synthetic biography revision")
        .waitFor();
      assert.equal(
        fixture.log.some(
          (item) =>
            item.endpoint === "/biographies/1/revisions" &&
            item.method === "GET",
        ),
        true,
      );
      await page.locator('#workspace button[data-edit="1"]').click();
      assert.equal(
        await page
          .locator('#workspace form#editorForm [name="characterId"]')
          .count(),
        0,
        "the editor does not suggest an unsupported character binding",
      );
      await page
        .locator('#workspace form#editorForm textarea[name="body"]')
        .fill("synthetic biography revised");
      await page
        .locator('#workspace form#editorForm button[type="submit"]')
        .click();
      assert.equal(
        (
          await waitForLog(
            fixture,
            (item) =>
              item.endpoint === "/biographies/1" && item.method === "PUT",
            "PUT /biographies/1",
          )
        ).ifMatch,
        '"1"',
      );

      await selectAdminSection(page, "timeline");
      await page.locator('#timelineFilter input[name="year"]').fill("2026");
      await page
        .locator('#timelineFilter select[name="semester"]')
        .selectOption("八上");
      await page
        .locator('#timelineFilter select[name="source"]')
        .selectOption("record");
      await page.locator('#timelineFilter button[type="submit"]').click();
      await page.waitForFunction(
        () =>
          location.search.includes("year=2026") &&
          location.search.includes("semester=") &&
          location.search.includes("source=record"),
      );
      await page
        .locator('#workspace form#editorForm select[name="sourceId"]')
        .selectOption("10");
      await page
        .locator('#workspace form#editorForm textarea[name="summary"]')
        .fill("synthetic timeline summary");
      await page
        .locator('#workspace form#editorForm button[type="submit"]')
        .click();
      const timelineWrite = await waitForLog(
        fixture,
        (item) =>
          item.endpoint === "/timeline" &&
          item.method === "POST" &&
          item.body.sourceId === 10,
        "POST /timeline",
      );
      assert.equal(timelineWrite.ifMatch, '"1"');
      assert.equal(
        fixture.log.some((item) =>
          item.endpoint.startsWith("/timeline?year=2026"),
        ),
        true,
      );

      await selectAdminSection(page, "relations");
      await page.locator("#relationCreate").waitFor();
      assert.equal(
        await page
          .locator("#workspace datalist#relationTypePresets option")
          .count(),
        5,
        "relationship editor offers presets and leaves the input editable",
      );
      const relationForm = page.locator("#relationCreate");
      await relationForm.locator('[name="sourceId"]').selectOption("10");
      await relationForm.locator('[name="targetRecordId"]').selectOption("11");
      await relationForm
        .locator('[name="relationType"]')
        .fill("synthetic correction");
      await page
        .locator('#relationLookup [name="sourceId"]')
        .selectOption("10");
      await page.locator('#relationLookup button[type="submit"]').click();
      await page.locator("#relationList").waitFor();
      await relationForm.locator('button[type="submit"]').click();
      await waitForLog(
        fixture,
        (item) =>
          item.endpoint === "/records/10/relations" && item.method === "POST",
        "POST /records/10/relations",
      );
      await page
        .locator("#relationList")
        .getByText("Synthetic related event")
        .waitFor();
      assert.equal(
        fixture.log.filter(
          (item) =>
            item.endpoint === "/records/10/relations" && item.method === "GET",
        ).length,
        2,
        "saving a relation reloads an already displayed history immediately",
      );
      await page.locator('#relationList [data-unlink="1"]').click();
      assert.equal(
        (
          await waitForLog(
            fixture,
            (item) =>
              item.endpoint === "/relations/1" && item.method === "DELETE",
            "DELETE /relations/1",
          )
        ).ifMatch,
        '"1"',
      );
      await selectAdminSection(page, "records");
      assert.equal(
        await page.locator('#sidebarNav [data-nav="versions"]').count(),
        0,
        "reading versions are managed from the manuscript editor instead of a management tab",
      );
      await page.locator('button[onclick="editDraft(10)"]').click();
      await page.locator("#draftTitle").fill("Synthetic unsaved parent title");
      const newVersion = page.locator("#newDraftVersion");
      await page
        .locator("#modalContent .draft-version-item")
        .last()
        .locator("summary")
        .click();
      await newVersion
        .locator('[name="name"]')
        .fill("Synthetic alternate version");
      await newVersion.locator('[name="body"]').fill("synthetic version body");
      await newVersion.locator('[name="status"]').selectOption("published");
      await newVersion.locator('button[type="submit"]').click();
      await waitForLog(
        fixture,
        (item) =>
          item.endpoint === "/records/10/versions" && item.method === "POST",
        "POST /records/10/versions",
      );
      assert.equal(
        await page.locator("#draftTitle").inputValue(),
        "Synthetic unsaved parent title",
        "saving a reading version preserves unsaved manuscript edits",
      );
      await page
        .locator("#modalContent details")
        .filter({ hasText: "Synthetic alternate version" })
        .locator("summary")
        .click();
      const defaultAction = page.locator(
        '#modalContent [data-set-default="2"]',
      );
      await defaultAction.waitFor();
      await defaultAction.click();
      const setDefault = await waitForLog(
        fixture,
        (item) =>
          item.endpoint === "/records/10/default-version" &&
          item.method === "PUT",
        "PUT /records/10/default-version",
      );
      await defaultAction.waitFor({ state: "detached" });
      assert.deepEqual(setDefault.body, { versionId: 2, versionRevision: 1 });
      assert.equal(
        setDefault.ifMatch,
        '"1"',
        "default selection uses the mapping revision",
      );
      // The API response completes before the click handler finishes refreshVersionEditor(); wait for its rendered state before editing the replaced form.
      await page
        .getByText("Synthetic alternate version · 默认 · published", {
          exact: true,
        })
        .waitFor();
      await page
        .locator('#modalContent [data-set-default="2"]')
        .waitFor({ state: "detached" });
      const alternateEditor = page
        .locator("#modalContent details")
        .filter({ hasText: "Synthetic alternate version" });
      const sortOrderInput = alternateEditor.locator("[name='sortOrder']");
      await sortOrderInput.waitFor({ state: "visible" });
      await sortOrderInput.fill("4");
      await sortOrderInput.press("Tab");
      assert.equal(await sortOrderInput.inputValue(), "4");
      await alternateEditor.locator("button[type='submit']").click();
      const versionUpdate = await waitForLog(
        fixture,
        (item) =>
          item.endpoint === "/record-versions/2" && item.method === "PUT",
        "PUT /record-versions/2",
      );
      assert.equal(versionUpdate.responseStatus, 200);
      assert.equal(
        versionUpdate.body.sortOrder,
        4,
        "version update sends the requested sort order",
      );
      assert.equal(
        versionUpdate.ifMatch,
        '"1"',
        "version update uses the current version revision",
      );
      await page
        .locator("#modalContent details")
        .filter({ hasText: "Synthetic alternate version" })
        .locator("summary")
        .click();
      await page.locator('#modalContent [data-delete-version="2"]').click();
      assert.equal(
        (
          await waitForLog(
            fixture,
            (item) =>
              item.endpoint === "/record-versions/2" &&
              item.method === "DELETE",
            "DELETE /record-versions/2",
          )
        ).ifMatch,
        '"2"',
        "deletion uses the revised version returned after the preceding update",
      );
      await page.locator("#modalContent .modal-actions button").first().click();
      await selectAdminSection(page, "topics");
      const topicPicker = page.locator(
        '#workspace [data-association-picker="recordIds"]',
      );
      await topicPicker.waitFor();
      assert.equal(
        await topicPicker.locator("option").count(),
        fixture.state.records.length,
      );
      await topicPicker.selectOption("10");
      await topicPicker.selectOption(["10", "11"]);
      await page
        .locator(
          '#workspace [data-picked="recordIds"] button[aria-label^="上移 "]',
        )
        .nth(1)
        .click();
      assert.equal(
        await page.locator('#workspace input[name="recordIds"]').inputValue(),
        "11,10",
      );
      await page
        .locator('#workspace form#editorForm input[name="title"]')
        .fill("Synthetic topic created");
      await page
        .locator('#workspace form#editorForm textarea[name="summary"]')
        .fill("synthetic topic overview");
      await page
        .locator('#workspace form#editorForm select[name="status"]')
        .selectOption("published");
      await page
        .locator('#workspace form#editorForm button[type="submit"]')
        .click();
      const topicPost = await waitForLog(
        fixture,
        (item) => item.endpoint === "/topics" && item.method === "POST",
        "POST /topics",
      );
      assert.deepEqual(topicPost.body.recordIds, [11, 10]);
      await page.locator('#workspace button[data-edit="2"]').click();
      assert.equal(
        await page.locator('#workspace input[name="recordIds"]').inputValue(),
        "11,10",
      );
      await page
        .locator('#workspace form#editorForm textarea[name="summary"]')
        .fill("synthetic topic revised");
      await page
        .locator('#workspace form#editorForm button[type="submit"]')
        .click();
      assert.equal(
        (
          await waitForLog(
            fixture,
            (item) => item.endpoint === "/topics/2" && item.method === "PUT",
            "PUT /topics/2",
          )
        ).ifMatch,
        '"1"',
      );

      fixture.state.topics.push({
        id: 99,
        title: "Synthetic draft topic",
        status: "draft",
        records: [],
      });
      fixture.state.topics.push({
        id: 100,
        title: "Synthetic withdrawn topic",
        status: "withdrawn",
        records: [],
      });
      await selectAdminSection(page, "commemorations");
      assert.equal(
        await page
          .locator(
            '#workspace [data-association-picker="relatedTopicIds"] option[value="99"], #workspace [data-association-picker="relatedTopicIds"] option[value="100"]',
          )
          .count(),
        0,
      );
      await page
        .locator('#workspace [data-association-picker="relatedRecordIds"]')
        .selectOption("10");
      await page
        .locator('#workspace [data-association-picker="relatedTopicIds"]')
        .selectOption("1");
      await page
        .locator('#workspace form#editorForm input[name="title"]')
        .fill("Synthetic commemoration created");
      await page
        .locator('#workspace form#editorForm input[name="month"]')
        .fill("4");
      await page
        .locator('#workspace form#editorForm input[name="day"]')
        .fill("2");
      await page
        .locator('#workspace form#editorForm input[name="eventYear"]')
        .fill("2026");
      await page
        .locator('#workspace form#editorForm input[name="enabled"]')
        .check();
      await page
        .locator('#workspace form#editorForm button[type="submit"]')
        .click();
      const commemorationPost = await waitForLog(
        fixture,
        (item) =>
          item.endpoint === "/commemorations" &&
          item.method === "POST" &&
          item.body.enabled,
        "POST /commemorations",
      );
      assert.deepEqual(commemorationPost.body.relatedRecordIds, [10]);
      assert.deepEqual(commemorationPost.body.relatedTopicIds, [1]);
      await page.locator('#workspace button[data-edit="1"]').click();
      await page
        .locator('#workspace form#editorForm textarea[name="description"]')
        .fill("synthetic revised description");
      await page
        .locator('#workspace form#editorForm button[type="submit"]')
        .click();
      assert.equal(
        (
          await waitForLog(
            fixture,
            (item) =>
              item.endpoint === "/commemorations/1" && item.method === "PUT",
            "PUT /commemorations/1",
          )
        ).ifMatch,
        '"1"',
      );

      await selectAdminSection(page, "roster");
      await page
        .locator('#workspace form#editorForm textarea[name="entries"]')
        .fill(
          '{"entries":[{"examNo":"0424251557","legalName":"Synthetic Student"}]}',
        );
      await page
        .locator('#workspace form#editorForm button[type="submit"]')
        .click();
      await page.locator("#notice.success").waitFor();
      assert.match(activationDialog, /synthetic-one-time-credential/);
      const rosterImport = await waitForLog(
        fixture,
        (item) => item.endpoint === "/roster" && item.method === "POST",
        "POST /roster",
      );
      assert.equal(
        rosterImport.ifMatch,
        '"1"',
        "roster import uses the metadata revision shown at load",
      );
      assert.match(rosterImport.idempotencyKey, /^[A-Za-z0-9._~-]{16,128}$/);

      await selectAdminSection(page, "access");
      await page.locator('[data-level="2"]').selectOption("2");
      await page.locator('[data-save-level="2"]').click();
      const accessUpdate = await waitForLog(
        fixture,
        (item) =>
          item.endpoint === "/users/2/access-level" && item.method === "PUT",
        "PUT /users/2/access-level",
      );
      assert.equal(
        accessUpdate.ifMatch,
        '"1"',
        "user access change uses the revision returned in the user list",
      );
      assert.match(accessUpdate.idempotencyKey, /^[A-Za-z0-9._~-]{16,128}$/);
      assert.equal(
        fixture.state.users.find((user) => user.id === 2).revision,
        2,
        "the fixture advances the user revision after a successful access-level update",
      );
      await page.locator("#recordLevelFilter").selectOption("0");
      await page.locator("#selectAllRecords").click();
      await page
        .locator('#bulkLevelForm select[name="accessLevel"]')
        .selectOption("2");
      await page.locator('#bulkLevelForm button[type="submit"]').click();
      await waitForLog(
        fixture,
        (item) =>
          item.endpoint === "/records/access-level" && item.method === "PUT",
        "PUT /records/access-level",
      );

      if (width === 390) {
        const admin = await browser.newPage({
          viewport: { width, height: 900 },
        });
        admin.setDefaultTimeout(8000);
        await admin.addInitScript(() =>
          localStorage.setItem("admin_token", "synthetic-only"),
        );
        await admin.route("**/api/**", fixture.handler);
        await admin.goto(`${baseURL}/admin.html`);
        await admin
          .locator('#sidebarNav [data-nav="drafts"]')
          .waitFor({ state: "attached" });
        await selectAdminSection(admin, "drafts");
        await admin.locator('button[onclick="showCreateDraftModal()"]').click();
        assert.equal(
          await admin.locator("#draftAccessLevel").count(),
          1,
          "the normal create editor exposes access level to SupervisorGeneral+",
        );
        await admin.locator("#draftTitle").fill("Synthetic access-level draft");
        await admin.locator("#draftContent").fill("synthetic body");
        await admin.locator("#draftAccessLevel").selectOption("2");
        await admin.locator("#modalSaveBtn").click();
        const createdRecord = await waitForLog(
          fixture,
          (item) =>
            item.endpoint === "/records" &&
            item.method === "POST" &&
            item.body.title === "Synthetic access-level draft",
          "POST /records",
        );
        assert.equal(createdRecord.body.accessLevel, 2);
        await admin.locator('button[onclick="editDraft(12)"]').click();
        assert.equal(
          await admin.locator("#draftAccessLevel").inputValue(),
          "2",
          "the normal edit editor prefills the existing access level",
        );
        await admin.locator("#draftAccessLevel").selectOption("3");
        await admin.locator("#modalSaveBtn").click();
        const updatedRecord = await waitForLog(
          fixture,
          (item) => item.endpoint === "/records/12" && item.method === "PUT",
          "PUT /records/12",
        );
        assert.equal(updatedRecord.body.accessLevel, 3);
        await admin.close();
      }

      const mutations = fixture.log.filter((item) => item.idempotencyKey);
      assert.ok(
        mutations.length >= 12,
        `editorial forms use idempotency keys at ${width}px`,
      );
      assert.equal(
        mutations.every((item) =>
          /^[A-Za-z0-9._~-]{16,128}$/.test(item.idempotencyKey),
        ),
        true,
      );
      assert.equal(
        mutations
          .filter((item) => item.method === "PUT" || item.method === "DELETE")
          .every((item) => /^"[1-9]\d*"$/.test(item.ifMatch)),
        true,
        "editorial updates and deletes send the revision displayed by the API",
      );

      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `editorial workflow horizontal overflow at ${width}px`,
      );
      assert.deepEqual(errors, []);
      console.log(
        `${browserName} editorial workflows ${width}px: passed (${fixture.log.length} API requests)`,
      );
      await page.close();
    }

    const readerPage = await browser.newPage({ viewport: { width: 320, height: 850 } });
    readerPage.setDefaultTimeout(8000);
    const readerErrors = [];
    readerPage.on('pageerror', error => readerErrors.push(error.message));
    await readerPage.route('**/api/**', route => route.fulfill({ json: [] }));
    await readerPage.goto(`${baseURL}/editorial.html?own=1&tab=biography`);
    await readerPage.addStyleTag({ url: `${baseURL}/css/components/modal.css` });
    await readerPage.addStyleTag({ url: `${baseURL}/css/components/reader-versions.css` });
    await readerPage.evaluate(() => {
      const versions = [
        { id: 1, name: '第一条合成阅读版本标签很长需要在手机窗口内滚动阅读', body: 'synthetic-first-body', is_default: 0 },
        { id: 2, name: '当前默认合成阅读版本标签很长', body: 'synthetic-default-body', is_default: 1 },
        ...Array.from({ length: 5 }, (_, index) => ({ id: index + 3,
          name: `后续合成版本 ${index + 1}：这是一个较长的版本标签，用于检查横向滚动`,
          body: `synthetic-body-${index + 3}`, is_default: 0 })),
      ];
      window.siteAuth = { apiFetch: async path => path.endsWith('/versions') ? versions : [] };
    });
    await readerPage.evaluate(async baseURL => {
      const { showRecordModal } = await import(`${baseURL}/js/ui/modal.js?v=20261203-mobile-reader`);
      showRecordModal({ id: 999, title: 'Synthetic reader record', content: 'synthetic initial body',
        notes: '', honorific: '', date: '2026-04-02' });
    }, baseURL);
    const versionBar = readerPage.locator('#readerVersions');
    await versionBar.locator('[role="tab"]').nth(6).waitFor();
    assert.equal(await versionBar.evaluate(node => Boolean(node.compareDocumentPosition(document.querySelector('#modalDetailCard')?.querySelector('h2') || node) & Node.DOCUMENT_POSITION_FOLLOWING)), true,
      'the version tabs sit above the record title');
    assert.equal(await versionBar.locator('[aria-selected="true"]').textContent(), '当前默认合成阅读版本标签很长',
      'the reader opens the explicitly selected default version');
    const scrollState = await versionBar.evaluate(node => {
      node.scrollLeft = node.scrollWidth;
      const bar = node.getBoundingClientRect();
      const last = node.querySelectorAll('[role="tab"]')[6].getBoundingClientRect();
      return { clientWidth: node.clientWidth, scrollWidth: node.scrollWidth,
        lastVisible: last.left >= bar.left && last.right <= bar.right,
        pageOverflow: document.documentElement.scrollWidth > innerWidth };
    });
    assert.ok(scrollState.scrollWidth > scrollState.clientWidth, 'long version labels are horizontally scrollable inside the tab list');
    assert.equal(scrollState.lastVisible, true, 'a later version can be brought into the mobile tab viewport');
    assert.equal(scrollState.pageOverflow, false, 'reading-version labels do not make the page scroll horizontally');
    await versionBar.locator('[role="tab"]').nth(6).click();
    assert.equal(await versionBar.locator('[aria-selected="true"]').textContent(),
      '后续合成版本 5：这是一个较长的版本标签，用于检查横向滚动');
    assert.match(await readerPage.locator('#modalDetailCard .content').textContent(), /synthetic-body-7/);
    await readerPage.evaluate(async baseURL => {
      window.siteAuth = { apiFetch: async path => path.endsWith('/versions')
        ? [{ id: 1, name: '原文', body: 'synthetic-original-only', is_default: 1 }] : [] };
      const { showRecordModal } = await import(`${baseURL}/js/ui/modal.js?v=20261205-record-version-tabs`);
      showRecordModal({ id: 1000, title: 'Synthetic single-version record', content: 'synthetic body', notes: '', honorific: '', date: '2026-04-02' });
    }, baseURL);
    await versionBar.locator('[role="tab"]').waitFor();
    assert.equal(await versionBar.isVisible(), true, 'a single available version is still shown above the title');
    assert.equal(await versionBar.evaluate(node => Boolean(node.compareDocumentPosition(document.querySelector('#modalDetailCard h2')) & Node.DOCUMENT_POSITION_FOLLOWING)), true);
    assert.deepEqual(readerErrors, []);
    console.log(`${browserName} reader versions 320px: passed`);
    await readerPage.close();
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
