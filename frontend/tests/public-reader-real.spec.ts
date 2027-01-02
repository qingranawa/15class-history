import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { IsolatedD1 } from "../../tests/helpers/d1-adapter.mjs";

for (const backend of ["Worker", "Pages"] as const) {
  test(`${backend} real public reader uses one approved projection and rejects restricted records`, async ({
    page,
  }) => {
    const DB = new IsolatedD1();
    const origin =
      backend === "Worker"
        ? "https://history.qingran.vip"
        : "https://history.qing-ran.cn";
    const env = { DB, JWT_SECRET: "synthetic-reader-fixture-only" };
    const calls: { path: string; status: number }[] = [];
    try {
      DB.database.exec(
        readFileSync(
          new URL("../../worker/schema.sql", import.meta.url),
          "utf8",
        ),
      );
      DB.database
        .exec(`INSERT INTO users(id,username,password_hash,role) VALUES(1,'synthetic-editor','fixture','Reviewer');
        INSERT INTO records(id,title,grade,date,status,access_level,type,author_id) VALUES
          (1,'合成公开记录','八上','2026-01-01','approved',0,'zhengshi',1),
          (2,'合成受限记录','八上','2026-01-02','approved',2,'zhengshi',1),
          (3,'合成草稿记录','八上','2026-01-03','draft',0,'zhengshi',1);
        INSERT INTO record_versions(id,record_id,name,body,status,access_level,sort_order) VALUES
          (11,1,'原文','合成公开版本正文','published',0,1),
          (12,1,'内部版','合成受限版本内容','published',2,2),
          (13,1,'草稿','合成草稿版本内容','draft',0,3),
          (21,2,'原文','合成不得公开正文','published',2,1),
          (31,3,'草稿','合成不得公开草稿','draft',0,1);
        INSERT INTO record_default_versions(record_id,version_id) VALUES(1,11),(2,21),(3,31);`);
      const { default: worker } = await import("../../worker/src/index.js");
      const { onRequest: pages } =
        await import("../../functions/api/[[path]].js");
      await page.route(
        (url) => url.pathname.startsWith("/api/"),
        async (route) => {
          const url = new URL(route.request().url());
          expect(route.request().method()).toBe("GET");
          const headers = new Headers(await route.request().allHeaders());
          headers.set("Origin", origin);
          const request = new Request(origin + url.pathname + url.search, {
            method: "GET",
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
          calls.push({
            path: url.pathname + url.search,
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
      await page.goto("/?view=zhengshi");
      await expect(
        page.getByRole("link", { name: "合成公开记录：阅读全文" }),
      ).toBeVisible();
      await expect(page.getByText("合成受限记录", { exact: true })).toHaveCount(
        0,
      );
      await expect(page.getByText("合成草稿记录", { exact: true })).toHaveCount(
        0,
      );
      expect(
        calls.filter(({ path }) => path === "/api/records/1?view=reader"),
      ).toHaveLength(0);
      await page.getByRole("link", { name: "合成公开记录：阅读全文" }).click();
      const reader = page.getByRole("dialog", { name: "史事详情" });
      await expect(
        reader.getByText("合成公开版本正文", { exact: true }),
      ).toBeVisible();
      expect(
        calls.filter(({ path }) => path === "/api/records/1?view=reader"),
      ).toEqual([{ path: "/api/records/1?view=reader", status: 200 }]);
      await expect(
        reader.getByText("合成受限版本内容", { exact: true }),
      ).toHaveCount(0);
      await expect(
        reader.getByText("合成草稿版本内容", { exact: true }),
      ).toHaveCount(0);
      for (const id of [2, 3]) {
        await page.goto(`/?view=zhengshi&readingRecord=${id}`);
        await expect(
          page
            .getByRole("dialog", { name: "史事详情" })
            .getByText("史事暂不可访问", { exact: true }),
        ).toBeVisible();
        expect(
          calls.filter(({ path }) => path === `/api/records/${id}?view=reader`),
        ).toEqual([{ path: `/api/records/${id}?view=reader`, status: 404 }]);
        expect(
          calls.some(({ path }) => path === `/api/records/${id}/versions`),
        ).toBe(false);
      }
    } finally {
      DB.close();
    }
  });
}
