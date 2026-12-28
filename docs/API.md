# Internal API Reference (`/api/v1/*`)

`/api/v1/*` is an **internal** JSON and multipart API powering the Server Eggs website and Discord bot. It is not a stable public third-party API, and request/response shapes may evolve with the bot and site.

## Authentication & Security

- **`Bot`**: Send `Authorization: Bearer <BOT_API_SECRET>` (verified with constant-time SHA-256 comparison). Required for bot-only endpoints and bot-only query params (such as `guild_id` on `GET /api/v1/eggs` and `GET /api/v1/eggs/search`).
- **`User`**: Better Auth Discord OAuth session cookie.
- **`Mod`**: A signed-in `User` holding `MOD_ROLE_ID` in `DEVELOPER_GUILD_ID` (global Egg moderator).
- **CSRF**: Non-bot `POST`, `PUT`, `PATCH`, and `DELETE` requests to `/api/v1/*` must carry a same-origin `Origin` header (or `Sec-Fetch-Site: same-origin` when `Origin` is absent), otherwise they fail with `403 csrf_forbidden`.
- **Privacy & rate limits**: Private user profiles and secret/pending Eggs are redacted or hidden (`404`) from unauthorized callers. Crawler user agents cannot view `EXPLICIT` Eggs. Non-bot search and edit routes enforce per-user/IP cooldowns (`429 cooldown` with `retry_after_ms`).

## Response & Error Format

Successful responses return JSON (`200` or `201`). Errors use a uniform envelope:

```json
{
    "error": {
        "code": "invalid_id",
        "message": "Invalid integer for egg_id."
    }
}
```

Extra fields may be included alongside `code` and `message` (for example `retry_after_ms` on `429 cooldown` or `egg_id` on `404 not_found`).

Common error codes:

- `400`: `invalid_id`, `invalid_json`, `invalid_payload`, `invalid_rating`, `invalid_ratings`, `invalid_mode`, `invalid_category`, `too_big`, `convert_failed`
- `401`: `unauthorized`
- `403`: `forbidden`, `csrf_forbidden`, `cannot`, `banned`, `explicit_not_allowed`
- `404`: `not_found`
- `429`: `cooldown`
- `500`: `internal_error`

## Tag Query Syntax

The `tag` query parameter on `GET /api/v1/eggs` and `GET /api/v1/eggs/search` accepts space- or comma-separated tokens (normalized to lowercase `[a-z0-9-]`, max 24 chars; each Egg can store up to 3 tags):

- `tag` — must include (AND)
- `~tag` — match at least one token in the OR group
- `-tag` — exclude (NOT)

Example: `tag=art ~winter ~summer -meme` requires `art`, requires `winter` or `summer`, and excludes `meme`.

## Endpoint Reference

### Health, Media & Scans

| Endpoint                   | Methods | Auth              | Summary                                                                                 |
| -------------------------- | ------- | ----------------- | --------------------------------------------------------------------------------------- |
| `/api/v1/health`           | `GET`   | Public            | Liveness check (`{"ok":true}`).                                                         |
| `/api/v1/media/[filename]` | `GET`   | Public / redacted | Serve processed local Egg media with secret, pending-scan, and crawler-explicit checks. |
| `/api/v1/scans/resume`     | `POST`  | Bot               | Resume pending Arachnid Shield CSAM scans on bot startup.                               |

### Eggs

| Endpoint                     | Methods                  | Auth                                                                             | Summary                                                                                                                                                                                                                                                                                      |
| ---------------------------- | ------------------------ | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/v1/eggs`               | `GET`, `POST`            | Public / User / Bot (`GET`); Bot (`POST`)                                        | List/filter Eggs (`mode=all\|collected\|created\|favorites`, `q`, `tag`, `rating`, `lang`, `secret`, `eggboard`, `sort`, `limit`, `offset`; `guild_id` bot-only; `favorites` self/bot-only). `POST` creates an Egg (JSON or `multipart/form-data` with `payload` JSON + `file` up to 20 MB). |
| `/api/v1/eggs/search`        | `GET`                    | Public / Bot                                                                     | Fuzzy text and multi-tag search (`q`, `tag`, `is_nsfw`, `limit`; `guild_id` bot-only).                                                                                                                                                                                                       |
| `/api/v1/eggs/random`        | `GET`, `POST`            | Public / User or Bot                                                             | Roll a random Egg; `POST` records collection for the acting user.                                                                                                                                                                                                                            |
| `/api/v1/eggs/latest`        | `GET`                    | Public                                                                           | Fetch the most recent visible Egg.                                                                                                                                                                                                                                                           |
| `/api/v1/eggs/count`         | `GET`                    | Public                                                                           | Return total Egg count.                                                                                                                                                                                                                                                                      |
| `/api/v1/eggs/[id]`          | `GET`, `PATCH`, `DELETE` | Public / Bot (`context=send\|battle`) for `GET`; User or Bot (`PATCH`, `DELETE`) | Fetch a single Egg (enforces secret/pending visibility), edit (JSON or multipart), or delete (creator, origin-guild manager, global mod, or bot).                                                                                                                                            |
| `/api/v1/eggs/[id]/collect`  | `POST`                   | Bot                                                                              | Record Egg collection for a user.                                                                                                                                                                                                                                                            |
| `/api/v1/eggs/[id]/vote`     | `POST`                   | User or Bot                                                                      | Upvote, downvote, or clear a vote on an Egg.                                                                                                                                                                                                                                                 |
| `/api/v1/eggs/[id]/favorite` | `POST`, `DELETE`         | User or Bot                                                                      | Add or remove an Egg from private Favorites.                                                                                                                                                                                                                                                 |
| `/api/v1/eggs/[id]/showcase` | `POST`, `DELETE`         | User or Bot                                                                      | Pin or unpin a Showcase Egg.                                                                                                                                                                                                                                                                 |
| `/api/v1/eggs/[id]/preview`  | `POST`                   | User or Bot                                                                      | Trigger or refresh embed preview metadata for a linked Egg.                                                                                                                                                                                                                                  |

### Battles & Challenges

| Endpoint                                   | Methods         | Auth                                   | Summary                                                      |
| ------------------------------------------ | --------------- | -------------------------------------- | ------------------------------------------------------------ |
| `/api/v1/battles`                          | `GET`, `POST`   | Public (`GET`); User or Bot (`POST`)   | List battles or start a new Egg battle.                      |
| `/api/v1/battles/showdown`                 | `GET`           | Public                                 | Get today's Daily Global Showdown battle.                    |
| `/api/v1/battles/[id]`                     | `GET`, `PATCH`  | Public (`GET`); Bot (`PATCH`)          | Get battle details or attach Discord message metadata.       |
| `/api/v1/battles/[id]/vote`                | `POST`          | User or Bot                            | Cast a vote in an active battle.                             |
| `/api/v1/battles/[id]/steal`               | `POST`          | User or Bot                            | Winner claims/steals the opponent's Egg after a battle ends. |
| `/api/v1/battles/finalize-due`             | `POST`          | Bot                                    | Finalize expired battles.                                    |
| `/api/v1/battles/challenges`               | `GET`, `POST`   | User or Bot                            | List or create battle challenges.                            |
| `/api/v1/battles/challenges/[code]`        | `GET`, `DELETE` | Public (`GET`); User or Bot (`DELETE`) | Inspect or cancel a challenge by code.                       |
| `/api/v1/battles/challenges/[code]/accept` | `POST`          | User or Bot                            | Accept a challenge and create the battle.                    |

### Users, Daily Egg, Boosts & Notifications

| Endpoint                               | Methods                 | Auth                   | Summary                                                  |
| -------------------------------------- | ----------------------- | ---------------------- | -------------------------------------------------------- |
| `/api/v1/users/ids`                    | `GET`                   | Bot                    | List known Discord user IDs.                             |
| `/api/v1/users/[id]`                   | `GET`, `PATCH`          | User or Bot            | Read or update user preferences (self, mod, or bot).     |
| `/api/v1/users/[id]/stats`             | `GET`                   | Public / redacted      | User collection, creation, battle, and streak stats.     |
| `/api/v1/users/[id]/showcase`          | `GET`                   | Public / redacted      | User's pinned Showcase Eggs.                             |
| `/api/v1/users/[id]/fight-pool`        | `GET`, `POST`           | User or Bot            | View or validate Eggs eligible for battle.               |
| `/api/v1/users/[id]/boost`             | `GET`, `POST`, `DELETE` | User or Bot (self/bot) | View, set, or remove a Supporter server boost.           |
| `/api/v1/users/[id]/ban`               | `POST`                  | Mod or Bot             | Ban or unban a user from Egg creation/management.        |
| `/api/v1/daily`                        | `GET`                   | User or Bot            | Get Daily Egg status for the acting user.                |
| `/api/v1/daily/claim`                  | `POST`                  | User or Bot            | Claim today's Daily Egg.                                 |
| `/api/v1/daily/reroll`                 | `POST`                  | User or Bot            | Use a Supporter reroll on today's Daily Egg.             |
| `/api/v1/users/daily/due`              | `POST`                  | Bot                    | Find users due for Supporter Daily Egg DMs.              |
| `/api/v1/users/[id]/daily/dm-revert`   | `POST`                  | Bot                    | Revert a Supporter Daily DM claim if DM delivery failed. |
| `/api/v1/notifications`                | `GET`                   | User                   | Fetch web inbox notifications (`limit`).                 |
| `/api/v1/notifications/read`           | `POST`                  | User                   | Mark notifications as read.                              |
| `/api/v1/notifications/dm-pending`     | `GET`                   | Bot                    | Poll pending milestone DM notifications.                 |
| `/api/v1/notifications/[id]/dm-result` | `POST`                  | Bot                    | Report milestone DM delivery result.                     |

### Guilds, Eggboard & Auto-Drops

| Endpoint                                   | Methods                  | Auth                                         | Summary                                        |
| ------------------------------------------ | ------------------------ | -------------------------------------------- | ---------------------------------------------- |
| `/api/v1/guilds`                           | `GET`                    | Bot                                          | Search or list guilds.                         |
| `/api/v1/guilds/[id]`                      | `GET`, `PATCH`, `DELETE` | User or Bot (`GET`, `PATCH`); Bot (`DELETE`) | Read, update, or remove guild configuration.   |
| `/api/v1/guilds/[id]/boosts`               | `GET`                    | User or Bot                                  | Active Supporter boosts and tier for a guild.  |
| `/api/v1/guilds/boosts/active`             | `GET`                    | Bot                                          | Active boost tiers across all boosted guilds.  |
| `/api/v1/guilds/[id]/filtered`             | `GET`                    | User or Bot                                  | List filtered Eggs for a guild.                |
| `/api/v1/guilds/[id]/filter/[eggId]`       | `POST`                   | User or Bot                                  | Toggle a filtered Egg for a guild.             |
| `/api/v1/guilds/[id]/eggboard`             | `POST`                   | Bot                                          | Create an Eggboard Egg from a Discord message. |
| `/api/v1/guilds/[id]/eggboard/[messageId]` | `GET`, `PATCH`           | Bot                                          | Fetch or update an Eggboard post entry.        |
| `/api/v1/guilds/auto-drops/due`            | `POST`                   | Bot                                          | Poll guilds due for an Auto-Drop Egg.          |
| `/api/v1/guilds/[id]/auto-drop/mark`       | `POST`                   | Bot                                          | Mark a guild's Auto-Drop as sent.              |

### Leaderboards, Egg Hunts, Reports & Bot Config

| Endpoint                          | Methods           | Auth                         | Summary                                                                                                                               |
| --------------------------------- | ----------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/v1/leaderboards/[category]` | `GET`             | Public / redacted            | Leaderboards for `collections`, `creations`, `battles`, `battlers`, `votes`, `server_creations`, `server_collections`, and `servers`. |
| `/api/v1/events`                  | `GET`, `POST`     | Public (`GET`); Bot (`POST`) | List or create Egg Hunts.                                                                                                             |
| `/api/v1/events/[id]`             | `PATCH`, `DELETE` | Bot                          | Update or delete an Egg Hunt.                                                                                                         |
| `/api/v1/events/[id]/leaderboard` | `GET`             | Public / redacted            | Fetch an Egg Hunt leaderboard.                                                                                                        |
| `/api/v1/reports`                 | `POST`            | User or Bot                  | Submit an Egg report.                                                                                                                 |
| `/api/v1/reports/[id]`            | `GET`             | Mod or Bot                   | Fetch a report by ID.                                                                                                                 |
| `/api/v1/reports/oldest`          | `GET`             | Mod or Bot                   | Fetch the oldest open report.                                                                                                         |
| `/api/v1/reports/resolve`         | `POST`            | Mod or Bot                   | Resolve an open Egg report.                                                                                                           |
| `/api/v1/achievements`            | `GET`, `POST`     | Bot                          | List or create achievement definitions.                                                                                               |
| `/api/v1/achievements/[id]`       | `PATCH`, `DELETE` | Bot                          | Update or delete an achievement definition.                                                                                           |
| `/api/v1/embed-hosts`             | `GET`, `POST`     | Bot                          | List or add allowlisted embeddable media hosts.                                                                                       |
| `/api/v1/embed-hosts/[host]`      | `DELETE`          | Bot                          | Remove an allowlisted embeddable media host.                                                                                          |
| `/api/v1/presences`               | `GET`, `POST`     | Bot                          | List or create rotating bot presences.                                                                                                |
| `/api/v1/presences/[id]`          | `DELETE`          | Bot                          | Delete a rotating bot presence.                                                                                                       |
