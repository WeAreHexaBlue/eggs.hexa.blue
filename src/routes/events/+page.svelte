<script lang="ts">
    import { onMount } from "svelte";
    import { resolve } from "$app/paths";
    import { localizedHref, resolveLocalizedText } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import { getLocale } from "$lib/paraglide/runtime";
    import type { EventLocalizations } from "$lib/server/db/bot-schema";
    import { escapeDiscordMarkdown, hexToIntColor, truncateDiscordMarkdown } from "$lib/page-head";
    import { DISCORD_DISCOVERY_URL, formatCountdown } from "$lib/web-app";
    import banner from "$lib/assets/banner.png";
    import EggCard from "$lib/components/egg-card.svelte";
    import PageHead from "$lib/components/page-head.svelte";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";

    let { data } = $props();

    let nowMs = $state(Date.now());
    let mounted = $state(false);

    onMount(() => {
        mounted = true;
        nowMs = Date.now();
        const targetTimes = [
            ...data.activeCards.map((c) => Date.parse(c.event.ends_at)),
            ...data.extraActive.map((e) => Date.parse(e.ends_at)),
            ...data.upcoming.map((e) => Date.parse(e.starts_at))
        ].filter((t) => Number.isFinite(t) && t > nowMs);
        if (targetTimes.length === 0) return;
        const maxEndMs = Math.max(...targetTimes);
        const timer = setInterval(() => {
            nowMs = Date.now();
            if (nowMs >= maxEndMs) {
                clearInterval(timer);
            }
        }, 1000);
        return () => clearInterval(timer);
    });

    function fmtDate(iso: string): string {
        return mounted ? new Date(iso).toLocaleDateString() : iso.slice(0, 10);
    }

    const currentLocale = $derived(getLocale());
    const eventText = (ev: {
        name: string;
        description?: string | null;
        localizations?: EventLocalizations | null;
    }) => resolveLocalizedText(ev, currentLocale);

    const singleActive = $derived(data.activeCards.length === 1 ? data.activeCards[0] : null);
    const eventsEmbedTitle = $derived(
        singleActive
            ? `${singleActive.event.emoji} ${escapeDiscordMarkdown(eventText(singleActive.event).name)}`
            : m["events.title"]()
    );
    const eventsEmbedAccent = $derived(
        data.activeCards.length > 0
            ? hexToIntColor(data.activeCards[0].event.accent_color)
            : undefined
    );
    const eventsEmbedDescription = $derived.by(() => {
        if (singleActive) {
            const evText = eventText(singleActive.event);
            const body = evText.description
                ? truncateDiscordMarkdown(escapeDiscordMarkdown(evText.description), 240)
                : m["events.embed.active_fallback"]({ tag: singleActive.event.tag });
            return `${body}\n-# #${singleActive.event.tag} · ${m["events.stats_eggs"]({ count: singleActive.total_eggs })} · ${m["events.stats_creators"]({ count: singleActive.participant_count })}`;
        }
        if (data.activeCards.length > 1) {
            return m["events.embed.active_multiple"]({
                count: String(data.activeCards.length + data.extraActive.length),
                events: data.activeCards
                    .map(
                        (c) =>
                            `${c.event.emoji} **${escapeDiscordMarkdown(eventText(c.event).name)}** (#${c.event.tag})`
                    )
                    .join(", ")
            });
        }
        return m["events.embed.description"]();
    });
    const eventsPrimaryButton = $derived(
        singleActive
            ? {
                  label: m["events.explore_tag"]({ tag: singleActive.event.tag }),
                  url: resolve(
                      localizedHref(
                          `/eggs?tag=${encodeURIComponent(singleActive.event.tag)}`
                      ) as "/"
                  )
              }
            : {
                  label: m["events.embed.view_events"](),
                  url: resolve(localizedHref("/events") as "/")
              }
    );
    const eventsButtons = $derived(
        singleActive
            ? [
                  {
                      label: m["events.battle_tag"]({ tag: singleActive.event.tag }),
                      url: resolve(
                          localizedHref(
                              `/battles?tag=${encodeURIComponent(singleActive.event.tag)}`
                          ) as "/"
                      )
                  },
                  { label: m["home.embed.explore"](), url: resolve(localizedHref("/eggs") as "/") },
                  {
                      label: m["nav.leaderboards"](),
                      url: resolve(localizedHref("/leaderboards") as "/")
                  },
                  { label: m["home.embed.add"](), url: DISCORD_DISCOVERY_URL }
              ]
            : [
                  { label: m["home.embed.explore"](), url: resolve(localizedHref("/eggs") as "/") },
                  { label: m["nav.battles"](), url: resolve(localizedHref("/battles") as "/") },
                  {
                      label: m["nav.leaderboards"](),
                      url: resolve(localizedHref("/leaderboards") as "/")
                  },
                  { label: m["home.embed.add"](), url: DISCORD_DISCOVERY_URL }
              ]
    );
</script>

<svelte:head>
    <title>{m["events.page_title"]()}</title>
</svelte:head>

<PageHead
    title={m["events.page_title"]()}
    embedTitle={eventsEmbedTitle}
    description={eventsEmbedDescription}
    accentColor={eventsEmbedAccent}
    images={[banner]}
    primaryButton={eventsPrimaryButton}
    buttons={eventsButtons}
/>

<main class="shell">
    <header class="page-head">
        <div>
            <h1>{m["events.title"]()}</h1>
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
            <h2 class="section-title">{m["events.active_heading"]()}</h2>

            {#each data.activeCards as card (card.event.id)}
                {@const countdown = formatCountdown(card.event.ends_at, nowMs)}
                {@const evText = eventText(card.event)}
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
                                {m["events.battle_tag"]({ tag: card.event.tag })}
                            </a>
                        </div>
                    </div>

                    <p class="stats-inline">
                        {m["events.stats_eggs"]({ count: card.total_eggs })}
                        · {m["events.stats_creators"]({ count: card.participant_count })}
                    </p>

                    <div
                        class="grid grid-cols-1 gap-6 border-t border-white/10 pt-4 lg:grid-cols-2"
                    >
                        <div class="grid content-start gap-4">
                            <h4 class="text-xs font-bold tracking-wide text-gray-400 uppercase">
                                {m["events.top_creators"]()}
                            </h4>
                            {#if card.top_creators.length === 0}
                                <p class="text-sm text-gray-400">
                                    {m["events.no_entries"]({ tag: card.event.tag })}
                                </p>
                            {:else}
                                <ol class="creator-list">
                                    {#each card.top_creators as entry (entry.key)}
                                        <li class="list-none">
                                            {#if entry.profile?.linkable && entry.profile.id}
                                                <a
                                                    href={resolve(
                                                        localizedHref(
                                                            `/users/${entry.profile.id}`
                                                        ) as "/"
                                                    )}
                                                    class="creator-row clickable"
                                                >
                                                    <span class="rank">#{entry.rank}</span>
                                                    <span class="creator-identity">
                                                        {#if entry.profile.avatarUrl}
                                                            <img
                                                                src={entry.profile.avatarUrl}
                                                                width="24"
                                                                height="24"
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
                                                    </span>
                                                    <span class="text-xs font-bold text-gray-200">
                                                        {m["events.creator_score"]({
                                                            eggs: entry.egg_count,
                                                            votes: entry.total_votes
                                                        })}
                                                    </span>
                                                    <span class="text-gray-400" aria-hidden="true"
                                                        >›</span
                                                    >
                                                </a>
                                            {:else}
                                                <div class="creator-row">
                                                    <span class="rank">#{entry.rank}</span>
                                                    <span
                                                        class="min-w-0 flex-1 text-sm text-gray-400"
                                                    >
                                                        {entry.profile?.displayName ??
                                                            m["app.common.private_user"]()}
                                                    </span>
                                                    <span class="text-xs font-bold text-gray-200">
                                                        {m["events.creator_score"]({
                                                            eggs: entry.egg_count,
                                                            votes: entry.total_votes
                                                        })}
                                                    </span>
                                                </div>
                                            {/if}
                                        </li>
                                    {/each}
                                </ol>
                            {/if}
                        </div>

                        <div class="grid content-start gap-4">
                            <h4 class="text-xs font-bold tracking-wide text-gray-400 uppercase">
                                {m["events.top_collectors"]()}
                            </h4>
                            {#if card.top_collectors.length === 0}
                                <p class="text-sm text-gray-400">
                                    {m["events.no_collections"]()}
                                </p>
                            {:else}
                                <ol class="creator-list">
                                    {#each card.top_collectors as entry (entry.key)}
                                        <li class="list-none">
                                            {#if entry.profile?.linkable && entry.profile.id}
                                                <a
                                                    href={resolve(
                                                        localizedHref(
                                                            `/users/${entry.profile.id}`
                                                        ) as "/"
                                                    )}
                                                    class="creator-row clickable"
                                                >
                                                    <span class="rank">#{entry.rank}</span>
                                                    <span class="creator-identity">
                                                        {#if entry.profile.avatarUrl}
                                                            <img
                                                                src={entry.profile.avatarUrl}
                                                                width="24"
                                                                height="24"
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
                                                    </span>
                                                    <span class="text-xs font-bold text-gray-200">
                                                        {m["events.collector_score"]({
                                                            count: entry.collected_count
                                                        })}
                                                    </span>
                                                    <span class="text-gray-400" aria-hidden="true"
                                                        >›</span
                                                    >
                                                </a>
                                            {:else}
                                                <div class="creator-row">
                                                    <span class="rank">#{entry.rank}</span>
                                                    <span
                                                        class="min-w-0 flex-1 text-sm text-gray-400"
                                                    >
                                                        {entry.profile?.displayName ??
                                                            m["app.common.private_user"]()}
                                                    </span>
                                                    <span class="text-xs font-bold text-gray-200">
                                                        {m["events.collector_score"]({
                                                            count: entry.collected_count
                                                        })}
                                                    </span>
                                                </div>
                                            {/if}
                                        </li>
                                    {/each}
                                </ol>
                            {/if}
                        </div>

                        <div class="grid content-start gap-4">
                            <h4 class="text-xs font-bold tracking-wide text-gray-400 uppercase">
                                {m["events.top_servers_collected_in"]()}
                            </h4>
                            {#if card.top_servers_collected_in.length === 0}
                                <p class="text-sm text-gray-400">
                                    {m["events.no_servers"]()}
                                </p>
                            {:else}
                                <ol class="creator-list">
                                    {#each card.top_servers_collected_in as entry (entry.guild_id)}
                                        <li class="list-none">
                                            <a
                                                href={resolve(
                                                    localizedHref(
                                                        `/servers/${entry.guild_id}`
                                                    ) as "/"
                                                )}
                                                class="creator-row clickable"
                                            >
                                                <span class="rank">#{entry.rank}</span>
                                                <span class="creator-identity">
                                                    {#if entry.guild?.iconUrl}
                                                        <img
                                                            src={entry.guild.iconUrl}
                                                            width="24"
                                                            height="24"
                                                            alt=""
                                                            class="avatar"
                                                            referrerpolicy="no-referrer"
                                                        />
                                                    {/if}
                                                    <span class="truncate">
                                                        {entry.guild?.name ??
                                                            `Server #${entry.guild_id.slice(-4)}`}
                                                    </span>
                                                    {#if entry.boost_count > 0}
                                                        <span
                                                            class="text-xs font-bold text-sky-300"
                                                            title={m["servers.boost_supported"]()}
                                                        >
                                                            💎{entry.boost_count >= 2
                                                                ? ` ×${entry.boost_count}`
                                                                : ""}
                                                        </span>
                                                    {/if}
                                                </span>
                                                <span class="text-xs font-bold text-gray-200">
                                                    {m["events.server_collected_in_score"]({
                                                        count: entry.collections_count
                                                    })}
                                                </span>
                                                <span class="text-gray-400" aria-hidden="true"
                                                    >›</span
                                                >
                                            </a>
                                        </li>
                                    {/each}
                                </ol>
                            {/if}
                        </div>

                        <div class="grid content-start gap-4">
                            <h4 class="text-xs font-bold tracking-wide text-gray-400 uppercase">
                                {m["events.top_servers_origin_collected"]()}
                            </h4>
                            {#if card.top_servers_origin_collected.length === 0}
                                <p class="text-sm text-gray-400">
                                    {m["events.no_servers"]()}
                                </p>
                            {:else}
                                <ol class="creator-list">
                                    {#each card.top_servers_origin_collected as entry (entry.guild_id)}
                                        <li class="list-none">
                                            <a
                                                href={resolve(
                                                    localizedHref(
                                                        `/servers/${entry.guild_id}`
                                                    ) as "/"
                                                )}
                                                class="creator-row clickable"
                                            >
                                                <span class="rank">#{entry.rank}</span>
                                                <span class="creator-identity">
                                                    {#if entry.guild?.iconUrl}
                                                        <img
                                                            src={entry.guild.iconUrl}
                                                            width="24"
                                                            height="24"
                                                            alt=""
                                                            class="avatar"
                                                            referrerpolicy="no-referrer"
                                                        />
                                                    {/if}
                                                    <span class="truncate">
                                                        {entry.guild?.name ??
                                                            `Server #${entry.guild_id.slice(-4)}`}
                                                    </span>
                                                    {#if entry.boost_count > 0}
                                                        <span
                                                            class="text-xs font-bold text-sky-300"
                                                            title={m["servers.boost_supported"]()}
                                                        >
                                                            💎{entry.boost_count >= 2
                                                                ? ` ×${entry.boost_count}`
                                                                : ""}
                                                        </span>
                                                    {/if}
                                                </span>
                                                <span class="text-xs font-bold text-gray-200">
                                                    {m["events.server_origin_score"]({
                                                        collections: entry.collections_count,
                                                        eggs: entry.egg_count
                                                    })}
                                                </span>
                                                <span class="text-gray-400" aria-hidden="true"
                                                    >›</span
                                                >
                                            </a>
                                        </li>
                                    {/each}
                                </ol>
                            {/if}
                        </div>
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
                                        canVote={Boolean(data.viewerDiscordId)}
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
            {/each}

            {#if data.extraActive.length > 0}
                <div class="compact-grid">
                    {#each data.extraActive as ev (ev.id)}
                        <a
                            href={resolve(
                                localizedHref(`/eggs?tag=${encodeURIComponent(ev.tag)}`) as "/"
                            )}
                            class="compact-card clickable"
                        >
                            <div class="flex items-center justify-between gap-2">
                                <div class="flex min-w-0 flex-wrap items-center gap-2">
                                    <h3 class="font-bold text-white">
                                        {ev.emoji}
                                        {eventText(ev).name}
                                    </h3>
                                    <span class="text-xs font-semibold text-gray-400"
                                        >#{ev.tag}</span
                                    >
                                </div>
                                <span class="text-gray-400" aria-hidden="true">›</span>
                            </div>
                        </a>
                    {/each}
                </div>
            {/if}
        </section>
    {/if}

    {#if data.upcoming.length > 0}
        <section class="grid gap-4">
            <h2 class="section-title">{m["events.upcoming_heading"]()}</h2>
            <div class="compact-grid">
                {#each data.upcoming as ev (ev.id)}
                    {@const countdown = formatCountdown(ev.starts_at, nowMs)}
                    {@const evText = eventText(ev)}
                    <article class="compact-card">
                        <div class="flex flex-wrap items-center gap-2">
                            <h3 class="text-lg font-extrabold text-white">
                                {ev.emoji}
                                {evText.name}
                            </h3>
                            <span
                                class="event-tag-pill"
                                style:border-color={ev.accent_color}
                                style:color={ev.accent_color}
                            >
                                #{ev.tag}
                            </span>
                        </div>
                        {#if evText.description}
                            <p class="text-sm text-gray-300">{evText.description}</p>
                        {/if}
                        <p class="text-xs font-medium text-gray-400">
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
            <h2 class="section-title">{m["events.past_heading"]()}</h2>
            <div class="compact-grid">
                {#each data.ended as ev (ev.id)}
                    <a
                        href={resolve(
                            localizedHref(`/eggs?tag=${encodeURIComponent(ev.tag)}`) as "/"
                        )}
                        class="compact-card clickable"
                    >
                        <div class="flex items-center justify-between gap-2">
                            <div class="flex min-w-0 flex-wrap items-center gap-2">
                                <h3 class="font-bold text-white">
                                    {ev.emoji}
                                    {eventText(ev).name}
                                </h3>
                                <span class="text-xs font-semibold text-gray-400">#{ev.tag}</span>
                            </div>
                            <span class="text-gray-400" aria-hidden="true">›</span>
                        </div>
                        <p class="text-xs text-gray-400">
                            {m["events.window_dates"]({
                                start: fmtDate(ev.starts_at),
                                end: fmtDate(ev.ends_at)
                            })}
                        </p>
                    </a>
                {/each}
            </div>
        </section>
    {/if}
</main>

<style lang="postcss">
    @reference "../../base.css";

    .shell {
        @apply mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pb-16 text-left;
    }

    .page-head {
        @apply flex flex-wrap items-center justify-between gap-4;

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

    .creator-list {
        @apply m-0 grid list-none gap-2 p-0;

        li {
            @apply list-none;
        }
    }

    .creator-row {
        @apply flex items-center gap-3 rounded-xl bg-black/25 px-3.5 py-2 text-left;

        &.clickable {
            @apply cursor-pointer transition hover:bg-white/10;
        }
    }

    .rank {
        @apply w-8 shrink-0 text-sm font-extrabold text-amber-300;
    }

    .creator-identity {
        @apply inline-flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold text-white;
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

        &.clickable {
            @apply cursor-pointer transition hover:border-blurple-light/60;
        }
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
