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

test("presets save an exact list, swap from the Overview, and skip what is gone", async ({ page }) => {
  const errors = watchErrors(page);
  await openWith(page, [kitted()]);
  await domClick(page.locator("#plan-loadout"));
  const dlg = page.locator(".mount-modal");

  // "Assault" is the loadout as it stands.
  await page.getByLabel("New preset name").fill("Assault");
  await domClick(dlg.getByRole("button", { name: "Save as preset" }));
  await expect(dlg.locator(".sh-preset-row")).toContainText("in use");

  // "Stealth": taser in, rifle and grenades out, plate instead of leathers.
  await page.getByLabel("Take Ares TAG-1 Taser").check();
  await page.getByLabel("Take Kalishnikov A-80").uncheck();
  await page.getByLabel("Take Explosive Grenade").uncheck();
  await page.getByLabel("Wear Tactical Plate").check();
  await page.getByLabel("New preset name").fill("Stealth");
  await domClick(dlg.getByRole("button", { name: "Save as preset" }));
  await page.keyboard.press("Escape");

  // Buy something new after both were saved: an exact list leaves it behind.
  await page.evaluate(async () => {
    CHAR.play.purchases.gear.push({ name: "Bliss", qty: 1 });
    await playChangedRecalc();
  });
  const picker = page.getByLabel("Loadout preset");
  await expect(picker.locator("option:checked")).toHaveText("Custom");
  await picker.selectOption({ label: "Assault" });
  await expect(page.locator(".sh-loadout-packed")).toContainText("Kalishnikov A-80");
  await expect(page.locator(".sh-packed-left")).toHaveText(
    "Left behind: Ares TAG-1 Taser · Tactical Plate · Bliss · Bliss.");
  await expect(picker.locator("option:checked")).toHaveText("Assault");

  await page.getByLabel("Loadout preset").selectOption({ label: "Stealth" });
  await expect(page.locator(".sh-loadout-packed")).toContainText("Ares TAG-1 Taser");
  expect(await page.evaluate(() => ({
    rifle: allWeapons().find(w => w.name === "Kalishnikov A-80").equipped,
    plate: allArmor().find(a => a.name === "Tactical Plate").active,
    leathers: allArmor().find(a => a.name === "Heavy leathers").active,
  }))).toEqual({ rifle: false, plate: true, leathers: false });

  // Sell the taser: Stealth still applies and says what it skipped.
  await page.evaluate(async () => {
    const kit = kitOf("weapons");
    kit.splice(kit.findIndex(w => w.name === "Ares TAG-1 Taser"), 1);
    applyLoadoutPreset(loadoutPresets().find(p => p.name === "Stealth"));
    await playChangedRecalc();
  });
  await expect(page.locator(".sh-loadout .sh-preset-notice"))
    .toContainText("Stealth: Ares TAG-1 Taser not owned, skipped.");

  // Saved on the character and back after a reload.
  await page.reload();
  await expect(page.getByLabel("Loadout preset").locator("option")).toHaveText(["Custom", "Assault", "Stealth"]);
  expectNoErrors(errors);
});

test("a preset can be renamed and deleted without touching gear", async ({ page }) => {
  await openWith(page, [kitted()]);
  await domClick(page.locator("#plan-loadout"));
  const dlg = page.locator(".mount-modal");
  await page.getByLabel("New preset name").fill("Medic run");
  await domClick(dlg.getByRole("button", { name: "Save as preset" }));
  page.once("dialog", d => d.accept("Patch-up"));
  await domClick(dlg.getByRole("button", { name: "Rename" }));
  await expect(dlg.locator(".sh-preset-row b")).toHaveText("Patch-up");
  page.once("dialog", d => d.accept());
  await domClick(dlg.getByRole("button", { name: "Delete Patch-up" }));
  await expect(dlg.locator(".sh-preset-row")).toHaveCount(0);
  expect(await page.evaluate(() => allWeapons().find(w => w.name === "Katana").equipped)).toBe(true);
});
