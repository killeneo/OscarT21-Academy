# ADR 0010: Production hosting on one VPS (Docker Compose + Caddy)

Status: accepted by the product owner (2026-12-01) for the MVP launch setup; the legal items below stay open.

## Context

The app (`web/`, Next.js with route handlers, ADR 0001) and PostgreSQL hold personal data of parents, specialists and
children, including health-related notes, plus private files (qualification documents, chat attachments). ADR 0002
forbids documents on Vercel. The first launch country is Uzbekistan. Its Law "On Personal Data" (ZRU-547, article 27¹,
as amended in 2019) requires personal data of citizens of Uzbekistan to be collected, systematised and stored in
databases on technical means physically located in Uzbekistan and registered in the State Register of personal-data
databases. This ADR is not legal advice; a lawyer must confirm the obligations before launch.

## Options considered

| Option | Pros | Cons |
|---|---|---|
| A. VPS in a data centre in Uzbekistan, Docker Compose (app, PostgreSQL, Caddy, backup) | Data stays in the country; one server, few moving parts; same setup works on any Linux VPS | Smaller choice of providers; we run the database and backups ourselves |
| B. Foreign VPS / managed cloud (EU, Kazakhstan, ...) | Cheaper, managed databases and object storage | Very likely conflicts with the localisation rule for Uzbek users; acceptable only for a staging server with synthetic data |
| C. Vercel for the app + database elsewhere | Zero-ops frontend | Personal data passes through Vercel; documents cannot be stored there; two places to secure |

Reverse proxy: **Caddy** (automatic Let's Encrypt certificates and renewal, short config) over Nginx + certbot (more
manual setup, more to get wrong). Kubernetes is not needed for one server.

## Decision

Option A with Caddy:

- `docker-compose.prod.yml`: `db` (PostgreSQL 17, no published port), `migrate` (runs `scripts/migrate.mjs` and
  exits; the app waits for it), `app` (standalone Next.js image from `web/Dockerfile`, unprivileged user), `caddy`
  (only service with ports 80/443), `backup` (nightly `pg_dump` + archive of private files, 14 days kept).
- The database and the backup job sit on an internal network without internet access.
- Client IP for rate limits: Caddy overwrites `X-Real-IP`, the app trusts only it (`TRUSTED_IP_HEADER=x-real-ip`).
- Access logs drop query strings (one-time tokens) and cookies.
- `GET /api/health` (database + writable document folder) is used by the container healthcheck.
- E-mail: any SMTP provider through the existing settings; a provider that keeps data in Uzbekistan is preferred, a
  foreign one needs the legal review of the cross-border transfer of e-mail addresses.
- First administrator: signs up on the site, then the operator runs `scripts/user-role.mjs` inside the app container.
- Step-by-step guide: `docs/deploy-vps.md`.

## Consequences / open items

- Legal (owner): confirm ZRU-547 localisation and register the database; lawful basis and guardian consent; retention
  and deletion rules; whether e-mail (SMTP provider) and machine translation (Yandex Cloud, ADR 0007) may receive
  personal data abroad.
- Backups are on the same server by default; an off-site copy in a legally acceptable location must be added by the
  operator (the folder is ready for it). Restore must be tested after the first week.
- Full-disk encryption depends on the provider; ask for it or use an encrypted volume for `/var/lib/docker` and the
  backup folder.
- One server is a single point of failure; acceptable for the MVP, revisit with real load.
- Before launch: fix re-audit R-03 (Telegram widget isolation) and run the infrastructure review listed in
  `docs/security/2026-11-audit.md` on a staging server.
- An S3-compatible private bucket in Uzbekistan can replace the disk folder later (ADR 0002) without changing this
  layout.
