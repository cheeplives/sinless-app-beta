/**
 * sync.js — auth probe + offline-first background sync against the PHP backend.
 *
 * Design: localStorage stays the synchronous working store (so the whole app is
 * untouched); this layer mirrors it to the server per authenticated user.
 *
 * Modes (SYNC.mode), decided by probing api/auth/me.php at boot:
 *   'local'     — no backend reachable (e.g. GitHub Pages / file://). Behaves
 *                 exactly like the pre-server app; no login gate.
 *   'signedout' — backend up, not authenticated → app shows the login gate.
 *   'pending'   — authenticated but awaiting admin approval → pending screen.
 *   'signedin'  — authenticated + approved → hydrate + sync.
 *
 * localStorage is namespaced per user (STORAGE.nsPrefix() consults SYNC), so two
 * accounts on one browser never see each other's cache, and sign-out wipes it.
 * Writes go to localStorage instantly and enqueue a retriable server op; the
 * queue survives offline and flushes on reconnect. Conflicts: last-write-wins by
 * a per-character millisecond stamp (server compares client_updated_at).
 */
"use strict";

const SYNC = (() => {

const API = "api/";                       // relative to the app root
let mode = "local";                       // local | signedout | pending | signedin
let user = null;                          // { id, email, name, avatar, status, is_admin }
let csrf = "";
let providers = [];                       // configured sign-in buttons, from me.php 401
let flushTimer = null;
const publicFlags = {};                   // own slug -> is_public (for the sharing toggle)

/* ---- identity / namespace ------------------------------------------------ */
function userPrefix() {                    // STORAGE keys hang off this
  return (mode === "signedin" && user) ? `sinless:u${user.id}:` : "sinless:";
}
function enabled() { return mode === "signedin"; }   // server sync active?
function isAdmin() { return !!(user && user.is_admin); }

/* Per-character last-edit stamps (ms) drive last-write-wins. Kept in a small
 * map beside the character cache, in the same namespace. */
function stampsKey() { return userPrefix() + "stamps"; }
function queueKey()  { return userPrefix() + "syncqueue"; }
function sessionKey(){ return "sinless:session"; }     // cross-namespace hint for offline boot

function readJSON(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key) || "null"); return v == null ? fallback : v; }
  catch { return fallback; }
}
function writeJSON(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* quota */ } }

function stamps() { return readJSON(stampsKey(), {}); }
function setStamp(slug, ms) { const s = stamps(); s[slug] = ms; writeJSON(stampsKey(), s); }
function getStamp(slug) { return stamps()[slug] || 0; }

/* ---- HTTP ---------------------------------------------------------------- */
async function api(method, path, body) {
  const opts = { method, credentials: "same-origin", headers: { "Accept": "application/json" } };
  if (body !== undefined) { opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(body); }
  if (method !== "GET" && csrf) opts.headers["X-CSRF-Token"] = csrf;
  return fetch(API + path, opts);
}

/* ---- probe --------------------------------------------------------------- */
async function probe() {
  try {
    const res = await fetch(API + "auth/me.php", { credentials: "same-origin", headers: { "Accept": "application/json" } });
    if (res.status === 200) {
      user = await res.json(); csrf = user.csrf || "";
      writeJSON(sessionKey(), { id: user.id, name: user.name, email: user.email, is_admin: user.is_admin });
      mode = user.status === "approved" ? "signedin" : "pending";
    } else if (res.status === 401) {
      const j = await res.json().catch(() => ({}));
      providers = j.providers || [];
      mode = "signedout";
    } else {
      mode = "local";                      // backend present but unusable — don't lock the user out
    }
  } catch {
    // Network failure. If we have a prior session, keep working offline from
    // cache (writes queue); otherwise there's simply no backend here.
    const cached = readJSON(sessionKey(), null);
    if (cached) { user = cached; csrf = ""; mode = "signedin"; }
    else mode = "local";
  }
  return mode;
}

/* ---- hydrate (pull server → local cache) --------------------------------- */
async function hydrate() {
  if (mode !== "signedin" || !csrf) return;   // offline (no csrf) → skip, use cache
  try {
    // Homebrew: pull my named packs + the packs I subscribe to (both with data).
    try {
      const mine = await (await api("GET", "homebrew.php")).json();
      if (mine && Array.isArray(mine.packs)) STORAGE.cachePacks(mine.packs);
      const subs = await (await api("GET", "homebrew-subscriptions.php")).json();
      if (subs && Array.isArray(subs.subscriptions)) STORAGE.cacheSubs(subs.subscriptions);
    } catch (e) { console.warn("homebrew hydrate incomplete:", e); }

    const list = (await (await api("GET", "characters.php")).json()).characters || [];
    for (const meta of list) {
      publicFlags[meta.slug] = !!Number(meta.is_public);
      const full = await (await api("GET", "characters.php?slug=" + encodeURIComponent(meta.slug))).json();
      if (full && full.data) {
        STORAGE.cacheCharacter(full.data);
        setStamp(full.slug, Number(full.client_updated_at) || 0);
      }
    }
  } catch (e) {
    // Offline mid-hydrate is fine — we run from whatever cache we have.
    console.warn("hydrate incomplete:", e);
  }
}

/* ---- write-through queue ------------------------------------------------- */
function enqueue(op) {
  const q = readJSON(queueKey(), []).filter(o => !(o.slug === op.slug));  // collapse per slug
  q.push(op);
  writeJSON(queueKey(), q);
  scheduleFlush();
}
/* Called by STORAGE after a local write/delete. */
function onSave(char) {
  if (!enabled()) return;
  const slug = STORAGE.sanitizeName(char.name);
  const ts = Date.now();
  setStamp(slug, ts);
  enqueue({ t: "put", slug, ts });
}
function onDelete(name) {
  if (!enabled()) return;
  enqueue({ t: "del", slug: STORAGE.sanitizeName(name) });
}

function scheduleFlush() { clearTimeout(flushTimer); flushTimer = setTimeout(flush, 800); }

/* Is this character's latest save still sitting in the queue, i.e. written to
 * this browser but not yet on the server? For a SHARED character that gap is
 * what other members are reading across — the gallery still serves the old
 * version until the op flushes — which is what the tab strip's hollow dot
 * reports. Always false when signed out: there's nowhere for it to be pending. */
function pendingSync(slug) {
  if (!enabled()) return false;
  return readJSON(queueKey(), []).some(o => o.slug === slug);
}

/* A queued DELETE the server refused because the character is still shared.
 * Put the local copy back and re-mark the slug public, so this browser agrees
 * with the gallery again and the sharing badge/delete lock tell the truth
 * without waiting for the next boot's hydrate. */
async function restoreRefusedDelete(slug, res) {
  try {
    const body = await res.json().catch(() => ({}));
    if (body.error !== "shared") return;
    publicFlags[slug] = true;
    const full = await (await api("GET", "characters.php?slug=" + encodeURIComponent(slug))).json();
    if (full && full.data) {
      STORAGE.cacheCharacter(full.data);            // cache, not save: no new queue op
      setStamp(slug, Number(full.client_updated_at) || 0);
      if (typeof refreshLoadList === "function") refreshLoadList();
    }
  } catch { /* offline again — the next hydrate restores it */ }
}

async function flush() {
  if (!enabled() || !csrf) return;              // offline / not signed in → try later
  let q = readJSON(queueKey(), []);
  while (q.length) {
    const op = q[0];
    try {
      let res;
      if (op.t === "put") {
        const char = STORAGE.loadCharacter(op.slug);        // send the current copy
        if (!char) { q.shift(); writeJSON(queueKey(), q); continue; }   // deleted since — drop
        res = await api("PUT", "characters.php?slug=" + encodeURIComponent(op.slug),
                        { data: char, client_updated_at: getStamp(op.slug) || op.ts });
      } else {
        res = await api("DELETE", "characters.php?slug=" + encodeURIComponent(op.slug));
        // The server refuses to delete a character that is still shared. Only a
        // client with stale sharing flags gets here (the UI blocks it), and the
        // local copy is already gone — so pull it back, or the save vanishes
        // from this browser while the gallery still lists it.
        if (res.status === 409) await restoreRefusedDelete(op.slug, res);
      }
      // 409 is terminal either way — a stale write the server has already moved
      // past, or a delete it won't do. Retrying changes nothing, so drop the op.
      if (res.status === 409) { /* handled above / nothing to retry */ }
      else if (!res.ok) break;                  // transient/server error → retry later
      q.shift(); writeJSON(queueKey(), q);
    } catch { break; }                          // offline → stop, retry on reconnect
  }
  // The queue just shrank (or didn't), and nothing else re-renders the tab strip
  // when a push lands — without this a character's dot would sit hollow until
  // the next unrelated edit.
  if (typeof scheduleDirtySweep === "function") scheduleDirtySweep();
}

/* Push the homebrew blob (called by homebrew.js after edits). */
async function pushCustomContent(content) {
  if (!enabled() || !csrf) return;
  try { await api("PUT", "custom-content.php", { data: content }); } catch { /* retry next edit */ }
}

/* ---- sharing (members-only) ---------------------------------------------- */
function isPublic(slug) { return !!publicFlags[slug]; }

/* Toggle sharing on one of YOUR characters. Returns the new state (or null on
 * failure). The server enforces owner-only + is_public gating. */
async function setVisibility(slug, makePublic) {
  if (!enabled() || !csrf) return null;
  try {
    const res = await api("POST", "characters.php?slug=" + encodeURIComponent(slug), { is_public: !!makePublic });
    if (!res.ok) return null;
    const j = await res.json().catch(() => ({}));
    if (j.updated === false) return null;   // character isn't on the server yet
    publicFlags[slug] = !!makePublic;
    return publicFlags[slug];
  } catch { return null; }
}

/* The shared gallery: metadata for every public character (no data). */
async function listShared() {
  if (!enabled()) return [];
  try {
    const res = await api("GET", "characters.php?public=1");
    return res.ok ? ((await res.json()).characters || []) : [];
  } catch { return []; }
}

/* Fetch one public character's full record by global id (only if still public). */
async function fetchShared(id) {
  if (!enabled()) return null;
  try {
    const res = await api("GET", "characters.php?public_id=" + encodeURIComponent(id));
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

/* ---- homebrew packs (server mirror; all owner-scoped or is_public-gated) --- */
async function listMyPacks() {
  if (!enabled() || !csrf) return null;                 // null = offline/unknown → keep cache
  try { const r = await api("GET", "homebrew.php"); return r.ok ? ((await r.json()).packs || []) : null; }
  catch { return null; }
}
async function createPack(name, data) {
  if (!enabled() || !csrf) return null;
  try { const r = await api("POST", "homebrew.php", { name, data }); return r.ok ? await r.json() : null; }
  catch { return null; }
}
async function savePack(id, data, name) {
  if (!enabled() || !csrf) return;
  const body = { data }; if (name != null) body.name = name;
  try { await api("PUT", "homebrew.php?id=" + encodeURIComponent(id), body); } catch { /* retry next save */ }
}
async function deletePack(id) {
  if (!enabled() || !csrf) return;
  try { await api("DELETE", "homebrew.php?id=" + encodeURIComponent(id)); } catch { /* ignore */ }
}
async function setPackVisibility(id, isPublic) {
  if (!enabled() || !csrf) return null;
  try {
    const r = await api("POST", "homebrew.php?id=" + encodeURIComponent(id), { is_public: !!isPublic });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
async function listPublicPacks() {
  if (!enabled()) return [];
  try { const r = await api("GET", "homebrew.php?public=1"); return r.ok ? ((await r.json()).packs || []) : []; }
  catch { return []; }
}
async function fetchPublicPack(id) {
  if (!enabled()) return null;
  try { const r = await api("GET", "homebrew.php?public_id=" + encodeURIComponent(id)); return r.ok ? await r.json() : null; }
  catch { return null; }
}
async function listSubs() {
  if (!enabled() || !csrf) return null;
  try { const r = await api("GET", "homebrew-subscriptions.php"); return r.ok ? ((await r.json()).subscriptions || []) : null; }
  catch { return null; }
}
async function subscribePack(id) {
  if (!enabled() || !csrf) return false;
  try { return (await api("POST", "homebrew-subscriptions.php?id=" + encodeURIComponent(id))).ok; }
  catch { return false; }
}
async function unsubscribePack(id) {
  if (!enabled() || !csrf) return false;
  try { return (await api("DELETE", "homebrew-subscriptions.php?id=" + encodeURIComponent(id))).ok; }
  catch { return false; }
}

/* ---- gifts (member to member; see api/gifts.php) ------------------------- *
 * Each resolves to null when there is no server to ask (signed out, offline),
 * so a caller can tell "nothing to show" from "couldn't check". */
async function listGifts() {
  if (!enabled() || !csrf) return null;
  try { const r = await api("GET", "gifts.php"); return r.ok ? await r.json() : null; }
  catch { return null; }
}
async function listMembers() {
  if (!enabled() || !csrf) return null;
  try { const r = await api("GET", "gifts.php?members=1"); return r.ok ? ((await r.json()).members || []) : null; }
  catch { return null; }
}
/* body: {to_user_id, from_slug, from_character, category, name, data}.
 * Resolves to the server's answer, { error: <code> } when the server refused
 * it, or null when it couldn't be reached. */
async function sendGift(body) {
  if (!enabled() || !csrf) return null;
  let r;
  try { r = await api("POST", "gifts.php", body); } catch { return null; }
  if (r.ok) return await r.json().catch(() => ({ error: "bad_response" }));
  const j = await r.json().catch(() => ({}));
  return { error: j.error || "http_" + r.status };
}
/* action: accept | decline | take_back. A 409 means the gift already moved on
 * (accepted elsewhere, taken back): resolves to { gone: true }. */
async function moveGift(id, action) {
  if (!enabled() || !csrf) return null;
  try {
    const r = await api("POST", "gifts.php?id=" + encodeURIComponent(id), { action });
    if (r.status === 409) return { gone: true };
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

/* ---- sign out ------------------------------------------------------------ */
async function signOut() {
  const prefix = userPrefix();
  try { await api("POST", "auth/logout.php"); } catch { /* proceed with local cleanup regardless */ }
  // Wipe this user's cached data + queue from the shared device.
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k && (k.startsWith(prefix) || k === sessionKey())) localStorage.removeItem(k);
  }
  user = null; csrf = ""; mode = "signedout";
}

/* Re-flush when connectivity returns. */
window.addEventListener("online", () => { if (enabled()) flush(); });

return {
  probe, hydrate, flush, onSave, onDelete, pendingSync, pushCustomContent, signOut,
  isPublic, setVisibility, listShared, fetchShared,
  listMyPacks, createPack, savePack, deletePack, setPackVisibility,
  listPublicPacks, fetchPublicPack, listSubs, subscribePack, unsubscribePack,
  listGifts, listMembers, sendGift, moveGift,
  userPrefix, enabled, isAdmin, api,
  get mode() { return mode; },
  get user() { return user; },
  get providers() { return providers; },
};

})();

if (typeof module !== "undefined") module.exports = SYNC;
