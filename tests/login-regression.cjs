const fs = require('node:fs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const baseURL = process.env.HISTORY_TEST_URL || 'http://127.0.0.1:8765';
(async () => {
  const executable = process.env.CHROMIUM_PATH || (process.platform === 'linux' && fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({headless:true, ...(executable ? {executablePath:executable} : {}), args:['--no-sandbox']});
  const page = await browser.newPage();
  await page.route('**/api/**', route => route.fulfill({status:401,json:{error:'测试：账户验证失败'}}));
  await page.goto(`${baseURL}/login.html?redirect=account.html`);
  await page.locator('#loginUsername').fill('test');
  await page.locator('#loginPassword').fill('wrongpassword');
  await page.locator('#loginForm button[type=submit]').click();
  await page.getByText('测试：账户验证失败').waitFor();
  assert.equal(await page.locator('#loginPassword').inputValue(), 'wrongpassword');
  await page.getByText(/旧版共享密码/).waitFor();
  assert.equal(await page.evaluate(() => 'loginFallback' in window.siteAuth), false);
  assert.equal(await page.evaluate(() => localStorage.getItem('site_user')), null);
  assert.match(page.url(), /login\.html/);
  await page.locator('#activationTab').click();
  const examNoInput = page.locator('#activationExamNo');
  for (const [examNo, valid] of [['0424251500', false], ['0424251501', true], ['0424251560', true], ['0424251561', false]]) {
    await examNoInput.fill(examNo);
    assert.equal(await examNoInput.evaluate(input => input.checkValidity()), valid, `${examNo} client-side validity`);
  }
  // 首页快捷编辑：验证真实角色、对应 ID、保存失败保留输入、保存成功重新读取。
  for (const role of ['user', 'ExecutiveDeputyChair']) {
    const editorPage = await browser.newPage({viewport:{width:390,height:844}});
    await editorPage.addInitScript(() => localStorage.setItem('site_token', 'test-token'));
    let record = {id:71,title:'测试史事',content:'原正文',notes:'第一条，说明,第二条',related_character_ids:null,grade:'八上',type:'zhengshi',status:'approved',date:'2026-11-20'};
    let character = {id:83,name:'测试人物',nicknames:[],description:'原描述'};
    let rejected = true;
    const writes = [];
    await editorPage.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const pathname = url.pathname;
      if (request.method() === 'PUT') {
        const body = request.postDataJSON();
        writes.push({pathname,body,authorization:request.headers().authorization});
        if (rejected) {
          rejected = false;
          return route.fulfill({status:403,json:{error:'测试拒绝'}});
        }
        if (pathname === '/api/records/71') record = {...record,...body};
        else if (pathname === '/api/characters/83') character = {...character,...body,description:body.desc};
        else return route.fulfill({status:404,json:{error:'未知 ID'}});
        return route.fulfill({json:{message:'保存成功'}});
      }
      const body = pathname === '/api/auth/me' ? {id:1,username:'tester',role}
        : pathname === '/api/records' ? (url.searchParams.get('type') === 'zhengshi' ? [record] : [])
        : pathname === '/api/characters' ? [character]
        : pathname === '/api/config/public' ? {defaultGrade:'八上'} : [];
      return route.fulfill({json:body});
    });
    await editorPage.goto(`${baseURL}/index.html?view=grade&grade=八上`);
    await editorPage.locator('.welcome-message').waitFor();
    await editorPage.locator('.timeline-event-copy').first().click();
    assert.equal(await editorPage.locator('#modalNotesContent p').textContent(), '第一条，说明\n第二条');
    if (role === 'user') {
      assert.equal(await editorPage.locator('#recordQuickEdit').isVisible(), false);
      await editorPage.keyboard.press('Escape');
    } else {
      await editorPage.locator('#recordQuickEdit').click();
      await editorPage.locator('#quickEditForm [name="title"]').fill('修改后的史事');
      await editorPage.locator('#quickEditForm [name="relationMode"]').selectOption('manual');
      await editorPage.locator('#quickEditForm [name="relatedCharacter"][value="83"]').check();
      await editorPage.locator('#quickEditForm button[type="submit"]').click();
      await editorPage.getByText('测试拒绝').waitFor();
      assert.equal(await editorPage.locator('#quickEditForm [name="title"]').inputValue(), '修改后的史事');
      await editorPage.locator('#quickEditForm button[type="submit"]').click();
      await editorPage.locator('.timeline-title').filter({hasText:'修改后的史事'}).waitFor();
      assert.equal(writes[1].pathname, '/api/records/71');
      assert.equal(writes[1].authorization, 'Bearer test-token');
      assert.equal(Object.hasOwn(writes[1].body, 'status'), false);
      assert.deepEqual(writes[1].body.related_character_ids, [83]);
      await editorPage.locator('.timeline-event-copy').first().click();
      await editorPage.locator('#modalRelatedGrid .character-card').filter({hasText:'测试人物'}).waitFor();
      await editorPage.keyboard.press('Escape');
      assert.equal(new URL(editorPage.url()).searchParams.get('grade'), '八上');
    }
    await editorPage.locator('#viewFilterToggle').click();
    await editorPage.locator('[data-type="characters"]').click();
    await editorPage.locator('.character-card').first().click();
    if (role === 'user') {
      assert.equal(await editorPage.locator('#characterQuickEdit').isVisible(), false);
      assert.equal(writes.length, 0);
    } else {
      await editorPage.locator('#characterQuickEdit').click();
      await editorPage.locator('#quickEditForm [name="name"]').fill('修改后的人物');
      await editorPage.locator('#quickEditForm button[type="submit"]').click();
      await editorPage.locator('.char-name').filter({hasText:'修改后的人物'}).waitFor();
      assert.equal(writes[2].pathname, '/api/characters/83');
    }
    await editorPage.close();
  }
  await browser.close();
  console.log('login failure and legacy fallback regressions passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
