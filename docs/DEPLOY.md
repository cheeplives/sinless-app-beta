# Deploying to www.discreteinfinity.com/sinless (SSH + git)

Concrete runbook for a **subpath install** under a fixed document root
(`~/public_html/sinless`), deployed by cloning from GitHub over SSH and updated
with `git pull`. For OAuth app registration and the full config field reference,
see [HOSTING.md](HOSTING.md).

> **How the deploy flows:** nothing is pushed from your laptop to the server. The
> code is on GitHub; the server *pulls* from GitHub. So: push to GitHub (done) →
> `git pull` on the server.

> **Same origin:** the app **and** its `/api` must live on the same host. This
> install keeps both under `https://www.discreteinfinity.com/sinless/`. Don't
> split the static app onto GitHub Pages and the API onto the server — that
> breaks the cookie/CSRF model.

> **Canonical host:** everything is tied to `www.discreteinfinity.com`. If the
> apex `discreteinfinity.com` also serves the site, 301-redirect it to `www` so
> sessions and OAuth stay on one origin.

---

## Prerequisites

- HTTPS working on `www.discreteinfinity.com`.
- A MySQL database + user (from your host's control panel).
- PHP 7.4+ (up to 8.5) with `pdo_mysql`, `curl` and `mbstring` — check on the server: `php -m | grep -Ei 'pdo_mysql|curl|mbstring'`.
  Switching PHP versions on DreamHost? Custom settings in `~/.php/<version>/phprc` don't carry over; copy them to the new version's folder.
- OAuth app(s) registered (Google and/or GitHub) with the callback set **exactly** to:
  ```
  https://www.discreteinfinity.com/sinless/api/auth/callback.php
  ```

## One-time setup

**1. Clone into the subfolder** (git creates `sinless/`, so don't pre-make it):

```sh
cd ~/public_html
git clone https://github.com/cheeplives/sinless-app-beta.git sinless
cd sinless
```

**2. Create the config** (this file is gitignored — `git pull` never overwrites it):

```sh
cp api/config.example.php api/config.php
chmod 600 api/config.php
nano api/config.php
```

Set at minimum:
- `db` → your MySQL host / name / user / password
- `base_url` → `https://www.discreteinfinity.com/sinless`  *(no trailing slash)*
- `oauth.google` / `oauth.github` → client id + secret (blank a provider to hide its button)
- `admin_identities` → **your** email (or `github:<id>`) so your first login is auto-approved as admin
- `approval_webhook_url` → your Discord/Slack incoming webhook
- `approval_email` *(optional)* → set `enabled => true` + a `from` on your own domain
  to email users when you approve or revoke them (see HOSTING.md § Account status email)

> **Recommended hardening — config above the web root.** Your home dir `~/` is
> not web-served (only the domain folder is), so keeping the secret there means
> it can't be requested over the web at all. `lib.php` auto-detects it, so just:
> `mv api/config.php ~/sinless-config.php` — no code editing. (lib.php checks, in
> order: `$SINLESS_CONFIG` env var → `<one level above DOCUMENT_ROOT>/sinless-config.php`
> → `$HOME/sinless-config.php` → in-tree `api/config.php`.) Also
> `chmod 600 ~/sinless-config.php`. `git pull` never touches it.

**3. Import the database schema** (idempotent — safe to re-run):

```sh
mysql -u YOUR_DB_USER -p YOUR_DB_NAME < db/schema.sql
```

**4. TLS / cookies.** Confirm the site loads over HTTPS. Leave
`session.cookie_secure => true` in config (it's the default).

**5. Web server config.**

- **Apache (cPanel-style hosts):** the bundled `.htaccess` already forces HTTPS
  and sets the security headers, denies `config.php`/SQL/docs, and 404s the
  `.git` directory. It needs `mod_rewrite`, `mod_headers`, `mod_alias`, and
  `AllowOverride All` for the directory (standard on shared hosting). Nothing
  else to do.

- **nginx:** `.htaccess` is **ignored**. Reproduce its protections in your server
  block (adjust the socket/root):

  ```nginx
  # inside server { } for www.discreteinfinity.com
  add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
  add_header X-Content-Type-Options "nosniff" always;
  add_header X-Frame-Options "DENY" always;
  add_header Referrer-Policy "strict-origin-when-cross-origin" always;
  add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" always;

  location ~ /\.git      { return 404; }
  location ~ /config\.php$ { return 404; }
  location ~ \.(sql|md|py)$ { return 404; }

  location ~ ^/sinless/.*\.php$ {
    include fastcgi_params;
    fastcgi_pass unix:/run/php/php-fpm.sock;   # your PHP-FPM socket
    fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
  }
  ```

## Verify (the first real PHP syntax check)

From `~/public_html/sinless`:

```sh
# 1. Syntax-check the backend (never run on a real PHP before this).
find api -name '*.php' -print -exec php -l {} \;

# 2. The auth probe should return JSON, not PHP source or a 500.
curl -s https://www.discreteinfinity.com/sinless/api/auth/me.php
#   → {"error":"not_authenticated","providers":["google", ...]}

# 3. Confirm the repo + secrets are NOT downloadable.
curl -sI https://www.discreteinfinity.com/sinless/.git/HEAD        # → 404
curl -sI https://www.discreteinfinity.com/sinless/api/config.php   # → 403/404 (never contents)
```

Then in a browser at `https://www.discreteinfinity.com/sinless/`:
- Sign in with your `admin_identities` account → the app loads (you're admin).
- Have a second account sign in → they get the **Awaiting approval** screen and
  you get a Discord/Slack ping → open **Admin** → **Approve** → their screen
  unlocks automatically.
- Create a character → a row appears in the `characters` table for your user.
- Spot-check isolation: signed in as the second account, you should see none of
  the first account's characters.

## Updates (ongoing)

```sh
cd ~/public_html/sinless
git pull --ff-only        # or ./deploy.sh  (pull + php -l + migrations)
```

- `config.php` is untouched (gitignored).
- App JS/CSS is served **network-first**, so browsers pick up changes on the next
  load. Bump `CACHE_VERSION` in `sw.js` when you want **offline** PWA clients
  force-refreshed (already the project habit).
- `./deploy.sh` applies any `db/migrations/*.sql` the database hasn't had yet
  (`tools/migrate.php`, which records them in a `schema_migrations` table).
  `php tools/migrate.php --status` lists them. The first run recognises 003 to
  006 if they were already run by hand and only records them. The manual
  commands below are what it does for you.
- If a future change ships a new `db/migrations/*.sql`, run it **once** after the
  pull, e.g. the homebrew-packs change:
  ```bash
  mysql -u YOUR_DB_USER -p YOUR_DB_NAME < db/migrations/004_homebrew_packs.sql
  ```
  (Fresh installs get these tables from `db/schema.sql`; migration 004 also folds
  each user's existing homebrew blob into a "My Homebrew" pack — run it only once.)
- **Own approvals (005):** Sinless keeps its own approval list in `sinless_access`,
  apart from Campaign Chronicle's, even when both apps share the `users` table.
  Run once after the pull; everyone keeps the Sinless access they have:
  ```bash
  mysql -u YOUR_DB_USER -p YOUR_DB_NAME < db/migrations/005_sinless_access.sql
  ```
  From then on, signing in to Sinless is the request: a new person (or someone
  who so far only used Chronicle) waits in the Admin panel and the signup alert
  says "Sinless access request". Approving or revoking here never touches Chronicle.

- **Gifts (006):** players can give items to other members; the server holds a
  gift until it is accepted. Run once after the pull:
  ```bash
  mysql -u YOUR_DB_USER -p YOUR_DB_NAME < db/migrations/006_gifts.sql
  ```
  Until it is run, Send gift says the server isn't set up for gifts yet and the
  item stays on the sheet; gift files still work.

## Notes

- **Deploying from beta:** the auth backend currently lives on
  `sinless-app-beta`. Once it's proven here, merge beta → the main
  `sinless-app` repo; if you want the server to track that instead, run
  `git remote set-url origin https://github.com/cheeplives/sinless-app.git` in
  the deploy dir (or re-clone).
- **Level-up (optional):** push-to-deploy via a bare repo + `post-receive` hook,
  or a GitHub Actions job that SSHes in and pulls on every push. `git pull` is
  the simplest and is fine to start.
