/**
 * gifts.js — handing an item from one character to another player's.
 *
 * A gift starts from the same ✕ every owned item has (promptDisposal's "Give
 * to a player"), and travels one of two ways:
 *
 *   - Signed in to a server: to another member. The item leaves the giver's
 *     sheet when the server has it (api/gifts.php), and waits there until the
 *     recipient adds it to one of their characters or turns it down. A
 *     declined or still-waiting gift can be taken back.
 *   - Anywhere, signed in or not: as a gift file. The item leaves the sheet and
 *     downloads as a small JSON file; the other player opens it from ☰ → Files
 *     on the character it is for.
 *
 * Either way the recipient gets it in play.purchases, so it is part of play,
 * never the chargen record, and nothing is charged: cash only moves through
 * the ledger, and a gift writes a 0 line on both sides.
 *
 * The item travels as the giver's own entry (mods, mounts, condition and all).
 * A homebrew item arrives by name, so it shows its stats only where the
 * recipient has the same homebrew row; without it the sheet treats it like any
 * other orphan.
 */
"use strict";

const GIFT_FILE_KIND = "sinless-gift";
const GIFT_FILE_VERSION = 1;
// Matches api/gifts.php and sheet.js's DISPOSABLE_CATEGORIES.
const GIFT_CATEGORIES = ["weapons", "armor", "gear", "augments", "decks",
  "programs", "rigs", "drones", "vehicles"];

/* What the server last said, kept so renderSheet can draw the notice
 * synchronously. `null` until the first answer. */
const GIFTS = { incoming: null, outgoing: null, fetchedAt: 0, fetching: null, busy: false };
const GIFT_REFRESH_MS = 30000;

function giftEntryLabel(entry, fallback) {
  const n = entry && (entry.label || entry.name);
  const qty = entry && entry.qty > 1 ? ` ×${entry.qty}` : "";
  return (n || fallback || "item") + qty;
}

/* ------------------------------------------------------------ giving */

/* Why Send gift failed, in words. `res` is SYNC.sendGift's answer. */
function giftSendError(res) {
  if (!res) return "Couldn't reach the server. Check your connection and try again.";
  switch (res.error) {
    case "gifts_not_set_up":
      return "This server isn't set up for gifts yet: its admin needs to run db/migrations/006_gifts.sql. "
        + "Save as a gift file works in the meantime.";
    case "no_such_member": return "That player can't receive gifts any more.";
    case "payload_too_large": return "This item is too large to send. Save it as a gift file instead.";
    case "bad_csrf": case "not_authenticated":
      return "Your sign-in has expired. Reload the page, sign in, and try again.";
    default: return `The server turned the gift down (${res.error}). Try again, or save it as a gift file.`;
  }
}

/* The "Give to a player" half of disposeOfItem. Resolves true when the item
 * left this sheet. `arr[index]` is the entry being given. */
function giveItem({ category, arr, index, name }) {
  return new Promise(resolve => {
    const entry = arr[index];
    const isGear = category === "gear";
    const owned = isGear ? ownedQty(entry) : 1;
    const online = typeof SYNC !== "undefined" && SYNC.enabled();
    let members = null, membersFailed = false;
    let qty = owned, to = "", error = "", sending = false, settled = false;
    const finish = val => { if (settled) return; settled = true; dlg.close(); resolve(val); };

    /* The entry that travels, and what stays behind. Partial gear gifts split
     * the stack; mounted kit stays on the copy that stays, because the mount
     * list belongs to the row, not to each item in it. */
    const takeOut = n => {
      const gift = deepCopyEntry(entry);
      if (isGear && n < owned) {
        const carried = carriedQty(entry);
        entry.qty = owned - n;
        if (entry.carried_qty != null) setCarriedQty(entry, Math.min(carried, entry.qty));
        gift.qty = n;
        delete gift.mounted;
      } else {
        arr.splice(index, 1);
      }
      // The recipient decides what they carry; it arrives carried.
      delete gift.carried_qty;
      if (gift.carried === false) gift.carried = true;
      return gift;
    };
    const fromSlug = () => STORAGE.sanitizeName(CHAR.name || "");

    const sendToMember = async () => {
      const member = (members || []).find(m => String(m.id) === to);
      if (!member || sending) return;
      sending = true; error = ""; dlg.refresh();
      const preview = deepCopyEntry(entry);
      if (isGear) { preview.qty = qty; if (qty < owned) delete preview.mounted; delete preview.carried_qty; }
      const res = await SYNC.sendGift({
        to_user_id: member.id, from_slug: fromSlug(), from_character: CHAR.name || "",
        category, name: giftEntryLabel(preview, name), data: preview });
      sending = false;
      if (!res || !res.ok) {
        error = giftSendError(res) + " Nothing has left your sheet.";
        dlg.refresh();
        return;
      }
      takeOut(qty);
      logCash(`Gave ${giftEntryLabel(preview, name)} to ${member.name}`, 0);
      GIFTS.fetchedAt = 0;                       // the waiting list just changed
      finish(true);
    };

    const saveFile = () => {
      const gift = takeOut(qty);
      const label = giftEntryLabel(gift, name);
      const payload = {
        kind: GIFT_FILE_KIND, version: GIFT_FILE_VERSION,
        id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)),
        category, name: label, from_character: CHAR.name || "",
        given_at: new Date().toISOString(), app_version: RULES.APP_VERSION,
        entry: gift,
      };
      downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
        `Gift - ${label.replace(/[\\/:*?"<>|]+/g, "")}.json`);
      logCash(`Gave ${label} away (gift file)`, 0);
      finish(true);
    };

    const dlg = openSheetModal({
      title: `Give ${name}`,
      sub: online
        ? "Send it to another player. It leaves this sheet now and goes onto theirs when they accept."
        : "It leaves this sheet and downloads as a gift file. Send the file to the other player, "
          + "who opens it from ☰ → Files on the character it is for.",
      maxWidth: "460px",
      onClose: () => { if (!settled) { settled = true; resolve(false); } },
      build: () => {
        const parts = [];
        if (isGear && owned > 1) {
          const qtyInput = el("input", { type: "number", min: "1", max: String(owned), step: "1",
            value: String(qty), style: "width:74px", "aria-label": "How many to give",
            oninput: e => { qty = Math.max(1, Math.min(owned, Math.floor(+e.target.value || 1))); } });
          parts.push(el("div", { class: "sh-gift-field" },
            el("span", {}, "How many"), qtyInput, el("span", { class: "sub" }, `of ${owned}`)));
        }
        if (online) {
          if (members === null && !membersFailed) {
            parts.push(el("p", { class: "hint" }, "Loading players…"));
          } else if (membersFailed) {
            parts.push(el("p", { class: "hint" },
              "Couldn't reach the server for the list of players. You can still give it as a file."));
          } else if (!members.length) {
            parts.push(el("p", { class: "hint" }, "There are no other players on this server yet."));
          } else {
            const pick = el("select", { "aria-label": "Give to", onchange: e => { to = e.target.value; dlg.refresh(); } },
              el("option", { value: "" }, "Choose a player"),
              ...members.map(m => el("option", { value: String(m.id), ...(String(m.id) === to ? { selected: 1 } : {}) }, m.name)));
            parts.push(el("label", { class: "sh-gift-field" }, el("span", {}, "Give to"), pick));
          }
        }
        if (error) parts.push(el("p", { class: "alert", role: "alert" }, error));
        parts.push(el("div", { style: "display:flex;gap:8px;flex-wrap:wrap;margin-top:14px" },
          online && members && members.length
            ? el("button", { class: "btn-add", disabled: (!to || sending) ? "1" : null, onclick: sendToMember },
                sending ? "Sending…" : "Send gift")
            : null,
          el("button", { class: online ? "btn" : "btn-add", onclick: saveFile }, "Save as a gift file"),
          el("button", { class: "btn ghost", onclick: () => finish(false) }, "Cancel")));
        return parts;
      },
    });
    if (online) {
      SYNC.listMembers().then(list => {
        if (list) members = list; else membersFailed = true;
        if (!settled) dlg.refresh();
      });
    }
  });
}

/* ------------------------------------------------------------ receiving */

/* Put a received entry onto the open character's play purchases. */
function addGiftToSheet(category, entry, label) {
  const play = CHAR.play;
  const list = play.purchases[category] = play.purchases[category] || [];
  list.push(deepCopyEntry(entry));
  logCash(label, 0);
}

/* A gift file chosen from ☰ → Files. Checks the file, asks before adding, and
 * remembers its id on the character so the same file can't be opened twice. */
async function openGiftFile(file) {
  let gift;
  try { gift = JSON.parse(await file.text()); } catch { gift = null; }
  const problem = !gift || gift.kind !== GIFT_FILE_KIND ? "That file isn't a Sinless gift."
    : !GIFT_CATEGORIES.includes(gift.category) ? "That gift holds something the sheet can't take."
    : !gift.entry || typeof gift.entry !== "object" || typeof gift.entry.name !== "string"
      ? "That gift file is damaged: the item in it is missing." : "";
  if (problem) { alert(problem); return false; }
  if (!CHAR.finalized || !CHAR.play) { alert("Gifts go onto a play sheet. Finalize the character first."); return false; }
  const seen = CHAR.play.gifts_received = CHAR.play.gifts_received || [];
  if (gift.id && seen.includes(gift.id)) {
    alert(`${CHAR.name || "This character"} already has this gift. A gift file can only be opened once.`);
    return false;
  }
  const label = giftEntryLabel(gift.entry, gift.name);
  const from = gift.from_character ? ` from ${gift.from_character}` : "";
  if (!confirm(`Add ${label}${from} to ${CHAR.name || "this character"}?`)) return false;
  if (gift.id) seen.push(gift.id);
  addGiftToSheet(gift.category, gift.entry, `Received ${label}${from}`);
  await playChangedRecalc();
  return true;
}

/* Ask the server what's waiting. Re-renders the sheet only when the answer
 * changed, so calling this from renderSheet can't loop. */
function refreshGifts(force) {
  if (typeof SYNC === "undefined" || !SYNC.enabled()) return Promise.resolve();
  if (GIFTS.fetching) return GIFTS.fetching;
  if (!force && Date.now() - GIFTS.fetchedAt < GIFT_REFRESH_MS) return Promise.resolve();
  GIFTS.fetchedAt = Date.now();
  GIFTS.fetching = SYNC.listGifts().then(res => {
    GIFTS.fetching = null;
    if (!res) return;
    const before = JSON.stringify([GIFTS.incoming, GIFTS.outgoing]);
    GIFTS.incoming = res.incoming || [];
    GIFTS.outgoing = res.outgoing || [];
    if (before !== JSON.stringify([GIFTS.incoming, GIFTS.outgoing]) && sheetShowing()) renderSheet();
  });
  return GIFTS.fetching;
}
function sheetShowing() {
  const s = document.getElementById("sheet");
  return !!(s && !s.hidden && typeof CHAR !== "undefined" && CHAR && CHAR.finalized);
}
window.addEventListener("focus", () => { if (sheetShowing()) refreshGifts(); });

/* One step on a server gift: accept, decline or take back. */
async function moveGiftAndApply(g, action) {
  if (GIFTS.busy) return;
  GIFTS.busy = true;
  try {
    const res = await SYNC.moveGift(g.id, action);
    if (!res) { alert("Couldn't reach the server. Try again in a moment."); return; }
    if (res.gone) { alert(`${g.name} has already been dealt with somewhere else.`); }
    else if (action === "accept") {
      addGiftToSheet(res.category, res.data, `Received ${g.name} from ${g.from_player}`);
    } else if (action === "take_back") {
      addGiftToSheet(res.category, res.data, `Took back ${g.name}`);
    }
    await refreshGifts(true);
    if (action === "accept" || action === "take_back") await playChangedRecalc();
    else renderSheet();
  } finally { GIFTS.busy = false; }
}

/* The notice above the tab panel: gifts waiting for this player, and this
 * character's own gifts still out. Null when there is nothing to say. */
function giftsNotice(readonly) {
  if (readonly) return null;
  refreshGifts();
  const incoming = GIFTS.incoming || [];
  const slug = STORAGE.sanitizeName(CHAR.name || "");
  const outgoing = (GIFTS.outgoing || []).filter(g => g.from_slug === slug);
  if (!incoming.length && !outgoing.length) return null;
  const here = CHAR.name || "this character";
  const row = (text, ...buttons) => el("div", { class: "sh-gift-row" },
    el("span", {}, text), el("span", { class: "sh-gift-actions" }, ...buttons));
  const btn = (cls, label, g, action) => el("button", { class: cls + " small",
    onclick: () => moveGiftAndApply(g, action) }, label);
  return el("section", { class: "sh-callout info sh-gifts", "aria-label": "Gifts" },
    ...incoming.map(g => row(
      `${g.from_player} is giving you ${g.name}` + (g.from_character ? ` (from ${g.from_character}).` : "."),
      btn("btn-add", `Add to ${here}`, g, "accept"),
      btn("btn", "Decline", g, "decline"))),
    ...outgoing.map(g => g.status === "declined"
      ? row(`${g.to_player} turned down ${g.name}.`, btn("btn-add", "Take it back", g, "take_back"))
      : row(`${g.name} is waiting for ${g.to_player} to accept.`, btn("btn", "Take it back", g, "take_back"))));
}

if (typeof module !== "undefined") module.exports = { GIFTS, giveItem, openGiftFile, giftsNotice };
