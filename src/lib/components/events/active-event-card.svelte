<script lang="ts">
    import { resolve } from "$app/paths";
    import { localizedHref, resolveLocalizedText } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { ActiveEventCardData } from "../../../routes/events/+page.server";
    import { formatCountdown } from "$lib/web-app";
    import EggCard from "$lib/components/egg-card.svelte";
    import RankList, { type RankListItem } from "./rank-list.svelte";

    interface Props {
        card: ActiveEventCardData;
        nowMs: number;
        mounted: boolean;
        locale: string;
        canVote: boolean;
    }

    let { card, nowMs, mounted, locale, canVote }: Props = $props();

    const countdown = $derived(formatCountdown(card.event.ends_at, nowMs));
    const evText = $derived(resolveLocalizedText(card.event, locale));

    function fmtDate(iso: string): string {
        return mounted ? new Date(iso).toLocaleDateString() : iso.slice(0, 10);
    }

    const creatorItems = $derived<RankListItem[]>(
        card.top_creators.map((entry) => ({
            key: entry.key,
            rank: entry.rank,
            label: entry.profile?.displayName ?? m["app.common.private_user"](),
            scoreLabel: m["events.creator_score"]({
                eggs: entry.egg_count,
                votes: entry.total_votes
            }),
            href: entry.profile?.linkable && entry.profile.id ? `/users/${entry.profile.id}` : null,
            avatarUrl: entry.profile?.linkable ? entry.profile.avatarUrl : null,
            isSupporter: Boolean(entry.profile?.linkable && entry.profile.isSupporter)
        }))
    );

    const collectorItems = $derived<RankListItem[]>(
        card.top_collectors.map((entry) => ({
            key: entry.key,
            rank: entry.rank,
            label: entry.profile?.displayName ?? m["app.common.private_user"](),
            scoreLabel: m["events.collector_score"]({ count: entry.collected_count }),
            href: entry.profile?.linkable && entry.profile.id ? `/users/${entry.profile.id}` : null,
            avatarUrl: entry.profile?.linkable ? entry.profile.avatarUrl : null,
            isSupporter: Boolean(entry.profile?.linkable && entry.profile.isSupporter)
        }))
    );

    const collectedInItems = $derived<RankListItem[]>(
        card.top_servers_collected_in.map((entry) => ({
            key: `in:${entry.guild_id}`,
            rank: entry.rank,
            label: entry.guild?.name ?? `Server #${entry.guild_id.slice(-4)}`,
            scoreLabel: m["events.server_collected_in_score"]({ count: entry.collections_count }),
            href: `/servers/${entry.guild_id}`,
            avatarUrl: entry.guild?.iconUrl ?? null,
            boostCount: entry.boost_count
        }))
    );

    const originServerItems = $derived<RankListItem[]>(
        card.top_servers_origin_collected.map((entry) => ({
            key: `orig:${entry.guild_id}`,
            rank: entry.rank,
            label: entry.guild?.name ?? `Server #${entry.guild_id.slice(-4)}`,
            scoreLabel: m["events.server_origin_score"]({
                collections: entry.collections_count,
                eggs: entry.egg_count
            }),
            href: `/servers/${entry.guild_id}`,
            avatarUrl: entry.guild?.iconUrl ?? null,
            boostCount: entry.boost_count
        }))
    );
</script>

<article class="event-card">
    <div class="event-head">
        <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-2xl font-extrabold text-white">
                    {card.event.emoji}
                    {evText.name}
                </h3>
                <span
                    class="event-tag-pill"
                    style:border-color={card.event.accent_color}
                    style:color={card.event.accent_color}
                >
                    #{card.event.tag}
                </span>
            </div>
            {#if evText.description}
                <p class="mt-2 text-sm text-gray-200">{evText.description}</p>
            {/if}
            <p class="mt-2 text-xs font-medium text-gray-400">
                {countdown.ended
                    ? m["events.ended_label"]()
                    : m["events.ends_in"]({ time: countdown.label })}
                · {m["events.window_dates"]({
                    start: fmtDate(card.event.starts_at),
                    end: fmtDate(card.event.ends_at)
                })}
            </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
            <a
                href={resolve(
                    localizedHref(`/eggs?tag=${encodeURIComponent(card.event.tag)}`) as "/"
                )}
                class="btn-primary"
            >
                {m["events.explore_tag"]({ tag: card.event.tag })}
            </a>
            <a
                href={resolve(
                    localizedHref(`/battles?tag=${encodeURIComponent(card.event.tag)}`) as "/"
                )}
                class="btn-muted"
            >
                {m["events.battle_tag"]({ tag: card.event.tag })}
            </a>
        </div>
    </div>

    <p class="stats-inline">
        {m["events.stats_eggs"]({ count: card.total_eggs })}
        · {m["events.stats_creators"]({ count: card.participant_count })}
    </p>

    <div class="grid grid-cols-1 gap-6 border-t border-white/10 pt-4 lg:grid-cols-2">
        <RankList
            title={m["events.top_creators"]()}
            emptyText={m["events.no_entries"]({ tag: card.event.tag })}
            items={creatorItems}
        />
        <RankList
            title={m["events.top_collectors"]()}
            emptyText={m["events.no_collections"]()}
            items={collectorItems}
        />
        <RankList
            title={m["events.top_servers_collected_in"]()}
            emptyText={m["events.no_servers"]()}
            items={collectedInItems}
        />
        <RankList
            title={m["events.top_servers_origin_collected"]()}
            emptyText={m["events.no_servers"]()}
            items={originServerItems}
        />
    </div>

    {#if card.top_eggs.length > 0}
        <div class="grid gap-4 border-t border-white/10 pt-4">
            <h4 class="text-xs font-bold tracking-wide text-gray-400 uppercase">
                {m["events.top_eggs"]()}
            </h4>
            <div class="eggs-grid">
                {#each card.top_eggs as item (item.id)}
                    <EggCard
                        egg={item}
                        creatorProfile={card.eggProfiles[String(item.id)] ?? null}
                        {canVote}
                        eventBadge={{
                            name: evText.name,
                            emoji: card.event.emoji,
                            accent_color: card.event.accent_color
                        }}
                    />
                {/each}
            </div>
        </div>
    {/if}
</article>

<style lang="postcss">
    @reference "../../../base.css";

    .event-card {
        @apply grid gap-4 rounded-2xl border border-white/10 bg-mist-800/95 p-5 shadow-xl;
    }

    .event-head {
        @apply flex flex-col items-start gap-4 sm:flex-row sm:justify-between;
    }

    .event-tag-pill {
        @apply inline-flex items-center rounded-full border bg-black/35 px-2.5 py-0.5 text-xs font-bold;
    }

    .stats-inline {
        @apply text-xs font-medium text-gray-400;
    }
</style>
