import { json } from "@sveltejs/kit";
import { isSafeHttpUrl } from "$lib/media-types";
import type { Rating } from "$lib/server/db/bot-schema";

export { isSafeHttpUrl };
export const VALID_RATINGS: readonly Rating[] = ["SAFE", "QUESTIONABLE", "EXPLICIT"] as const;
export const DEFAULT_MAX_JSON_BYTES = 256 * 1024;
export const MULTIPART_UPLOAD_LIMIT = 20 * 1024 * 1024;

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
        {
            status,
            headers: {
                "Cache-Control": "no-store"
            }
        }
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
    if (typeof value === "number" && !Number.isSafeInteger(value)) {
        throw new ApiError(400, "invalid_id", `Unsafe integer snowflake for ${field}.`);
    }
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

export function parseNonNegativeInt(value: unknown, field = "count"): number {
    const num = typeof value === "number" ? value : Number(String(value ?? "").trim());

    if (!Number.isSafeInteger(num) || num < 0 || num > 2_147_483_647) {
        throw new ApiError(400, "invalid_int", `Invalid integer for ${field}.`);
    }

    return num;
}

export function parsePagination(
    searchParams: URLSearchParams,
    opts: { defaultLimit?: number; maxLimit?: number } = {}
): { limit: number; offset: number } {
    const defaultLimit = opts.defaultLimit ?? 50;
    const maxLimit = opts.maxLimit ?? 200;
    const rawLimit = Number(searchParams.get("limit") ?? defaultLimit);
    const rawOffset = Number(searchParams.get("offset") ?? 0);
    const limit = Number.isFinite(rawLimit)
        ? Math.min(Math.max(Math.trunc(rawLimit), 1), maxLimit)
        : defaultLimit;
    const offset = Number.isFinite(rawOffset) ? Math.max(Math.trunc(rawOffset), 0) : 0;
    return { limit, offset };
}

export function parseLocalizationPatch(
    value: unknown
): Record<string, { name?: string | null; description?: string | null } | null> | undefined {
    if (value === undefined) return undefined;
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new ApiError(400, "invalid_localizations", "localizations must be an object.");
    }
    return value as Record<string, { name?: string | null; description?: string | null } | null>;
}

export function getClientIp(
    event: { getClientAddress: () => string },
    fallback = "unknown"
): string {
    try {
        return event.getClientAddress() || fallback;
    } catch {
        return fallback;
    }
}

export async function parseJsonBody<T = Record<string, unknown>>(
    request: Request,
    maxBytes = DEFAULT_MAX_JSON_BYTES
): Promise<T> {
    const contentLength = Number(request.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        throw new ApiError(413, "payload_too_large", "JSON request body is too large.");
    }

    let raw: string;
    try {
        raw = await request.text();
    } catch {
        throw new ApiError(400, "invalid_json", "Could not read request body.");
    }

    if (Buffer.byteLength(raw, "utf8") > maxBytes) {
        throw new ApiError(413, "payload_too_large", "JSON request body is too large.");
    }

    try {
        const body = JSON.parse(raw) as unknown;
        if (!body || typeof body !== "object" || Array.isArray(body)) {
            throw new ApiError(400, "invalid_json", "Request body must be a JSON object.");
        }
        return body as T;
    } catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError(400, "invalid_json", "Invalid JSON body.");
    }
}

export async function parseOptionalJsonBody<T = Record<string, unknown>>(
    request: Request,
    maxBytes = DEFAULT_MAX_JSON_BYTES
): Promise<T> {
    const contentLength = Number(request.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        throw new ApiError(413, "payload_too_large", "JSON request body is too large.");
    }

    let raw: string;
    try {
        raw = await request.text();
    } catch {
        throw new ApiError(400, "invalid_json", "Could not read request body.");
    }

    if (!raw.trim()) {
        return {} as T;
    }
    if (Buffer.byteLength(raw, "utf8") > maxBytes) {
        throw new ApiError(413, "payload_too_large", "JSON request body is too large.");
    }

    try {
        const body = JSON.parse(raw) as unknown;
        if (!body || typeof body !== "object" || Array.isArray(body)) {
            throw new ApiError(400, "invalid_json", "Request body must be a JSON object.");
        }
        return body as T;
    } catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError(400, "invalid_json", "Invalid JSON body.");
    }
}

export async function parseMultipartOrJsonBody(
    request: Request,
    opts: { maxUploadBytes?: number; maxJsonBytes?: number } = {}
): Promise<{
    fields: Record<string, unknown>;
    file: { bytes: Buffer; filename: string; mimeType: string | null } | null;
}> {
    const maxUploadBytes = opts.maxUploadBytes ?? MULTIPART_UPLOAD_LIMIT;
    const contentType = request.headers.get("content-type") ?? "";

    if (contentType.includes("multipart/form-data")) {
        const form = await request.formData();
        const rawPayload = form.get("payload");
        let fields: Record<string, unknown> = {};

        if (typeof rawPayload === "string" && rawPayload.trim()) {
            try {
                const parsed = JSON.parse(rawPayload) as unknown;
                if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                    throw new Error("payload must be a JSON object");
                }
                fields = parsed as Record<string, unknown>;
            } catch {
                throw new ApiError(400, "invalid_json", "Invalid JSON payload field.");
            }
        }

        const uploaded = form.get("file");
        let file: { bytes: Buffer; filename: string; mimeType: string | null } | null = null;
        if (uploaded instanceof File && uploaded.size > 0) {
            if (uploaded.size > maxUploadBytes) {
                throw new ApiError(
                    413,
                    "too_big",
                    `Your attachment is too large! The limit is ${Math.floor(maxUploadBytes / (1024 * 1024))} MB.`
                );
            }
            const bytes = Buffer.from(await uploaded.arrayBuffer());
            if (bytes.byteLength > maxUploadBytes) {
                throw new ApiError(
                    413,
                    "too_big",
                    `Your attachment is too large! The limit is ${Math.floor(maxUploadBytes / (1024 * 1024))} MB.`
                );
            }
            file = {
                bytes,
                filename: uploaded.name || "upload.bin",
                mimeType: uploaded.type || null
            };
        }

        return { fields, file };
    }

    const fields = await parseJsonBody<Record<string, unknown>>(request, opts.maxJsonBytes);
    return { fields, file: null };
}
