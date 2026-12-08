#!/bin/sh
# deploy.sh — pull the latest, syntax-check the PHP, and apply any database
# migration this server hasn't run yet. Run on the server from inside the
# deployed directory:  ./deploy.sh
#
# config.php is gitignored, so it is never touched by the pull.
set -e
cd "$(dirname "$0")"

echo "==> git pull"
git pull --ff-only

echo "==> php -l (syntax check every endpoint)"
find api tools -name '*.php' -print -exec php -l {} \;

echo "==> database migrations"
php tools/migrate.php

echo "==> done"
echo "    If you changed app JS/CSS and want OFFLINE clients force-refreshed,"
echo "    bump CACHE_VERSION in sw.js. Online clients update automatically."
