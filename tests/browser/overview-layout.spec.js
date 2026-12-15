// Overview layout: Martial Arts sits under the pool and attribute card at the
// head of column one, and a row of pool buttons beside the attributes switches
// which pool's skills are listed, the same switch the header pool tiles are.
const { test, expect } = require("@playwright/test");
const { fixture, watchErrors, expectNoErrors, openWith, domClick } = require("./helpers");

test("Martial Arts follows the attribute card in the first column", async ({ page }) => {
  const errors = watchErrors(page);
  await openWith(page, [fixture("rigger-drones")]);
  const cards = page.locator(".sh-ov-grid > *");
  await expect(cards.nth(0).locator(".sh-attrs")).toHaveCount(1);
  await expect(cards.nth(1).locator("h3")).toContainText("Martial");
  // Column one: nothing before Running now forces a break.
  await expect(cards.nth(2)).toHaveClass(/sh-col-break/);
  expectNoErrors(errors);
});

test("pool buttons above the attributes switch the skill list", async ({ page }) => {
  const errors = watchErrors(page);
  await openWith(page, [fixture("kitchen-sink-final")]);
  const sw = page.locator(".sh-pool-switch");
  const list = page.locator(".sh-ov-grid .sh-poolskills");
  await expect(list).toHaveCount(0);

  await domClick(sw.getByRole("button", { name: "Brawn" }));
  await expect(list.locator("h4")).toHaveText("Brawn skills");
  await expect(sw.getByRole("button", { name: "Brawn" })).toHaveAttribute("aria-pressed", "true");
  // The header tile agrees: it is the same switch.
  await expect(page.locator(".sh-pool.brawn.open")).toHaveCount(1);

  await domClick(sw.getByRole("button", { name: "Focus" }));
  await expect(list.locator("h4")).toHaveText("Focus skills");
  await expect(sw.getByRole("button", { name: "Brawn" })).toHaveAttribute("aria-pressed", "false");

  await domClick(sw.getByRole("button", { name: "Focus" }));     // pressed again: closes
  await expect(list).toHaveCount(0);
  expectNoErrors(errors);
});
