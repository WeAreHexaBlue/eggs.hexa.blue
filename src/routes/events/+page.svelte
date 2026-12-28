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
    import ActiveEventCard from "$lib/components/events/active-event-card.svelte";
    import PageHead from "$lib/components/page-head.svelte";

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

<main class="shell gap-6">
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
                <ActiveEventCard
                    {card}
                    {nowMs}
                    {mounted}
                    locale={currentLocale}
                    canVote={Boolean(data.viewerDiscordId)}
                />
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
                                    <span class="text-xs font-semibold text-gray-400">
                                        #{ev.tag}
                                    </span>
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

    .sub {
        @apply mt-1 text-sm text-gray-300 sm:text-base;
    }

    .section-title {
        @apply text-xl font-extrabold text-white;
    }

    .event-tag-pill {
        @apply inline-flex items-center rounded-full border bg-black/35 px-2.5 py-0.5 text-xs font-bold;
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
</style>
