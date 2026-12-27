import { sql } from "drizzle-orm";
import {
    pgTable,
    index,
    foreignKey,
    serial,
    text,
    timestamp,
    bigint,
    varchar,
    boolean,
    uniqueIndex,
    integer,
    smallint,
    unique,
    bigserial,
    jsonb,
    check,
    type PgTableExtraConfigValue
} from "drizzle-orm/pg-core";

/**
 * Core Server Eggs database schema owned by the website and managed via Drizzle
 * migrations (`drizzle/`).
 */

export type Rating = "SAFE" | "QUESTIONABLE" | "EXPLICIT";
export type BattleStatus = "OPEN" | "FINISHED";
export type ChallengeStatus = "OPEN" | "ACCEPTED" | "CANCELLED" | "EXPIRED";
export type NotificationKind =
    "collection_milestone" | "vote_milestone" | "eggboard_secret" | "battle_win_milestone";
export type AchievementMetric =
    | "created"
    | "created_secret"
    | "collected"
    | "collected_pct"
    | "collected_secret"
    | "collected_langs"
    | "times_collected"
    | "total_vote_score"
    | "egg_wins"
    | "eggboard_secret_created"
    | "wins"
    | "steals_count"
    | "votes_cast"
    | "egg_votes_cast"
    | "daily_best_streak"
    | "daily_streak";

export interface GuildRatings {
    normal: Rating[];
    nsfw: Rating[];
}

export interface LocalizedNameDescription {
    name?: string;
    description?: string;
}

export type EntityLocalizations = Record<string, LocalizedNameDescription>;
export type AchievementLocalization = LocalizedNameDescription;
export type AchievementLocalizations = EntityLocalizations;
export type EventLocalizations = EntityLocalizations;

export interface GuildChannelRatings {
    safe: string[];
    questionable: string[];
    explicit: string[];
}

export interface EggEmbedPreview {
    url: string;
    title?: string | null;
    description?: string | null;
    site_name?: string | null;
    author_name?: string | null;
    thumbnail_url?: string | null;
    direct_media_url?: string | null;
    fetched_at: string;
    failed?: boolean;
    v?: number;
}

export const egg = pgTable(
    "egg",
    {
        id: serial().primaryKey().notNull(),
        text: text(),
        attachPath: text("attach_path"),
        createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .notNull(),
        editedAt: timestamp("edited_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .notNull(),
        creatorId: bigint("creator_id", { mode: "bigint" }),
        originId: bigint("origin_id", { mode: "bigint" }),
        attachHash: varchar("attach_hash", { length: 64 }),
        attachLink: text("attach_link"),
        mediaCredit: text("media_credit"),
        embedPreview: jsonb("embed_preview").$type<EggEmbedPreview | null>(),
        secret: boolean().default(false).notNull(),
        rating: varchar({ length: 12 }).$type<Rating>().default("SAFE").notNull(),
        lang: varchar({ length: 5 }).default("en").notNull(),
        pendingScan: boolean("pending_scan").default(false).notNull(),
        pendingScanActorId: bigint("pending_scan_actor_id", { mode: "bigint" }),
        pendingScanIsEdit: boolean("pending_scan_is_edit").default(false).notNull(),
        voteScore: integer("vote_score").default(0).notNull(),
        eggboard: boolean().default(false).notNull(),
        tags: text()
            .array()
            .default(sql`'{}'::text[]`)
            .notNull()
    },
    (table) => [
        index("idx_egg_attach__91d888").using(
            "btree",
            table.attachHash.asc().nullsLast().op("text_ops")
        ),
        index("idx_egg_vote_score").using(
            "btree",
            table.voteScore.desc().nullsLast().op("int4_ops")
        ),
        index("idx_egg_text_trgm").using("gin", table.text.asc().nullsLast().op("gin_trgm_ops")),
        index("idx_egg_tags_gin").using("gin", table.tags.asc().nullsLast().op("array_ops")),
        index("idx_egg_creator_id").using(
            "btree",
            table.creatorId.asc().nullsLast().op("int8_ops")
        ),
        index("idx_egg_origin_id").using("btree", table.originId.asc().nullsLast().op("int8_ops")),
        index("idx_egg_attach_link").using(
            "btree",
            table.attachLink.asc().nullsLast().op("text_ops")
        ),
        index("idx_egg_attach_path").using(
            "btree",
            table.attachPath.asc().nullsLast().op("text_ops")
        ),
        index("idx_egg_pending_secret_rating").using(
            "btree",
            table.pendingScan.asc().nullsLast().op("bool_ops"),
            table.secret.asc().nullsLast().op("bool_ops"),
            table.rating.asc().nullsLast().op("text_ops")
        ),
        index("idx_egg_pending_created_at").using(
            "btree",
            table.pendingScan.asc().nullsLast().op("bool_ops"),
            table.createdAt.desc().nullsLast().op("timestamptz_ops")
        ),
        index("idx_egg_pending_scan")
            .using("btree", table.id.asc().nullsLast().op("int4_ops"))
            .where(sql`${table.pendingScan} = true`),
        foreignKey({
            columns: [table.creatorId],
            foreignColumns: [duser.id],
            name: "egg_creator_id_fkey"
        }).onDelete("set null"),
        foreignKey({
            columns: [table.originId],
            foreignColumns: [guild.id],
            name: "egg_origin_id_fkey"
        }).onDelete("set null")
    ]
);

export const eggVote = pgTable(
    "egg_vote",
    {
        id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
        eggId: integer("egg_id").notNull(),
        voterId: bigint("voter_id", { mode: "bigint" }).notNull(),
        value: smallint().notNull(),
        createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .$onUpdate(() => new Date().toISOString())
            .notNull()
    },
    (table) => [
        foreignKey({
            columns: [table.eggId],
            foreignColumns: [egg.id],
            name: "egg_vote_egg_id_fkey"
        }).onDelete("cascade"),
        foreignKey({
            columns: [table.voterId],
            foreignColumns: [duser.id],
            name: "egg_vote_voter_id_fkey"
        }).onDelete("cascade"),
        unique("uid_egg_vote_egg_voter").on(table.eggId, table.voterId),
        index("idx_egg_vote_voter_id").using(
            "btree",
            table.voterId.asc().nullsLast().op("int8_ops")
        ),
        check("chk_egg_vote_value", sql`${table.value} IN (-1, 1)`)
    ]
);

export const guildFilteredEggs = pgTable(
    "guild_filtered_eggs",
    {
        guildId: bigint("guild_id", { mode: "bigint" }).notNull(),
        eggId: integer("egg_id").notNull()
    },
    (table) => [
        uniqueIndex("uidx_guild_filte_guild_i_905755").using(
            "btree",
            table.guildId.asc().nullsLast().op("int8_ops"),
            table.eggId.asc().nullsLast().op("int4_ops")
        ),
        foreignKey({
            columns: [table.guildId],
            foreignColumns: [guild.id],
            name: "guild_filtered_eggs_guild_id_fkey"
        }).onDelete("cascade"),
        foreignKey({
            columns: [table.eggId],
            foreignColumns: [egg.id],
            name: "guild_filtered_eggs_egg_id_fkey"
        }).onDelete("cascade")
    ]
);

export const battleVote = pgTable(
    "battle_vote",
    {
        id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
        choice: integer().notNull(),
        battleId: bigint("battle_id", { mode: "bigint" }).notNull(),
        voterId: bigint("voter_id", { mode: "bigint" }).notNull()
    },
    (table) => [
        foreignKey({
            columns: [table.battleId],
            foreignColumns: [battle.id],
            name: "battle_vote_battle_id_fkey"
        }).onDelete("cascade"),
        foreignKey({
            columns: [table.voterId],
            foreignColumns: [duser.id],
            name: "battle_vote_voter_id_fkey"
        }).onDelete("cascade"),
        unique("uid_battle_vote_battle__74db0b").on(table.battleId, table.voterId),
        index("idx_battle_vote_voter_id").using(
            "btree",
            table.voterId.asc().nullsLast().op("int8_ops")
        )
    ]
);

export const battle = pgTable(
    "battle",
    {
        id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
        channelId: bigint("channel_id", { mode: "bigint" }),
        messageId: bigint("message_id", { mode: "bigint" }),
        endsAt: timestamp("ends_at", { withTimezone: true, mode: "string" }).notNull(),
        status: varchar({ length: 10 }).$type<BattleStatus>().default("OPEN").notNull(),
        eggAId: integer("egg_a_id"),
        eggBId: integer("egg_b_id"),
        guildId: bigint("guild_id", { mode: "bigint" }),
        userAId: bigint("user_a_id", { mode: "bigint" }),
        userBId: bigint("user_b_id", { mode: "bigint" }),
        winnerId: integer("winner_id"),
        winnerUserId: bigint("winner_user_id", { mode: "bigint" }),
        stolenEggId: integer("stolen_egg_id"),
        stolenAt: timestamp("stolen_at", { withTimezone: true, mode: "string" }),
        showdownDate: varchar("showdown_date", { length: 10 })
    },
    (table) => [
        index("idx_battle_ends_at_447025").using(
            "btree",
            table.endsAt.asc().nullsLast().op("timestamptz_ops")
        ),
        index("idx_battle_status_ends_at").using(
            "btree",
            table.status.asc().nullsLast().op("text_ops"),
            table.endsAt.asc().nullsLast().op("timestamptz_ops")
        ),
        index("idx_battle_egg_a_id").using("btree", table.eggAId.asc().nullsLast().op("int4_ops")),
        index("idx_battle_egg_b_id").using("btree", table.eggBId.asc().nullsLast().op("int4_ops")),
        index("idx_battle_winner_id").using(
            "btree",
            table.winnerId.asc().nullsLast().op("int4_ops")
        ),
        index("idx_battle_user_a_id").using(
            "btree",
            table.userAId.asc().nullsLast().op("int8_ops")
        ),
        index("idx_battle_user_b_id").using(
            "btree",
            table.userBId.asc().nullsLast().op("int8_ops")
        ),
        index("idx_battle_winner_user_id").using(
            "btree",
            table.winnerUserId.asc().nullsLast().op("int8_ops")
        ),
        index("idx_battle_guild_id").using(
            "btree",
            table.guildId.asc().nullsLast().op("int8_ops")
        ),
        uniqueIndex("uidx_battle_showdown_date").on(table.showdownDate),
        foreignKey({
            columns: [table.eggAId],
            foreignColumns: [egg.id],
            name: "fk_battle_egg_a"
        }).onDelete("set null"),
        foreignKey({
            columns: [table.eggBId],
            foreignColumns: [egg.id],
            name: "fk_battle_egg_b"
        }).onDelete("set null"),
        foreignKey({
            columns: [table.guildId],
            foreignColumns: [guild.id],
            name: "battle_guild_id_fkey"
        }).onDelete("set null"),
        foreignKey({
            columns: [table.userAId],
            foreignColumns: [duser.id],
            name: "fk_battle_user_a"
        }).onDelete("set null"),
        foreignKey({
            columns: [table.userBId],
            foreignColumns: [duser.id],
            name: "fk_battle_user_b"
        }).onDelete("set null"),
        foreignKey({
            columns: [table.winnerId],
            foreignColumns: [egg.id],
            name: "fk_battle_winner"
        }).onDelete("set null"),
        foreignKey({
            columns: [table.winnerUserId],
            foreignColumns: [duser.id],
            name: "fk_battle_winner_user"
        }).onDelete("set null"),
        foreignKey({
            columns: [table.stolenEggId],
            foreignColumns: [egg.id],
            name: "fk_battle_stolen_egg"
        }).onDelete("set null")
    ]
);

export const duser = pgTable(
    "user",
    {
        id: bigint({ mode: "bigint" }).primaryKey().notNull(),
        lang: varchar({ length: 5 }).default("").notNull(),
        banned: boolean().default(false).notNull(),
        public: boolean().default(true).notNull(),
        allowExplicitDms: boolean("allow_explicit_dms").default(false).notNull(),
        lastDailyAt: timestamp("last_daily_at", { withTimezone: true, mode: "string" }),
        dailyLastClaimDate: varchar("daily_last_claim_date", { length: 10 }),
        dailyStreak: integer("daily_streak").default(0).notNull(),
        dailyBestStreak: integer("daily_best_streak").default(0).notNull(),
        dailyEggId: integer("daily_egg_id"),
        dailyEggWasNew: boolean("daily_egg_was_new").default(false).notNull(),
        dailyRerollDate: varchar("daily_reroll_date", { length: 10 }),
        dailyFreezeWeek: varchar("daily_freeze_week", { length: 10 }),
        dailyFreezesUsed: integer("daily_freezes_used").default(0).notNull(),
        dailyLastDmDate: varchar("daily_last_dm_date", { length: 10 }),
        notifyWeb: boolean("notify_web").default(true).notNull(),
        notifyDm: boolean("notify_dm").default(false).notNull(),
        notifyCollections: boolean("notify_collections").default(true).notNull(),
        notifyVotes: boolean("notify_votes").default(true).notNull(),
        notifyEggboardSecret: boolean("notify_eggboard_secret").default(true).notNull(),
        notifyBattleWins: boolean("notify_battle_wins").default(true).notNull()
    },
    (table): PgTableExtraConfigValue[] => [
        index("idx_user_last_da_8314b5").using(
            "btree",
            table.lastDailyAt.asc().nullsLast().op("timestamptz_ops")
        ),
        foreignKey({
            columns: [table.dailyEggId],
            foreignColumns: [egg.id],
            name: "user_daily_egg_id_fkey"
        }).onDelete("set null")
    ]
);

export const embedhost = pgTable(
    "embedhost",
    {
        id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
        host: varchar({ length: 253 }).notNull(),
        createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .notNull()
    },
    (table) => [unique("embedhost_host_key").on(table.host)]
);

export const presence = pgTable("presence", {
    id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
    text: text().notNull(),
    info: text(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
        .defaultNow()
        .notNull(),
    code: text()
});

export const achievement = pgTable(
    "achievement",
    {
        id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
        key: varchar({ length: 64 }).notNull(),
        name: varchar({ length: 100 }).notNull(),
        emoji: varchar({ length: 32 }).notNull(),
        description: text(),
        localizations: jsonb().$type<AchievementLocalizations>().default({}).notNull(),
        metric: varchar({ length: 32 }).$type<AchievementMetric>().notNull(),
        threshold: integer().notNull(),
        sortOrder: integer("sort_order").default(0).notNull(),
        createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .notNull()
    },
    (table) => [
        unique("achievement_key_key").on(table.key),
        index("idx_achievement_sort_id").using(
            "btree",
            table.sortOrder.asc().nullsLast().op("int4_ops"),
            table.id.asc().nullsLast().op("int8_ops")
        ),
        check("chk_achievement_threshold_pos", sql`${table.threshold} >= 1`)
    ]
);

export const guild = pgTable(
    "guild",
    {
        id: bigint({ mode: "bigint" }).primaryKey().notNull(),
        lang: varchar({ length: 5 }).default("en").notNull(),
        allowExtLang: boolean("allow_ext_lang").default(true).notNull(),
        description: text(),
        invite: text(),
        joinClicks: integer("join_clicks").default(0).notNull(),
        logch: bigint({ mode: "bigint" }),
        ratings: jsonb()
            .$type<GuildRatings>()
            .default({
                normal: ["SAFE", "QUESTIONABLE"],
                nsfw: ["SAFE", "QUESTIONABLE", "EXPLICIT"]
            })
            .notNull(),
        viewJoinButton: boolean("view_join_button").default(true).notNull(),
        battleTime: bigint("battle_time", { mode: "number" }).default(600_000_000).notNull(),
        channelRatings: jsonb("channel_ratings")
            .$type<GuildChannelRatings>()
            .default({
                safe: [],
                questionable: [],
                explicit: []
            })
            .notNull(),
        eggboardChannelId: bigint("eggboard_channel_id", { mode: "bigint" }),
        eggboardThreshold: integer("eggboard_threshold").default(5).notNull(),
        eggboardSecretEnabled: boolean("eggboard_secret_enabled").default(true).notNull(),
        eggboardEmoji: varchar("eggboard_emoji", { length: 64 }),
        autoDropChannelId: bigint("auto_drop_channel_id", { mode: "bigint" }),
        autoDropIntervalHours: integer("auto_drop_interval_hours"),
        autoDropLastAt: timestamp("auto_drop_last_at", { withTimezone: true, mode: "string" })
    },
    (table) => [
        check(
            "chk_guild_auto_drop_interval",
            sql`${table.autoDropIntervalHours} IS NULL OR ${table.autoDropIntervalHours} IN (3, 6, 12, 24)`
        )
    ]
);

export const guildSupporterBoost = pgTable(
    "guild_supporter_boost",
    {
        userId: bigint("user_id", { mode: "bigint" }).primaryKey().notNull(),
        guildId: bigint("guild_id", { mode: "bigint" }).notNull(),
        active: boolean().default(true).notNull(),
        createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .notNull(),
        switchedAt: timestamp("switched_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .notNull()
    },
    (table) => [
        index("idx_guild_supporter_boost_guild").using(
            "btree",
            table.guildId.asc().nullsLast().op("int8_ops")
        ),
        foreignKey({
            columns: [table.userId],
            foreignColumns: [duser.id],
            name: "guild_supporter_boost_user_id_fkey"
        }).onDelete("cascade"),
        foreignKey({
            columns: [table.guildId],
            foreignColumns: [guild.id],
            name: "guild_supporter_boost_guild_id_fkey"
        }).onDelete("cascade")
    ]
);

export const eggboardEntry = pgTable(
    "eggboard_entry",
    {
        id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
        guildId: bigint("guild_id", { mode: "bigint" }).notNull(),
        sourceChannelId: bigint("source_channel_id", { mode: "bigint" }).notNull(),
        sourceMessageId: bigint("source_message_id", { mode: "bigint" }).notNull(),
        boardChannelId: bigint("board_channel_id", { mode: "bigint" }).notNull(),
        boardMessageId: bigint("board_message_id", { mode: "bigint" }),
        eggId: integer("egg_id"),
        reactionCount: integer("reaction_count").default(0).notNull(),
        createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .notNull()
    },
    (table) => [
        foreignKey({
            columns: [table.guildId],
            foreignColumns: [guild.id],
            name: "eggboard_entry_guild_id_fkey"
        }).onDelete("cascade"),
        foreignKey({
            columns: [table.eggId],
            foreignColumns: [egg.id],
            name: "eggboard_entry_egg_id_fkey"
        }).onDelete("set null"),
        unique("uid_eggboard_entry_source_msg").on(table.guildId, table.sourceMessageId),
        index("idx_eggboard_entry_egg_id").using(
            "btree",
            table.eggId.asc().nullsLast().op("int4_ops")
        )
    ]
);

export const report = pgTable(
    "report",
    {
        id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
        createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .notNull(),
        eggId: integer("egg_id").notNull(),
        reporterId: bigint("reporter_id", { mode: "bigint" }).notNull(),
        logMessageId: bigint("log_message_id", { mode: "bigint" }),
        reason: varchar({ length: 200 })
    },
    (table) => [
        foreignKey({
            columns: [table.eggId],
            foreignColumns: [egg.id],
            name: "report_egg_id_fkey"
        }).onDelete("cascade"),
        foreignKey({
            columns: [table.reporterId],
            foreignColumns: [duser.id],
            name: "report_reporter_id_fkey"
        }).onDelete("cascade"),
        unique("uid_report_egg_id_184ac7").on(table.eggId, table.reporterId)
    ]
);

export const userCollectedEggs = pgTable(
    "user_collected_eggs",
    {
        userId: bigint("user_id", { mode: "bigint" }).notNull(),
        eggId: integer("egg_id").notNull(),
        guildId: bigint("guild_id", { mode: "bigint" })
    },
    (table) => [
        uniqueIndex("uidx_user_collec_user_id_29d788").using(
            "btree",
            table.userId.asc().nullsLast().op("int8_ops"),
            table.eggId.asc().nullsLast().op("int4_ops")
        ),
        index("idx_user_collected_eggs_egg_id").using(
            "btree",
            table.eggId.asc().nullsLast().op("int4_ops")
        ),
        index("idx_user_collected_eggs_guild_id").using(
            "btree",
            table.guildId.asc().nullsLast().op("int8_ops")
        ),
        foreignKey({
            columns: [table.userId],
            foreignColumns: [duser.id],
            name: "user_collected_eggs_user_id_fkey"
        }).onDelete("cascade"),
        foreignKey({
            columns: [table.eggId],
            foreignColumns: [egg.id],
            name: "user_collected_eggs_egg_id_fkey"
        }).onDelete("cascade"),
        foreignKey({
            columns: [table.guildId],
            foreignColumns: [guild.id],
            name: "user_collected_eggs_guild_id_fkey"
        }).onDelete("set null")
    ]
);

export const userFavoriteEggs = pgTable(
    "user_favorite_eggs",
    {
        userId: bigint("user_id", { mode: "bigint" }).notNull(),
        eggId: integer("egg_id").notNull(),
        createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .notNull()
    },
    (table) => [
        uniqueIndex("uidx_user_favorite_eggs_user_egg").using(
            "btree",
            table.userId.asc().nullsLast().op("int8_ops"),
            table.eggId.asc().nullsLast().op("int4_ops")
        ),
        index("idx_user_favorite_eggs_user_created").using(
            "btree",
            table.userId.asc().nullsLast().op("int8_ops"),
            table.createdAt.desc().nullsLast().op("timestamptz_ops")
        ),
        foreignKey({
            columns: [table.userId],
            foreignColumns: [duser.id],
            name: "user_favorite_eggs_user_id_fkey"
        }).onDelete("cascade"),
        foreignKey({
            columns: [table.eggId],
            foreignColumns: [egg.id],
            name: "user_favorite_eggs_egg_id_fkey"
        }).onDelete("cascade")
    ]
);

export const userShowcaseEggs = pgTable(
    "user_showcase_eggs",
    {
        userId: bigint("user_id", { mode: "bigint" }).notNull(),
        eggId: integer("egg_id").notNull(),
        position: integer().default(0).notNull(),
        createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .notNull()
    },
    (table) => [
        uniqueIndex("uidx_user_showcase_eggs_user_egg").using(
            "btree",
            table.userId.asc().nullsLast().op("int8_ops"),
            table.eggId.asc().nullsLast().op("int4_ops")
        ),
        index("idx_user_showcase_eggs_user_pos").using(
            "btree",
            table.userId.asc().nullsLast().op("int8_ops"),
            table.position.asc().nullsLast().op("int4_ops"),
            table.createdAt.asc().nullsLast().op("timestamptz_ops")
        ),
        foreignKey({
            columns: [table.userId],
            foreignColumns: [duser.id],
            name: "user_showcase_eggs_user_id_fkey"
        }).onDelete("cascade"),
        foreignKey({
            columns: [table.eggId],
            foreignColumns: [egg.id],
            name: "user_showcase_eggs_egg_id_fkey"
        }).onDelete("cascade")
    ]
);

export const notification = pgTable(
    "notification",
    {
        id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
        userId: bigint("user_id", { mode: "bigint" }).notNull(),
        eggId: integer("egg_id"),
        kind: varchar({ length: 32 }).$type<NotificationKind>().notNull(),
        threshold: integer().default(0).notNull(),
        readAt: timestamp("read_at", { withTimezone: true, mode: "string" }),
        dmSentAt: timestamp("dm_sent_at", { withTimezone: true, mode: "string" }),
        dmFailed: boolean("dm_failed").default(false).notNull(),
        dmLockedUntil: timestamp("dm_locked_until", { withTimezone: true, mode: "string" }),
        dmAttempts: integer("dm_attempts").default(0).notNull(),
        createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .notNull()
    },
    (table) => [
        uniqueIndex("uidx_notification_dedupe").using(
            "btree",
            table.userId.asc().nullsLast().op("int8_ops"),
            table.eggId.asc().nullsLast().op("int4_ops"),
            table.kind.asc().nullsLast().op("text_ops"),
            table.threshold.asc().nullsLast().op("int4_ops")
        ),
        index("idx_notification_user_created").using(
            "btree",
            table.userId.asc().nullsLast().op("int8_ops"),
            table.createdAt.desc().nullsLast().op("timestamptz_ops")
        ),
        index("idx_notification_dm_pending").using(
            "btree",
            table.dmSentAt.asc().nullsLast().op("timestamptz_ops"),
            table.dmFailed.asc().nullsLast().op("bool_ops"),
            table.createdAt.asc().nullsLast().op("timestamptz_ops")
        ),
        foreignKey({
            columns: [table.userId],
            foreignColumns: [duser.id],
            name: "notification_user_id_fkey"
        }).onDelete("cascade"),
        foreignKey({
            columns: [table.eggId],
            foreignColumns: [egg.id],
            name: "notification_egg_id_fkey"
        }).onDelete("set null")
    ]
);

export const battleChallenge = pgTable(
    "battle_challenge",
    {
        id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
        code: varchar({ length: 32 }).notNull(),
        challengerId: bigint("challenger_id", { mode: "bigint" }).notNull(),
        opponentId: bigint("opponent_id", { mode: "bigint" }),
        eggAId: integer("egg_a_id").notNull(),
        durationMinutes: integer("duration_minutes").default(5).notNull(),
        status: varchar({ length: 16 }).$type<ChallengeStatus>().default("OPEN").notNull(),
        battleId: bigint("battle_id", { mode: "bigint" }),
        createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .notNull(),
        expiresAt: timestamp("expires_at", { withTimezone: true, mode: "string" }).notNull()
    },
    (table) => [
        unique("uid_battle_challenge_code").on(table.code),
        index("idx_battle_challenge_challenger").using(
            "btree",
            table.challengerId.asc().nullsLast().op("int8_ops")
        ),
        index("idx_battle_challenge_status").using(
            "btree",
            table.status.asc().nullsLast().op("text_ops")
        ),
        index("idx_battle_challenge_opponent_id").using(
            "btree",
            table.opponentId.asc().nullsLast().op("int8_ops")
        ),
        foreignKey({
            columns: [table.challengerId],
            foreignColumns: [duser.id],
            name: "fk_battle_challenge_challenger"
        }).onDelete("cascade"),
        foreignKey({
            columns: [table.opponentId],
            foreignColumns: [duser.id],
            name: "fk_battle_challenge_opponent"
        }).onDelete("set null"),
        foreignKey({
            columns: [table.eggAId],
            foreignColumns: [egg.id],
            name: "fk_battle_challenge_egg_a"
        }).onDelete("cascade"),
        foreignKey({
            columns: [table.battleId],
            foreignColumns: [battle.id],
            name: "fk_battle_challenge_battle"
        }).onDelete("set null")
    ]
);

export const seasonalEvent = pgTable(
    "seasonal_event",
    {
        id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
        key: varchar({ length: 64 }).notNull(),
        name: varchar({ length: 100 }).notNull(),
        emoji: varchar({ length: 32 }).notNull(),
        accentColor: varchar("accent_color", { length: 7 }).default("#f59e0b").notNull(),
        tag: varchar({ length: 24 }).notNull(),
        description: text(),
        localizations: jsonb().$type<EventLocalizations>().default({}).notNull(),
        startsAt: timestamp("starts_at", { withTimezone: true, mode: "string" }).notNull(),
        endsAt: timestamp("ends_at", { withTimezone: true, mode: "string" }).notNull(),
        createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .notNull()
    },
    (table) => [
        unique("seasonal_event_key_key").on(table.key),
        index("idx_seasonal_event_window").using(
            "btree",
            table.startsAt.asc().nullsLast().op("timestamptz_ops"),
            table.endsAt.asc().nullsLast().op("timestamptz_ops")
        ),
        index("idx_seasonal_event_tag").using("btree", table.tag.asc().nullsLast().op("text_ops")),
        check("chk_seasonal_event_window", sql`${table.endsAt} > ${table.startsAt}`)
    ]
);

export const autoDropClaim = pgTable(
    "auto_drop_claim",
    {
        messageId: bigint("message_id", { mode: "bigint" }).primaryKey().notNull(),
        guildId: bigint("guild_id", { mode: "bigint" }).notNull(),
        eggId: integer("egg_id").notNull(),
        claimedByUserId: bigint("claimed_by_user_id", { mode: "bigint" }).notNull(),
        claimedAt: timestamp("claimed_at", { withTimezone: true, mode: "string" })
            .defaultNow()
            .notNull()
    },
    (table) => [
        index("idx_auto_drop_claim_guild").using(
            "btree",
            table.guildId.asc().nullsLast().op("int8_ops")
        ),
        foreignKey({
            columns: [table.guildId],
            foreignColumns: [guild.id],
            name: "auto_drop_claim_guild_id_fkey"
        }).onDelete("cascade"),
        foreignKey({
            columns: [table.eggId],
            foreignColumns: [egg.id],
            name: "auto_drop_claim_egg_id_fkey"
        }).onDelete("cascade"),
        foreignKey({
            columns: [table.claimedByUserId],
            foreignColumns: [duser.id],
            name: "auto_drop_claim_user_id_fkey"
        }).onDelete("cascade")
    ]
);
