import { expect, test } from "@playwright/test";
const baseURL =
  process.env.REACT_TEST_BASE_URL ??
  (process.env.REACT_TEST_DEV_SERVER === "1"
    ? "http://127.0.0.1:4174"
    : "http://127.0.0.1:4173");

test.use({
  timezoneId: process.env.READER_COMMENT_TEST_TIMEZONE ?? "Asia/Shanghai",
});

test("online comments use verified public scope, approved identity, consent, server state and no legacy storage", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  let privateAlternate = false,
    proofUnavailable = false,
    online = true,
    eligible = true,
    failOnce = true;
  let phase = "pending",
    posts = 0,
    listReads = 0,
    withdraws = 0;
  let payload: Record<string, unknown> = {};
  const keys: string[] = [];
  await page.addInitScript(() => {
    localStorage.setItem("site_token", "synthetic-session");
    const originalGet = Storage.prototype.getItem,
      originalSet = Storage.prototype.setItem,
      originalRemove = Storage.prototype.removeItem;
    originalSet.call(
      localStorage,
      "hs_comments_v2:31:1",
      "old unclassified synthetic",
    );
    originalSet.call(
      localStorage,
      "hs_comments_public_v3:31:1",
      "old proven public synthetic",
    );
    const operations: string[] = [];
    Object.defineProperty(window, "__legacyCommentOperations", {
      value: operations,
    });
    const check = (key: string, op: string) => {
      if (key.startsWith("hs_comments")) {
        operations.push(op);
        throw Error("legacy comments must not be inspected");
      }
    };
    Storage.prototype.getItem = function (key) {
      check(key, "read");
      return originalGet.call(this, key);
    };
    Storage.prototype.setItem = function (key, value) {
      check(key, "write");
      return originalSet.call(this, key, value);
    };
    Storage.prototype.removeItem = function (key) {
      check(key, "delete");
      return originalRemove.call(this, key);
    };
  });
  await page.route(
    (url) => url.origin !== baseURL,
    (route) => route.abort(),
  );
  const comment = {
    id: "RC-00000000000000000000000000000005",
    author: "留声者-ABC123",
    text: "合成评论 <script>文本</script>",
    created_at: "2026-12-29T01:00:00Z",
    updated_at: "2026-12-29T01:00:00Z",
    revision: 1,
    record_id: 1,
  };
  const publicItem = {
    id: "RC-00000000000000000000000000000006",
    author: "留声者-XYZ123",
    text: "已经公开的合成评论",
    created_at: "2026-12-29 16:00:00",
  };
  await page.route(
    (url) => url.origin === baseURL && url.pathname.startsWith("/api/"),
    async (route) => {
      const signedIn = !!route.request().headers().authorization;
      const url = new URL(route.request().url());
      const method = route.request().method();
      const item = {
        id: 1,
        grade: "八上",
        type: "zhengshi",
        date: "2026-01-05",
        title: "合成史事",
        status: "approved",
        access_level: 0,
      };
      const version = {
        id: 11,
        name: "原文",
        record_id: 1,
        is_default: 1,
        access_level: 0,
        status: "published",
        body: "合成公开正文",
      };
      const respond = (json: unknown, status = 200) =>
        route.fulfill({ json, status });
      switch (url.pathname) {
        case "/api/auth/me":
          return respond({
            id: 31,
            username: "不应作为署名的真实账户",
            role: "user",
            accessLevel: 2,
            rosterVerified: true,
          });
        case "/api/records":
          return respond([item]);
        case "/api/records/1": {
          if (url.searchParams.get("view") !== "reader") return respond(item);
          if (proofUnavailable && !signedIn)
            return respond({ error: "无公开证明" }, 503);
          const versions =
            privateAlternate && signedIn
              ? [
                  version,
                  {
                    ...version,
                    id: 12,
                    name: "受限版",
                    access_level: 2,
                    is_default: 0,
                    body: "受限正文",
                  },
                ]
              : [version];
          return respond({ record: item, versions });
        }
        case "/api/records/1/versions":
          if (proofUnavailable && !signedIn)
            return respond({ error: "无公开证明" }, 503);
          return respond(
            privateAlternate && signedIn
              ? [
                  version,
                  {
                    ...version,
                    id: 12,
                    name: "受限版",
                    access_level: 2,
                    is_default: 0,
                    body: "受限正文",
                  },
                ]
              : [version],
          );
        case "/api/config/public":
          return respond({ defaultGrade: "八上" });
        case "/api/record-comments":
          if (method === "POST") {
            expect(signedIn).toBe(true);
            posts++;
            keys.push(route.request().headers()["idempotency-key"]);
            payload = route.request().postDataJSON();
            if (failOnce) {
              failOnce = false;
              return respond({ error: "合成提交失败，请重试" }, 503);
            }
            phase = "pending";
            return respond({ ...comment, status: phase }, 201);
          }
          listReads++;
          expect(signedIn).toBe(false);
          return respond({
            enabled: online,
            posting_open: online,
            notice_version: online ? "n1" : null,
            privacy_notice: online ? "合成告知：仅本项处理。" : null,
            items: online ? [publicItem] : [],
            total: online ? 1 : 0,
            page: 1,
            page_size: 20,
          });
        case "/api/record-comments/mine":
          expect(signedIn).toBe(true);
          return respond({
            can_post: eligible,
            items:
              posts > 1
                ? [
                    {
                      ...comment,
                      status: phase,
                      revision: phase === "withdrawn" ? 2 : 1,
                    },
                  ]
                : [],
            total: posts > 1 ? 1 : 0,
            page: 1,
            page_size: 20,
          });
        case "/api/record-comments/RC-00000000000000000000000000000005/withdraw":
          expect(signedIn).toBe(true);
          expect(route.request().headers()["if-match"]).toBe('"1"');
          expect(route.request().postDataJSON()).toEqual({});
          withdraws++;
          phase = "withdrawn";
          return respond({ id: comment.id, status: phase, revision: 2 });
        default:
          return respond([]);
      }
    },
  );
  const visit = () => page.goto(baseURL + "/?view=zhengshi&readingRecord=1");
  const comments = page.getByRole("region", { name: "雁过留声" });
  const body = page.locator("textarea[name=comment]");
  await page.setViewportSize({ width: 1440, height: 900 });
  await visit();
  await expect(comments.getByText(publicItem.text)).toBeVisible({
    timeout: 15_000,
  });
  const time = comments.locator("time").first();
  await expect(time).toHaveAttribute("datetime", "2026-12-29T16:00:00.000Z");
  await expect(time).toHaveText(
    await page.evaluate(() =>
      new Date("2026-12-29T16:00:00Z").toLocaleString("zh-CN"),
    ),
  );
  await expect(body).toBeVisible();
  await expect(body).toBeDisabled();
  const disclosure = comments.locator("details");
  await expect(disclosure).not.toHaveAttribute("open", "");
  await expect(comments.getByText("合成告知：仅本项处理。")).toBeHidden();
  await disclosure.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(comments.getByText("合成告知：仅本项处理。")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(comments.getByText("合成告知：仅本项处理。")).toBeHidden();
  await expect(comments.getByText("提交前确认")).toHaveCount(0);
  await comments.screenshot({ path: info.outputPath("comments-initial.png") });
  await comments.getByRole("button", { name: "发布评论" }).click();
  const confirmation = page.getByRole("dialog", { name: "评论提交资格" });
  await expect(confirmation).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(confirmation).toBeHidden();
  await expect(comments).toBeVisible();
  expect(posts).toBe(0);
  await comments.getByRole("button", { name: "发布评论" }).click();
  await confirmation.getByLabel("未满十四周岁或暂不确认").check();
  await expect(body).toBeDisabled();
  expect(posts).toBe(0);
  await expect(
    confirmation.getByRole("button", { name: "继续填写" }),
  ).toBeDisabled();
  await confirmation.getByRole("button", { name: "取消" }).click();
  await expect(confirmation).toBeHidden();
  expect(posts).toBe(0);
  await comments.getByRole("button", { name: "发布评论" }).click();
  await confirmation.getByLabel("已满十四周岁").check();
  await expect(body).toBeDisabled();
  await confirmation.getByLabel("已阅读并同意本次评论信息处理说明").check();
  await confirmation.screenshot({
    path: info.outputPath("comments-confirmation.png"),
  });
  await confirmation.getByRole("button", { name: "继续填写" }).click();
  await expect(confirmation).toBeHidden();
  await expect(body).toBeFocused();
  await expect(body).toBeVisible();
  await expect(body).toBeEnabled();
  await expect(comments.getByLabel("署名")).toHaveCount(0);
  await expect(comments.getByText(/署名由服务端生成/)).toBeVisible();
  await expect(comments.getByText("不应作为署名的真实账户")).toHaveCount(0);
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      const boxes = await comments
        .locator(".archive-parity-comment-form")
        .evaluate((node) =>
          Array.from(node.querySelectorAll("input,textarea,button")).map(
            (el) => {
              const r = el.getBoundingClientRect();
              return {
                height: r.height,
                right: r.right,
                left: r.left,
                top: r.top,
              };
            },
          ),
        );
      expect(boxes.map((box) => box.height)).toEqual([44, 44]);
      expect(Math.abs(boxes[0].top - boxes[1].top)).toBeLessThanOrEqual(1);
      const personBounds = await page
        .getByRole("region", { name: "本卷相关人物" })
        .boundingBox();
      const commentBounds = await comments.boundingBox();
      expect(Math.abs(personBounds!.x - commentBounds!.x)).toBeLessThanOrEqual(
        1,
      );
      expect(
        Math.abs(personBounds!.width - commentBounds!.width),
      ).toBeLessThanOrEqual(1);
      console.log(
        "COMMENT_GRID",
        JSON.stringify({ width, theme, personBounds, commentBounds, boxes }),
      );
      expect(boxes.every((box) => box.right <= width && box.left >= 0)).toBe(
        true,
      );
      await comments.screenshot({
        path: info.outputPath(`comments-${width}-${theme}.png`),
      });
    }
  }
  await body.fill(comment.text);
  await comments.getByRole("button", { name: "发布评论" }).click();
  await expect(comments.getByRole("alert")).toHaveText("合成提交失败，请重试");
  await expect(body).toHaveValue(comment.text);
  await comments.getByRole("button", { name: "发布评论" }).click();
  await expect(
    comments.getByText("评论已提交，等待审核；尚未公开。"),
  ).toBeVisible();
  expect(keys[0]).toBe(keys[1]);
  expect(payload).toEqual({
    record_id: 1,
    text: comment.text,
    consent: true,
    notice_version: "n1",
    age_confirmed_14_plus: true,
  });
  await expect(comments.getByText("待审核", { exact: true })).toBeVisible();
  await expect(comments.getByText(comment.text, { exact: true })).toBeVisible();
  const ownTime = comments.locator("time").last();
  await expect(ownTime).toHaveAttribute("datetime", "2026-12-29T01:00:00.000Z");
  await expect(ownTime).toHaveText(
    await page.evaluate(() =>
      new Date("2026-12-29T01:00:00Z").toLocaleString("zh-CN"),
    ),
  );
  await expect(comments.locator("script")).toHaveCount(0);
  page.once("dialog", (dialog) => dialog.accept());
  await comments.getByRole("button", { name: "撤回评论" }).click();
  await expect(comments.getByText("已撤回", { exact: true })).toBeVisible();
  expect(withdraws).toBe(1);
  eligible = false;
  await visit();
  await expect(
    comments.getByText("当前账户尚无已核验的评论发布资格。"),
  ).toBeVisible({ timeout: 15_000 });
  await expect(body).toHaveCount(0);
  online = false;
  await visit();
  await expect(comments.getByText("在线评论功能尚未开放。")).toBeVisible({
    timeout: 15_000,
  });
  await expect(body).toHaveCount(0);
  let readCount = listReads;
  proofUnavailable = true;
  await visit();
  await expect(comments.getByText(/未确认全部阅读内容公开/)).toBeVisible({
    timeout: 15_000,
  });
  expect(listReads).toBe(readCount);
  proofUnavailable = false;
  privateAlternate = true;
  await visit();
  await expect(comments.getByText(/未确认全部阅读内容公开/)).toBeVisible({
    timeout: 15_000,
  });
  expect(listReads).toBe(readCount);
  expect(
    await page.evaluate(
      () =>
        (window as Window & { __legacyCommentOperations: string[] })
          .__legacyCommentOperations,
    ),
  ).toEqual([]);
});
