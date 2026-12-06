const { test, expect } = require("@playwright/test");

test("home controls expose labels, focus and pressed state", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.locator(".skip-link")).toBeFocused();
  await expect(page.locator("#library-toggle")).toHaveAttribute("aria-pressed", "false");
  await page.locator("#library-toggle").click();
  await expect(page.locator("#library-toggle")).toHaveAttribute("aria-pressed", "true");
  await page.locator("#home-settings").click();
  await expect(page.locator("#settings-dialog")).toBeVisible();
  await expect(page.locator("#settings-motion")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#settings-dialog")).toBeHidden();
});

test("reduced motion setting disables decorative transitions", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => { document.documentElement.dataset.motion = "reduced"; const probe = document.createElement("div"); probe.id = "motion-probe"; probe.className = "loader-pixel"; document.body.append(probe); });
  const duration = await page.locator("#motion-probe").evaluate((node) => getComputedStyle(node).animationDuration);
  expect(["0.01ms", "1e-05s"]).toContain(duration);
});
