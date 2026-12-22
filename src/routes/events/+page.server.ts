import type { SeasonalEventDefinition } from "$lib/server/events";
import { redactEggForViewer } from "$lib/server/services/eggs";
import {
    getCachedEvents,
    getEventLeaderboard,
    type EventLeaderboard
} from "$lib/server/services/events";
import { resolveWebUserProfiles, type WebUserProfile } from "$lib/server/web-profiles";

export interface ActiveEventCardData {
    event: SeasonalEventDefinition;
    total_eggs: number;
    participant_count: number;
    top_creators: Array<{
        rank: number;
        key: string;
        egg_count: number;
        total_votes: number;
        profile: WebUserProfile | null;
    }>;
    top_eggs: EventLeaderboard["top_eggs"];
    eggProfiles: Record<string, WebUserProfile>;
}

export async function load({ parent }) {
    const { viewerDiscordId, viewerIsGlobalMod, showExplicit } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;

    const allEvents = await getCachedEvents();
    const active = allEvents.filter((ev) => ev.status === "active");
    const upcoming = allEvents
        .filter((ev) => ev.status === "upcoming")
        .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
    const ended = allEvents
        .filter((ev) => ev.status === "ended")
        .sort((a, b) => Date.parse(b.ends_at) - Date.parse(a.ends_at))
        .slice(0, 12);

    const activeLeaderboards = await Promise.all(
        active.slice(0, 3).map((ev) =>
            getEventLeaderboard(BigInt(ev.id), {
                limit: 10,
                includeExplicit: showExplicit,
                viewerUserId
            })
        )
    );

    const userIdsToResolve: Array<string | null> = [];
    for (const lb of activeLeaderboards) {
        if (!lb) continue;
        for (const c of lb.top_creators) userIdsToResolve.push(c.user_id);
        for (const e of lb.top_eggs) userIdsToResolve.push(e.creator_id);
    }

    const resolvedProfiles = await resolveWebUserProfiles(userIdsToResolve, {
        viewerUserId,
        isGlobalMod: viewerIsGlobalMod
    });

    const activeCards: ActiveEventCardData[] = [];
    for (const lb of activeLeaderboards) {
        if (!lb) continue;
        const eggProfiles: Record<string, WebUserProfile> = {};
        const topEggs = lb.top_eggs.map((item) => {
            if (item.creator_id && resolvedProfiles[item.creator_id]) {
                eggProfiles[String(item.id)] = resolvedProfiles[item.creator_id];
            }
            return redactEggForViewer(item, { viewerUserId, isGlobalMod: viewerIsGlobalMod });
        });

        activeCards.push({
            event: lb.event,
            total_eggs: lb.total_eggs,
            participant_count: lb.participant_count,
            top_creators: lb.top_creators.map((c, idx) => ({
                rank: c.rank,
                key: `event:${lb.event.id}:creator:${idx}`,
                egg_count: c.egg_count,
                total_votes: c.total_votes,
                profile: c.user_id ? (resolvedProfiles[c.user_id] ?? null) : null
            })),
            top_eggs: topEggs,
            eggProfiles
        });
    }

    return {
        activeCards,
        extraActive: active.slice(3),
        upcoming,
        ended
    };
}
