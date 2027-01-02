import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { IsolatedD1 } from "../../tests/helpers/d1-adapter.mjs";

for (const backend of ["Worker", "Pages"] as const) {
  test(`${backend} real public semester filter preserves scope and withdrawal`, async ({
    page,
    context,
    baseURL,
  }) => {
    const DB = new IsolatedD1();
    const origin =
      backend === "Worker"
        ? "https://history.qingran.vip"
        : "https://history.qing-ran.cn";
    const env = { DB, JWT_SECRET: "synthetic-semester-test-only" };
    const reads: {
      grade: string | null;
      cookie: boolean;
      bearer: boolean;
      status: number;
    }[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let heldIdentity = false;
    try {
      DB.database.exec(
        readFileSync(
          new URL("../../worker/schema.sql", import.meta.url),
          "utf8",
        ),
      );
      DB.database
        .exec(`INSERT INTO users(id,username,password_hash,role,access_level,roster_exam_no) VALUES
          (1,'synthetic_member_grade','fixture','Chairperson',0,NULL),(2,'synthetic_public_grade','fixture','user',0,NULL);
        INSERT INTO records(id,title,grade,date,status,access_level,type,author_id) VALUES
          (1,'合成八上公开','八上','2026-01-01','approved',0,'zhengshi',1),
          (2,'合成七下公开','七下','2025-01-01','approved',0,'zhengshi',1),
          (3,'合成八上受限','八上','2026-01-02','approved',2,'zhengshi',1),
          (4,'合成八上草稿','八上','2026-01-03','draft',0,'zhengshi',1),
          (5,'合成七下待撤版本','七下','','approved',0,'zhengshi',1);
        INSERT INTO record_versions(id,record_id,name,body,status,access_level,sort_order) VALUES
          (11,1,'原文','合成八上公开正文','published',0,1),
          (21,2,'原文','合成七下公开正文','published',0,1),
          (31,3,'原文','合成受限正文','published',2,1),
          (41,4,'草稿','合成草稿正文','draft',0,1),
          (51,5,'原文','合成撤回正文','published',0,1);
        INSERT INTO record_default_versions(record_id,version_id) VALUES(1,11),(2,21),(3,31),(4,41),(5,51);`);
      const { default: worker } = await import("../../worker/src/index.js");
      const { onRequest: pages } =
        await import("../../functions/api/[[path]].js");
      const { signJWT } = await import("../../worker/src/utils.js");
      const [memberToken, publicToken] = await Promise.all(
        [1, 2].map((userId) => signJWT({ userId }, env.JWT_SECRET)),
      );
      await context.addCookies([
        {
          name: "synthetic_existing_cookie",
          value: "fixture-only",
          url: baseURL!,
        },
      ]);
      await page.route(
        (url) => url.pathname.startsWith("/api/"),
        async (route) => {
          const url = new URL(route.request().url());
          const headers = new Headers(await route.request().allHeaders());
          if (url.pathname === "/api/auth/me" && !heldIdentity) {
            heldIdentity = true;
            await gate;
          }
          headers.set("Origin", origin);
          const request = new Request(origin + url.pathname + url.search, {
            method: route.request().method(),
            headers,
          });
          const response =
            backend === "Worker"
              ? await worker.fetch(request, env, { waitUntil() {} })
              : await pages({
                  request,
                  env,
                  params: { path: url.pathname.slice(5).split("/") },
                  waitUntil() {},
                });
          if (url.pathname === "/api/records")
            reads.push({
              grade: url.searchParams.get("grade"),
              cookie: headers.has("cookie"),
              bearer: headers.has("authorization"),
              status: response.status,
            });
          await route.fulfill({
            status: response.status,
            contentType:
              response.headers.get("content-type") ?? "application/json",
            body: await response.text(),
          });
        },
      );
      const story = (title: string) =>
        page.getByRole("link", { name: title + "：阅读全文", exact: true });
      const semester = (grade: string) =>
        page
          .getByRole("group", { name: "选择学期" })
          .getByRole("link", { name: grade, exact: true });
      await page.goto(`/?view=grade&grade=${encodeURIComponent("八上")}`);
      await expect(story("合成八上公开")).toBeVisible();
      await expect(story("合成七下公开")).toHaveCount(0);
      await expect(story("合成八上受限")).toHaveCount(0);
      await expect(story("合成八上草稿")).toHaveCount(0);
      expect(reads).toEqual([
        { grade: "八上", cookie: false, bearer: false, status: 200 },
      ]);
      await semester("七下").click();
      await expect(story("合成七下公开")).toBeVisible();
      await expect(story("合成七下待撤版本")).toBeVisible();
      await expect(story("合成八上公开")).toHaveCount(0);
      DB.database
        .prepare("UPDATE record_versions SET status='withdrawn' WHERE id=51")
        .run();
      await semester("八上").click();
      await expect(story("合成八上公开")).toBeVisible();
      await semester("七下").click();
      await expect(story("合成七下公开")).toBeVisible();
      // An approved parent may retain its existing title projection, but a
      // withdrawn reading version may never supply text or a readable detail.
      await expect(page.getByText("合成撤回正文", { exact: true })).toHaveCount(
        0,
      );
      await story("合成七下待撤版本").click();
      await expect(
        page
          .getByRole("dialog", { name: "史事详情" })
          .getByText("史事暂不可访问", { exact: true }),
      ).toBeVisible();
      await expect(page.getByText("合成撤回正文", { exact: true })).toHaveCount(
        0,
      );
      await page
        .getByRole("dialog", { name: "史事详情" })
        .getByRole("button", { name: "返回" })
        .click();
      await semester("八上").click();
      await expect(story("合成八上公开")).toBeVisible();
      const before = reads.length;
      await page.evaluate((token) => {
        localStorage.setItem("site_token", token);
        window.dispatchEvent(
          new StorageEvent("storage", {
            key: "site_token",
            newValue: token,
            storageArea: localStorage,
          }),
        );
      }, memberToken);
      await expect.poll(() => heldIdentity).toBe(true);
      await expect(story("合成八上公开")).toBeVisible();
      await expect(story("合成八上受限")).toHaveCount(0);
      const restorationReads = reads.slice(before);
      // A credential change may retire multiple anonymous epochs before the
      // verified manager settles. Each must remain the same public projection.
      expect(restorationReads.length).toBeGreaterThan(0);
      expect(
        restorationReads.every(
          (entry) =>
            entry.grade === "八上" &&
            !entry.cookie &&
            !entry.bearer &&
            entry.status === 200,
        ),
      ).toBe(true);
      release();
      await expect(story("合成八上受限")).toBeVisible();
      expect(reads.some((entry) => entry.bearer && entry.grade === null)).toBe(
        true,
      );
      await page.evaluate((token) => {
        const oldValue = localStorage.getItem("site_token");
        localStorage.setItem("site_token", token);
        window.dispatchEvent(
          new StorageEvent("storage", {
            key: "site_token",
            oldValue,
            newValue: token,
            storageArea: localStorage,
          }),
        );
      }, publicToken);
      await expect(story("合成八上受限")).toHaveCount(0);
      await expect(story("合成八上公开")).toBeVisible();
      expect(
        reads
          .filter((entry) => entry.grade !== null)
          .every(
            (entry) => !entry.cookie && !entry.bearer && entry.status === 200,
          ),
      ).toBe(true);
    } finally {
      release();
      await page.unrouteAll({ behavior: "wait" });
      DB.close();
    }
  });
}
