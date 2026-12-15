<?php
/**
 * gifts.php — items one member gives to another member.
 *
 * The giver's sheet drops the item as soon as the gift is created; the row in
 * `gifts` holds it until the recipient adds it to a character of theirs or
 * turns it down. Every query is scoped to the session user as giver or
 * recipient, and every status change is one conditional UPDATE, so a gift can
 * be accepted, declined or taken back once and only once.
 *
 *   GET                → {incoming:[pending gifts to me],
 *                         outgoing:[my gifts still pending, or declined and not yet taken back]}
 *   GET ?members=1     → {members:[{id,name}]}  approved members other than me (no emails)
 *   POST               body {to_user_id, from_slug, from_character, category, name, data}
 *                      → {ok, id}
 *   POST ?id=<int>     body {action:"accept"|"decline"|"take_back"}
 *                      accept, decline: recipient only, while pending
 *                      take_back: giver only, while pending or declined
 *                      → {ok, status, category, name, data}; 409 {error:"gone"} if it already moved on
 *
 * Requires db/migrations/006_gifts.sql.
 */
declare(strict_types=1);
require __DIR__ . '/lib.php';

require_method('GET', 'POST');
$user = require_approved();
$uid  = (int) $user['id'];
$method = $_SERVER['REQUEST_METHOD'];

// Without migration 006 every query below would throw and come back as a bare
// 500, which the app can only read as "no connection". Say what's wrong.
if (!db()->query("SHOW TABLES LIKE 'gifts'")->fetchColumn()) json_error(503, 'gifts_not_set_up');

// The play sheet's own item lists (sheet.js DISPOSABLE_CATEGORIES). Spells and
// powers are learned, not carried, so they can't be handed over.
const GIFT_CATEGORIES = ['weapons', 'armor', 'gear', 'augments', 'decks', 'programs', 'rigs', 'drones', 'vehicles'];
const GIFT_MAX_BYTES = 65536;

/** A member's display name, never their email. */
function member_name(array $r): string {
  $n = trim((string) ($r['display_name'] ?? ''));
  return $n !== '' ? $n : ('Member ' . (int) $r['id']);
}

/** Cut to $n characters without splitting a UTF-8 sequence (mbstring isn't on every host). */
function clip(string $s, int $n): string {
  return function_exists('mb_substr') ? mb_substr($s, 0, $n) : (string) preg_replace('/^(.{0,' . $n . '}).*$/us', '$1', $s);
}

function gift_row(array $r, string $otherKey): array {
  return [
    'id'             => (int) $r['id'],
    $otherKey        => member_name(['id' => $r['other_id'], 'display_name' => $r['other_name']]),
    'from_slug'      => $r['from_slug'],
    'from_character' => $r['from_character'],
    'category'       => $r['category'],
    'name'           => $r['item_name'],
    'status'         => $r['status'],
    'data'           => json_decode($r['data'], true),
    'created_at'     => (int) $r['created_at'],
  ];
}

/** Approved members, by Sinless's own list when migration 005 is in. */
function approved_member_sql(): string {
  return has_access_table()
    ? "SELECT u.id, u.display_name FROM users u
       JOIN sinless_access a ON a.user_id = u.id AND a.status = 'approved'"
    : "SELECT u.id, u.display_name FROM users u WHERE u.status = 'approved'";
}

if ($method === 'GET') {
  if (isset($_GET['members'])) {
    $st = db()->prepare('SELECT * FROM (' . approved_member_sql() . ') m WHERE m.id <> ?');
    $st->execute([$uid]);
    $out = [];
    foreach ($st->fetchAll() as $r) $out[] = ['id' => (int) $r['id'], 'name' => member_name($r)];
    sort_rows_by_name($out, 'name');
    json_out(['members' => $out]);
  }
  $in = db()->prepare(
    "SELECT g.*, UNIX_TIMESTAMP(g.created_at) AS created_at, u.id AS other_id, u.display_name AS other_name
     FROM gifts g JOIN users u ON u.id = g.from_user_id
     WHERE g.to_user_id = ? AND g.status = 'pending' ORDER BY g.created_at");
  $in->execute([$uid]);
  $out = db()->prepare(
    "SELECT g.*, UNIX_TIMESTAMP(g.created_at) AS created_at, u.id AS other_id, u.display_name AS other_name
     FROM gifts g JOIN users u ON u.id = g.to_user_id
     WHERE g.from_user_id = ? AND g.status IN ('pending','declined') ORDER BY g.created_at");
  $out->execute([$uid]);
  json_out([
    'incoming' => array_map(fn($r) => gift_row($r, 'from_player'), $in->fetchAll()),
    'outgoing' => array_map(fn($r) => gift_row($r, 'to_player'), $out->fetchAll()),
  ]);
}

// --- POST: create, or move one gift along ------------------------------------
require_csrf();
rate_limit('write', 'u' . $uid, 120, 60);
$id = isset($_GET['id']) ? (int) $_GET['id'] : 0;

if ($id <= 0) {
  $body = read_json_body(GIFT_MAX_BYTES + 4096);
  $to = (int) ($body['to_user_id'] ?? 0);
  $category = (string) ($body['category'] ?? '');
  $data = $body['data'] ?? null;
  $fromSlug = (string) ($body['from_slug'] ?? '');
  if ($to <= 0 || $to === $uid) json_error(400, 'bad_recipient');
  if (!in_array($category, GIFT_CATEGORIES, true)) json_error(400, 'bad_category');
  if (!is_array($data)) json_error(400, 'missing_data');
  if ($fromSlug !== '' && !valid_slug($fromSlug)) json_error(400, 'bad_slug');
  $json = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
  if ($json === false) json_error(400, 'unserializable');
  if (strlen($json) > GIFT_MAX_BYTES) json_error(413, 'payload_too_large');

  $chk = db()->prepare('SELECT 1 FROM (' . approved_member_sql() . ') m WHERE m.id = ? LIMIT 1');
  $chk->execute([$to]);
  if ($chk->fetchColumn() === false) json_error(404, 'no_such_member');

  $st = db()->prepare(
    'INSERT INTO gifts (from_user_id, to_user_id, from_slug, from_character, category, item_name, data)
     VALUES (?, ?, ?, ?, ?, ?, ?)');
  $st->execute([$uid, $to, $fromSlug,
    clip((string) ($body['from_character'] ?? ''), 191),
    $category, clip((string) ($body['name'] ?? ($data['name'] ?? '')), 191), $json]);
  json_out(['ok' => true, 'id' => (int) db()->lastInsertId()]);
}

$body = read_json_body(1024);
$action = (string) ($body['action'] ?? '');
if ($action === 'accept' || $action === 'decline') {
  $next = $action === 'accept' ? 'accepted' : 'declined';
  $st = db()->prepare(
    "UPDATE gifts SET status = ?, resolved_at = NOW() WHERE id = ? AND to_user_id = ? AND status = 'pending'");
  $st->execute([$next, $id, $uid]);
} elseif ($action === 'take_back') {
  $next = 'returned';
  $st = db()->prepare(
    "UPDATE gifts SET status = 'returned', resolved_at = NOW()
     WHERE id = ? AND from_user_id = ? AND status IN ('pending','declined')");
  $st->execute([$id, $uid]);
} else {
  json_error(400, 'bad_action');
}
// Nothing changed: someone else got there first, or it was never ours to move.
if ($st->rowCount() === 0) json_error(409, 'gone');

$row = db()->prepare('SELECT category, item_name, data FROM gifts WHERE id = ? LIMIT 1');
$row->execute([$id]);
$g = $row->fetch();
json_out(['ok' => true, 'status' => $next, 'category' => $g['category'], 'name' => $g['item_name'],
          'data' => json_decode($g['data'], true)]);
