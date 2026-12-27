import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestEvent } from "@sveltejs/kit";
import { and, eq } from "drizzle-orm";

import { env } from "$env/dynamic/private";
import { db } from "$lib/server/db";
import { account } from "$lib/server/db/auth-schema";
import { ApiError, MAX_PG_BIGINT, parseSnowflake } from "./http";

export type Actor =
    | { kind: "bot" }
    | { kind: "user"; authUserId: string; discordUserId: bigint }
    | { kind: "anonymous" };

function sha256(value: string): Buffer {
    return createHash("sha256").update(value, "utf8").digest();
}

/** Verifies whether the request carries the shared `BOT_API_SECRET` bearer token. */
export function isBotRequest(request: Request): boolean {
    const secret = env.BOT_API_SECRET?.trim();
    if (!secret) return false;

    const header = request.headers.get("authorization");
    if (!header) return false;

    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (!match) return false;

    return timingSafeEqual(sha256(match[1].trim()), sha256(secret));
}

export async function resolveActor(event: RequestEvent): Promise<Actor> {
    if (event.locals.isBot ?? isBotRequest(event.request)) {
        return { kind: "bot" };
    }

    const sessionUser = event.locals.user;
    if (!sessionUser) {
        return { kind: "anonymous" };
    }

    if (event.locals.discordUserId !== undefined) {
        if (event.locals.discordUserId === null) {
            return { kind: "anonymous" };
        }
        return {
            kind: "user",
            authUserId: sessionUser.id,
            discordUserId: event.locals.discordUserId
        };
    }

    const [record] = await db
        .select({ accountId: account.accountId })
        .from(account)
        .where(and(eq(account.userId, sessionUser.id), eq(account.providerId, "discord")))
        .limit(1);

    if (!record || !/^\d{1,19}$/.test(record.accountId)) {
        event.locals.discordUserId = null;
        return { kind: "anonymous" };
    }

    const discordUserId = BigInt(record.accountId);
    if (discordUserId <= 0n || discordUserId > MAX_PG_BIGINT) {
        event.locals.discordUserId = null;
        return { kind: "anonymous" };
    }

    event.locals.discordUserId = discordUserId;
    return {
        kind: "user",
        authUserId: sessionUser.id,
        discordUserId
    };
}

export function requireBot(actor: Actor): asserts actor is { kind: "bot" } {
    if (actor.kind !== "bot") {
        throw new ApiError(403, "forbidden", "Bot authentication is required for this endpoint.");
    }
}

export function requireAuth(
    actor: Actor
): asserts actor is { kind: "bot" } | { kind: "user"; authUserId: string; discordUserId: bigint } {
    if (actor.kind === "anonymous") {
        throw new ApiError(401, "unauthorized", "Authentication required.");
    }
}

export function requireWebUser(
    actor: Actor
): asserts actor is { kind: "user"; authUserId: string; discordUserId: bigint } {
    requireAuth(actor);
    if (actor.kind !== "user") {
        throw new ApiError(403, "forbidden", "Web user session required for this endpoint.");
    }
}

/**
 * Resolves the acting Discord user ID. For web sessions this is always the
 * signed-in user; for bot requests it reads the provided user ID.
 */
export function resolveActingUserId(
    actor: Actor,
    suppliedUserId?: unknown,
    field = "user_id"
): bigint {
    requireAuth(actor);

    if (actor.kind === "user") {
        return actor.discordUserId;
    }

    return parseSnowflake(suppliedUserId, field);
}
