const { test, expect } = require("@playwright/test");

test("a failed save is announced without blocking play", async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = function setItem() {
      throw new DOMException("quota", "QuotaExceededError");
    };
  });
  await page.goto("/games/2048/");
  const result = await page.evaluate(() => globalThis.MayGameKit.createStore("probe").save({ score: 1 }));
  expect(result).toEqual({ ok: false, reason: "quota" });
  await expect(page.locator("#maygame-save-status")).toContainText("hết dung lượng");
});

test("a save changed in another tab shows a conflict notice", async ({ context }) => {
  const first = await context.newPage();
  await first.goto("/games/2048/");
  const second = await context.newPage();
  await second.goto("/games/2048/");
  await second.evaluate(() => localStorage.setItem("may-game:v1:2048", JSON.stringify({ bestScore: 7 })));
  await expect(first.locator("#maygame-tab-status")).toContainText("tab khác");
});
