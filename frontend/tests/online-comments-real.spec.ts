import { test, expect, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import { IsolatedD1 } from "../../tests/helpers/d1-adapter.mjs";
import worker from "../../worker/src/index.js";
import { signJWT } from "../../worker/src/utils.js";

const secret = "synthetic-comments-real-browser-only";
const endpoint = "/api/record-comments";
test("real browser/Worker/D1: author registers, independent reviewer approves, public sees and author withdraws", async ({
  browser,
}, info) => {
  test.setTimeout(120_000);
  const db = new IsolatedD1();
  db.database.exec(
    fs.readFileSync(
      new URL("../../worker/schema.sql", import.meta.url),
      "utf8",
    ),
  );
  db.database
    .exec(`INSERT INTO users(id,username,password_hash,role) VALUES(1,'SYNTHETIC-REVIEWER-PRIVATE','synthetic','Reviewer'),(2,'SYNTHETIC-AUTHOR-PRIVATE','synthetic','user');
 INSERT INTO class_roster(exam_no,legal_name,bound_at) VALUES('0424251501','SYNTHETIC-ID-ONLY',datetime('now'));
 UPDATE users SET roster_exam_no='0424251501',access_level=1 WHERE id=2;
 INSERT INTO records(id,title,grade,author_id,status,access_level,type,date) VALUES(10,'合成评注史事','八上',1,'approved',0,'zhengshi','2026-12-01');
 INSERT INTO record_versions(id,record_id,name,body,is_original,status,access_level) VALUES(101,10,'原文','合成公开正文',1,'published',0);`);
  const policy = {
    notice_version: "synthetic-real-browser-comments",
    privacy_notice: "合成独立测试告知，仅使用合成数据。",
    approved_policy_reference: "SYNTHETIC-ONLY",
    retention_days: 30,
    moderator_user_ids: [1],
    verified_author_user_ids: [],
  };
  const env = {
    DB: db,
    JWT_SECRET: secret,
    RECORD_COMMENTS_DATA_KEY: randomBytes(32).toString("hex"),
    RECORD_COMMENTS_POLICY_JSON: JSON.stringify(policy),
    RECORD_COMMENTS_POLICY_SHA256: createHash("sha256")
      .update(JSON.stringify(policy))
      .digest("hex"),
    RECORD_COMMENTS_POLICY_APPROVED: "true",
    RECORD_COMMENTS_RETENTION_APPROVED: "true",
    RECORD_COMMENTS_ENABLED: "true",
  };
  const tokens = await Promise.all(
    [1, 2].map((userId) => signJWT({ userId }, secret)),
  );
  const contexts = await Promise.all([
    browser.newContext({ viewport: { width: 1440, height: 900 } }),
    browser.newContext({ viewport: { width: 1440, height: 900 } }),
    browser.newContext({
      viewport: { width: 390, height: 844 },
      colorScheme: "dark",
    }),
  ]);
  const captures: Array<{ method: string; path: string; status: number }> = [];
  async function install(page: Page, token?: string, key?: string) {
    if (token && key)
      await page.addInitScript(
        ({ token, key }) => localStorage.setItem(key, token),
        { token, key },
      );
    await page.route(
      (url) => url.pathname.startsWith("/api/"),
      async (route) => {
        const request = route.request();
        const headers = new Headers(request.headers());
        const response = await worker.fetch(
          new Request(request.url(), {
            method: request.method(),
            headers,
            ...(request.postDataBuffer()
              ? { body: request.postDataBuffer()! }
              : {}),
          }),
          env,
          {},
        );
        captures.push({
          method: request.method(),
          path: new URL(request.url()).pathname,
          status: response.status,
        });
        await route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers.entries()),
          body: await response.text(),
        });
      },
    );
  }
  const text = "合成独立评论（纯文本）";
  try {
    const author = await contexts[0]!.newPage(),
      reviewer = await contexts[1]!.newPage(),
      reader = await contexts[2]!.newPage();
    await install(author, tokens[1], "site_token");
    await install(reviewer, tokens[0], "admin_token");
    await install(reader);
    const readerPath = "/?view=zhengshi&readingRecord=10";
    await author.goto(readerPath);
    const note = author.getByRole("region", { name: "雁过留声" });
    await expect(note.getByRole("button", { name: "发布评论" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(author.locator("textarea[name=comment]")).toBeDisabled();
    await note.getByRole("button", { name: "发布评论" }).click();
    const confirmation = author.getByRole("dialog", { name: "评论提交资格" });
    await confirmation.getByLabel("未满十四周岁或暂不确认").check();
    await expect(author.locator("textarea[name=comment]")).toBeDisabled();
    await confirmation.getByLabel("已满十四周岁").check();
    await confirmation.getByLabel("已阅读并同意本次评论信息处理说明").check();
    await confirmation.getByRole("button", { name: "继续填写" }).click();
    await note.getByLabel("评论内容").fill(text);
    await note.getByRole("button", { name: "发布评论" }).click();
    await expect(
      note.getByText("评论已提交，等待审核；尚未公开。"),
    ).toBeVisible({ timeout: 15_000 });
    await expect(note.getByText("待审核", { exact: true })).toBeVisible();
    const created = db.database
      .prepare("SELECT id,status,text_payload FROM record_comments")
      .get()!;
    expect(created.status).toBe("pending");
    expect(String(created.text_payload)).not.toContain(text);
    await note.screenshot({
      path: info.outputPath("actual-author-pending.png"),
    });
    await reader.goto(readerPath);
    const publicNote = reader.getByRole("region", { name: "雁过留声" });
    await expect(publicNote.getByText("暂无公开评论。")).toBeVisible({
      timeout: 20_000,
    });
    await expect(publicNote.getByText(text)).toHaveCount(0);
    await reviewer.goto("/admin?tab=comments");
    await expect(
      reviewer.getByRole("heading", { name: "评论审议" }),
    ).toBeVisible({ timeout: 20_000 });
    await reviewer.getByRole("button", { name: "审核", exact: true }).click();
    await expect(
      reviewer.getByRole("button", { name: "通过并公开" }),
    ).toBeDisabled();
    await reviewer.getByLabel(/已独立核查内容适当/).check();
    reviewer.once("dialog", (dialog) => dialog.accept());
    await reviewer.getByRole("button", { name: "通过并公开" }).click();
    await expect(reviewer.getByText("审核通过。")).toBeVisible({
      timeout: 15_000,
    });
    expect(
      db.database
        .prepare("SELECT status FROM record_comments WHERE id=?")
        .get(created.id)?.status,
    ).toBe("approved");
    await reader.reload();
    await expect(publicNote.getByText(text)).toBeVisible({ timeout: 20_000 });
    await expect(publicNote.getByText(/SYNTHETIC-AUTHOR-PRIVATE/)).toHaveCount(
      0,
    );
    await publicNote.screenshot({
      path: info.outputPath("actual-public-approved-mobile-dark.png"),
    });
    await author.reload();
    await expect(note.getByText("已公开", { exact: true })).toBeVisible({
      timeout: 20_000,
    });
    author.once("dialog", (dialog) => dialog.accept());
    await note.getByRole("button", { name: "撤回评论" }).click();
    await expect(note.getByText("评论已撤回。")).toBeVisible({
      timeout: 15_000,
    });
    expect(
      db.database
        .prepare("SELECT status,text_payload FROM record_comments WHERE id=?")
        .get(created.id),
    ).toMatchObject({ status: "withdrawn", text_payload: "" });
    await reader.reload();
    await expect(publicNote.getByText("暂无公开评论。")).toBeVisible({
      timeout: 20_000,
    });
    await expect(publicNote.getByText(text)).toHaveCount(0);
    expect(
      captures.some(
        (e) => e.method === "POST" && e.path === endpoint && e.status === 201,
      ),
    ).toBeTruthy();
    expect(
      captures.some(
        (e) =>
          e.method === "PUT" &&
          e.path === `${endpoint}/admin/${created.id}` &&
          e.status === 200,
      ),
    ).toBeTruthy();
    expect(
      captures.some(
        (e) =>
          e.method === "POST" &&
          e.path === `${endpoint}/${created.id}/withdraw` &&
          e.status === 200,
      ),
    ).toBeTruthy();
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
    db.close();
  }
});
