<script lang="ts">
    import { onMount, untrack } from "svelte";
    import { afterNavigate, goto, invalidate, invalidateAll } from "$app/navigation";
    import { resolve } from "$app/paths";
    import { page } from "$app/state";
    import { SvelteURLSearchParams } from "svelte/reactivity";
    import type { Snapshot } from "./$types";
    import { readApiError } from "$lib/api-error";
    import { signInWithDiscord } from "$lib/auth-client";
    import { hasPlayingVideo, startAutoRefresh, type AutoRefreshHandle } from "$lib/auto-refresh";
    import { localizedHref, ratingLabel, resolveLocalizedText } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import { getLocale } from "$lib/paraglide/runtime";
    import type {
        ClaimDailyPayload,
        DailyStatusPayload,
        RerollDailyPayload
    } from "$lib/server/services/daily";
    import type { SerializedEgg } from "$lib/server/services/eggs";
    import type { WebUserProfile } from "$lib/server/web-profiles";
    import { formatTagQuery, hasTagQueryTerms, type TagQuery } from "$lib/tags";
    import {
        EGG_SORT_OPTIONS,
        formatCountdown,
        setDailyCollapsedCookie,
        setExplicitCookie,
        type EggSortOption
    } from "$lib/web-app";
    import EggCard from "$lib/components/egg-card.svelte";
    import ExplicitGateModal from "$lib/components/explicit-gate-modal.svelte";
    import PageHead from "$lib/components/page-head.svelte";
    import TabBar from "$lib/components/tab-bar.svelte";
    import banner from "$lib/assets/banner.png";
    import { escapeDiscordMarkdown, hexToIntColor } from "$lib/page-head";
    import { DISCORD_DISCOVERY_URL } from "$lib/web-app";

    let { data } = $props();

    let explicitModalOpen = $state(false);
    let rolling = $state(false);
    let rollError = $state<string | null>(null);
    let rolledEgg = $state<SerializedEgg | null>(null);
    let rolledCreatorProfile = $state<WebUserProfile | null>(null);
    let rolledCollected = $state(false);
    let rollRating = $state<string>("");
    let cooldownUntil = $state(0);
    let nowMs = $state(Date.now());

    // Daily Egg state
    let dailyCollapsedOverride = $state<boolean | null>(null);
    const dailyCollapsed = $derived(dailyCollapsedOverride ?? data.dailyCollapsed);
    let dailyOverride = $state<DailyStatusPayload | null>(null);
    let dailyClaiming = $state(false);
    let dailyRerolling = $state(false);
    let dailyError = $state<string | null>(null);
    let dailyNotice = $state<string | null>(null);
    let dailyNowMs = $state(Date.now());
    let dailyLastResetDay = "";

    function toggleDailyCollapsed() {
        const next = !dailyCollapsed;
        dailyCollapsedOverride = next;
        setDailyCollapsedCookie(next);
    }

    const daily = $derived(dailyOverride ?? data.daily);
    const dailyCountdown = $derived(
        daily?.status.claimed_today ? formatCountdown(daily.status.next_reset_at, dailyNowMs) : null
    );

    $effect(() => {
        void data.daily;
        if (untrack(() => !dailyClaiming && !dailyRerolling)) {
            dailyOverride = null;
        }
    });

    $effect(() => {
        const status = daily?.status;
        if (!status?.claimed_today) return;
        dailyNowMs = Date.now();
        const timer = setInterval(() => {
            dailyNowMs = Date.now();
            if (
                formatCountdown(status.next_reset_at, dailyNowMs).ended &&
                dailyLastResetDay !== status.today_utc
            ) {
                const pendingDay = status.today_utc;
                void invalidate("app:eggs").then(() => {
                    dailyLastResetDay = pendingDay;
                    dailyNotice = null;
                });
            }
        }, 1000);
        return () => clearInterval(timer);
    });

    // Instant filter/search state synced safely with server load data
    let searchQuery = $state("");
    let filterRating = $state("");
    let filterLang = $state("");
    let filterTag = $state("");
    let filterSort = $state<EggSortOption>("newest");
    let filterEggboard = $state(false);
    let filterSecret = $state(false);

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let inFlightNav = $state(0);
    let lastServerKey = "";
    let lastTab = "";

    $effect(() => {
        const key = `${data.tab}|${data.q}|${data.rating}|${data.lang}|${data.tag}|${data.eggboardOnly}|${data.secretOnly}|${data.sort}`;
        if (key === lastServerKey) return;

        const tabChanged = data.tab !== lastTab;
        lastTab = data.tab;
        lastServerKey = key;

        if (tabChanged || inFlightNav === 0) {
            filterRating = data.rating;
            filterLang = data.lang;
            filterSort = data.sort;
            filterEggboard = data.eggboardOnly;
            filterSecret = data.secretOnly;
        }

        if (
            tabChanged ||
            data.q === searchQuery.trim() ||
            (debounceTimer === null && inFlightNav === 0)
        ) {
            searchQuery = data.q;
        }

        if (
            tabChanged ||
            data.tag === filterTag.trim() ||
            (debounceTimer === null && inFlightNav === 0)
        ) {
            filterTag = data.tag;
        }
    });

    $effect(() => {
        if (!data.showExplicit) {
            if (rollRating === "EXPLICIT") rollRating = "";
            if (rolledEgg?.rating === "EXPLICIT") {
                rolledEgg = null;
                rolledCreatorProfile = null;
                rolledCollected = false;
            }
        }
    });

    $effect(() => {
        return () => {
            if (debounceTimer) {
                clearTimeout(debounceTimer);
                debounceTimer = null;
            }
        };
    });

    let refresher: AutoRefreshHandle | null = null;

    onMount(() => {
        refresher = startAutoRefresh({
            intervalMs: 30_000,
            minVisibilityGapMs: 15_000,
            shouldPause: () =>
                explicitModalOpen ||
                rolling ||
                dailyClaiming ||
                dailyRerolling ||
                inFlightNav > 0 ||
                debounceTimer !== null ||
                data.needsSignIn ||
                searchQuery.trim() !== data.q ||
                filterTag.trim() !== data.tag ||
                hasPlayingVideo(),
            refresh: () => invalidate("app:eggs")
        });
        return () => {
            refresher?.stop();
            refresher = null;
        };
    });

    afterNavigate(() => {
        refresher?.reset();
    });

    interface EggsPageSnapshot {
        rolledEgg: SerializedEgg | null;
        rolledCreatorProfile: WebUserProfile | null;
        rolledCollected: boolean;
        rollRating: string;
    }

    export const snapshot: Snapshot<EggsPageSnapshot> = {
        capture: () => ({
            rolledEgg: $state.snapshot(rolledEgg),
            rolledCreatorProfile: $state.snapshot(rolledCreatorProfile),
            rolledCollected,
            rollRating
        }),
        restore: (value) => {
            rolledEgg = value.rolledEgg;
            rolledCreatorProfile = value.rolledCreatorProfile;
            rolledCollected = value.rolledCollected;
            rollRating = value.rollRating;
        }
    };

    const hasActiveFilters = $derived(
        Boolean(
            searchQuery.trim() ||
            filterRating ||
            filterLang ||
            filterTag.trim() ||
            filterEggboard ||
            (data.tab !== "explore" && filterSecret) ||
            filterSort !== "newest"
        )
    );

    $effect(() => {
        if (cooldownUntil <= Date.now()) return;
        const timer = setInterval(() => {
            nowMs = Date.now();
            if (nowMs >= cooldownUntil) {
                clearInterval(timer);
            }
        }, 250);
        return () => clearInterval(timer);
    });

    const cooldownSeconds = $derived(
        cooldownUntil > nowMs ? Math.ceil((cooldownUntil - nowMs) / 1000) : 0
    );

    async function claimDaily() {
        if (dailyClaiming || !data.viewerDiscordId) return;
        dailyClaiming = true;
        dailyError = null;
        dailyNotice = null;
        try {
            const res = await fetch("/api/v1/daily/claim", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ is_nsfw: data.showExplicit })
            });
            if (!res.ok) {
                const err = await readApiError(res, "Could not claim today's Daily Egg.");
                dailyError = err.message;
                return;
            }
            const body = (await res.json()) as ClaimDailyPayload;
            if (!body.egg && !body.already_claimed && !body.egg_redacted) {
                dailyError = m["eggs.daily.no_eggs"]();
                return;
            }
            dailyOverride = {
                status: body.status,
                egg: body.egg,
                egg_redacted: body.egg_redacted,
                creator_profile: body.creator_profile
            };
            const notes: string[] = [];
            if (!body.already_claimed && body.freezes_consumed > 0) {
                notes.push(m["eggs.daily.freeze_used"]({ count: String(body.freezes_consumed) }));
            }
            if (!body.already_claimed && body.is_milestone) {
                notes.push(m["eggs.daily.milestone_hit"]({ streak: String(body.status.streak) }));
            }
            dailyNotice = notes.length > 0 ? notes.join(" ") : null;
            if (body.collected && data.tab === "collected") {
                void invalidate("app:eggs");
            }
        } catch {
            dailyError = "Could not claim today's Daily Egg.";
        } finally {
            dailyClaiming = false;
        }
    }

    async function rerollDaily() {
        if (dailyRerolling || !daily?.status.can_reroll) return;
        dailyRerolling = true;
        dailyError = null;
        try {
            const res = await fetch("/api/v1/daily/reroll", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    is_nsfw: data.showExplicit,
                    expected_date: daily.status.today_utc
                })
            });
            if (!res.ok) {
                const err = await readApiError(res, "Could not reroll today's Daily Egg.");
                dailyError = err.message;
                return;
            }
            const body = (await res.json()) as RerollDailyPayload;
            dailyOverride = {
                status: body.status,
                egg: body.egg,
                egg_redacted: null,
                creator_profile: body.creator_profile
            };
            dailyNotice = m["eggs.daily.rerolled_notice"]({
                id: String(body.swapped_out_egg_id)
            });
            if (data.tab === "collected") {
                void invalidate("app:eggs");
            }
        } catch {
            dailyError = "Could not reroll today's Daily Egg.";
        } finally {
            dailyRerolling = false;
        }
    }

    async function rollRandomEgg() {
        if (rolling || cooldownSeconds > 0) return;
        rolling = true;
        rollError = null;
        try {
            const res = await fetch("/api/v1/eggs/random", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    is_nsfw: data.showExplicit,
                    rating: rollRating || null,
                    exclude_ids: rolledEgg ? [rolledEgg.id] : undefined
                })
            });
            if (!res.ok) {
                const err = await readApiError(res, "Could not roll an Egg.");
                if (res.status === 429 && err.retryAfterMs) {
                    cooldownUntil = Date.now() + err.retryAfterMs;
                    nowMs = Date.now();
                }
                rollError = err.message;
                return;
            }
            const body = (await res.json()) as {
                egg?: SerializedEgg;
                creator_profile?: WebUserProfile | null;
                collected?: boolean;
                cooldown_ms?: number;
            };
            if (body.egg) {
                rolledEgg = body.egg;
                rolledCreatorProfile = body.creator_profile ?? null;
                rolledCollected = Boolean(body.collected);
            }
            if (body.cooldown_ms) {
                cooldownUntil = Date.now() + body.cooldown_ms;
                nowMs = Date.now();
            }
        } catch {
            rollError = "Could not roll an Egg.";
        } finally {
            rolling = false;
        }
    }

    async function toggleExplicit() {
        if (data.showExplicit) {
            setExplicitCookie(false);
            await invalidateAll();
        } else {
            explicitModalOpen = true;
        }
    }

    function tabHref(nextTab: "explore" | "collected" | "created" | "favorites"): string {
        const params = new SvelteURLSearchParams();
        if (nextTab !== "explore") params.set("tab", nextTab);
        const query = params.toString();
        return localizedHref(query ? `/eggs?${query}` : "/eggs");
    }

    function buildFilterHref(nextPage = 1): string {
        const params = new SvelteURLSearchParams();
        if (data.tab !== "explore") params.set("tab", data.tab);
        const qTrimmed = searchQuery.trim();
        if (qTrimmed) params.set("q", qTrimmed);
        if (filterRating) params.set("rating", filterRating);
        if (filterLang) params.set("lang", filterLang);
        const tagTrimmed = filterTag.trim();
        if (tagTrimmed) params.set("tag", tagTrimmed);
        if (filterEggboard) params.set("eggboard", "1");
        if (data.tab !== "explore" && filterSecret) params.set("secret", "1");
        if (filterSort !== "newest") params.set("sort", filterSort);
        if (nextPage > 1) params.set("page", String(nextPage));
        const qs = params.toString();
        return localizedHref(qs ? `/eggs?${qs}` : "/eggs");
    }

    function pageHref(nextPage: number): string {
        const params = new SvelteURLSearchParams();
        if (data.tab !== "explore") params.set("tab", data.tab);
        if (data.q) params.set("q", data.q);
        if (data.rating) params.set("rating", data.rating);
        if (data.lang) params.set("lang", data.lang);
        if (data.tag) params.set("tag", data.tag);
        if (data.eggboardOnly) params.set("eggboard", "1");
        if (data.secretOnly) params.set("secret", "1");
        if (data.sort !== "newest") params.set("sort", data.sort);
        if (nextPage > 1) params.set("page", String(nextPage));
        const qs = params.toString();
        return localizedHref(qs ? `/eggs?${qs}` : "/eggs");
    }

    async function applyFilters(opts: { replaceState?: boolean } = {}) {
        if (debounceTimer) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
        }
        const target = resolve(buildFilterHref(1) as "/");
        if (target === `${page.url.pathname}${page.url.search}`) return;

        inFlightNav += 1;
        try {
            await goto(target, {
                keepFocus: true,
                noScroll: true,
                replaceState: opts.replaceState ?? true
            });
        } finally {
            inFlightNav = Math.max(0, inFlightNav - 1);
        }
    }

    function handleSearchInput() {
        if (debounceTimer) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
        }
        if (searchQuery.trim() === "" && filterTag.trim() === "") {
            void applyFilters({ replaceState: true });
            return;
        }
        debounceTimer = setTimeout(() => {
            debounceTimer = null;
            void applyFilters({ replaceState: true });
        }, 150);
    }

    function sortLabel(opt: EggSortOption): string {
        if (opt === "oldest") return m["eggs.filters.sort_oldest"]();
        if (opt === "top_voted") return m["eggs.filters.sort_top_voted"]();
        if (opt === "most_collected") return m["eggs.filters.sort_most_collected"]();
        return m["eggs.filters.sort_newest"]();
    }

    const currentLocale = $derived(getLocale());

    async function signInHere() {
        await signInWithDiscord(pageHref(data.page));
    }

    function removeTagTerm(bucket: "include" | "anyOf" | "exclude", value: string) {
        const next: TagQuery = {
            include: data.tagQuery.include.filter((t) => !(bucket === "include" && t === value)),
            anyOf: data.tagQuery.anyOf.filter((t) => !(bucket === "anyOf" && t === value)),
            exclude: data.tagQuery.exclude.filter((t) => !(bucket === "exclude" && t === value)),
            invalid: []
        };
        filterTag = formatTagQuery(next);
        void applyFilters({ replaceState: true });
    }

    function clearFilters() {
        if (debounceTimer) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
        }
        searchQuery = "";
        filterRating = "";
        filterLang = "";
        filterTag = "";
        filterSort = "newest";
        filterEggboard = false;
        filterSecret = false;
        void goto(resolve(tabHref(data.tab) as "/"), { noScroll: true });
    }

    const isTagExplore = $derived(
        data.tab === "explore" && hasTagQueryTerms(data.tagQuery) && !data.q
    );
    const tabItems = $derived([
        { key: "explore", label: m["eggs.tabs.explore"](), href: tabHref("explore") },
        { key: "collected", label: m["eggs.tabs.collected"](), href: tabHref("collected") },
        {
            key: "favorites",
            label: `★ ${m["eggs.tabs.favorites"]()}`,
            href: tabHref("favorites")
        },
        { key: "created", label: m["eggs.tabs.created"](), href: tabHref("created") }
    ]);
    const activeTagEvent = $derived(
        isTagExplore ? (data.activeEvents.find((ev) => ev.tag === data.tag) ?? null) : null
    );
    const eggsPageTitle = $derived(
        isTagExplore
            ? m["eggs.embed.tag_title"]({ tag: data.tag })
            : `${m["eggs.title"]()} - Server Eggs`
    );
    const eggsEmbedTitle = $derived(
        isTagExplore
            ? m["eggs.embed.tag_heading"]({ tag: escapeDiscordMarkdown(data.tag) })
            : m["eggs.title"]()
    );
    const eggsEmbedDescription = $derived(
        isTagExplore
            ? m["eggs.embed.tag_description"]({
                  tag: escapeDiscordMarkdown(data.tag),
                  count: data.total
              })
            : m["eggs.embed.description"]()
    );
    const eggsEmbedAccent = $derived(
        activeTagEvent ? hexToIntColor(activeTagEvent.accent_color) : undefined
    );
    const eggsEmbedPrimaryUrl = $derived(
        isTagExplore
            ? resolve(localizedHref(`/eggs?tag=${encodeURIComponent(data.tag)}`) as "/")
            : resolve(localizedHref("/eggs") as "/")
    );
</script>

<svelte:head>
    <title>{eggsPageTitle}</title>
</svelte:head>

<PageHead
    title={eggsPageTitle}
    embedTitle={eggsEmbedTitle}
    description={eggsEmbedDescription}
    accentColor={eggsEmbedAccent}
    images={[banner]}
    primaryButton={{ label: m["eggs.embed.browse"](), url: eggsEmbedPrimaryUrl }}
    buttons={[
        { label: m["nav.battles"](), url: resolve(localizedHref("/battles") as "/") },
        { label: m["nav.leaderboards"](), url: resolve(localizedHref("/leaderboards") as "/") },
        { label: m["nav.servers"](), url: resolve(localizedHref("/servers") as "/") },
        { label: m["home.embed.add"](), url: DISCORD_DISCOVERY_URL }
    ]}
/>

<ExplicitGateModal open={explicitModalOpen} onClose={() => (explicitModalOpen = false)} />

<main class="shell">
    <header class="page-head">
        <h1>{m["eggs.title"]()}</h1>
        <button
            type="button"
            class="explicit-toggle"
            class:active={data.showExplicit}
            onclick={toggleExplicit}
        >
            {data.showExplicit ? m["explicit.disable_btn"]() : m["explicit.enable_btn"]()}
        </button>
    </header>

    <TabBar items={tabItems} activeKey={data.tab} ariaLabel="Egg views" />

    {#if data.tab === "explore"}
        <div
            class="explore-tools"
            class:expanded={Boolean(
                rolledEgg || (!dailyCollapsed && daily?.status.claimed_today && daily.egg)
            )}
        >
            <section class="tool-panel" class:collapsed={dailyCollapsed}>
                <div class="daily-header-row">
                    <div class="tool-title-block">
                        <h2>{m["eggs.daily.title"]()}</h2>
                        {#if daily}
                            <p class="tool-meta">
                                {m["eggs.daily.streak_pill"]({
                                    streak: String(daily.status.streak)
                                })}
                                {#if daily.status.best_streak > daily.status.streak}
                                    · {m["eggs.daily.best_pill"]({
                                        best: String(daily.status.best_streak)
                                    })}
                                {/if}
                                {#if daily.status.is_supporter}
                                    · {m["eggs.daily.freeze_pill"]({
                                        remaining: String(daily.status.freezes_remaining),
                                        max: String(daily.status.freezes_max)
                                    })}
                                {/if}
                                {#if dailyCollapsed && daily.status.claimed_today}
                                    · {m["eggs.daily.claimed_pill"]()}
                                    {#if dailyCountdown}
                                        · {dailyCountdown.label}
                                    {/if}
                                {/if}
                            </p>
                        {/if}
                    </div>
                    <button
                        type="button"
                        class="collapse-btn"
                        aria-expanded={!dailyCollapsed}
                        aria-controls="daily-egg-body"
                        onclick={toggleDailyCollapsed}
                    >
                        <span>
                            {dailyCollapsed ? m["eggs.daily.expand"]() : m["eggs.daily.collapse"]()}
                        </span>
                        <span aria-hidden="true">{dailyCollapsed ? "▸" : "▾"}</span>
                    </button>
                </div>

                {#if !dailyCollapsed}
                    <div id="daily-egg-body" class="daily-body">
                        <p class="tool-desc">
                            {#if !data.viewerDiscordId}
                                {m["eggs.daily.signin_desc"]()}
                            {:else if daily?.status.is_supporter}
                                {m["eggs.daily.desc_supporter"]()}
                            {:else}
                                {m["eggs.daily.desc"]()}
                            {/if}
                        </p>

                        {#if !data.viewerDiscordId}
                            <div class="tool-controls">
                                <button type="button" class="roll-btn" onclick={signInHere}>
                                    {m["app.common.sign_in_cta"]()}
                                </button>
                            </div>
                        {:else if daily}
                            {#if !daily.status.claimed_today}
                                {#if daily.status.next_claim_is_milestone || daily.status.freezes_needed > 0}
                                    <div class="roll-banners">
                                        {#if daily.status.next_claim_is_milestone}
                                            <span class="pill-secret">
                                                {m["eggs.daily.milestone_pill"]({
                                                    streak: String(daily.status.next_claim_streak),
                                                    chance: String(
                                                        Math.round(
                                                            daily.status.next_claim_secret_chance *
                                                                100
                                                        )
                                                    )
                                                })}
                                            </span>
                                        {/if}
                                        {#if daily.status.freezes_needed > 0}
                                            <span class="pill-supporter">
                                                {m["eggs.daily.freeze_needed"]({
                                                    count: String(daily.status.freezes_needed)
                                                })}
                                            </span>
                                        {/if}
                                    </div>
                                {/if}
                                <div class="tool-controls">
                                    <button
                                        type="button"
                                        class="roll-btn"
                                        disabled={dailyClaiming}
                                        onclick={claimDaily}
                                    >
                                        {dailyClaiming
                                            ? m["eggs.daily.claiming"]()
                                            : m["eggs.daily.claim_btn"]()}
                                    </button>
                                </div>
                            {:else}
                                <div class="daily-claimed-bar">
                                    {#if dailyCountdown}
                                        <span class="tool-meta">
                                            {m["eggs.daily.reset_in"]({
                                                time: dailyCountdown.label
                                            })}
                                        </span>
                                    {/if}
                                    {#if daily.status.can_reroll}
                                        <button
                                            type="button"
                                            class="btn-diamond-sm"
                                            disabled={dailyRerolling}
                                            onclick={rerollDaily}
                                        >
                                            {dailyRerolling
                                                ? m["eggs.daily.rerolling"]()
                                                : m["eggs.daily.reroll_btn"]()}
                                        </button>
                                    {:else if daily.status.is_supporter && daily.status.rerolled_today}
                                        <span class="tool-meta">
                                            {m["eggs.daily.rerolled_done"]()}
                                        </span>
                                    {/if}
                                </div>
                                {#if dailyNotice}
                                    <p class="daily-notice" role="status">{dailyNotice}</p>
                                {/if}
                                {#if daily.egg}
                                    {#key daily.egg.id}
                                        <div class="roll-result">
                                            <EggCard
                                                egg={daily.egg}
                                                creatorProfile={daily.creator_profile}
                                                canVote={true}
                                                compact={false}
                                            />
                                        </div>
                                    {/key}
                                {:else if daily.egg_redacted === "explicit" && daily.status.daily_egg_id}
                                    <div class="daily-redacted">
                                        <span>
                                            {m["eggs.daily.explicit_hidden"]({
                                                id: String(daily.status.daily_egg_id)
                                            })}
                                        </span>
                                        <a
                                            href={resolve(
                                                localizedHref(
                                                    `/eggs/${daily.status.daily_egg_id}`
                                                ) as "/"
                                            )}
                                            class="jump-link"
                                        >
                                            {m["eggs.daily.view_egg"]({
                                                id: String(daily.status.daily_egg_id)
                                            })} →
                                        </a>
                                    </div>
                                {/if}
                            {/if}
                        {/if}

                        {#if dailyError}
                            <p class="error-msg" role="alert">{dailyError}</p>
                        {/if}
                    </div>
                {/if}
            </section>

            <section class="tool-panel">
                <div class="tool-title-block">
                    <h2>{m["eggs.random.title"]()}</h2>
                    <p class="tool-meta">
                        {#if !data.viewerDiscordId}
                            {m["eggs.random.preview_only"]()}
                        {:else if data.viewerIsSupporter}
                            {m["eggs.random.desc_supporter"]()}
                        {:else}
                            {m["eggs.random.desc"]()}
                        {/if}
                    </p>
                </div>
                <div class="tool-controls">
                    <select
                        class="field-select"
                        bind:value={rollRating}
                        aria-label={m["app.common.rating"]()}
                    >
                        <option value="">{m["eggs.filters.rating_all"]()}</option>
                        <option value="SAFE">{ratingLabel("SAFE")}</option>
                        <option value="QUESTIONABLE">{ratingLabel("QUESTIONABLE")}</option>
                        {#if data.showExplicit}
                            <option value="EXPLICIT">{ratingLabel("EXPLICIT")}</option>
                        {/if}
                    </select>
                    <button
                        type="button"
                        class="roll-btn"
                        disabled={rolling || cooldownSeconds > 0}
                        onclick={rollRandomEgg}
                    >
                        {#if cooldownSeconds > 0}
                            {m["eggs.random.roll_cooldown"]({ seconds: String(cooldownSeconds) })}
                        {:else}
                            {m["eggs.random.roll_btn"]()}
                        {/if}
                    </button>
                </div>

                {#if rollError}
                    <p class="error-msg" role="alert">{rollError}</p>
                {/if}

                {#if rolledEgg}
                    {#key rolledEgg.id}
                        <div class="roll-result">
                            <div class="roll-banners">
                                {#if rolledEgg.secret}
                                    <span class="pill-secret">
                                        {m["eggs.random.secret_found"]()}
                                    </span>
                                {/if}
                                {#if !data.viewerDiscordId}
                                    <span class="tool-meta">
                                        {m["eggs.random.preview_only"]()}
                                    </span>
                                {:else if rolledCollected}
                                    <span class="pill-new">
                                        {m["eggs.random.new_collected"]()}
                                    </span>
                                {:else}
                                    <span class="tool-meta">
                                        {m["eggs.random.already_collected"]()}
                                    </span>
                                {/if}
                            </div>
                            <EggCard
                                egg={rolledEgg}
                                creatorProfile={rolledCreatorProfile}
                                canVote={Boolean(data.viewerDiscordId)}
                                compact={false}
                            />
                        </div>
                    {/key}
                {/if}
            </section>
        </div>

        {#if data.activeEvents.length > 0}
            <section class="grid gap-2.5">
                {#each data.activeEvents as ev (ev.id)}
                    <div class="event-banner">
                        <a
                            href={resolve(
                                localizedHref(`/eggs?tag=${encodeURIComponent(ev.tag)}`) as "/"
                            )}
                            class="event-banner-link"
                        >
                            <span class="text-sm font-extrabold text-white">
                                {ev.emoji}
                                {resolveLocalizedText(ev, currentLocale).name}
                            </span>
                            <span
                                class="rounded-full border bg-black/35 px-2 py-0.5 text-xs font-bold"
                                style:border-color={ev.accent_color}
                                style:color={ev.accent_color}
                            >
                                #{ev.tag}
                            </span>
                        </a>
                        <a
                            href={resolve(localizedHref("/events") as "/")}
                            class="event-banner-secondary"
                        >
                            {m["events.banner_leaderboard"]()} →
                        </a>
                    </div>
                {/each}
            </section>
        {/if}
    {/if}

    <form
        method="GET"
        action={resolve(localizedHref("/eggs") as "/")}
        class="filter-bar"
        onsubmit={(e) => {
            e.preventDefault();
            void applyFilters({ replaceState: true });
        }}
    >
        {#if data.tab !== "explore"}
            <input type="hidden" name="tab" value={data.tab} />
        {/if}
        <div class="search-row">
            <input
                type="search"
                name="q"
                bind:value={searchQuery}
                oninput={handleSearchInput}
                aria-label={m["a11y.search"]()}
                placeholder={m["eggs.search.placeholder"]()}
                class="field-input w-full min-w-0 sm:w-auto sm:flex-1"
            />
            {#if hasActiveFilters}
                <button type="button" class="btn-muted" onclick={clearFilters}>
                    {m["eggs.search.clear"]()}
                </button>
            {/if}
        </div>

        <div class="filter-controls">
            <select
                name="rating"
                aria-label={m["a11y.filter_rating"]()}
                bind:value={filterRating}
                onchange={() => applyFilters({ replaceState: true })}
                class="field-select"
            >
                <option value="">{m["eggs.filters.rating_all"]()}</option>
                <option value="SAFE">{ratingLabel("SAFE")}</option>
                <option value="QUESTIONABLE">{ratingLabel("QUESTIONABLE")}</option>
                {#if data.showExplicit}
                    <option value="EXPLICIT">{ratingLabel("EXPLICIT")}</option>
                {/if}
            </select>

            <select
                name="lang"
                aria-label={m["a11y.filter_language"]()}
                bind:value={filterLang}
                onchange={() => applyFilters({ replaceState: true })}
                class="field-select"
            >
                <option value="">{m["eggs.filters.lang_all"]()}</option>
                {#each data.languages as item (item.code)}
                    <option value={item.code}>{item.name} ({item.code})</option>
                {/each}
            </select>

            <select
                name="sort"
                aria-label={m["a11y.filter_sort"]()}
                bind:value={filterSort}
                onchange={() => applyFilters({ replaceState: true })}
                class="field-select"
            >
                {#each EGG_SORT_OPTIONS as opt (opt)}
                    <option value={opt}>{sortLabel(opt)}</option>
                {/each}
            </select>

            <input
                type="text"
                name="tag"
                bind:value={filterTag}
                oninput={handleSearchInput}
                placeholder={m["eggs.filters.tag_placeholder"]()}
                aria-label={m["eggs.filters.tag_hint"]()}
                title={m["eggs.filters.tag_hint"]()}
                class="field-input w-52 sm:w-64"
            />

            <label class="check-pill">
                <input
                    type="checkbox"
                    name="eggboard"
                    value="1"
                    bind:checked={filterEggboard}
                    onchange={() => applyFilters({ replaceState: true })}
                />
                <span>{m["eggs.filters.eggboard_only"]()}</span>
            </label>

            {#if data.tab !== "explore" && data.viewerDiscordId}
                <label class="check-pill">
                    <input
                        type="checkbox"
                        name="secret"
                        value="1"
                        bind:checked={filterSecret}
                        onchange={() => applyFilters({ replaceState: true })}
                    />
                    <span>{m["eggs.filters.secret_only"]()}</span>
                </label>
            {/if}
        </div>
        {#if hasTagQueryTerms(data.tagQuery)}
            <div class="flex flex-wrap items-center gap-2 pt-1">
                {#each data.tagQuery.include as t (t)}
                    <button
                        type="button"
                        class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-blurple-light/45 bg-blurple/20 px-3 py-1 text-xs font-bold text-indigo-100 hover:bg-blurple/35"
                        onclick={() => removeTagTerm("include", t)}
                    >
                        <span>#{t}</span>
                        <span aria-hidden="true">×</span>
                    </button>
                {/each}
                {#each data.tagQuery.anyOf as t (t)}
                    <button
                        type="button"
                        class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-sky-400/45 bg-sky-500/20 px-3 py-1 text-xs font-bold text-sky-100 hover:bg-sky-500/35"
                        onclick={() => removeTagTerm("anyOf", t)}
                    >
                        <span>~#{t}</span>
                        <span aria-hidden="true">×</span>
                    </button>
                {/each}
                {#each data.tagQuery.exclude as t (t)}
                    <button
                        type="button"
                        class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-red-400/45 bg-red-500/20 px-3 py-1 text-xs font-bold text-red-100 hover:bg-red-500/35"
                        onclick={() => removeTagTerm("exclude", t)}
                    >
                        <span>-#{t}</span>
                        <span aria-hidden="true">×</span>
                    </button>
                {/each}
            </div>
        {/if}
    </form>

    {#if data.jumpEggId}
        <a href={resolve(localizedHref(`/eggs/${data.jumpEggId}`) as "/")} class="jump-banner">
            <span class="jump-link">{m["eggs.search.jump"]({ id: String(data.jumpEggId) })}</span>
            <span class="text-blurple-light" aria-hidden="true">›</span>
        </a>
    {/if}

    {#if data.needsSignIn}
        <div class="empty-box">
            <p>{m["eggs.need_signin_tab"]()}</p>
            <button type="button" class="btn-primary" onclick={signInHere}>
                {m["app.common.sign_in_cta"]()}
            </button>
        </div>
    {:else if data.eggs.length === 0}
        <div class="empty-box">
            <p>{m["eggs.empty"]()}</p>
        </div>
    {:else}
        <div class="eggs-grid" class:loading={inFlightNav > 0}>
            {#each data.eggs as item (item.id)}
                <EggCard
                    egg={item}
                    creatorProfile={data.creatorProfiles[String(item.id)] ?? null}
                    canVote={Boolean(data.viewerDiscordId)}
                />
            {/each}
        </div>

        {#if data.totalPages > 1}
            <nav class="pagination" aria-label={m["a11y.pagination"]()}>
                {#if data.page > 1}
                    <a href={resolve(pageHref(data.page - 1) as "/")} class="btn-muted">
                        ← {m["app.common.previous"]()}
                    </a>
                {/if}
                <span class="page-info">
                    {m["app.common.page_of"]({
                        page: String(data.page),
                        total: String(data.totalPages)
                    })}
                </span>
                {#if data.page < data.totalPages}
                    <a href={resolve(pageHref(data.page + 1) as "/")} class="btn-muted">
                        {m["app.common.next"]()} →
                    </a>
                {/if}
            </nav>
        {/if}
    {/if}
</main>

<style lang="postcss">
    @reference "../../base.css";

    .shell {
        @apply mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 pb-16 text-left;
    }

    .page-head {
        @apply flex flex-wrap items-center justify-between gap-3;

        h1 {
            @apply text-3xl font-extrabold text-white sm:text-4xl;
        }
    }

    .explicit-toggle {
        @apply cursor-pointer rounded-xl border border-white/15 bg-mist-800 px-3.5 py-2 text-xs font-bold text-gray-200 transition hover:border-red-400/50;

        &.active {
            @apply border-red-400/60 bg-red-500/20 text-red-200;
        }
    }

    .explore-tools {
        @apply grid grid-cols-1 gap-4 md:grid-cols-2;

        &.expanded {
            @apply md:grid-cols-1;
        }
    }

    .tool-panel {
        @apply flex flex-col gap-3 rounded-2xl border border-white/10 bg-mist-800/90 p-4 text-left shadow-lg;

        &.collapsed {
            @apply py-3;
        }

        h2 {
            @apply text-lg font-extrabold text-white;
        }
    }

    .tool-title-block {
        @apply grid gap-0.5;
    }

    .tool-meta {
        @apply text-xs font-medium text-gray-400;
    }

    .tool-desc {
        @apply text-xs text-gray-300;
    }

    .daily-header-row {
        @apply flex w-full items-start justify-between gap-3;
    }

    .collapse-btn {
        @apply inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-white/15 bg-black/30 px-3 py-1.5 text-xs font-bold text-gray-200 transition hover:border-white/30 hover:text-white;
    }

    .daily-body {
        @apply grid w-full gap-3;
    }

    .daily-claimed-bar {
        @apply flex flex-wrap items-center gap-3;
    }

    .btn-diamond-sm {
        @apply cursor-pointer rounded-xl bg-sky-400 px-4 py-2 text-xs font-extrabold text-slate-950 transition hover:bg-sky-300 disabled:cursor-not-allowed disabled:opacity-60;
    }

    .daily-notice {
        @apply text-xs font-semibold text-sky-200;
    }

    .daily-redacted {
        @apply flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-400/35 bg-red-500/10 px-4 py-3 text-xs font-semibold text-red-200;
    }

    .pill-supporter {
        @apply rounded-full border border-sky-400/45 bg-sky-400/15 px-3 py-1 text-xs font-bold text-sky-200;
    }

    .tool-controls {
        @apply flex flex-wrap items-center gap-2.5;
    }

    .roll-btn {
        @apply cursor-pointer rounded-xl bg-blurple px-4 py-2 text-sm font-bold text-white transition hover:bg-blurple-dark disabled:cursor-not-allowed disabled:opacity-60;
    }

    .roll-result {
        @apply grid w-full gap-3 border-t border-white/10 pt-3;
    }

    .roll-banners {
        @apply flex flex-wrap items-center gap-2;
    }

    .pill-new {
        @apply rounded-full bg-emerald-500/25 px-3 py-1 text-xs font-bold text-emerald-200;
    }

    .pill-secret {
        @apply rounded-full bg-yellow-400/25 px-3 py-1 text-xs font-bold text-yellow-200;
    }

    .event-banner {
        @apply relative isolate flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-mist-800/90 px-4 py-3 transition hover:border-blurple-light/60;

        &:has(.event-banner-link:focus-visible) {
            @apply ring-2 ring-blurple-light;
        }
    }

    .event-banner-link {
        @apply flex min-w-0 flex-wrap items-center gap-2 focus-visible:outline-none;

        &::after {
            content: "";
            position: absolute;
            inset: 0;
            z-index: 1;
        }
    }

    .event-banner-secondary {
        @apply relative z-10 shrink-0 text-xs font-bold text-blurple-light hover:underline;
    }

    .error-msg {
        @apply text-sm font-semibold text-red-300;
    }

    .filter-bar {
        @apply grid gap-3 rounded-2xl border border-white/10 bg-mist-800/80 p-4;
    }

    .search-row {
        @apply flex flex-wrap gap-2;
    }

    .filter-controls {
        @apply flex flex-wrap items-center gap-2.5;
    }

    .field-input,
    .field-select {
        @apply rounded-xl border border-white/15 bg-black/40 px-3.5 py-2 text-sm text-white focus:border-blurple-light focus:outline-none;
    }

    .check-pill {
        @apply inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/15 bg-black/35 px-3 py-2 text-xs font-semibold text-gray-200;
    }

    .btn-primary {
        @apply cursor-pointer rounded-xl bg-blurple px-4 py-2 text-sm font-bold text-white hover:bg-blurple-dark;
    }

    .btn-muted {
        @apply cursor-pointer rounded-xl bg-mist-700 px-4 py-2 text-sm font-semibold text-gray-100 hover:bg-mist-600;
    }

    .jump-banner {
        @apply flex items-center justify-between rounded-xl border border-blurple-light/40 bg-blurple/15 px-4 py-2.5 transition hover:bg-blurple/25;
    }

    .jump-link {
        @apply text-sm font-bold text-blurple-light hover:underline;
    }

    .empty-box {
        @apply flex flex-col items-center justify-center gap-3 rounded-2xl border border-white/10 bg-mist-800/70 p-10 text-center text-gray-300;
    }

    .eggs-grid {
        @apply grid grid-cols-1 gap-4 transition-opacity duration-150 md:grid-cols-2 xl:grid-cols-3;

        &.loading {
            @apply opacity-65;
        }
    }

    .pagination {
        @apply flex items-center justify-center gap-4 pt-2;
    }

    .page-info {
        @apply text-sm font-semibold text-gray-300;
    }
</style>
