import { expect, test } from "@playwright/test";

const pages = [
  { path: "/guide", heading: "📘 新手指南", title: "使用指南" },
  { path: "/contribute", heading: "📝 如何投稿", title: "投稿说明" },
  { path: "/joinus", heading: "🤝 加入我们", title: "加入我们" },
] as const;

for (const { path, heading, title } of pages) {
  test(`${path} opens directly, survives reload and replaces old links`, async ({
    page,
  }) => {
    const queryAndHash = "?source=history&tag=%E6%8C%87%E5%8D%97#section";
    for (const entry of [path, `${path}.html`, `/history${path}.html`]) {
      await page.goto(entry + queryAndHash);
      await expect(
        page.getByRole("heading", { level: 1, name: heading }),
      ).toBeVisible();
      await expect(page).toHaveTitle(`${title} · 15班史记`);
      await expect(page).toHaveURL((url) => {
        return url.pathname + url.search + url.hash === path + queryAndHash;
      });
    }

    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: heading }),
    ).toBeVisible();
  });
}

test("contribute explains and links the current submission and account routes", async ({
  page,
}) => {
  await page.goto("/contribute");
  await expect(
    page.getByRole("link", { name: "我要投稿", exact: true }).first(),
  ).toHaveAttribute("href", "/submit");
  await expect(
    page.getByRole("link", { name: "账户页", exact: true }),
  ).toHaveAttribute("href", "/account");
  await expect(
    page.getByText(
      "文字可直接在线投稿；图片、截图等素材可通过邮件或联系编委会提交。",
    ),
  ).toBeVisible();
});
