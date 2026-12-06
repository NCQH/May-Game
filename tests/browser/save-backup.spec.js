const { test, expect } = require("@playwright/test");
const fs = require("node:fs");

test("save backup exports and restores local game data", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("may-game:v1:snake", JSON.stringify({ bestScore: 12 }));
  });
  await page.goto("/");
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#save-backup").click();
  const download = await downloadPromise;
  const exported = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
  expect(exported.version).toBe(1);
  expect(exported.games["may-game:v1:snake"]).toContain("12");

  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#save-restore").setInputFiles({
    name: "save.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      version: 1,
      games: { "may-game:v1:snake": JSON.stringify({ bestScore: 99 }) },
    })),
  });
  await expect.poll(() => page.evaluate(() => localStorage.getItem("may-game:v1:snake")))
    .toContain("99");
});
