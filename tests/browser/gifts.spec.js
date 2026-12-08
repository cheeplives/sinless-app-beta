// Giving an item to another player (static/gifts.js): as a gift file anywhere,
// and member to member when signed in. There is no PHP backend in the test
// server, so api/gifts.php is answered here.
const fs = require("fs");
const { test, expect } = require("@playwright/test");
const { fixture, watchErrors, expectNoErrors, openWith, waitForApp, domClick, openMenu } = require("./helpers");

const gearTab = page => domClick(page.locator(".sh-tabs button", { hasText: /gear/i }));
// The ✕ at the end of an owned item's row ("▲ ▼ Katana (2d) …").
const removeBtn = (page, name) => page.getByRole("row", { name: new RegExp(`^▲ ▼ ${name}\\b`) })
  .locator("button.row-del").last();

async function openFiles(page) {
  await openMenu(page);
  await domClick(page.getByRole("button", { name: /^Files/ }));
}

test("a gift file takes the item off the sheet, and opening it adds the item once", async ({ page }) => {
  const errors = watchErrors(page);
  await openWith(page, [fixture("kitchen-sink-final")]);
  await gearTab(page);
  await domClick(removeBtn(page, "Katana"));
  await domClick(page.getByRole("button", { name: "Give to a player" }));
  const dlg = page.locator(".mount-modal", { hasText: "Give Katana" });
  await expect(dlg).toBeVisible();
  // Not signed in: the file is the only way, so there is no player list.
  await expect(dlg.locator("select")).toHaveCount(0);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    domClick(dlg.getByRole("button", { name: "Save as a gift file" })),
  ]);
  expect(download.suggestedFilename()).toBe("Gift - Katana.json");
  const gift = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
  expect(gift).toMatchObject({ kind: "sinless-gift", category: "weapons", name: "Katana" });
  expect(gift.entry.name).toBe("Katana");

  const owned = () => page.evaluate(() => allWeapons().map(w => w.name));
  expect(await owned()).not.toContain("Katana");
  expect(await page.evaluate(() => CHAR.play.cash_log[0])).toEqual({ label: "Gave Katana away (gift file)", delta: 0 });

  // Opened from ☰ → Files: confirm, and it lands in play purchases.
  const dialogs = [];
  page.on("dialog", d => { dialogs.push(d.message()); d.accept(); });
  const open = async () => {
    await openFiles(page);
    await page.locator(".mount-modal input[type=file]").nth(2).setInputFiles({
      name: "Gift - Katana.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(gift)) });
  };
  await open();
  await expect.poll(owned).toContain("Katana");
  expect(await page.evaluate(() => CHAR.play.purchases.weapons.map(w => w.name))).toEqual(["Katana"]);
  expect(dialogs[0]).toMatch(/^Add Katana from .* to /);

  // The same file twice is refused.
  await open();
  await expect.poll(() => dialogs.length).toBe(2);
  expect(dialogs[1]).toContain("can only be opened once");
  expect(await page.evaluate(() => CHAR.play.purchases.weapons.length)).toBe(1);
  expectNoErrors(errors);
});

/* A signed-in member (id 7) with one other member on the server. `state`
 * holds the gifts the fake server knows about; `posts` records what was sent. */
async function signedIn(page, state) {
  const c = fixture("kitchen-sink-final"); c.name = "My Runner";
  const posts = [];
  const json = (route, body, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/**", route => {
    const url = new URL(route.request().url());
    const p = url.pathname, q = url.searchParams, m = route.request().method();
    if (p.endsWith("auth/me.php"))
      return json(route, { id: 7, name: "Me", display_name: "Me", email: "me@example.test",
                           status: "approved", is_admin: false, csrf: "t" });
    if (p.endsWith("characters.php")) {
      if (q.get("slug")) return json(route, { slug: q.get("slug"), client_updated_at: 1, data: c });
      if (m === "GET") return json(route, { characters: [{ slug: "My-Runner", is_public: 0 }] });
      return json(route, { ok: true });
    }
    if (p.endsWith("gifts.php")) {
      if (q.get("members")) return json(route, { members: [{ id: 9, name: "Dana" }] });
      if (m === "GET") return json(route, { incoming: state.incoming, outgoing: state.outgoing });
      const body = route.request().postDataJSON();
      posts.push({ id: q.get("id"), body });
      if (!q.get("id")) return json(route, { ok: true, id: 41 });
      const g = state.incoming.find(x => String(x.id) === q.get("id"));
      state.incoming = state.incoming.filter(x => x !== g);
      return json(route, { ok: true, status: "accepted", category: g.category, name: g.name, data: g.data });
    }
    if (p.endsWith("homebrew.php")) return json(route, { packs: [] });
    if (p.endsWith("homebrew-subscriptions.php")) return json(route, { subscriptions: [] });
    return json(route, {});
  });
  await page.addInitScript(() => {
    if (location.protocol !== "http:" || sessionStorage.getItem("__seeded")) return;
    sessionStorage.setItem("__seeded", "1");
    localStorage.clear();
    localStorage.setItem("sinless:webkit-storage-tip", "1");
    localStorage.setItem("sinless:u7:workspace", JSON.stringify({ open: ["My-Runner"], active: 0 }));
  });
  await page.goto("index.html");
  await waitForApp(page);
  return posts;
}

test("signed in, part of a stack goes to another member and the rest stays", async ({ page }) => {
  const errors = watchErrors(page);
  const posts = await signedIn(page, { incoming: [], outgoing: [] });
  await gearTab(page);
  await domClick(removeBtn(page, "AP"));
  await domClick(page.getByRole("button", { name: "Give to a player" }));
  const dlg = page.locator(".mount-modal", { hasText: "Give AP" });
  await dlg.getByLabel("How many to give").fill("5");
  await dlg.getByLabel("Give to").selectOption({ label: "Dana" });
  await domClick(dlg.getByRole("button", { name: "Send gift" }));
  await expect(dlg).toHaveCount(0);

  expect(posts).toHaveLength(1);
  expect(posts[0].body).toMatchObject({ to_user_id: 9, from_slug: "My-Runner", from_character: "My Runner",
    category: "gear", name: "AP ×5" });
  expect(posts[0].body.data).toMatchObject({ name: "AP", qty: 5 });
  expect(await page.evaluate(() => allGear().find(g => g.name === "AP").qty)).toBe(15);
  expect(await page.evaluate(() => CHAR.play.cash_log[0])).toEqual({ label: "Gave AP ×5 to Dana", delta: 0 });
  expectNoErrors(errors);
});

test("signed in, a gift waiting for you can be added to the open character", async ({ page }) => {
  const errors = watchErrors(page);
  const state = { outgoing: [], incoming: [{ id: 5, from_player: "Dana", from_character: "Vex",
    category: "weapons", name: "Katana", status: "pending", data: { name: "Katana" } }] };
  const posts = await signedIn(page, state);
  const notice = page.locator(".sh-gifts");
  await expect(notice).toContainText("Dana is giving you Katana (from Vex).");
  await domClick(notice.getByRole("button", { name: "Add to My Runner" }));
  await expect(notice).toHaveCount(0);
  expect(posts).toEqual([{ id: "5", body: { action: "accept" } }]);
  expect(await page.evaluate(() => CHAR.play.purchases.weapons.map(w => w.name))).toEqual(["Katana"]);
  expect(await page.evaluate(() => CHAR.play.cash_log[0])).toEqual({ label: "Received Katana from Dana", delta: 0 });
  expectNoErrors(errors);
});

test("signed in, a server without the gifts table says so and keeps the item", async ({ page }) => {
  const errors = watchErrors(page);
  await signedIn(page, { incoming: [], outgoing: [] });
  // Registered last, so it answers the send ahead of the fake server above.
  await page.route("**/api/gifts.php", route => route.request().method() === "POST"
    ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "gifts_not_set_up" }) })
    : route.fallback());
  await gearTab(page);
  await domClick(removeBtn(page, "Katana"));
  await domClick(page.getByRole("button", { name: "Give to a player" }));
  const dlg = page.locator(".mount-modal", { hasText: "Give Katana" });
  await dlg.getByLabel("Give to").selectOption({ label: "Dana" });
  await domClick(dlg.getByRole("button", { name: "Send gift" }));
  await expect(dlg.getByRole("alert")).toContainText("isn't set up for gifts yet");
  await expect(dlg.getByRole("alert")).toContainText("006_gifts.sql");
  expect(await page.evaluate(() => allWeapons().map(w => w.name))).toContain("Katana");
  // The 503 is the expected answer here, not a page error.
  expectNoErrors(errors.filter(e => !e.includes("503")));
});
