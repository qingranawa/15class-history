import { expect, test } from "@playwright/test";

const baseURL = process.env.REACT_TEST_DEV_SERVER === "1" ? "http://127.0.0.1:4174" : "http://127.0.0.1:4173";

test("only an anonymously verified reader persists comments, never a private alternate", async ({ page }) => {
  let privateAlternate = false;
  await page.addInitScript(() => {
    localStorage.setItem("site_token", "synthetic-session");
    localStorage.setItem("hs_comments_v2:31:1", JSON.stringify([{ id: "synthetic", author: "合成", text: "未确认旧内容", time: "" }]));
  });
  await page.route((url) => url.origin === baseURL && url.pathname.startsWith("/api/"), async (route) => {
    const signedIn = !!route.request().headers().authorization;
    const path = new URL(route.request().url()).pathname;
    const item = { id: 1, grade: "八上", type: "zhengshi", date: "2026-01-05",
      title: "合成史事", status: "approved", access_level: 0 };
    const version = { id: 11, name: "原文", record_id: 1, is_default: 1,
      access_level: 0, status: "published", body: "合成公开正文" };
    const respond = (json: unknown) => route.fulfill({ json });
    switch (path) {
      case "/api/auth/me": return respond({ id: 31, username: "合成账户", role: "user", accessLevel: 2, rosterVerified: false });
      case "/api/records": return respond([item]);
      case "/api/records/1": return respond(item);
      case "/api/records/1/versions": return respond(privateAlternate && signedIn ? [version, {
        ...version, id: 12, name: "受限版", access_level: 2, is_default: 0, body: "受限合成正文",
      }] : [version]);
      case "/api/config/public": return respond({ defaultGrade: "八上" });
      default: return respond([]);
    }
  });
  const visit = () => page.goto(baseURL + "/?view=zhengshi&readingRecord=1");
  const comments = page.getByRole("region", { name: "雁过留声" });
  async function leave(text: string) {
    await comments.getByLabel("评注内容").fill(text);
    await comments.getByRole("button", { name: "留下评注" }).click();
    await expect(comments.getByText(text, { exact: true })).toBeVisible();
  }

  await visit();
  await expect(comments.getByText(/公开史事的评注/)).toBeVisible();
  await expect(comments.getByText("未确认旧内容")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("hs_comments_v2:31:1"))).toContain("未确认旧内容");
  await leave("公开合成评注");

  privateAlternate = true;
  await visit();
  await expect(comments.getByText(/仅提供临时评注/)).toBeVisible();
  await expect(comments.getByText("公开合成评注")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("hs_comments_v2:31:1"))).toBeNull();
  await leave("受限临时合成评注");
  expect(await page.evaluate(() => Object.values(localStorage).join(" "))).not.toContain("受限临时合成评注");
  await visit();
  await expect(comments.getByText(/仅提供临时评注/)).toBeVisible();
  await expect(comments.getByText("受限临时合成评注")).toHaveCount(0);

  privateAlternate = false;
  await visit();
  await expect(comments.getByText("公开合成评注")).toBeVisible();
});
