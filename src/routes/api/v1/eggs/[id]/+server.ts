import { requireAuth, requireBot, resolveActor, resolveActingUserId } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseJsonBody,
    parseOptionalSnowflake,
    parsePositiveInt,
    parseRating
} from "$lib/server/api/http";
import { hasGuildManagePermission, isGlobalMod } from "$lib/server/discord";
import { UPLOAD_LIMIT } from "$lib/server/media";
import { checkFighterEgg } from "$lib/server/services/battles";
import {
    deleteEggById,
    editEgg,
    ensureEggEmbedPreview,
    getEggForSend,
    getEggRowById,
    hasUserCollectedEgg,
    hydrateEggs,
    redactEggForViewer
} from "$lib/server/services/eggs";
import { getOrCreateUser } from "$lib/server/services/users";
import { createCooldownTracker } from "$lib/server/web-ratelimit";
import { isCrawlerUserAgent } from "$lib/web-app";

const eggEditLimiter = createCooldownTracker(3_000);

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const isBot = actor.kind === "bot";
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;
        const eggId = parsePositiveInt(event.params.id, "egg_id");
        const params = event.url.searchParams;
        const context = params.get("context") ?? "default";
        const guildId = parseOptionalSnowflake(params.get("guild_id"), "guild_id");
        const isNsfw =
            params.get("is_nsfw") === "true" &&
            !(!isBot && isCrawlerUserAgent(event.request.headers.get("user-agent")));

        const skipPreview = params.get("skip_preview") === "true";
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;

        if (context === "send") {
            requireBot(actor);
            const egg = await getEggForSend(eggId, { guildId, isNsfw, viewerUserId });
            return jsonOk({
                egg: redactEggForViewer(egg, { isBot, viewerUserId, isGlobalMod: isMod })
            });
        }

        if (context === "battle") {
            requireBot(actor);
            const allowSecret = params.get("allow_secret") === "true";
            const egg = await checkFighterEgg({ eggId, guildId, isNsfw, allowSecret });
            return jsonOk({
                egg: redactEggForViewer(egg, { isBot, viewerUserId, isGlobalMod: isMod })
            });
        }

        // Authorize BEFORE calling ensureEggEmbedPreview to avoid unauthenticated outbound fetches.
        const rawRow = await getEggRowById(eggId);
        if (!rawRow) {
            throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                egg_id: eggId
            });
        }

        if (rawRow.pendingScan && !isBot && !isMod) {
            throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                egg_id: eggId
            });
        }

        if (rawRow.secret && !isBot && !isMod) {
            if (actor.kind === "anonymous") {
                throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                    egg_id: eggId
                });
            }

            const isCreator = rawRow.creatorId === actor.discordUserId;
            const isCollector = await hasUserCollectedEgg(actor.discordUserId, eggId);
            const isOriginMod =
                rawRow.originId !== null &&
                (await hasGuildManagePermission(actor.discordUserId, rawRow.originId));

            if (!isCreator && !isCollector && !isOriginMod) {
                throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                    egg_id: eggId
                });
            }
        }

        if (
            rawRow.rating === "EXPLICIT" &&
            !isBot &&
            isCrawlerUserAgent(event.request.headers.get("user-agent"))
        ) {
            throw new ApiError(
                403,
                "explicit_not_allowed",
                "Explicit Eggs are not available to crawlers."
            );
        }

        const enriched = skipPreview ? rawRow : await ensureEggEmbedPreview(rawRow);
        const [hydrated] = await hydrateEggs([enriched], viewerUserId);
        return jsonOk({
            egg: redactEggForViewer(hydrated, { isBot, viewerUserId, isGlobalMod: isMod })
        });
    });
}

export async function PATCH(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        if (actor.kind === "user") {
            const rl = eggEditLimiter.checkAndConsume(actor.discordUserId.toString());
            if (!rl.allowed) {
                throw new ApiError(429, "cooldown", "Please wait before editing again.", {
                    retry_after_ms: rl.retryAfterMs
                });
            }
        }

        const eggId = parsePositiveInt(event.params.id, "egg_id");
        const existing = await getEggRowById(eggId);
        if (!existing) {
            throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                egg_id: eggId
            });
        }

        const contentType = event.request.headers.get("content-type") ?? "";
        let fields: Record<string, unknown>;
        let fileInput: { bytes: Buffer; filename: string; mimeType?: string | null } | null = null;

        if (contentType.includes("multipart/form-data")) {
            let form: FormData;
            try {
                form = await event.request.formData();
            } catch {
                throw new ApiError(400, "invalid_payload", "Invalid multipart form data.");
            }
            const payloadRaw = form.get("payload");
            if (typeof payloadRaw !== "string") {
                throw new ApiError(400, "invalid_payload", "Missing JSON payload field.");
            }
            let parsedPayload: unknown;
            try {
                parsedPayload = JSON.parse(payloadRaw);
            } catch {
                throw new ApiError(400, "invalid_json", "Invalid JSON in payload field.");
            }
            if (
                !parsedPayload ||
                typeof parsedPayload !== "object" ||
                Array.isArray(parsedPayload)
            ) {
                throw new ApiError(400, "invalid_payload", "Payload must be a JSON object.");
            }
            fields = parsedPayload as Record<string, unknown>;

            const uploaded = form.get("file");
            if (uploaded instanceof File) {
                if (uploaded.size > UPLOAD_LIMIT) {
                    throw new ApiError(400, "too_big", "Attachment exceeds 20 MB limit.");
                }
                fileInput = {
                    bytes: Buffer.from(await uploaded.arrayBuffer()),
                    filename: uploaded.name || "upload.bin",
                    mimeType: uploaded.type || null
                };
            }
        } else {
            const parsedBody = await parseJsonBody<unknown>(event.request);
            if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
                throw new ApiError(400, "invalid_json", "Request body must be a JSON object.");
            }
            fields = parsedBody as Record<string, unknown>;
        }

        const actorId = resolveActingUserId(actor, fields.actor_id, "actor_id");
        const isMod = await isGlobalMod(actorId);

        let canManageOverride = isMod;
        if (actor.kind === "bot") {
            canManageOverride = canManageOverride || Boolean(fields.can_manage);
        } else if (existing.originId !== null) {
            canManageOverride =
                canManageOverride ||
                (await hasGuildManagePermission(actor.discordUserId, existing.originId));
        }

        const hasText = "text" in fields;
        const text = hasText ? (typeof fields.text === "string" ? fields.text : null) : undefined;
        const link = typeof fields.link === "string" ? fields.link : null;
        const clearAttachment = Boolean(fields.clear_attachment);
        const hasMediaCredit = "media_credit" in fields;
        const mediaCredit = hasMediaCredit
            ? typeof fields.media_credit === "string"
                ? fields.media_credit
                : null
            : undefined;
        const rating =
            fields.rating !== undefined && fields.rating !== null
                ? parseRating(fields.rating)
                : undefined;
        const secret =
            fields.secret !== undefined && fields.secret !== null
                ? Boolean(fields.secret)
                : undefined;
        const lang = typeof fields.lang === "string" ? fields.lang : undefined;
        const hasTags = "tags" in fields;
        const tags = hasTags
            ? Array.isArray(fields.tags) || typeof fields.tags === "string"
                ? fields.tags
                : []
            : undefined;
        const guildId =
            actor.kind === "bot"
                ? parseOptionalSnowflake(fields.guild_id, "guild_id")
                : existing.originId;
        const isNsfw = actor.kind === "bot" ? Boolean(fields.is_nsfw) : true;

        const bypassChannelRatingCheck =
            actor.kind === "user" ||
            (actor.kind === "bot" && Boolean(fields.bypass_channel_rating));
        const notifyLog = actor.kind === "bot" && fields.notify_log === false ? false : true;

        const egg = await editEgg(eggId, {
            actorId,
            canManageOverride,
            isGlobalMod: isMod,
            bypassChannelRatingCheck,
            notifyLog,
            guildId,
            isNsfw,
            text,
            hasText,
            file: fileInput,
            link,
            clearAttachment,
            mediaCredit,
            hasMediaCredit,
            rating,
            secret,
            lang,
            tags,
            hasTags
        });

        return jsonOk({
            egg:
                actor.kind === "user"
                    ? redactEggForViewer(egg, {
                          isBot: false,
                          viewerUserId: actor.discordUserId,
                          isGlobalMod: isMod
                      })
                    : egg
        });
    });
}

export async function DELETE(event) {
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

        let body: Record<string, unknown> = {};
        if ((event.request.headers.get("content-type") ?? "").includes("application/json")) {
            body = await parseJsonBody<Record<string, unknown>>(event.request);
        }

        const suppliedActorId = body.actor_id ?? event.url.searchParams.get("actor_id");
        const actorId = resolveActingUserId(actor, suppliedActorId, "actor_id");

        const isCreator = existing.creatorId === actorId;
        const isMod = await isGlobalMod(actorId);
        const actorUser = await getOrCreateUser(actorId);
        if (actorUser.banned && !isMod) {
            throw new ApiError(403, "banned", "You are banned from managing Eggs.");
        }
        let canManage = isCreator || isMod;

        if (actor.kind === "bot") {
            const botCanManage =
                body.can_manage === true || event.url.searchParams.get("can_manage") === "true";
            canManage = canManage || botCanManage;
        } else if (existing.originId !== null) {
            canManage =
                canManage ||
                (await hasGuildManagePermission(actor.discordUserId, existing.originId));
        }

        if (!canManage) {
            throw new ApiError(403, "cannot", "You don't have permission to manage this Egg.");
        }

        const deleted = await deleteEggById(eggId);
        return jsonOk({ deleted, egg_id: eggId });
    });
}
