// The roller says where its bonus and penalty dice come from: tap "Bonus dice"
// or the penalty line and a list of sources opens under it.
const { test, expect } = require("@playwright/test");
const { fixture, watchErrors, expectNoErrors, openWith, domClick } = require("./helpers");

const panel = page => page.locator("#die-roller .sh-roller");

test("tapping the bonus and penalty dice lists where each one comes from", async ({ page }) => {
  const errors = watchErrors(page);
  const c = fixture("kitchen-sink-final");
  c.play.familiar = "Shadow Cat";              // +1d Shadow
  c.play.physical_damage = 3;                  // −1d
  c.play.stun_damage = 6;                      // −2d
  await openWith(page, [c]);

  const shadow = await page.evaluate(() => CALC.skills.Shadow);
  expect(shadow.dice_bonus_sources).toContainEqual({ label: "Shadow Cat", kind: "Familiar", dice: 1 });

  // A Shadow test straight off the skill, the way its rating on the Skills tab opens it.
  await page.evaluate(() => {
    const s = CALC.skills.Shadow;
    openPoolRoller({ dice: 2, bonus: s.dice_bonus, label: "Shadow", pool: "",
      bonusSources: skillDiceSources(s, "Shadow") });
  });
  const bonusToggle = panel(page).locator(".sh-roller-bonuslabel");
  await expect(bonusToggle).toHaveAttribute("aria-expanded", "false");
  await expect(panel(page).locator(".sh-roller-sources")).toHaveCount(0);

  await domClick(bonusToggle);
  const bonusList = panel(page).locator(".sh-roller-sources.bonus");
  await expect(bonusList).toBeVisible();
  await expect(panel(page).locator(".sh-roller-bonuslabel")).toHaveAttribute("aria-expanded", "true");
  await expect(bonusList).toContainText("Shadow Cat");
  await expect(bonusList).toContainText("Familiar");
  // The wounds take every free die, and the list says so.
  await expect(bonusList).toContainText("Cancelled by penalty dice");

  // A die added by hand gets its own line.
  await domClick(panel(page).locator(".sh-roller-bonusrow .sh-roller-step", { hasText: "+" }));
  await expect(panel(page).locator(".sh-roller-sources.bonus")).toContainText("Added by hand");

  // The penalty line opens its own list, and closes the bonus one.
  await domClick(panel(page).locator(".sh-roller-wound"));
  const penaltyList = panel(page).locator(".sh-roller-sources.penalty");
  await expect(penaltyList).toBeVisible();
  await expect(panel(page).locator(".sh-roller-sources.bonus")).toHaveCount(0);
  await expect(penaltyList).toContainText("Physical wounds");
  await expect(penaltyList).toContainText("Stun wounds");
  await expect(penaltyList).toContainText("6 boxes marked");
  await expect(penaltyList.locator(".sh-roller-src.total")).toContainText("−3");

  // Tapping it again folds it away.
  await domClick(panel(page).locator(".sh-roller-wound"));
  await expect(panel(page).locator(".sh-roller-sources")).toHaveCount(0);
  expectNoErrors(errors);
});

test("a test's own penalty dice are named next to the wounds", async ({ page }) => {
  const errors = watchErrors(page);
  const c = fixture("kitchen-sink-final");
  c.play.physical_damage = 3;
  await openWith(page, [c]);
  await page.evaluate(() => openPoolRoller({ dice: 4, bonus: 2, label: "Twin Fire: test",
    bonusSources: [{ label: "Burst", kind: "Firing mode", dice: 2 }],
    extraPenalty: 1, penaltyLabel: "Wound + Twin Fire",
    penaltySources: [{ label: "Twin Fire", kind: "Firing two guns at once", dice: 1 }] }));
  await domClick(panel(page).locator(".sh-roller-wound"));
  const list = panel(page).locator(".sh-roller-sources.penalty");
  await expect(list).toContainText("Physical wounds");
  await expect(list).toContainText("Twin Fire");
  await expect(list.locator(".sh-roller-src.total")).toContainText("−2");

  await domClick(panel(page).locator(".sh-roller-bonuslabel"));
  await expect(panel(page).locator(".sh-roller-sources.bonus")).toContainText("Burst");
  expectNoErrors(errors);
});

test("the breakdown fits inside the roller on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const c = fixture("kitchen-sink-final");
  c.play.physical_damage = 6;
  await openWith(page, [c]);
  await page.evaluate(() => openPoolRoller({ dice: 3, bonus: 3, label: "Pistol",
    bonusSources: [{ label: "Gun-Kata", kind: "Martial art", dice: 1 },
                   { label: "Burst", kind: "Firing mode", dice: 2 }] }));
  await domClick(panel(page).locator(".sh-roller-bonuslabel"));
  const list = panel(page).locator(".sh-roller-sources.bonus");
  await expect(list).toBeVisible();
  const [box, roller] = [await list.boundingBox(), await panel(page).boundingBox()];
  expect(box.x).toBeGreaterThanOrEqual(roller.x);
  expect(box.x + box.width).toBeLessThanOrEqual(roller.x + roller.width + 0.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
