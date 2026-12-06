const { test, expect } = require("@playwright/test");

test("global settings persist motion and game mute", async ({ page }) => {
  await page.goto("/");
  await page.locator("#home-settings").click();
  await page.locator("#settings-motion").selectOption("reduced");
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced");
  await page.locator("#settings-muted").check();
  await expect(page.locator("html")).toHaveAttribute("data-game-muted", "true");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced");
  await expect(page.locator("html")).toHaveAttribute("data-game-muted", "true");
});
