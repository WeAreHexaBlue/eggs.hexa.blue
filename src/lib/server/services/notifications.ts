import { and, count, desc, eq, inArray, isNull, or } from "drizzle-orm";

import { db } from "$lib/server/db";
import {
    battle,
    duser,
    egg,
    notification,
    userCollectedEggs,
    type NotificationKind
} from "$lib/server/db/bot-schema";
import {
    BATTLE_WIN_MILESTONES,
    COLLECTION_MILESTONES,
    crossedMilestone,
    isMilestoneEnabled,
    shouldCreateNotification,
    VOTE_MILESTONES
} from "$lib/server/notifications";

export interface SerializedNotification {
    id: string;
    user_id: string;
    egg_id: number | null;
    kind: NotificationKind;
    threshold: number;
    read_at: string | null;
    created_at: string;
}

export interface PendingDmNotification {
    id: string;
    user_id: string;
    lang: string;
    egg_id: number | null;
    kind: NotificationKind;
    threshold: number;
    created_at: string;
}

function serializeNotification(row: typeof notification.$inferSelect): SerializedNotification {
    return {
        id: row.id.toString(),
        user_id: row.userId.toString(),
        egg_id: row.eggId,
        kind: row.kind,
        threshold: row.threshold,
        read_at: row.readAt,
        created_at: row.createdAt
    };
}

export async function recordMilestoneNotification(opts: {
    userId: bigint | null;
    eggId: number;
    kind: NotificationKind;
    threshold: number;
}): Promise<boolean> {
    if (!opts.userId) return false;

    const [prefs] = await db
        .select({
            notifyWeb: duser.notifyWeb,
            notifyDm: duser.notifyDm,
            notifyCollections: duser.notifyCollections,
            notifyVotes: duser.notifyVotes,
            notifyEggboardSecret: duser.notifyEggboardSecret,
            notifyBattleWins: duser.notifyBattleWins
        })
        .from(duser)
        .where(eq(duser.id, opts.userId))
        .limit(1);

    if (!prefs || !shouldCreateNotification(prefs, opts.kind)) {
        return false;
    }

    const nowIso = new Date().toISOString();
    const inserted = await db
        .insert(notification)
        .values({
            userId: opts.userId,
            eggId: opts.eggId,
            kind: opts.kind,
            threshold: opts.threshold,
            readAt: prefs.notifyWeb ? null : nowIso,
            dmSentAt: null,
            dmFailed: !prefs.notifyDm
        })
        .onConflictDoNothing()
        .returning({ id: notification.id });

    return inserted.length > 0;
}

export async function checkCollectionMilestone(eggId: number): Promise<void> {
    try {
        const [[target], [cntRow]] = await Promise.all([
            db.select({ creatorId: egg.creatorId }).from(egg).where(eq(egg.id, eggId)).limit(1),
            db
                .select({ c: count() })
                .from(userCollectedEggs)
                .where(eq(userCollectedEggs.eggId, eggId))
        ]);
        if (!target?.creatorId) return;
        const milestone = crossedMilestone(Number(cntRow?.c ?? 0), COLLECTION_MILESTONES);
        if (milestone === null) return;
        await recordMilestoneNotification({
            userId: target.creatorId,
            eggId,
            kind: "collection_milestone",
            threshold: milestone
        });
    } catch {
        // Non-critical background notification check; never break callers.
    }
}

export async function checkVoteMilestone(eggId: number, voteScore: number): Promise<void> {
    try {
        const milestone = crossedMilestone(voteScore, VOTE_MILESTONES);
        if (milestone === null) return;
        const [target] = await db
            .select({ creatorId: egg.creatorId })
            .from(egg)
            .where(eq(egg.id, eggId))
            .limit(1);
        if (!target?.creatorId) return;
        await recordMilestoneNotification({
            userId: target.creatorId,
            eggId,
            kind: "vote_milestone",
            threshold: milestone
        });
    } catch {
        // Non-critical background notification check; never break callers.
    }
}

export async function checkEggboardSecretMilestone(eggId: number): Promise<void> {
    try {
        const [target] = await db
            .select({ creatorId: egg.creatorId })
            .from(egg)
            .where(eq(egg.id, eggId))
            .limit(1);
        if (!target?.creatorId) return;
        await recordMilestoneNotification({
            userId: target.creatorId,
            eggId,
            kind: "eggboard_secret",
            threshold: 1
        });
    } catch {
        // Non-critical background notification check; never break callers.
    }
}

export async function checkBattleWinMilestone(eggId: number): Promise<void> {
    try {
        const [[target], [winsRow]] = await Promise.all([
            db.select({ creatorId: egg.creatorId }).from(egg).where(eq(egg.id, eggId)).limit(1),
            db
                .select({ c: count() })
                .from(battle)
                .where(and(eq(battle.status, "FINISHED"), eq(battle.winnerId, eggId)))
        ]);
        if (!target?.creatorId) return;
        const milestone = crossedMilestone(Number(winsRow?.c ?? 0), BATTLE_WIN_MILESTONES);
        if (milestone === null) return;
        await recordMilestoneNotification({
            userId: target.creatorId,
            eggId,
            kind: "battle_win_milestone",
            threshold: milestone
        });
    } catch {
        // Non-critical background notification check; never break callers.
    }
}

export async function countUnreadNotifications(userId: bigint): Promise<number> {
    const [prefs] = await db
        .select({ notifyWeb: duser.notifyWeb })
        .from(duser)
        .where(eq(duser.id, userId))
        .limit(1);
    if (prefs && !prefs.notifyWeb) return 0;

    const [row] = await db
        .select({ c: count() })
        .from(notification)
        .where(and(eq(notification.userId, userId), isNull(notification.readAt)));
    return Number(row?.c ?? 0);
}

export async function listUserNotifications(
    userId: bigint,
    limit = 30
): Promise<{ notifications: SerializedNotification[]; unread_count: number }> {
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const [rows, unreadCount] = await Promise.all([
        db
            .select()
            .from(notification)
            .where(eq(notification.userId, userId))
            .orderBy(desc(notification.createdAt), desc(notification.id))
            .limit(safeLimit),
        countUnreadNotifications(userId)
    ]);

    return {
        notifications: rows.map(serializeNotification),
        unread_count: unreadCount
    };
}

export async function markNotificationsRead(
    userId: bigint,
    ids?: bigint[]
): Promise<{ unread_count: number }> {
    if (ids && ids.length === 0) {
        return { unread_count: await countUnreadNotifications(userId) };
    }
    const nowIso = new Date().toISOString();
    if (ids && ids.length > 0) {
        await db
            .update(notification)
            .set({ readAt: nowIso })
            .where(
                and(
                    eq(notification.userId, userId),
                    inArray(notification.id, ids),
                    isNull(notification.readAt)
                )
            );
    } else {
        await db
            .update(notification)
            .set({ readAt: nowIso })
            .where(and(eq(notification.userId, userId), isNull(notification.readAt)));
    }

    return { unread_count: await countUnreadNotifications(userId) };
}

export async function getPendingDmNotifications(limit = 20): Promise<PendingDmNotification[]> {
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const rows = await db
        .select({
            id: notification.id,
            userId: notification.userId,
            eggId: notification.eggId,
            kind: notification.kind,
            threshold: notification.threshold,
            createdAt: notification.createdAt,
            lang: duser.lang,
            notifyWeb: duser.notifyWeb,
            notifyDm: duser.notifyDm,
            notifyCollections: duser.notifyCollections,
            notifyVotes: duser.notifyVotes,
            notifyEggboardSecret: duser.notifyEggboardSecret,
            notifyBattleWins: duser.notifyBattleWins
        })
        .from(notification)
        .innerJoin(duser, eq(notification.userId, duser.id))
        .where(
            and(
                isNull(notification.dmSentAt),
                eq(notification.dmFailed, false),
                eq(duser.notifyDm, true),
                or(
                    and(
                        eq(notification.kind, "collection_milestone"),
                        eq(duser.notifyCollections, true)
                    ),
                    and(eq(notification.kind, "vote_milestone"), eq(duser.notifyVotes, true)),
                    and(
                        eq(notification.kind, "eggboard_secret"),
                        eq(duser.notifyEggboardSecret, true)
                    ),
                    and(
                        eq(notification.kind, "battle_win_milestone"),
                        eq(duser.notifyBattleWins, true)
                    )
                )
            )
        )
        .orderBy(notification.createdAt, notification.id)
        .limit(safeLimit);

    return rows
        .filter((row) =>
            isMilestoneEnabled(
                {
                    notifyWeb: row.notifyWeb,
                    notifyDm: row.notifyDm,
                    notifyCollections: row.notifyCollections,
                    notifyVotes: row.notifyVotes,
                    notifyEggboardSecret: row.notifyEggboardSecret,
                    notifyBattleWins: row.notifyBattleWins
                },
                row.kind
            )
        )
        .map((row) => ({
            id: row.id.toString(),
            user_id: row.userId.toString(),
            lang: row.lang,
            egg_id: row.eggId,
            kind: row.kind,
            threshold: row.threshold,
            created_at: row.createdAt
        }));
}

export async function markNotificationDmResult(
    id: bigint,
    opts: { sent: boolean; failed?: boolean }
): Promise<boolean> {
    const patch = opts.sent
        ? { dmSentAt: new Date().toISOString(), dmFailed: false }
        : opts.failed
          ? { dmFailed: true }
          : null;
    if (!patch) return false;

    const updated = await db
        .update(notification)
        .set(patch)
        .where(eq(notification.id, id))
        .returning({ id: notification.id });
    return updated.length > 0;
}
