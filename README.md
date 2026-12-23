# eggs.hexa.blue

Server Eggs's official website, server dashboard, media/CSAM processing pipeline, and internal `/api/v1/*` backend shared by the web app and the [Server Eggs bot](https://github.com/WeAreHexaBlue/ServerEggs).

In v3.0.0, this repository owns the PostgreSQL schema via Drizzle migrations (`drizzle/`) and serves all database, media, and moderation operations over `/api/v1/*` for both the web UI and the Discord bot.

## Requirements

- [Bun](https://bun.sh)
- PostgreSQL
- `ffmpeg` and `ffprobe` on `PATH` (for media conversion and perceptual hashing)
- A Discord application with the `identify` and `guilds` OAuth scopes, plus a bot token for the bot itself
- Optional: Arachnid Shield API credentials (`ARACHNID_USER`, `ARACHNID_PASSWORD`) for CSAM scanning (skipped when unset)

## Setup

```sh
bun install
cp .env.example .env
# Configure DATABASE_URL, ORIGIN, BETTER_AUTH_SECRET, DISCORD_*, BOT_API_SECRET, MEDIA_PATH, and BOT_LANG_DIR.
# BOT_API_SECRET must match the bot's .env; BOT_LANG_DIR must be the absolute path to the bot's `lang/` directory.
bun run db:migrate
bun run dev
```

### Production notes

Build and run with `@sveltejs/adapter-node`:

```sh
bun run build
node build
```

When deploying behind a reverse proxy, set:

- `BODY_SIZE_LIMIT=26214400` — adapter-node defaults to `512K`, which rejects Egg media uploads up to 20 MB.
- `ADDRESS_HEADER` (e.g. `x-forwarded-for`) and `XFF_DEPTH` (e.g. `1`) — so client IP detection for rate limiting uses the forwarded address properly.
- `ORIGIN`, `BETTER_AUTH_SECRET`, and `BOT_API_SECRET` — required in production for OAuth callbacks, session signing, and bot authentication.

## Scripts

| Script                 | Description                                                          |
| ---------------------- | -------------------------------------------------------------------- |
| `bun run dev`          | Sync locales and start the Vite development server                   |
| `bun run build`        | Sync locales and build the Node production bundle                    |
| `bun run preview`      | Preview the production build                                         |
| `bun run check`        | Sync locales, generate SvelteKit types, and run `svelte-check`       |
| `bun run lint`         | Check formatting with Prettier and lint with ESLint                  |
| `bun run format`       | Format the project with Prettier                                     |
| `bun test`             | Run Bun unit/service tests (`src/**/*.test.ts`)                      |
| `bun run test`         | Run the Playwright end-to-end tests (alias of `bun run test:e2e`)    |
| `bun run test:e2e`     | Install Playwright browsers and run end-to-end tests                 |
| `bun run locales:sync` | Regenerate `project.inlang/settings.json` from `messages/`           |
| `bun run db:migrate`   | Apply Drizzle SQL migrations in `drizzle/` (recommended for setup)   |
| `bun run db:generate`  | Generate a new Drizzle migration from schema changes                 |
| `bun run db:push`      | Push the Drizzle schema directly (local prototyping only)            |
| `bun run db:studio`    | Open Drizzle Studio                                                  |
| `bun run auth:schema`  | Regenerate `src/lib/server/db/auth-schema.ts` from Better Auth rules |

## Features & Dashboard

Across the public site, users can:

- browse and search Eggs with multi-tag queries (AND, `~` OR, `-` exclude)
- participate in Egg Battles and the Daily Global Showdown
- view Leaderboards, Public Servers, and Seasonal Events
- manage User Profiles, Daily Eggs, Notifications, and Supporter Boosts

Signing in with Discord lists the servers you can manage. For servers that already have the bot, the dashboard lets you configure:

- language and external-language settings
- the join-origin-server button
- public listing, server description, and the generated invite
- allowed content ratings per channel type
- per-channel default ratings
- Eggboard settings (channel, threshold, secret promotion, boosted custom emoji)
- Auto-Drop scheduling (boosted servers)
- the log channel
- battle duration
- filtered Eggs

The server language list is read from the bot's `lang` directory at runtime, so adding a `lang/<code>.json` file to the bot is enough to make it selectable in the dashboard (within a minute, without a restart). `BOT_LANG_DIR` must point at that directory; the dashboard returns an error when it is missing or unreadable.

## Translations

UI strings live in `messages/<locale>.json`, using BCP-47 tags (`en.json`, `it.json`, `pt-BR.json`, ...).

Adding a locale only requires adding that file. `bun run locales:sync` (also run automatically by `bun run dev`, `bun run build`, and `bun run check`) updates `project.inlang/settings.json`, and Paraglide then handles the routes, language switcher entry, `hreflang`, Open Graph locale, and sitemap for it. Untranslated strings fall back to English.

Do not edit the `locales` array in `project.inlang/settings.json` by hand, and do not let Prettier reformat `messages/`; Weblate owns those files once it is connected.

## API

`/api/v1/*` is an internal JSON/multipart API powering both the website and the Server Eggs Discord bot (not a stable public third-party API). See [`docs/API.md`](./docs/API.md) for authentication, error format, tag query syntax, and endpoint summaries.
