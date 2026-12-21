<script lang="ts">
    import { onMount } from "svelte";
    import { resolve } from "$app/paths";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import { formatCountdown } from "$lib/web-app";
    import EggCard from "$lib/components/egg-card.svelte";
    import PageHead from "$lib/components/page-head.svelte";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";

    let { data } = $props();

    let nowMs = $state(Date.now());
    let mounted = $state(false);

    onMount(() => {
        mounted = true;
        nowMs = Date.now();
        const timer = setInterval(() => {
            nowMs = Date.now();
        }, 1000);
        return () => clearInterval(timer);
    });

    function fmtDate(iso: string): string {
        return mounted ? new Date(iso).toLocaleDateString() : iso.slice(0, 10);
    }
</script>

<svelte:head>
    <title>{m["events.page_title"]()}</title>
</svelte:head>

<PageHead title={m["events.page_title"]()} description={m["events.subtitle"]()} />

<main class="shell">
    <header class="page-head">
        <div>
            <h1>🎉 {m["events.title"]()}</h1>
            <p class="sub">{m["events.subtitle"]()}</p>
        </div>
        <a href={resolve(localizedHref("/eggs") as "/")} class="btn-muted">
            {m["nav.explore"]()} →
        </a>
    </header>

    {#if data.activeCards.length === 0 && data.upcoming.length === 0 && data.ended.length === 0}
        <section class="empty-box">
            <p class="text-lg font-bold text-white">{m["events.empty_title"]()}</p>
            <p class="text-sm text-gray-300">{m["events.empty_desc"]()}</p>
            <a href={resolve(localizedHref("/eggs") as "/")} class="btn-primary">
                {m["nav.explore"]()} →
            </a>
        </section>
    {/if}

    {#if data.activeCards.length > 0}
        <section class="grid gap-6">
            <h2 class="section-title">🔥 {m["events.active_heading"]()}</h2>

            {#each data.activeCards as card (card.event.id)}
                {@const countdown = formatCountdown(card.event.ends_at, nowMs)}
                <article class="event-card" style:--event-accent={card.event.accent_color}>
                    <div class="event-head">
                        <div class="min-w-0 flex-1">
                            <div class="flex flex-wrap items-center gap-2">
                                <h3 class="text-2xl font-extrabold text-white">
                                    {card.event.emoji}
                                    {card.event.name}
                                </h3>
                                <span
                                    class="event-tag-pill"
                                    style:border-color={card.event.accent_color}
                                    style:color={card.event.accent_color}
                                >
                                    #{card.event.tag}
                                </span>
                            </div>
                            {#if card.event.description}
                                <p class="mt-2 text-sm text-gray-200">{card.event.description}</p>
                            {/if}
                            <p class="mt-2 text-xs font-semibold text-gray-300">
                                ⏳ {countdown.ended
                                    ? m["events.ended_label"]()
                                    : m["events.ends_in"]({ time: countdown.label })}
                                · {m["events.window_dates"]({
                                    start: fmtDate(card.event.starts_at),
                                    end: fmtDate(card.event.ends_at)
                                })}
                            </p>
                        </div>

                        <div
                            class="flex flex-wrap items-center justify-center gap-2 sm:justify-end"
                        >
                            <a
                                href={resolve(
                                    localizedHref(
                                        `/eggs?tag=${encodeURIComponent(card.event.tag)}`
                                    ) as "/"
                                )}
                                class="btn-primary"
                            >
                                {m["events.explore_tag"]({ tag: card.event.tag })}
                            </a>
                            <a
                                href={resolve(
                                    localizedHref(
                                        `/battles?tag=${encodeURIComponent(card.event.tag)}`
                                    ) as "/"
                                )}
                                class="btn-muted"
                            >
                                ⚔️ {m["events.battle_tag"]({ tag: card.event.tag })}
                            </a>
                        </div>
                    </div>

                    <div class="stats-row">
                        <span class="stat-pill">
                            🥚 {m["events.stats_eggs"]({ count: String(card.total_eggs) })}
                        </span>
                        <span class="stat-pill">
                            👥 {m["events.stats_creators"]({
                                count: String(card.participant_count)
                            })}
                        </span>
                    </div>

                    <div class="grid gap-4 border-t border-white/10 pt-4">
                        <h4 class="text-sm font-bold tracking-wide text-gray-300 uppercase">
                            🏆 {m["events.top_creators"]()}
                        </h4>
                        {#if card.top_creators.length === 0}
                            <p class="text-sm text-gray-400">
                                {m["events.no_entries"]({ tag: card.event.tag })}
                            </p>
                        {:else}
                            <ol class="creator-list">
                                {#each card.top_creators as entry (entry.key)}
                                    <li class="creator-row">
                                        <span class="rank">#{entry.rank}</span>
                                        <div class="min-w-0 flex-1">
                                            {#if entry.profile?.linkable && entry.profile.id}
                                                <a
                                                    href={resolve(
                                                        localizedHref(
                                                            `/users/${entry.profile.id}`
                                                        ) as "/"
                                                    )}
                                                    class="creator-link"
                                                >
                                                    {#if entry.profile.avatarUrl}
                                                        <img
                                                            src={entry.profile.avatarUrl}
                                                            alt=""
                                                            class="avatar"
                                                            referrerpolicy="no-referrer"
                                                        />
                                                    {/if}
                                                    <span class="truncate">
                                                        {entry.profile.displayName}
                                                    </span>
                                                    {#if entry.profile.isSupporter}
                                                        <SupporterBadge />
                                                    {/if}
                                                </a>
                                            {:else}
                                                <span class="text-sm text-gray-400">
                                                    {entry.profile?.displayName ??
                                                        m["app.common.private_user"]()}
                                                </span>
                                            {/if}
                                        </div>
                                        <span class="text-xs font-bold text-gray-200">
                                            {m["events.creator_score"]({
                                                eggs: String(entry.egg_count),
                                                votes: String(entry.total_votes)
                                            })}
                                        </span>
                                    </li>
                                {/each}
                            </ol>
                        {/if}
                    </div>

                    {#if card.top_eggs.length > 0}
                        <div class="grid gap-4 border-t border-white/10 pt-4">
                            <h4 class="text-sm font-bold tracking-wide text-gray-300 uppercase">
                                ▲ {m["events.top_eggs"]()}
                            </h4>
                            <div class="eggs-grid">
                                {#each card.top_eggs as item (item.id)}
                                    <EggCard
                                        egg={item}
                                        creatorProfile={card.eggProfiles[String(item.id)] ?? null}
                                        canVote={Boolean(data.viewerDiscordId)}
                                        eventBadge={{
                                            name: card.event.name,
                                            emoji: card.event.emoji,
                                            accent_color: card.event.accent_color
                                        }}
                                    />
                                {/each}
                            </div>
                        </div>
                    {/if}
                </article>
            {/each}

            {#if data.extraActive.length > 0}
                <div class="compact-grid">
                    {#each data.extraActive as ev (ev.id)}
                        <article class="compact-card" style:--event-accent={ev.accent_color}>
                            <div class="flex flex-wrap items-center gap-2">
                                <h3 class="font-bold text-white">{ev.emoji} {ev.name}</h3>
                                <span class="text-xs font-semibold text-gray-300">#{ev.tag}</span>
                            </div>
                            <a
                                href={resolve(
                                    localizedHref(`/eggs?tag=${encodeURIComponent(ev.tag)}`) as "/"
                                )}
                                class="text-xs font-bold text-blurple-light hover:underline"
                            >
                                {m["events.explore_tag"]({ tag: ev.tag })} →
                            </a>
                        </article>
                    {/each}
                </div>
            {/if}
        </section>
    {/if}

    {#if data.upcoming.length > 0}
        <section class="grid gap-4">
            <h2 class="section-title">🗓️ {m["events.upcoming_heading"]()}</h2>
            <div class="compact-grid">
                {#each data.upcoming as ev (ev.id)}
                    {@const countdown = formatCountdown(ev.starts_at, nowMs)}
                    <article class="compact-card" style:--event-accent={ev.accent_color}>
                        <div class="flex flex-wrap items-center gap-2">
                            <h3 class="text-lg font-extrabold text-white">{ev.emoji} {ev.name}</h3>
                            <span
                                class="event-tag-pill"
                                style:border-color={ev.accent_color}
                                style:color={ev.accent_color}
                            >
                                #{ev.tag}
                            </span>
                        </div>
                        {#if ev.description}
                            <p class="text-sm text-gray-300">{ev.description}</p>
                        {/if}
                        <p class="text-xs font-semibold text-gray-300">
                            {m["events.starts_in"]({ time: countdown.label })} · {m[
                                "events.window_dates"
                            ]({
                                start: fmtDate(ev.starts_at),
                                end: fmtDate(ev.ends_at)
                            })}
                        </p>
                    </article>
                {/each}
            </div>
        </section>
    {/if}

    {#if data.ended.length > 0}
        <section class="grid gap-4">
            <h2 class="section-title">📜 {m["events.past_heading"]()}</h2>
            <div class="compact-grid">
                {#each data.ended as ev (ev.id)}
                    <article class="compact-card" style:--event-accent={ev.accent_color}>
                        <div class="flex flex-wrap items-center justify-between gap-2">
                            <h3 class="font-bold text-white">{ev.emoji} {ev.name}</h3>
                            <span class="text-xs font-semibold text-gray-400">#{ev.tag}</span>
                        </div>
                        <p class="text-xs text-gray-400">
                            {m["events.window_dates"]({
                                start: fmtDate(ev.starts_at),
                                end: fmtDate(ev.ends_at)
                            })}
                        </p>
                        <a
                            href={resolve(
                                localizedHref(`/eggs?tag=${encodeURIComponent(ev.tag)}`) as "/"
                            )}
                            class="text-xs font-bold text-blurple-light hover:underline"
                        >
                            {m["events.explore_tag"]({ tag: ev.tag })} →
                        </a>
                    </article>
                {/each}
            </div>
        </section>
    {/if}
</main>

<style lang="postcss">
    @reference "../../base.css";

    .shell {
        @apply mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pb-16 text-center sm:text-left;
    }

    .page-head {
        @apply flex flex-col items-center gap-4 sm:flex-row sm:flex-wrap sm:justify-between;

        h1 {
            @apply text-3xl font-extrabold text-white sm:text-4xl;
        }
    }

    .sub {
        @apply mt-1 text-sm text-gray-300 sm:text-base;
    }

    .section-title {
        @apply text-xl font-extrabold text-white;
    }

    .event-card {
        @apply grid gap-4 rounded-2xl border border-white/10 bg-mist-800/95 p-5 shadow-xl;
        border-top: 4px solid var(--event-accent, #f59e0b);
    }

    .event-head {
        @apply flex flex-col items-center gap-4 sm:flex-row sm:items-start sm:justify-between;
    }

    .event-tag-pill {
        @apply inline-flex items-center rounded-full border bg-black/35 px-2.5 py-0.5 text-xs font-bold;
    }

    .stats-row {
        @apply flex flex-wrap justify-center gap-2 sm:justify-start;
    }

    .stat-pill {
        @apply rounded-xl bg-black/35 px-3 py-1.5 text-xs font-bold text-gray-200;
    }

    .creator-list {
        @apply grid gap-2;
    }

    .creator-row {
        @apply flex items-center gap-3 rounded-xl bg-black/25 px-3.5 py-2 text-left;
    }

    .rank {
        @apply w-8 shrink-0 text-sm font-extrabold text-amber-300;
    }

    .creator-link {
        @apply inline-flex max-w-full items-center gap-2 text-sm font-semibold text-white hover:text-blurple-light hover:underline;
    }

    .avatar {
        @apply size-6 shrink-0 rounded-full object-cover;
    }

    .eggs-grid {
        @apply grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3;
    }

    .compact-grid {
        @apply grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3;
    }

    .compact-card {
        @apply grid gap-2 rounded-2xl border border-white/10 bg-mist-800/85 p-4 text-left shadow-lg;
        border-left: 4px solid var(--event-accent, #f59e0b);
    }

    .empty-box {
        @apply flex flex-col items-center justify-center gap-3 rounded-2xl border border-white/10 bg-mist-800/75 p-10 text-center;
    }

    .btn-primary {
        @apply cursor-pointer rounded-xl bg-blurple px-4 py-2 text-sm font-bold text-white hover:bg-blurple-dark;
    }

    .btn-muted {
        @apply cursor-pointer rounded-xl bg-mist-700 px-4 py-2 text-sm font-semibold text-gray-100 hover:bg-mist-600;
    }
</style>
