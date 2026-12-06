const { test, expect } = require("@playwright/test");

test("library mode lists every game and filters with search", async ({ page }) => {
  await page.goto("/");
  await page.locator("#library-toggle").click();
  await expect(page.locator(".library-card")).toHaveCount(12);
  await page.locator("#search-toggle").click();
  await page.locator("#game-search").fill("co tuong");
  await expect(page.locator(".library-card")).toHaveCount(1);
  await expect(page.locator(".library-card")).toContainText("Cờ tướng");
  await page.locator(".library-card").click();
  await expect(page).toHaveURL(/\/games\/co-tuong\//);
});
