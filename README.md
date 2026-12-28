# Alfredo AI V2 — foundation

A clean, modular rewrite of the public Alfredo Telegram bot. This folder is intentionally independent from the legacy Cloudflare Worker in the parent repository. The legacy Stage 35 files remain as a feature reference, not as the V2 runtime.

## What is implemented in this foundation

- Node.js + Fastify + grammY application with Telegram webhook validation and update deduplication.
- PostgreSQL schema for users, groups, roles, settings, scoped memory/history, quotas, provider credentials, usage, jobs, broadcasts and ads.
- Separate platform owner (environment-only numeric Telegram ID), normal users, group owners and Telegram group administrators.
- `/start` onboarding with an add-to-group URL and personal setup menu.
- `/bind` group connection, independent group personality settings and group AI toggle.
- Alfredo tone profiles based on the Bi-Marefati voice (default: unfiltered), without Nazgol's character presets.
- Direct group invocation by reply-to-bot, mention or Alfredo name aliases; optional conservative spontaneous participation (7% sampling, maximum 10 attempts/day/group, 180-second cooldown, and a model-level no-reply decision).
- Memory/history scoped per private user or per group; private user memory is never loaded into group prompts.
- AES-256-GCM encrypted per-user and per-group API key storage (maximum 5 keys per provider per user/group; maximum 100 system Gemini keys); token usage is measured from provider metadata or conservatively estimated when unavailable.
- Gemini project pool with cooldown at project scope after 429, and an opt-in shared pool of user keys (off by default). OpenRouter is disabled.
- Atomic daily and per-minute request quota reservation for user, group, member-in-group and global scopes; bounded pending queue per user/group.
- Queue-backed AI generation and paced broadcast jobs.
- Owner commands for Gemini pool, quota policy, forced channel gate, broadcasts and ads.
- Clearly labelled sponsored messages, with per-user opt-out, per-group controls, impression and click counters, and owner campaign tools.

## Important architecture decisions

### Cloudflare KV and D1 are not used in V2

KV and D1 are Cloudflare bindings and do not belong on a normal VPS runtime. Their responsibilities move to PostgreSQL tables and indexed queries. This avoids KV write-per-message patterns and D1 schema drift. Memory reads are bounded: up to 6 recent interaction pairs (12 user/assistant message rows) and 12 memory entries per scope. The bounded turn log is compacted into a low-cost extractive rolling summary after it grows beyond the configured threshold. The cache layer can be introduced after measuring actual DB load; correctness and tenant isolation come first.

### Gemini project quotas

Gemini Developer API quota is project-scoped, not API-key-scoped. Add keys from separate Google Cloud / AI Studio projects to create independent pool entries. A project ID is required for every Gemini key. Multiple keys belonging to one project are marked by the same `project_ref`; when that project returns HTTP 429, every Alfredo credential recorded for that project is put into a shared cooldown, regardless of whether it is a platform, user or group key. A second key from the same project is not counted as new capacity.

### Privacy boundaries

- Private conversations use `scope_type=private` and the Telegram user ID as `scope_id`.
- Group conversations use `scope_type=group` and the group ID as `scope_id`. A group is not AI-enabled until an administrator explicitly binds it with `/bind`.
- Personal memory is never injected into a group response.
- In a group, only a group-scoped key is eligible; one member's personal key is never charged for another member's request.
- API key plaintext is never stored, displayed back, or logged. Configure a strong `CREDENTIALS_ENCRYPTION_KEY` and keep backups of it separately from the database. The shared Gemini pool is managed through the owner panel so each credential can be tied to a project and cooled down correctly. `OPENROUTER_API_KEY` is no longer read.

## Persian guides

- [راهنمای راه‌اندازی Altare App Hosting](docs/ALTARE_APP_HOSTING_FA.md)
- [راهنمای نصب روی VPS مستقل با Docker](docs/INSTALL_FA.md)
- [شرح معماری و حافظه](docs/ARCHITECTURE_FA.md)
- [وضعیت پیاده‌سازی، تست‌ها و محدودیت‌های Alpha](docs/STATUS_FA.md)

## Setup

For Altare App Hosting (recommended for the free Altare team), follow [docs/ALTARE_APP_HOSTING_FA.md](docs/ALTARE_APP_HOSTING_FA.md). It uses Altare-managed PostgreSQL and the generated HTTPS app URL; it does not use the Docker Compose/Caddy stack below.

For a separate Linux VPS, use the Docker Compose path below.

1. Install Node.js 22+ and Docker Compose on the VPS.
2. Copy `.env.example` to `.env` and set all required values. Generate a 32-byte encryption key, e.g. `openssl rand -base64 32`.
3. Generate a URL-safe database password with `openssl rand -hex 24`; set it as `POSTGRES_PASSWORD` and use the same value in `DATABASE_URL`.
4. Start PostgreSQL and the bot:

   ```bash
   docker compose up -d --build
   ```

5. Set `PUBLIC_DOMAIN` and matching `PUBLIC_BASE_URL` in `.env`, point DNS A/AAAA records to the VPS, then start the stack. The included Caddy container obtains TLS automatically and proxies to the bot; the app registers the Telegram webhook when `PUBLIC_BASE_URL` is set.
6. Add the bot as an administrator in the required channel if you enable the forced membership gate; the owner command verifies that permission before activating the gate. The gate applies to private use; group access is governed by group binding and group settings. Configure group API keys only in the bot's private chat, never by posting a key into the group.

For local development without Docker, set `BOT_MODE=polling` in `.env`, run `npm install`, apply migrations with `npm run migrate`, then `npm start`. Production webhook mode requires a public HTTPS `PUBLIC_BASE_URL`.

## Owner-only commands

The owner is exclusively `BOT_OWNER_ID` from the process environment. No in-chat command can change that identity.

- `/owner` — owner dashboard
- `/user TELEGRAM_ID`, `/block TELEGRAM_ID`, `/unblock TELEGRAM_ID` — owner user controls
- `/geminikey add PROJECT_ID API_KEY [MODEL]`
- `/geminikey list`
- `/geminikey remove ID`
- `/quota global platform REQUESTS TOKENS RPM`
- `/quota user TELEGRAM_ID REQUESTS TOKENS RPM`
- `/quota group CHAT_ID REQUESTS TOKENS RPM`
- `/quota member_group CHAT_ID:TELEGRAM_ID REQUESTS TOKENS RPM`
- `/setchannel @channel https://t.me/channel on|off`
- `/broadcast Message text`
- `/broadcastgroups Message text`
- `/broadcastcancel BROADCAST_ID`
- `/ad set Ad text | https://example.com | 10`
- `/ad on`, `/ad off` and `/ad stats` (impressions and tracked clicks)
- `/privatemode status|on|off`, `/privateadd ID`, `/privateremove ID`, `/privateuser ID on|off`, `/privateusers` — Private Mode access control (off by default; owner private chat only, silent elsewhere). See [the architecture notes](docs/ARCHITECTURE_FA.md).
- `/quota private_user TELEGRAM_ID REQUESTS TOKENS RPM` and `/quota private_global platform REQUESTS TOKENS RPM` — the private profile's own personal and platform-wide quotas

A daily request, daily token or per-minute limit of `0` is treated as unlimited for that dimension; the other scopes and the global protective limit still apply. Defaults include 8 RPM per user, 24 RPM per group, 5 RPM per member-in-group and 120 RPM globally; change them through `/quota` or environment settings. For spontaneous group participation, disable Telegram BotFather privacy mode (`/setprivacy` → Disable) and grant the bot access to group messages; otherwise Telegram will only deliver updates allowed by its privacy settings. The pending AI queue is separately bounded by `AI_MAX_PENDING_PER_SCOPE` per user and per group; job locks are extended while long provider chains are running.

## User commands

- `/start` — onboarding
- `/settings` — personal tone and key setup
- `/geminikey KEY` (or just paste the key) — personal Gemini key; the owner's key joins the system pool
- `/shareapi on|off` — opt a personal key in or out of the shared pool
- `/mykeys` and `/delapikey ID` — list/remove personal keys
- `/setgroupapikey CHAT_ID GEMINI_KEY GOOGLE_PROJECT_ID`, `/groupkeys CHAT_ID` and `/delgroupkey CHAT_ID KEY_ID` — group admin's dedicated Gemini key (configured in private chat)
- `/usage` — quota use
- `/remember text`, `/memory`, `/forget [MEMORY_ID]` — memory controls
- `/deleteaccount` — request full deletion of personal data

## Deployment limitation

Run one bot replica on the VPS in this alpha. Queue claiming and quota reservations are database-safe, but broadcast pacing is currently process-coordinated; multi-replica broadcast rate coordination is a release gate.

## Current alpha limitations / next implementation tasks

This is the first runnable foundation, not a fully audited public launch. Before exposing the public bot:

1. Add complete owner user search/block/unblock UI and group-manager UI.
2. Add model catalogue refresh and provider health probes.
3. Add optional AI-driven conversation summarization. The current system performs a bounded extractive rolling summary after 30 conversation rows; it does not spend a second model call on summarization. Group-history turns retain the speaker first name so Alfredo can distinguish who said what.
4. Add per-minute token enforcement and provider-specific RPM/TPM circuit breakers; add multi-replica broadcast rate coordination before horizontal scaling.
5. Add persisted per-user ad-frequency controls, broadcast reporting and a richer in-bot campaign editor.
6. Add automated tests against a real PostgreSQL service and Telegram sandbox bot. The initial local unit suite does not yet validate SQL against a live PostgreSQL server.
7. Complete rate-limit and data deletion policy, privacy notice and a load test before public announcement.

## Tests

`TEST_DATABASE_URL=postgres://…/alfredo_test npm test` also runs the PostgreSQL integration tests; it **drops the public schema** of that database, so use a disposable one. Without it they are skipped.

`npm test` uses Node's built-in test runner and covers key encryption, invocation detection, tone profiles, tenant scoping, and direct-versus-spontaneous classification without needing external API calls. PostgreSQL integration tests are a release gate, not implied by unit tests.
