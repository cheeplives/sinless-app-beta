// Lists sorted by name skip a leading "the", "a" or "an" (RULES.compareNames).
const { test, expect } = require("@playwright/test");
const { fixture, watchErrors, expectNoErrors, openWith } = require("./helpers");

test("name order ignores leading articles and keeps names as written", async ({ page }) => {
  const errors = watchErrors(page);
  await openWith(page);
  const sorted = await page.evaluate(() => RULES.sortNames(
    ["The Zed", "an Apple", "Bear", "A Cat", "Theory", "The", "Rating 10", "Rating 2", "Andromeda"]));
  expect(sorted).toEqual(
    ["Andromeda", "an Apple", "Bear", "A Cat", "Rating 2", "Rating 10", "The", "Theory", "The Zed"]);
  expectNoErrors(errors);
});

test("the saved-character list files 'The …' under its next word", async ({ page }) => {
  const base = fixture("min-mundane");
  await openWith(page, ["The Zealot", "Bravo", "An Alpha"].map(name => ({ ...base, name })));
  expect(await page.evaluate(() => STORAGE.listCharacters()))
    .toEqual(["An-Alpha", "Bravo", "The-Zealot"]);
});
