import { sql, type SQL } from "drizzle-orm";

export const MAX_PG_INT4 = 2_147_483_647;

/**
 * Strict SQL regex matching `isValidDiscordInviteUrl()` in `$lib/server/api/http.ts`.
 * Ensures SQL totals/ranks never drift from strict JS invite validation.
 */
export const STRICT_DISCORD_INVITE_REGEX =
    "^https://(discord\\.gg/|discord\\.com/invite/|discordapp\\.com/invite/)[A-Za-z0-9-]{2,64}/?$";

export function validGuildInviteSql(column: SQL | ReturnType<typeof sql.raw>): SQL {
    return sql`(${column} IS NOT NULL AND ${column} ~ ${STRICT_DISCORD_INVITE_REGEX})`;
}

export function extractRows<T>(result: unknown): T[] {
    if (Array.isArray(result)) return result as T[];
    if (
        result &&
        typeof result === "object" &&
        "rows" in result &&
        Array.isArray((result as { rows: unknown }).rows)
    ) {
        return (result as { rows: T[] }).rows;
    }
    return [];
}

export function isPgUniqueViolation(error: unknown): boolean {
    if (!error || typeof error !== "object") return false;
    const direct = (error as { code?: unknown }).code;
    if (direct === "23505") return true;
    const cause = (error as { cause?: unknown }).cause;
    if (cause && typeof cause === "object" && (cause as { code?: unknown }).code === "23505") {
        return true;
    }
    return false;
}

export function parsePgInt4Id(raw: string): number | null {
    const match = /^#?(\d+)$/.exec(raw.trim());
    if (!match) return null;
    const parsed = Number(match[1]);
    if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > MAX_PG_INT4) {
        return null;
    }
    return parsed;
}

export function assignCompetitionRanks<T>(
    entries: T[],
    scoreOf: (entry: T) => number
): Array<T & { rank: number }> {
    let prevScore: number | null = null;
    let currentRank = 0;
    return entries.map((entry, idx) => {
        const score = scoreOf(entry);
        if (prevScore === null || score !== prevScore) {
            currentRank = idx + 1;
            prevScore = score;
        }
        return { ...entry, rank: currentRank };
    });
}
