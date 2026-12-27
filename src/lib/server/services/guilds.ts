import { and, count, eq, ilike, sql } from "drizzle-orm";

import { db } from "$lib/server/db";
import {
    egg,
    guild,
    guildFilteredEggs,
    type GuildChannelRatings,
    type GuildRatings,
    type Rating
} from "$lib/server/db/bot-schema";
import {
    isValidAutoDropInterval,
    isValidEggboardEmojiInput,
    parseCustomDiscordEmojiId,
    type AutoDropIntervalHours
} from "$lib/server/boosts";
import { ApiError, isValidDiscordInviteUrl } from "$lib/server/api/http";
import { validateBotLanguageCode } from "$lib/server/language-validation";
import { fetchGuildChannels, fetchGuildEmojis } from "$lib/server/utils";
import { escapeLikePattern } from "$lib/server/search";
import {
    DEFAULT_EGGBOARD_THRESHOLD,
    isValidEggboardThreshold,
    normalizeEggboardThreshold
} from "$lib/server/eggboard";
import {
    CHANNEL_RATING_KEYS,
    DEFAULT_BATTLE_MINUTES,
    DEFAULT_RATINGS,
    EMPTY_CHANNEL_RATINGS,
    microsecondsToMinutes,
    minutesToMicroseconds,
    normalizeChannelRatings,
    normalizeRatings,
    parseChannelRatingsJson,
    serializeChannelRatings
} from "$lib/server/guild-settings";

const GUILD_SELECTION = {
    id: guild.id,
    lang: guild.lang,
    allowExtLang: guild.allowExtLang,
    description: guild.description,
    invite: guild.invite,
    joinClicks: guild.joinClicks,
    logch: guild.logch,
    ratings: guild.ratings,
    viewJoinButton: guild.viewJoinButton,
    battleTime: guild.battleTime,
    channelRatingsRaw: sql<string>`${guild.channelRatings}::text`,
    eggboardChannelId: guild.eggboardChannelId,
    eggboardThreshold: guild.eggboardThreshold,
    eggboardSecretEnabled: guild.eggboardSecretEnabled,
    eggboardEmoji: guild.eggboardEmoji,
    autoDropChannelId: guild.autoDropChannelId,
    autoDropIntervalHours: guild.autoDropIntervalHours,
    autoDropLastAt: guild.autoDropLastAt
};

export type GuildRow = NonNullable<Awaited<ReturnType<typeof findGuildRow>>>;

export interface SerializedGuild {
    id: string;
    lang: string;
    allow_ext_lang: boolean;
    description: string | null;
    invite: string | null;
    join_clicks?: number;
    logch: string | null;
    ratings: GuildRatings;
    view_join_button: boolean;
    battle_time_us: number;
    battle_time_minutes: number;
    channel_ratings: GuildChannelRatings;
    eggboard_channel_id: string | null;
    eggboard_threshold: number;
    eggboard_secret_enabled: boolean;
    eggboard_emoji: string | null;
    auto_drop_channel_id: string | null;
    auto_drop_interval_hours: number | null;
    auto_drop_last_at: string | null;
    egg_count?: number;
    filtered_count?: number;
}

export function serializeGuild(
    row: GuildRow,
    stats?: { egg_count?: number; filtered_count?: number }
): SerializedGuild {
    const battleTimeUs = Number(row.battleTime);
    const out: SerializedGuild = {
        id: row.id.toString(),
        lang: row.lang,
        allow_ext_lang: row.allowExtLang,
        description: row.description,
        invite: row.invite,
        join_clicks: row.joinClicks,
        logch: row.logch !== null ? row.logch.toString() : null,
        ratings: normalizeRatings(row.ratings),
        view_join_button: row.viewJoinButton,
        battle_time_us: battleTimeUs,
        battle_time_minutes: microsecondsToMinutes(battleTimeUs),
        channel_ratings: parseChannelRatingsJson(row.channelRatingsRaw),
        eggboard_channel_id:
            row.eggboardChannelId !== null ? row.eggboardChannelId.toString() : null,
        eggboard_threshold: normalizeEggboardThreshold(row.eggboardThreshold),
        eggboard_secret_enabled: row.eggboardSecretEnabled,
        eggboard_emoji: row.eggboardEmoji ?? null,
        auto_drop_channel_id:
            row.autoDropChannelId !== null ? row.autoDropChannelId.toString() : null,
        auto_drop_interval_hours: row.autoDropIntervalHours ?? null,
        auto_drop_last_at: row.autoDropLastAt ?? null
    };

    if (stats?.egg_count !== undefined) out.egg_count = stats.egg_count;
    if (stats?.filtered_count !== undefined) out.filtered_count = stats.filtered_count;

    return out;
}

export async function findGuildRow(id: bigint) {
    const [row] = await db.select(GUILD_SELECTION).from(guild).where(eq(guild.id, id)).limit(1);
    return row ?? null;
}

export async function getOrCreateGuildRow(id: bigint) {
    const existing = await findGuildRow(id);
    if (existing) return existing;

    await db
        .insert(guild)
        .values({
            id,
            lang: "en",
            allowExtLang: true,
            description: null,
            invite: null,
            logch: null,
            ratings: DEFAULT_RATINGS,
            viewJoinButton: true,
            battleTime: minutesToMicroseconds(DEFAULT_BATTLE_MINUTES),
            channelRatings: EMPTY_CHANNEL_RATINGS,
            eggboardChannelId: null,
            eggboardThreshold: DEFAULT_EGGBOARD_THRESHOLD,
            eggboardSecretEnabled: true
        })
        .onConflictDoNothing();

    const created = await findGuildRow(id);
    if (!created) throw new Error("Could not create guild settings row.");
    return created;
}

export async function getGuildWithCounts(id: bigint): Promise<SerializedGuild | null> {
    const row = await findGuildRow(id);
    if (!row) return null;

    const [[eggCountRow], [filteredCountRow]] = await Promise.all([
        db.select({ c: count() }).from(egg).where(eq(egg.originId, id)),
        db.select({ c: count() }).from(guildFilteredEggs).where(eq(guildFilteredEggs.guildId, id))
    ]);

    return serializeGuild(row, {
        egg_count: Number(eggCountRow?.c ?? 0),
        filtered_count: Number(filteredCountRow?.c ?? 0)
    });
}

export interface GuildPatchInput {
    lang?: string;
    allow_ext_lang?: boolean;
    description?: string | null;
    invite?: string | null;
    logch?: bigint | null;
    ratings?: GuildRatings;
    view_join_button?: boolean;
    battle_time_minutes?: number;
    battle_time_us?: number;
    channel_ratings?: GuildChannelRatings;
    eggboard_channel_id?: bigint | null;
    eggboard_threshold?: number;
    eggboard_secret_enabled?: boolean;
    eggboard_emoji?: string | null;
    auto_drop_channel_id?: bigint | null;
    auto_drop_interval_hours?: AutoDropIntervalHours | number | null;
}

export async function updateGuildRow(id: bigint, patch: GuildPatchInput): Promise<GuildRow> {
    if (patch.lang !== undefined) {
        await validateBotLanguageCode(patch.lang);
    }

    await getOrCreateGuildRow(id);

    return db.transaction(async (tx) => {
        const [current] = await tx
            .select(GUILD_SELECTION)
            .from(guild)
            .where(eq(guild.id, id))
            .for("update")
            .limit(1);
        if (!current) throw new Error("Guild row disappeared before update.");

        const nextLang = patch.lang ?? current.lang;

        let nextRatings = normalizeRatings(current.ratings);
        if (patch.ratings !== undefined) {
            const normal = [...new Set(patch.ratings.normal)];
            const nsfw = [...new Set(patch.ratings.nsfw)];
            if (normal.length === 0 || nsfw.length === 0) {
                throw new ApiError(
                    400,
                    "invalid_ratings",
                    "Keep at least one rating enabled for each channel type."
                );
            }
            if (normal.includes("EXPLICIT")) {
                throw new ApiError(
                    400,
                    "explicit_normal",
                    "Explicit content is not allowed in normal channels."
                );
            }
            nextRatings = { normal, nsfw };
        }

        let nextBattleTimeUs = Number(current.battleTime);
        if (patch.battle_time_minutes !== undefined) {
            if (
                !Number.isSafeInteger(patch.battle_time_minutes) ||
                patch.battle_time_minutes < 1 ||
                patch.battle_time_minutes > 1_000_000
            ) {
                throw new ApiError(400, "invalid_battle_time", "Invalid battle duration.");
            }
            nextBattleTimeUs = minutesToMicroseconds(patch.battle_time_minutes);
        } else if (patch.battle_time_us !== undefined) {
            if (
                !Number.isSafeInteger(patch.battle_time_us) ||
                patch.battle_time_us < 60_000_000 ||
                patch.battle_time_us > minutesToMicroseconds(1_000_000)
            ) {
                throw new ApiError(400, "invalid_battle_time", "Invalid battle duration.");
            }
            nextBattleTimeUs = patch.battle_time_us;
        }

        let nextInvite = current.invite;
        if (patch.invite !== undefined) {
            const trimmed = patch.invite?.trim() || null;
            if (trimmed && !isValidDiscordInviteUrl(trimmed)) {
                throw new ApiError(
                    400,
                    "invalid_invite",
                    "Invite must be a valid https://discord.gg/ or https://discord.com/invite/ link."
                );
            }
            nextInvite = trimmed;
        }

        let nextChannelRatings = parseChannelRatingsJson(current.channelRatingsRaw);
        if (patch.channel_ratings !== undefined) {
            nextChannelRatings = normalizeChannelRatings(patch.channel_ratings);
        }

        const nextDescription =
            patch.description !== undefined
                ? patch.description?.trim().slice(0, 300) || null
                : current.description;

        let nextEggboardThreshold = normalizeEggboardThreshold(current.eggboardThreshold);
        if (patch.eggboard_threshold !== undefined) {
            if (!isValidEggboardThreshold(patch.eggboard_threshold)) {
                throw new ApiError(
                    400,
                    "invalid_eggboard_threshold",
                    "Eggboard threshold must be between 1 and 1000."
                );
            }
            nextEggboardThreshold = patch.eggboard_threshold;
        }

        let nextEggboardEmoji = current.eggboardEmoji ?? null;
        if (patch.eggboard_emoji !== undefined) {
            const cleanEmoji = patch.eggboard_emoji?.trim() || null;
            if (cleanEmoji && !isValidEggboardEmojiInput(cleanEmoji)) {
                throw new ApiError(
                    400,
                    "invalid_eggboard_emoji",
                    "Eggboard emoji must be a single Unicode emoji or custom server emoji."
                );
            }
            nextEggboardEmoji = cleanEmoji;
        }

        let nextAutoDropInterval = current.autoDropIntervalHours ?? null;
        if (patch.auto_drop_interval_hours !== undefined) {
            if (patch.auto_drop_interval_hours === null) {
                nextAutoDropInterval = null;
            } else if (!isValidAutoDropInterval(patch.auto_drop_interval_hours)) {
                throw new ApiError(
                    400,
                    "invalid_auto_drop_interval",
                    "Auto-Drop interval must be 3, 6, 12, or 24 hours."
                );
            } else {
                nextAutoDropInterval = patch.auto_drop_interval_hours;
            }
        }

        const [updated] = await tx
            .update(guild)
            .set({
                lang: nextLang,
                allowExtLang: patch.allow_ext_lang ?? current.allowExtLang,
                description: nextDescription,
                invite: nextInvite,
                logch: patch.logch !== undefined ? patch.logch : current.logch,
                ratings: nextRatings,
                viewJoinButton: patch.view_join_button ?? current.viewJoinButton,
                battleTime: nextBattleTimeUs,
                channelRatings: sql`${serializeChannelRatings(nextChannelRatings)}::jsonb`,
                eggboardChannelId:
                    patch.eggboard_channel_id !== undefined
                        ? patch.eggboard_channel_id
                        : current.eggboardChannelId,
                eggboardThreshold: nextEggboardThreshold,
                eggboardSecretEnabled:
                    patch.eggboard_secret_enabled ?? current.eggboardSecretEnabled,
                eggboardEmoji: nextEggboardEmoji,
                autoDropChannelId:
                    patch.auto_drop_channel_id !== undefined
                        ? patch.auto_drop_channel_id
                        : current.autoDropChannelId,
                autoDropIntervalHours: nextAutoDropInterval
            })
            .where(eq(guild.id, id))
            .returning(GUILD_SELECTION);

        if (!updated) throw new Error("Guild row disappeared after update.");
        return updated;
    });
}

export async function deleteGuildRow(id: bigint): Promise<boolean> {
    const deleted = await db.delete(guild).where(eq(guild.id, id)).returning({ id: guild.id });
    return deleted.length > 0;
}

export async function searchGuildRows(query?: string | null, limit = 50) {
    const clean = query?.trim();
    const rows = clean
        ? await db
              .select(GUILD_SELECTION)
              .from(guild)
              .where(ilike(guild.description, `%${escapeLikePattern(clean)}%`))
              .limit(limit)
        : await db.select(GUILD_SELECTION).from(guild).limit(limit);

    return rows.map((row) => serializeGuild(row));
}

export async function validateGuildDiscordPatch(
    guildId: bigint,
    patch: GuildPatchInput,
    opts: { verifyCustomEmoji?: boolean; verifyChannels?: boolean } = {}
): Promise<void> {
    if (opts.verifyCustomEmoji && patch.eggboard_emoji) {
        const cleanEmoji = patch.eggboard_emoji.trim();
        if (cleanEmoji) {
            if (!isValidEggboardEmojiInput(cleanEmoji)) {
                throw new ApiError(
                    400,
                    "invalid_eggboard_emoji",
                    "Eggboard emoji must be a single Unicode emoji or custom server emoji."
                );
            }
            const customId = parseCustomDiscordEmojiId(cleanEmoji);
            if (customId) {
                let emojis: Array<{ id: string; name: string; animated?: boolean }>;
                try {
                    emojis = await fetchGuildEmojis(guildId.toString());
                } catch {
                    throw new ApiError(502, "discord_error", "Could not verify server emojis.");
                }
                if (!emojis.some((e) => e.id === customId)) {
                    throw new ApiError(
                        400,
                        "invalid_eggboard_emoji",
                        "Custom Eggboard emoji must belong to this server."
                    );
                }
            }
        }
    }

    if (!opts.verifyChannels) return;
    const needsChannelCheck =
        patch.logch !== undefined ||
        patch.eggboard_channel_id !== undefined ||
        patch.auto_drop_channel_id !== undefined ||
        patch.channel_ratings !== undefined;
    if (!needsChannelCheck) return;

    let channels: DiscordChannel[];
    try {
        channels = await fetchGuildChannels(guildId.toString());
    } catch {
        throw new ApiError(502, "discord_error", "Could not verify server channels.");
    }

    const textChs = channels.filter((c) => c.type === 0 || c.type === 5);
    const validTextIds = new Set(textChs.map((c) => c.id));
    const nsfwIds = new Set(textChs.filter((c) => Boolean(c.nsfw)).map((c) => c.id));
    const current = await getOrCreateGuildRow(guildId);
    const currentChRatings = parseChannelRatingsJson(current.channelRatingsRaw);
    const existingOverrideIds = new Set(
        CHANNEL_RATING_KEYS.flatMap((key) => currentChRatings[key])
    );
    const existingExplicitIds = new Set(currentChRatings.explicit);

    if (
        patch.logch !== undefined &&
        patch.logch !== null &&
        !validTextIds.has(patch.logch.toString()) &&
        patch.logch !== current.logch
    ) {
        throw new ApiError(400, "invalid_logch", "Invalid log channel for this server.");
    }

    if (
        patch.eggboard_channel_id !== undefined &&
        patch.eggboard_channel_id !== null &&
        !validTextIds.has(patch.eggboard_channel_id.toString()) &&
        patch.eggboard_channel_id !== current.eggboardChannelId
    ) {
        throw new ApiError(
            400,
            "invalid_eggboard_channel",
            "Invalid Eggboard channel for this server."
        );
    }

    if (
        patch.auto_drop_channel_id !== undefined &&
        patch.auto_drop_channel_id !== null &&
        !validTextIds.has(patch.auto_drop_channel_id.toString()) &&
        patch.auto_drop_channel_id !== current.autoDropChannelId
    ) {
        throw new ApiError(
            400,
            "invalid_auto_drop_channel",
            "Invalid Auto-Drop channel for this server."
        );
    }

    if (patch.channel_ratings !== undefined) {
        for (const key of CHANNEL_RATING_KEYS) {
            for (const chId of patch.channel_ratings[key]) {
                if (!validTextIds.has(chId) && !existingOverrideIds.has(chId)) {
                    throw new ApiError(
                        400,
                        "invalid_channel_ratings",
                        "Invalid channel ID in channel_ratings."
                    );
                }
                if (
                    key === "explicit" &&
                    !nsfwIds.has(chId) &&
                    !existingExplicitIds.has(chId)
                ) {
                    throw new ApiError(
                        400,
                        "explicit_requires_nsfw",
                        "Explicit default rating requires an NSFW channel."
                    );
                }
            }
        }
    }
}

export async function isEggFilteredInGuild(guildId: bigint, eggId: number): Promise<boolean> {
    const [row] = await db
        .select({ eggId: guildFilteredEggs.eggId })
        .from(guildFilteredEggs)
        .where(and(eq(guildFilteredEggs.guildId, guildId), eq(guildFilteredEggs.eggId, eggId)))
        .limit(1);
    return Boolean(row);
}

export async function getFilteredEggIds(guildId: bigint): Promise<number[]> {
    const rows = await db
        .select({ eggId: guildFilteredEggs.eggId })
        .from(guildFilteredEggs)
        .where(eq(guildFilteredEggs.guildId, guildId));

    return rows.map((r) => r.eggId);
}

export async function toggleGuildFilter(
    guildId: bigint,
    eggId: number
): Promise<{ filtered: boolean; egg_id: number }> {
    const [targetEgg] = await db.select({ id: egg.id }).from(egg).where(eq(egg.id, eggId)).limit(1);

    if (!targetEgg) {
        throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, { egg_id: eggId });
    }

    await getOrCreateGuildRow(guildId);

    const filtered = await db.transaction(async (tx) => {
        const deleted = await tx
            .delete(guildFilteredEggs)
            .where(and(eq(guildFilteredEggs.guildId, guildId), eq(guildFilteredEggs.eggId, eggId)))
            .returning({ eggId: guildFilteredEggs.eggId });
        if (deleted.length > 0) return false;

        await tx.insert(guildFilteredEggs).values({ guildId, eggId }).onConflictDoNothing();
        return true;
    });

    return { filtered, egg_id: eggId };
}

export function channelRatingsFor(
    guildRow: { ratings: GuildRatings } | null | undefined,
    isNsfw: boolean
): Rating[] {
    const key = isNsfw ? "nsfw" : "normal";
    if (!guildRow) return [...DEFAULT_RATINGS[key]];
    const normalized = normalizeRatings(guildRow.ratings);
    return normalized[key];
}

export function defaultChannelRatingFor(
    channelRatings: GuildChannelRatings,
    channelId: bigint | string | null | undefined
): Rating | null {
    if (!channelId) return null;
    const target = channelId.toString();

    for (const key of CHANNEL_RATING_KEYS) {
        if (channelRatings[key].includes(target)) {
            return key.toUpperCase() as Rating;
        }
    }

    return null;
}
