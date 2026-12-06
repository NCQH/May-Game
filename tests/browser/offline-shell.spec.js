const { test, expect } = require("@playwright/test");

test("the home shell opens offline after the first install", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
    }
  });
  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("body.arcade-home")).toBeVisible();
  await expect(page.locator("#game-search")).toBeAttached();
  await expect(page.locator("#selection-status")).not.toBeEmpty();
});

test("a visited light game reopens offline", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
    }
  });
  await page.goto("/games/snake/");
  await expect(page.locator("#snake-board")).toBeVisible();
  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#snake-board")).toBeVisible();
});
