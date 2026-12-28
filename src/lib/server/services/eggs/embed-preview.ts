import { and, eq } from "drizzle-orm";

import { db } from "$lib/server/db";
import { egg, type EggEmbedPreview } from "$lib/server/db/bot-schema";
import { fetchEmbedPreview, isEmbedPreviewFresh } from "$lib/server/embed-preview";
import { getContentType } from "$lib/server/media";
import { getEggRowById, hydrateEggs, type EggRow, type SerializedEgg } from "./hydration";

const inFlightEmbedPreviews = new Map<string, Promise<EggEmbedPreview | null>>();

export async function ensureEggEmbedPreview(
    row: EggRow,
    opts: { force?: boolean } = {}
): Promise<EggRow> {
    if (row.attachPath || !row.attachLink || getContentType(row.attachLink) !== null) {
        return row;
    }

    if (!opts.force && isEmbedPreviewFresh(row.embedPreview, row.attachLink)) {
        return row;
    }

    const targetUrl = row.attachLink;
    const key = `${row.id}:${targetUrl}`;
    let task = inFlightEmbedPreviews.get(key);
    if (!task) {
        task = (async () => {
            try {
                const preview = await fetchEmbedPreview(targetUrl);
                // Guard update with attachLink so concurrent edits/clears are never overwritten.
                await db
                    .update(egg)
                    .set({ embedPreview: preview })
                    .where(and(eq(egg.id, row.id), eq(egg.attachLink, targetUrl)));
                return preview;
            } catch {
                return null;
            } finally {
                inFlightEmbedPreviews.delete(key);
            }
        })();
        inFlightEmbedPreviews.set(key, task);
    }

    const preview = await task;
    return preview ? { ...row, embedPreview: preview } : row;
}

export async function refreshEggEmbedPreviewById(
    id: number,
    opts: { viewerUserId?: bigint | null } = {}
): Promise<SerializedEgg | null> {
    const row = await getEggRowById(id);
    if (!row) return null;
    const enriched = await ensureEggEmbedPreview(row, {
        force: Boolean(!row.embedPreview || row.embedPreview.failed)
    });
    const [hydrated] = await hydrateEggs([enriched], opts.viewerUserId);
    return hydrated ?? null;
}
