import { json } from "@sveltejs/kit";
import type { Rating } from "$lib/server/db/bot-schema";

export const VALID_RATINGS: readonly Rating[] = ["SAFE", "QUESTIONABLE", "EXPLICIT"] as const;

export class ApiError extends Error {
    readonly status: number;
    readonly code: string;
    readonly extra?: Record<string, unknown>;

    constructor(status: number, code: string, message: string, extra?: Record<string, unknown>) {
        super(message);
        this.name = "ApiError";
        this.status = status;
        this.code = code;
        this.extra = extra;
    }
}

export function jsonOk<T>(data: T, status = 200): Response {
    return json(data, { status });
}

export function jsonError(
    status: number,
    code: string,
    message: string,
    extra?: Record<string, unknown>
): Response {
    return json(
        {
            error: {
                code,
                message,
                ...(extra ?? {})
            }
        },
        { status }
    );
}

export async function handleApi(fn: () => Promise<Response>): Promise<Response> {
    try {
        return await fn();
    } catch (error) {
        if (error instanceof ApiError) {
            return jsonError(error.status, error.code, error.message, error.extra);
        }

        console.error("[api] Unhandled error:", error);
        return jsonError(500, "internal_error", "Internal server error.");
    }
}

export const MAX_PG_BIGINT = 9_223_372_036_854_775_807n;

export function parseSnowflake(value: unknown, field = "id"): bigint {
    const str = typeof value === "bigint" ? value.toString() : String(value ?? "").trim();

    if (!/^\d{1,19}$/.test(str)) {
        throw new ApiError(400, "invalid_id", `Invalid snowflake for ${field}.`);
    }

    const parsed = BigInt(str);
    if (parsed <= 0n || parsed > MAX_PG_BIGINT) {
        throw new ApiError(400, "invalid_id", `Invalid snowflake for ${field}.`);
    }

    return parsed;
}

export function isSafeHttpUrl(raw: string | null | undefined): boolean {
    if (!raw) return false;
    try {
        const parsed = new URL(raw);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
        return false;
    }
}

export function isValidDiscordInviteUrl(raw: string): boolean {
    try {
        const parsed = new URL(raw.trim());
        if (parsed.protocol !== "https:") return false;
        if (parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) {
            return false;
        }
        const host = parsed.hostname.toLowerCase();
        if (host === "discord.gg") {
            return /^\/[A-Za-z0-9-]{2,64}\/?$/.test(parsed.pathname);
        }
        if (host === "discord.com" || host === "discordapp.com") {
            return /^\/invite\/[A-Za-z0-9-]{2,64}\/?$/.test(parsed.pathname);
        }
        return false;
    } catch {
        return false;
    }
}

export function parseOptionalSnowflake(value: unknown, field = "id"): bigint | null {
    if (value === undefined || value === null || value === "") return null;

    return parseSnowflake(value, field);
}

export function parsePositiveInt(value: unknown, field = "id"): number {
    const num = typeof value === "number" ? value : Number(String(value ?? "").trim());

    if (!Number.isSafeInteger(num) || num <= 0 || num > 2_147_483_647) {
        throw new ApiError(400, "invalid_id", `Invalid integer for ${field}.`);
    }

    return num;
}

export function parseRating(value: unknown): Rating {
    if (typeof value === "string" && (VALID_RATINGS as readonly string[]).includes(value)) {
        return value as Rating;
    }

    throw new ApiError(400, "invalid_rating", "Invalid Egg rating.");
}

export function parseRatingsList(value: unknown, field = "ratings"): Rating[] {
    if (!Array.isArray(value)) {
        throw new ApiError(400, "invalid_ratings", `${field} must be an array.`);
    }

    const out: Rating[] = [];
    for (const entry of value) {
        const rating = parseRating(entry);
        if (!out.includes(rating)) out.push(rating);
    }

    return out;
}

export async function parseJsonBody<T = Record<string, unknown>>(request: Request): Promise<T> {
    try {
        const body = (await request.json()) as unknown;
        if (!body || typeof body !== "object" || Array.isArray(body)) {
            throw new ApiError(400, "invalid_json", "Request body must be a JSON object.");
        }
        return body as T;
    } catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError(400, "invalid_json", "Invalid JSON body.");
    }
}
