<?php
/**
 * migrate.php — apply any db/migrations/*.sql this server hasn't run yet.
 *
 *   php tools/migrate.php            apply what's pending (deploy.sh runs this)
 *   php tools/migrate.php --status   list each migration and whether it's in
 *
 * Command line only. Reads the same config.php the API does, in the same order
 * (lib.php's list), and records what it applied in a `schema_migrations` table.
 *
 * Migrations 003-006 were run by hand before this script existed, and 004 must
 * not run twice (it copies homebrew). So the first time a migration is not in
 * `schema_migrations`, its probe below is asked whether the change is already
 * in the database; if it is, the migration is recorded without running. A
 * future migration needs no probe: it is new, so it runs.
 */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

$root = dirname(__DIR__);
$statusOnly = in_array('--status', $argv, true);

// --- config: lib.php's search order, minus DOCUMENT_ROOT (empty on the CLI) --
$candidates = [];
$env = getenv('SINLESS_CONFIG') ?: '';
if ($env !== '') $candidates[] = $env;
$home = getenv('HOME') ?: '';
// The deploy sits at <docroot>/sinless on a subpath install, so the parent of
// the parent of this repo stands in for "one level above the document root".
$candidates[] = dirname($root, 2) . '/sinless-config.php';
if ($home !== '') $candidates[] = rtrim($home, '/') . '/sinless-config.php';
$candidates[] = $root . '/api/config.php';
$cfgPath = '';
foreach ($candidates as $c) { if (is_file($c)) { $cfgPath = $c; break; } }
if ($cfgPath === '') {
  fwrite(STDERR, "migrate: no config found (looked in: " . implode(', ', $candidates) . ")\n");
  exit(1);
}
$cfg = require $cfgPath;
$d = $cfg['db'];
try {
  $pdo = new PDO(
    sprintf('mysql:host=%s;port=%d;dbname=%s;charset=%s',
      $d['host'], (int) ($d['port'] ?? 3306), $d['name'], $d['charset'] ?? 'utf8mb4'),
    $d['user'], $d['password'],
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
} catch (Throwable $e) {
  fwrite(STDERR, 'migrate: cannot connect to the database: ' . $e->getMessage() . "\n");
  exit(1);
}

$pdo->exec('CREATE TABLE IF NOT EXISTS schema_migrations (
  name        VARCHAR(191) NOT NULL,
  applied_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');

$hasTable = fn(string $t) => (bool) $pdo->query('SHOW TABLES LIKE ' . $pdo->quote($t))->fetchColumn();
$hasColumn = fn(string $t, string $c) => $hasTable($t)
  && (bool) $pdo->query("SHOW COLUMNS FROM `$t` LIKE " . $pdo->quote($c))->fetchColumn();
// Is this hand-run migration already in? Only consulted for unrecorded ones.
$probes = [
  '003_public_characters.sql' => fn() => $hasColumn('characters', 'is_public'),
  '004_homebrew_packs.sql'    => fn() => $hasTable('homebrew_packs'),
  '005_sinless_access.sql'    => fn() => $hasTable('sinless_access'),
  '006_gifts.sql'             => fn() => $hasTable('gifts'),
];

$done = array_flip($pdo->query('SELECT name FROM schema_migrations')->fetchAll(PDO::FETCH_COLUMN));
$files = glob($root . '/db/migrations/*.sql');
sort($files);
$record = $pdo->prepare('INSERT IGNORE INTO schema_migrations (name) VALUES (?)');

/** The statements in a migration file: `--` comments dropped, split at a `;` that ends a line. */
function statements(string $sql): array {
  $sql = preg_replace('/--[^\n]*/', '', $sql);
  return array_values(array_filter(array_map('trim', preg_split('/;\s*(?:\n|$)/', $sql)), 'strlen'));
}

$applied = 0;
foreach ($files as $path) {
  $name = basename($path);
  if (isset($done[$name])) { if ($statusOnly) echo "  in       $name\n"; continue; }
  if (isset($probes[$name]) && $probes[$name]()) {
    if ($statusOnly) { echo "  in       $name (run by hand earlier)\n"; continue; }
    $record->execute([$name]);
    echo "  recorded $name (already in the database)\n";
    continue;
  }
  if ($statusOnly) { echo "  PENDING  $name\n"; continue; }
  echo "  applying $name\n";
  try {
    foreach (statements((string) file_get_contents($path)) as $stmt) $pdo->exec($stmt);
  } catch (Throwable $e) {
    fwrite(STDERR, "migrate: $name failed: " . $e->getMessage() . "\n");
    exit(1);
  }
  $record->execute([$name]);
  $applied++;
}
if (!$statusOnly) echo $applied ? "Sinless database: applied $applied migration(s)\n" : "Sinless database: up to date\n";
