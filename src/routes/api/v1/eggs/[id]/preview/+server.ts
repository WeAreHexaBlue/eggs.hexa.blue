import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parsePositiveInt } from "$lib/server/api/http";
import { hasGuildManagePermission, isGlobalMod } from "$lib/server/discord";
import { getEggRowById, refreshEggEmbedPreviewById } from "$lib/server/services/eggs";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const eggId = parsePositiveInt(event.params.id, "egg_id");
        const existing = await getEggRowById(eggId);
        if (!existing) {
            throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                egg_id: eggId
            });
        }

        if ((existing.secret || existing.pendingScan) && actor.kind !== "bot") {
            const isCreator = existing.creatorId === actor.discordUserId;
            const isOriginMod =
                existing.originId !== null &&
                (await hasGuildManagePermission(actor.discordUserId, existing.originId));
            const isMod = await isGlobalMod(actor.discordUserId);

            if (!isCreator && !isOriginMod && !isMod) {
                throw new ApiError(
                    403,
                    existing.pendingScan ? "pending_scan" : "secret",
                    `Egg #${eggId} is not publicly viewable.`,
                    { egg_id: eggId }
                );
            }
        }

        const egg = await refreshEggEmbedPreviewById(eggId);
        return jsonOk({ egg });
    });
}
