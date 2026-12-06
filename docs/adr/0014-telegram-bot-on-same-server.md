# ADR 0014: Telegram bot on the same server as the site

Status: **accepted** (2026-12-06) by the product owner, with the answers at the end. Implemented on branch
`deploy/telegram-bot` (see "Implementation").

## Context

- The site already has an accepted production layout (ADR 0010): one VPS in Uzbekistan, `docker-compose.prod.yml`
  with `db` (PostgreSQL 17, internal network without internet), `migrate`, `app` (standalone Next.js), `caddy`
  (only ports 80/443, `X-Real-IP` → `TRUSTED_IP_HEADER=x-real-ip`) and `backup` (nightly `pg_dump` + documents
  archive). Guide: `docs/deploy-vps.md`.
- The platform repository contains **no Telegram bot**. Telegram is used only for sign-in (ADR 0001): a plain link to
  `oauth.telegram.org`, verified in `web/app/api/auth/telegram/route.ts` with `TELEGRAM_BOT_TOKEN` /
  `TELEGRAM_BOT_USERNAME`; it needs `/setdomain <SITE_DOMAIN>` in @BotFather and receives no updates. Telegram
  notifications are explicitly out of scope in ADR 0004.
- Outside the repository there are bot projects on the owner's machine. The likely candidate is `../TGBOTM` (the
  channel bot: consultations, children's programmes, clubs, donations, questions to the admin): Python 3.12,
  aiogram 3, SQLAlchemy, **long polling**, SQLite in `data/bot.db` (PostgreSQL via `DATABASE_URL`), its own
  `Dockerfile` (unprivileged user) and `docker-compose.yml`. It is not under version control. Which bot is meant has
  to be confirmed.
- The bot collects personal data of Uzbek users too (names, phone numbers, children's names and ages, payment
  receipts), so the same localisation rule (ZRU-547, art. 27¹) and the same legal open items as ADR 0010 apply to it.

## Options

### Where the bot code lives

| Option | Pros | Cons |
|---|---|---|
| A. Separate repository, separate Compose project on the same VPS (`/srv/bot`) | Independent releases and rollbacks; platform repo, CI and security suite untouched; the bot's own compose works almost as is | Two checkouts and two `.env` files on the server; backups must be wired twice |
| B. Bot copied into this repo (`bot/`) as an extra service of `docker-compose.prod.yml` | One `git pull && up -d --build`; one backup job; one place for secrets | Mixes a Python product with a different purpose into the platform repo and CI (needs ruff/pytest jobs); couples releases |
| C. Keep Vercel for the site, bot on a VPS | — | Already rejected by ADR 0010 (personal data must not pass through Vercel); listed only for completeness |

### How the bot gets updates

| Option | Pros | Cons |
|---|---|---|
| Long polling (current code) | No inbound port, no Caddy change, no public endpoint to protect; works the same locally and on the server | One long-lived outbound connection; only one instance may poll a token at a time |
| Webhook through Caddy (`https://<domain>/tg/<random-path>` → bot container) | Telegram pushes updates; slightly lower latency | Needs a secret path plus `secret_token` header check, a Caddy route, code changes in the bot (aiohttp server), and a new public attack surface; no real benefit at this load |

### Where the bot's data lives

| Option | Pros | Cons |
|---|---|---|
| SQLite in a named volume (current default) | Zero changes | Not covered by `deploy/backup.sh`; a plain file copy of a live SQLite DB can be inconsistent |
| Separate database and role in the existing PostgreSQL (`bot` DB, `bot` user, no access to `platform`) | One database server, backups via the same `pg_dump` job; data isolated from the platform by role | Needs `asyncpg`, a one-time init script for the DB/role, and the bot container on the internal network |

## Recommendation (to be approved)

**A + long polling + separate PostgreSQL database**, all on the one VPS from ADR 0010:

- Bot runs as its own Compose project (or, if the owner prefers one command, as a `bot` service added to
  `docker-compose.prod.yml` with `build: ../bot`). It joins two networks: `internal` (to reach `db`) and a network
  with outbound internet access (to reach `api.telegram.org`). **No `ports:`**, no Caddy route.
- Database: `bot` database and role created once in the existing `db`; `DATABASE_URL=postgresql+asyncpg://bot:…@db/bot`.
  `deploy/backup.sh` gains a second `pg_dump` for the `bot` database (same retention, same off-site copy).
  Alternative if the owner wants zero bot changes: keep SQLite and add a nightly `sqlite3 .backup` step.
- Secrets: the bot's `BOT_TOKEN`, `ADMIN_IDS` and DB password in its own `.env` (`chmod 600`, never committed).
  Payment requisites stay in the bot's DB settings as today.
- Tokens: **use a different bot for site sign-in** than the channel bot, or confirm that one bot may serve both.
  Sharing works technically (sign-in uses no updates, polling is unaffected), but the sign-in screen shows that bot's
  name and `/setdomain` binds it to the site domain. If the bot is the platform's own (future notifications), one
  token is fine.
- Migrations: the site keeps `migrate` (`scripts/migrate.mjs`) before `app`; the bot creates its tables itself on
  start (SQLAlchemy `create_all`); schema changes there need their own approach later (Alembic).
- Unchanged: `TRUSTED_IP_HEADER=x-real-ip`, `NEXT_PUBLIC_SITE_URL=https://${SITE_DOMAIN}` (built into the image),
  Caddy TLS, `/setdomain <SITE_DOMAIN>` for the sign-in bot.
- Logs: bot logs must not contain phone numbers, receipt files or message texts; check the bot's logging before launch.

## Consequences

- Server sizing from `docs/deploy-vps.md` (2 vCPU / 4 GB) is enough for a polling aiogram bot (~100 MB RAM).
- One server stays a single point of failure for both products (accepted for the MVP in ADR 0010).
- The bot's own legal items (consent text in the bot, retention of receipts, who sees admin exports) are the owner's.
- If the bot ever writes into the platform (accounts, requests, notifications), that is a new ADR: it would then use
  the platform's API or code, not its database directly.

## Questions for the product owner

Answered by the product owner on 2026-12-06:

1. Bot: **`TGBOTM` (channel bot).**
2. Server: **Airnet** (provider in Uzbekistan; confirm the data centre location and disk encryption with them).
3. Domain: **`ayra.uz`** (`SITE_DOMAIN=ayra.uz`, `www.ayra.uz` redirects).
4. Bot code: **separate repository**, its own Compose project on the same server.
5. Bot data: **separate `bot` database and role in the shared PostgreSQL**, included in the nightly backup.
6. Sign-in: **a separate Telegram bot for site sign-in** (`/setdomain ayra.uz`); the channel bot keeps its own token.

## Implementation

Platform repository:

- `docker-compose.prod.yml`: the private network has the fixed name `platform-internal`; new one-shot service
  `bot-db` runs `deploy/bot-db.sh` on every `up`: creates/updates role `bot` (no superuser, password from
  `BOT_DB_PASSWORD`) and database `bot`, revokes the PUBLIC connect right on both `bot` and `platform`. Skipped while
  `BOT_DB_PASSWORD` is empty.
- `deploy/backup.sh`: also writes `bot-db-<stamp>.dump` when the `bot` database exists; same retention.
- `deploy/.env.production.example`: `BOT_DB_PASSWORD`; `docs/deploy-vps.md`: section 5a and the bot restore steps.
- `.gitattributes`: shell scripts and the Caddyfile keep LF endings in Windows checkouts.

Bot repository (`TGBOTM`, its own git repository):

- `asyncpg` added; `docker-compose.prod.yml` runs the bot with `.env`, joins the external network
  `platform-internal` (to reach `db`) and its default network (outbound access to `api.telegram.org`); no ports.
- The bot still creates its tables with `create_all` on start. Existing SQLite data is test data and is not migrated.
- Logging reviewed: the bot logs Telegram user ids and counts, not phone numbers, message texts or receipts.
