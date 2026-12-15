// In or out of combat. Pools, MCP dice and the loadout's action costs only
// drain in combat; outside a fight a roll uses its dice and leaves the pool
// full. Rolling initiative puts the sheet in combat, and leaving combat
// refreshes everything the way New round does.
const { test, expect } = require("@playwright/test");
const { fixture, watchErrors, expectNoErrors, openWith, domClick } = require("./helpers");

const roller = page => page.locator("#die-roller .sh-roller");
const count = page => page.locator("#die-roller .sh-roller-count-input");
const combatSwitch = page => page.locator("#die-roller .sh-combat-toggle input");
const used = (page, pool) => page.evaluate(p => poolState(p).used, pool);

async function openRollerOnFocus(page) {
  await domClick(page.locator(".sh-roller-fab"));
  await page.locator("#die-roller .sh-roller-pool").selectOption("Focus");
  await count(page).fill("3");
}

function unhurt(name = "kitchen-sink-final") {
  const c = fixture(name);
  c.play.physical_damage = 0; c.play.stun_damage = 0;
  return c;
}

test("a saved character with no combat state opens out of combat", async ({ page }) => {
  await openWith(page, [unhurt()]);
  expect(await page.evaluate(() => inCombat())).toBe(false);
  await domClick(page.locator(".sh-roller-fab"));
  await expect(combatSwitch(page)).not.toBeChecked();
});

test("out of combat a roll leaves its pool full and New round is hidden", async ({ page }) => {
  const errors = watchErrors(page);
  await openWith(page, [unhurt()]);
  await openRollerOnFocus(page);
  await expect(roller(page)).toContainText("Out of combat: no dice spent");
  await domClick(page.locator("#die-roller .sh-roller-roll"));
  expect(await used(page, "Focus")).toBe(0);
  await expect(page.locator("#die-roller").getByRole("button", { name: "New round" })).toHaveCount(0);
  await expect(page.locator(".sh-actions-strip").getByRole("button", { name: "New round" })).toHaveCount(0);
  expectNoErrors(errors);
});

test("in combat a roll spends its pool as before", async ({ page }) => {
  const c = unhurt(); c.play.in_combat = true;
  await openWith(page, [c]);
  await openRollerOnFocus(page);
  await domClick(page.locator("#die-roller .sh-roller-roll"));
  expect(await used(page, "Focus")).toBe(3);
  await expect(page.locator("#die-roller").getByRole("button", { name: "New round" })).toBeVisible();
});

test("out of combat Dodge isn't capped to what's left", async ({ page }) => {
  await openWith(page, [unhurt()]);
  await page.evaluate(() => { const ps = poolState("Finesse"); ps.setUsed(ps.max - 1); renderSheet(); });
  await page.evaluate(() => openPoolRoller({ dice: 0, pool: "Finesse", label: "Dodge", capToPool: true }));
  await count(page).fill("4");
  await expect(count(page)).toHaveValue("4");
});

test("rolling initiative starts combat with full pools, and a re-roll doesn't reset", async ({ page }) => {
  const errors = watchErrors(page);
  await openWith(page, [unhurt()]);
  await page.evaluate(() => { poolState("Focus").setUsed(2); });
  await page.evaluate(() => openInitiativeRoller());
  await domClick(page.locator("#die-roller .sh-roller-roll"));
  expect(await page.evaluate(() => inCombat())).toBe(true);
  expect(await used(page, "Focus")).toBe(0);
  await expect(combatSwitch(page)).toBeChecked();
  // Spend some, then roll initiative again: still the same round.
  await page.evaluate(() => { poolState("Focus").setUsed(2); });
  await page.evaluate(() => openInitiativeRoller());
  await domClick(page.locator("#die-roller .sh-roller-roll"));
  expect(await used(page, "Focus")).toBe(2);
  expectNoErrors(errors);
});

test("leaving combat refreshes pools and actions and keeps the roller open", async ({ page }) => {
  const c = unhurt(); c.play.in_combat = true;
  await openWith(page, [c]);
  await page.evaluate(() => { poolState("Focus").setUsed(2); CHAR.play.actions_used = { simple: 1 }; });
  await domClick(page.locator(".sh-roller-fab"));
  await domClick(combatSwitch(page));
  expect(await page.evaluate(() => inCombat())).toBe(false);
  expect(await used(page, "Focus")).toBe(0);
  expect(await page.evaluate(() => CHAR.play.actions_used)).toEqual({});
  await expect(roller(page)).toBeVisible();
  // The Actions strip shows the same state.
  await expect(page.locator(".sh-actions-strip .sh-combat-toggle input")).not.toBeChecked();
});

test("the Actions strip switch puts the sheet in combat", async ({ page }) => {
  await openWith(page, [unhurt()]);
  await domClick(page.locator(".sh-actions-strip .sh-combat-toggle input"));
  expect(await page.evaluate(() => inCombat())).toBe(true);
  expect(await page.evaluate(() => CHAR.play.in_combat)).toBe(true);
});

test("out of combat the loadout's action costs aren't charged", async ({ page }) => {
  const c = unhurt(); c.play.action_costs = true;
  await openWith(page, [c]);
  expect(await page.evaluate(() => spendActionUnits(null, 1, "test"))).toBe(true);
  expect(await page.evaluate(() => (CHAR.play.actions_used || {}).simple || 0)).toBe(0);
  await page.evaluate(() => setCombat(true));
  expect(await page.evaluate(() => spendActionUnits(null, 1, "test"))).toBe(true);
  expect(await page.evaluate(() => CHAR.play.actions_used.simple)).toBe(1);
});

test("out of combat running a program spends no MCP or pool dice", async ({ page }) => {
  const errors = watchErrors(page);
  await openWith(page, [unhurt("decker-two-decks")]);
  const before = await page.evaluate(() => ({ mcp: CHAR.play.mcp_dice, used: { ...CHAR.play.pool_used } }));
  await domClick(page.locator(".sh-tabs button", { hasText: /deck/i }));
  const run = page.locator("button", { hasText: /^Run \(\d+d\)$/ }).first();
  await domClick(run);
  await expect(roller(page)).toContainText("out of combat, no dice spent");
  const after = await page.evaluate(() => ({ mcp: CHAR.play.mcp_dice, used: { ...CHAR.play.pool_used } }));
  expect(after).toEqual(before);
  expectNoErrors(errors);
});
