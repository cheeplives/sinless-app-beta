// Notes on the missions logged by Time passes. Older months have no notes
// field at all and must load, show and edit exactly as before.
const { test, expect } = require("@playwright/test");
const { fixture, watchErrors, expectNoErrors, openWith, domClick, waitForApp } = require("./helpers");

const oldMonth = () => ({ id: "cal-old", month: 1, year: 2080,
  missions: "Dockside heist\nCourier run", sector_actions: "",
  prev_active: null, lifestyle: null, ammo: [],
  awards: [{ mission: "Dockside heist", kismet: 0, cash: 500 }], lifespan: null });

async function openNotes(page, c) {
  await openWith(page, [c]);
  await domClick(page.locator(".sh-tabs button", { hasText: /notes/i }));
}

test("a month logged before notes existed still shows, and Edit adds notes to it", async ({ page }) => {
  const errors = watchErrors(page);
  const c = fixture("kitchen-sink-final");
  c.play.calendar = { start: { month: 1, year: 2080 }, months_elapsed: 1, entries: [oldMonth()] };
  await openNotes(page, c);
  const entry = page.locator(".sh-cal-entry").first();
  await expect(entry).toContainText("Dockside heist");
  await expect(entry).toContainText("Courier run");
  await expect(entry.locator(".sh-cal-mission-notes")).toHaveCount(0);

  await domClick(entry.locator("button", { hasText: "Edit" }));
  const box = page.getByLabel("Dockside heist notes");
  await expect(box).toHaveValue("");
  await box.fill("Fence shorted us.\nOwe Rico a favour.");
  await domClick(page.locator("button", { hasText: "Save changes" }));

  // Folded shut until the mission name is clicked, and stays open after a re-render.
  const fold = entry.locator("details.sh-cal-mission-fold");
  await expect(fold).toHaveCount(1);
  await expect(fold.locator(".sh-cal-mission-notes")).toBeHidden();
  await domClick(fold.locator("summary", { hasText: "Dockside heist" }));
  await expect(fold.locator(".sh-cal-mission-notes")).toBeVisible();
  await expect(fold.locator(".sh-cal-mission-notes")).toContainText("Owe Rico a favour.");
  await page.evaluate(() => renderSheet());
  await expect(page.locator(".sh-cal-entry details.sh-cal-mission-fold").first()).toHaveAttribute("open", "");
  const saved = await page.evaluate(() => CHAR.play.calendar.entries[0]);
  expect(saved.mission_notes).toEqual({ "Dockside heist": "Fence shorted us.\nOwe Rico a favour." });
  // Nothing else on the old month moved: the award is untouched, no new cash.
  expect(saved.awards).toEqual(oldMonth().awards);
  expect(saved.missions).toBe(oldMonth().missions);

  // Saved with the character, and clearing the box takes the field away again.
  await page.waitForTimeout(800);
  await page.reload(); await waitForApp(page);
  await domClick(page.locator(".sh-tabs button", { hasText: /notes/i }));
  await domClick(page.locator(".sh-cal-entry").first().locator("button", { hasText: "Edit" }));
  await expect(page.getByLabel("Dockside heist notes")).toHaveValue("Fence shorted us.\nOwe Rico a favour.");
  await page.getByLabel("Dockside heist notes").fill("");
  await domClick(page.locator("button", { hasText: "Save changes" }));
  expect(await page.evaluate(() => "mission_notes" in CHAR.play.calendar.entries[0])).toBe(false);
  expectNoErrors(errors);
});

test("Time passes saves a note typed beside a mission", async ({ page }) => {
  const errors = watchErrors(page);
  const c = fixture("kitchen-sink-final");
  c.play.calendar = { start: { month: 1, year: 2080 }, months_elapsed: 0, entries: [] };
  await openNotes(page, c);
  await domClick(page.locator("button", { hasText: "Time passes" }));
  const modal = page.locator(".sh-cal-modal");
  await modal.locator("textarea").first().fill("Rooftop extraction\nQuiet week");
  await modal.getByLabel("Rooftop extraction notes").fill("Lost the drone.");
  await modal.locator('input[type="radio"]:not([disabled])').last().check();   // Squatter
  await domClick(modal.locator("button", { hasText: "Advance the month" }));
  await expect(modal).toHaveCount(0);
  const saved = await page.evaluate(() => CHAR.play.calendar.entries[0]);
  expect(saved.mission_notes).toEqual({ "Rooftop extraction": "Lost the drone." });
  await expect(page.locator(".sh-cal-entry").first().locator(".sh-cal-mission-notes"))
    .toHaveText("Lost the drone.");
  // A mission without notes is a plain line, nothing to unfold.
  await expect(page.locator(".sh-cal-entry").first().locator("details")).toHaveCount(1);
  expectNoErrors(errors);
});

test("a logged month exports on its own as Markdown, notes under their missions", async ({ page }) => {
  const errors = watchErrors(page);
  const c = fixture("kitchen-sink-final");
  const month = { ...oldMonth(), sector_actions: "Bribed the harbourmaster",
    mission_notes: { "Dockside heist": "Fence shorted us.\nOwe Rico a favour." } };
  c.play.calendar = { start: { month: 1, year: 2080 }, months_elapsed: 1, entries: [month] };
  await openNotes(page, c);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    domClick(page.locator(".sh-cal-entry").first().locator("button", { hasText: "Export" })),
  ]);
  expect(download.suggestedFilename()).toMatch(/-January-2080\.md$/);
  const md = require("fs").readFileSync(await download.path(), "utf8");
  expect(md).toMatch(/^# January 2080: /);
  expect(md).toContain("## Missions");
  expect(md).toMatch(/- \*\*Dockside heist\*\* \(.*500\)\n  Fence shorted us\.  \n  Owe Rico a favour\./);
  expect(md).toContain("- **Courier run**");
  expect(md).toContain("## Sector actions\n\n- Bribed the harbourmaster");
  expectNoErrors(errors);
});

test("each mission can name the Johnson who hired you, and old months have none", async ({ page }) => {
  const errors = watchErrors(page);
  const c = fixture("kitchen-sink-final");
  c.play.calendar = { start: { month: 1, year: 2080 }, months_elapsed: 1, entries: [oldMonth()] };
  await openNotes(page, c);
  const entry = page.locator(".sh-cal-entry").first();
  await expect(entry).not.toContainText("Johnson");

  await domClick(entry.locator("button", { hasText: "Edit" }));
  await expect(page.getByLabel("Dockside heist Johnson")).toHaveValue("");
  await page.getByLabel("Courier run Johnson").fill("Mr. Black");
  await domClick(page.locator("button", { hasText: "Save changes" }));
  await expect(entry).toContainText("Courier run · Johnson: Mr. Black");
  const saved = await page.evaluate(() => CHAR.play.calendar.entries[0]);
  expect(saved.mission_johnsons).toEqual({ "Courier run": "Mr. Black" });
  expect("mission_notes" in saved).toBe(false);
  expect(saved.awards).toEqual(oldMonth().awards);

  const md = await page.evaluate(() => buildCalendarEntryMarkdown(CHAR.play.calendar.entries[0]));
  expect(md).toContain("- **Courier run**\n  Johnson: Mr. Black  ");

  // Time passes takes one too.
  await page.evaluate(() => { CHAR.play.calendar.entries = []; CHAR.play.calendar.months_elapsed = 0; renderSheet(); });
  await domClick(page.locator("button", { hasText: "Time passes" }));
  const modal = page.locator(".sh-cal-modal");
  await modal.locator("textarea").first().fill("Rooftop extraction");
  await modal.getByLabel("Rooftop extraction Johnson").fill("Ms. Grey");
  await modal.locator('input[type="radio"]:not([disabled])').last().check();
  await domClick(modal.locator("button", { hasText: "Advance the month" }));
  expect(await page.evaluate(() => CHAR.play.calendar.entries[0].mission_johnsons))
    .toEqual({ "Rooftop extraction": "Ms. Grey" });
  expectNoErrors(errors);
});
