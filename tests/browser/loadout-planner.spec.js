// The Overview's Mission loadout: a Ready column and a Packed column, and a
// Plan loadout dialog that sets the same Equip / Worn / Carried fields the
// Gear tab does. Characters saved before it existed carry no new fields, so
// they must read exactly as their Gear tab says.
const { test, expect } = require("@playwright/test");
const { fixture, watchErrors, expectNoErrors, openWith, domClick } = require("./helpers");

function kitted() {
  const c = fixture("kitchen-sink-final");
  c.weapons.push(
    { name: "Explosive Grenade", smart: false, mods: [], equipped: true, qty: 6, carried_qty: 2, carried: true },
    { name: "Ares TAG-1 Taser", smart: false, mods: [], equipped: false, qty: 1 });
  c.armor = [
    { name: "Heavy leathers", style: "", material: "", extras: [], active: true },
    { name: "Tactical Plate", style: "", material: "", extras: [], active: false }];
  // BioGel has no carried fields at all: an older save carries everything it owns.
  c.gear.push({ name: "BioGel", qty: 3 }, { name: "Bliss", qty: 1, carried: false, carried_qty: 0 });
  return c;
}

const stored = page => page.evaluate(() => ({
  taser: allWeapons().find(w => w.name === "Ares TAG-1 Taser").equipped,
  plate: allArmor().find(a => a.name === "Tactical Plate").active,
  leathers: allArmor().find(a => a.name === "Heavy leathers").active,
  biogel: carriedQty(allGear().find(g => g.name === "BioGel")),
}));

test("Overview splits the loadout into Ready and Packed, naming what stayed home", async ({ page }) => {
  const errors = watchErrors(page);
  await openWith(page, [kitted()]);
  const card = page.locator(".sh-loadout");
  await expect(card.locator("h3")).toHaveText("Mission loadout");
  const packed = card.locator(".sh-loadout-packed");
  await expect(packed).toContainText("Katana");
  await expect(packed).toContainText("Explosive Grenade");
  await expect(packed).toContainText("BioGel");           // legacy entry: carried
  await expect(packed).toContainText("×3");
  await expect(packed.locator(".sh-packed-left"))
    .toHaveText("Left behind: Ares TAG-1 Taser · Tactical Plate · Bliss.");
  await expect(card.locator(".sh-loadout-ready")).toContainText("Heavy leathers");
  // Conceal is stated once, in the header line, not again in the Ready column.
  await expect(card.locator(".sh-loadout-sum")).toContainText("Conceal");
  await expect(card.locator(".sh-conceal")).toHaveCount(0);
  expect(await stored(page)).toEqual({ taser: false, plate: false, leathers: true, biogel: 3 });
  expectNoErrors(errors);
});

test("Plan loadout shows weight and Conceal per item and changes what is carried", async ({ page }) => {
  const errors = watchErrors(page);
  await openWith(page, [kitted()]);
  await domClick(page.locator("#plan-loadout"));
  const dlg = page.locator(".mount-modal");
  await expect(dlg).toBeVisible();

  const row = name => dlg.locator("tr", { has: page.locator("b", { hasText: name }) });
  // Weight and Conceal columns, per item: Taser weighs 1 and has Conceal 2.
  await expect(row("Ares TAG-1 Taser").locator("td.num").nth(0)).toHaveText("1");
  await expect(row("Ares TAG-1 Taser").locator("td.num").nth(1)).toHaveText("2");
  await expect(row("Explosive Grenade")).toContainText("0.5 ea");

  const conceal = () => dlg.locator(".sh-plan-sum > div").nth(1).locator("b").innerText();
  const before = +(await conceal()).split("/")[0];

  await page.getByLabel("Take Ares TAG-1 Taser").check();
  await expect.poll(async () => +(await conceal()).split("/")[0]).toBe(before + 2);
  await page.getByLabel("Wear Tactical Plate").check();     // takes the other Outer off
  await page.getByLabel("Take Bliss").check();
  await expect(dlg).toBeVisible();                          // edits don't close it

  expect(await stored(page)).toEqual({ taser: true, plate: true, leathers: false, biogel: 3 });
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);
  await expect(page.locator(".sh-loadout-packed")).toContainText("Ares TAG-1 Taser");
  await expect(page.locator(".sh-packed-left")).toHaveText("Left behind: Heavy leathers.");
  expectNoErrors(errors);
});

test("a shared, read-only view has no planner button", async ({ page }) => {
  await openWith(page, [kitted()]);
  await page.evaluate(() => { activeTabObj().readonly = true; renderSheet(); });
  await expect(page.locator(".sh-loadout")).toBeVisible();
  await expect(page.locator("#plan-loadout")).toHaveCount(0);
});
