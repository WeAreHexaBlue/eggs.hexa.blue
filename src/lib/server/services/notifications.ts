import { and, count, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";

import { db } from "$lib/server/db";
import {
    battle,
    duser,
    egg,
    notification,
    userCollectedEggs,
    type NotificationKind
} from "$lib/server/db/bot-schema";
import { extractRows } from "$lib/server/db/helpers";
import {
    BATTLE_WIN_MILESTONES,
    COLLECTION_MILESTONES,
    crossedMilestone,
    shouldCreateNotification,
    VOTE_MILESTONES
} from "$lib/server/notifications";

const MAX_DM_ATTEMPTS = 5;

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
    } catch (err) {
        console.warn(`[notifications] collection milestone check failed for egg ${eggId}:`, err);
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
    } catch (err) {
        console.warn(`[notifications] vote milestone check failed for egg ${eggId}:`, err);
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
    } catch (err) {
        console.warn(
            `[notifications] eggboard secret milestone check failed for egg ${eggId}:`,
            err
        );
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
    } catch (err) {
        console.warn(`[notifications] battle win milestone check failed for egg ${eggId}:`, err);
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
    const [prefs] = await db
        .select({ notifyWeb: duser.notifyWeb })
        .from(duser)
        .where(eq(duser.id, userId))
        .limit(1);

    if (prefs && !prefs.notifyWeb) {
        return { notifications: [], unread_count: 0 };
    }

    const [rows, unreadCount] = await Promise.all([
        db
            .select()
            .from(notification)
            .where(eq(notification.userId, userId))
            .orderBy(desc(notification.createdAt), desc(notification.id))
            .limit(safeLimit),
        db
            .select({ c: count() })
            .from(notification)
            .where(and(eq(notification.userId, userId), isNull(notification.readAt)))
            .then(([r]) => Number(r?.c ?? 0))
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

    // Exhausted retry leases are marked permanently failed so they do not spin forever.
    await db
        .update(notification)
        .set({ dmFailed: true })
        .where(
            and(
                isNull(notification.dmSentAt),
                eq(notification.dmFailed, false),
                sql`${notification.dmAttempts} >= ${MAX_DM_ATTEMPTS}`,
                or(
                    isNull(notification.dmLockedUntil),
                    lt(notification.dmLockedUntil, new Date().toISOString())
                )
            )
        );

    const res = await db.execute(sql`
        WITH candidate AS (
            SELECT n.id
            FROM notification n
            INNER JOIN "user" u ON u.id = n.user_id
            WHERE n.dm_sent_at IS NULL
                AND n.dm_failed = false
                AND n.dm_attempts < ${MAX_DM_ATTEMPTS}
                AND (n.dm_locked_until IS NULL OR n.dm_locked_until < NOW())
                AND u.notify_dm = true
                AND (
                    (n.kind = 'collection_milestone' AND u.notify_collections = true)
                    OR (n.kind = 'vote_milestone' AND u.notify_votes = true)
                    OR (n.kind = 'eggboard_secret' AND u.notify_eggboard_secret = true)
                    OR (n.kind = 'battle_win_milestone' AND u.notify_battle_wins = true)
                )
            ORDER BY n.created_at, n.id
            LIMIT ${safeLimit}
            FOR UPDATE OF n SKIP LOCKED
        ),
        claimed AS (
            UPDATE notification n
            SET dm_locked_until = NOW() + interval '5 minutes',
                dm_attempts = n.dm_attempts + 1
            FROM candidate c
            WHERE n.id = c.id
            RETURNING n.id, n.user_id, n.egg_id, n.kind, n.threshold, n.created_at
        )
        SELECT cl.id, cl.user_id, cl.egg_id, cl.kind, cl.threshold, cl.created_at, u.lang
        FROM claimed cl
        INNER JOIN "user" u ON u.id = cl.user_id
        ORDER BY cl.created_at, cl.id
    `);

    const rows = extractRows<{
        id: string | bigint;
        user_id: string | bigint;
        egg_id: number | null;
        kind: NotificationKind;
        threshold: number;
        created_at: string | Date;
        lang: string;
    }>(res);

    return rows.map((row) => ({
        id: row.id.toString(),
        user_id: row.user_id.toString(),
        lang: row.lang ?? "",
        egg_id: row.egg_id,
        kind: row.kind,
        threshold: Number(row.threshold),
        created_at:
            row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at)
    }));
}

export async function markNotificationDmResult(
    id: bigint,
    opts: { sent: boolean; failed?: boolean }
): Promise<boolean> {
    const patch = opts.sent
        ? { dmSentAt: new Date().toISOString(), dmFailed: false, dmLockedUntil: null }
        : opts.failed
          ? { dmFailed: true, dmLockedUntil: null }
          : null;
    if (!patch) return false;

    const updated = await db
        .update(notification)
        .set(patch)
        .where(eq(notification.id, id))
        .returning({ id: notification.id });
    return updated.length > 0;
}
