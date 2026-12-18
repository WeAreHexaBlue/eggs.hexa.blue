export const EGG_TEXT_MAX_LENGTH = 4000;
export const MEDIA_CREDIT_MAX_LENGTH = 300;

export interface EggBattleStats {
    wins: number;
    losses: number;
    ties: number;
}

export interface EggBattleStatRow {
    eggId: number | null;
    wins: number | string;
    losses: number | string;
    ties: number | string;
}

export function mergeEggBattleStatRows(
    ...groups: EggBattleStatRow[][]
): Map<number, EggBattleStats> {
    const stats = new Map<number, EggBattleStats>();

    for (const rows of groups) {
        for (const row of rows) {
            if (row.eggId === null) continue;
            const current = stats.get(row.eggId) ?? { wins: 0, losses: 0, ties: 0 };
            current.wins += Number(row.wins ?? 0);
            current.losses += Number(row.losses ?? 0);
            current.ties += Number(row.ties ?? 0);
            stats.set(row.eggId, current);
        }
    }

    return stats;
}

export function truncateEggText(text: string | null | undefined): string | null {
    if (text === undefined || text === null) return null;
    const trimmed = text.trim();
    if (!trimmed) return null;
    return trimmed.length > EGG_TEXT_MAX_LENGTH
        ? `${trimmed.slice(0, EGG_TEXT_MAX_LENGTH)}…`
        : trimmed;
}

export function normalizeMediaCredit(credit: string | null | undefined): string | null {
    if (credit === undefined || credit === null) return null;
    const trimmed = credit.trim();
    if (!trimmed) return null;
    return trimmed.length > MEDIA_CREDIT_MAX_LENGTH
        ? `${trimmed.slice(0, MEDIA_CREDIT_MAX_LENGTH - 1)}…`
        : trimmed;
}

export function resolveEditedAttachmentClear(opts: {
    requestedClear: boolean;
    hasFile: boolean;
    hasLink: boolean;
    existingAttachPath: string | null;
    existingAttachLink: string | null;
}): boolean {
    return Boolean(
        opts.requestedClear &&
        !opts.hasFile &&
        !opts.hasLink &&
        (opts.existingAttachPath || opts.existingAttachLink)
    );
}
