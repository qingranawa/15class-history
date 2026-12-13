import { expect, test } from "@playwright/test";

const baseURL =
  process.env.REACT_TEST_DEV_SERVER === "1"
    ? "http://127.0.0.1:4174"
    : "http://127.0.0.1:4173";

test("router and Query Provider mount an empty foundation shell", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("/");
  await expect(page.locator("#app-root")).toHaveAttribute(
    "data-route-path",
    "/",
  );
  await expect(page.locator("#app-root")).toBeEmpty();

  await page.goto("/?view=foundation-check");
  await expect(page.locator("#app-root")).toHaveAttribute(
    "data-route-path",
    "/",
  );
  await expect(page).toHaveURL(/\?view=foundation-check$/);
  await page.goBack();
  await expect(page).toHaveURL(`${baseURL}/`);

  expect(pageErrors).toEqual([]);
});
