import type { Locator } from "@playwright/test";

/** 通过共享选择器的交互选项选择字段值。 */
export async function selectSharedOption(trigger: Locator, value: string) {
  await trigger.click();
  await trigger
    .page()
    .locator(`[role="option"][data-value=${JSON.stringify(value)}]`)
    .click();
}
