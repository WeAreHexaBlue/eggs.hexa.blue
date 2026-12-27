<script lang="ts">
    import { onMount, untrack } from "svelte";
    import { afterNavigate, goto, invalidate, invalidateAll } from "$app/navigation";
    import { resolve } from "$app/paths";
    import { SvelteURLSearchParams } from "svelte/reactivity";
    import type { Snapshot } from "./$types";
    import { readApiError } from "$lib/api-error";
    import { signInWithDiscord } from "$lib/auth-client";
    import { hasPlayingVideo, startAutoRefresh, type AutoRefreshHandle } from "$lib/auto-refresh";
    import { useFilterSync } from "$lib/filter-sync.svelte";
    import { localizedHref } from "$lib/i18n";
    import { escapeDiscordMarkdown, hexToIntColor } from "$lib/page-head";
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
        DISCORD_DISCOVERY_URL,
        formatCountdown,
        setDailyCollapsedCookie,
        setExplicitCookie,
        type EggSortOption
    } from "$lib/web-app";
    import banner from "$lib/assets/banner.png";
    import EggCard from "$lib/components/egg-card.svelte";
    import DailyEggPanel from "$lib/components/eggs/daily-egg-panel.svelte";
    import EggFilterBar from "$lib/components/eggs/egg-filter-bar.svelte";
    import RandomEggPanel from "$lib/components/eggs/random-egg-panel.svelte";
    import EventBannerList from "$lib/components/events/event-banner-list.svelte";
    import ExplicitGateModal from "$lib/components/explicit-gate-modal.svelte";
    import ExplicitToggle from "$lib/components/explicit-toggle.svelte";
    import PageHead from "$lib/components/page-head.svelte";
    import PaginationBar from "$lib/components/pagination-bar.svelte";
    import TabBar from "$lib/components/tab-bar.svelte";

    let { data } = $props();

    let explicitModalOpen = $state(false);
    let rolling = $state(false);
    let rollError = $state<string | null>(null);
    let rolledEgg = $state<SerializedEgg | null>(null);
    let rolledCreatorProfile = $state<WebUserProfile | null>(null);
    let rolledCollected = $state(false);
    let rollRating = $state("");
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

    const filterSync = useFilterSync();
    let lastServerKey = "";
    let lastTab = "";

    $effect(() => {
        const key = `${data.tab}|${data.q}|${data.rating}|${data.lang}|${data.tag}|${data.eggboardOnly}|${data.secretOnly}|${data.sort}`;
        if (key === lastServerKey) return;

        const tabChanged = data.tab !== lastTab;
        lastTab = data.tab;
        lastServerKey = key;

        if (tabChanged || filterSync.inFlight === 0) {
            filterRating = data.rating;
            filterLang = data.lang;
            filterSort = data.sort;
            filterEggboard = data.eggboardOnly;
            filterSecret = data.secretOnly;
        }

        if (
            tabChanged ||
            data.q === searchQuery.trim() ||
            (!filterSync.hasPendingDebounce && filterSync.inFlight === 0)
        ) {
            searchQuery = data.q;
        }

        if (
            tabChanged ||
            data.tag === filterTag.trim() ||
            (!filterSync.hasPendingDebounce && filterSync.inFlight === 0)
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
                filterSync.inFlight > 0 ||
                filterSync.hasPendingDebounce ||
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
            if (nowMs >= cooldownUntil) clearInterval(timer);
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
            if (data.tab === "collected") void invalidate("app:eggs");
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
        if (searchQuery.trim()) params.set("q", searchQuery.trim());
        if (filterRating) params.set("rating", filterRating);
        if (filterLang) params.set("lang", filterLang);
        if (filterTag.trim()) params.set("tag", filterTag.trim());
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

    function applyFilters() {
        void filterSync.apply(resolve(buildFilterHref(1) as "/"), { replaceState: true });
    }

    function handleSearchInput() {
        filterSync.schedule(`${searchQuery} ${filterTag}`, () =>
            resolve(buildFilterHref(1) as "/")
        );
    }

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
        applyFilters();
    }

    function clearFilters() {
        filterSync.cancel();
        searchQuery = "";
        filterRating = "";
        filterLang = "";
        filterTag = "";
        filterSort = "newest";
        filterEggboard = false;
        filterSecret = false;
        void goto(resolve(tabHref(data.tab) as "/"), { noScroll: true });
    }

    const currentLocale = $derived(getLocale());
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
        <ExplicitToggle enabled={data.showExplicit} onToggle={toggleExplicit} />
    </header>

    <TabBar items={tabItems} activeKey={data.tab} ariaLabel="Egg views" />

    {#if data.tab === "explore"}
        <div
            class="explore-tools"
            class:expanded={Boolean(
                rolledEgg || (!dailyCollapsed && daily?.status.claimed_today && daily.egg)
            )}
        >
            <DailyEggPanel
                viewerDiscordId={data.viewerDiscordId}
                {daily}
                {dailyCollapsed}
                {dailyCountdown}
                {dailyClaiming}
                {dailyRerolling}
                {dailyNotice}
                {dailyError}
                onToggleCollapse={toggleDailyCollapsed}
                onSignIn={signInHere}
                onClaim={claimDaily}
                onReroll={rerollDaily}
            />

            <RandomEggPanel
                viewerDiscordId={data.viewerDiscordId}
                viewerIsSupporter={data.viewerIsSupporter}
                showExplicit={data.showExplicit}
                bind:rollRating
                {rolling}
                {cooldownSeconds}
                {rollError}
                {rolledEgg}
                {rolledCreatorProfile}
                {rolledCollected}
                onRoll={rollRandomEgg}
            />
        </div>

        <EventBannerList events={data.activeEvents} locale={currentLocale} />
    {/if}

    <EggFilterBar
        tab={data.tab}
        viewerDiscordId={data.viewerDiscordId}
        showExplicit={data.showExplicit}
        languages={data.languages}
        tagQuery={data.tagQuery}
        bind:searchQuery
        bind:filterRating
        bind:filterLang
        bind:filterTag
        bind:filterSort
        bind:filterEggboard
        bind:filterSecret
        {hasActiveFilters}
        onSubmit={(e) => {
            e.preventDefault();
            applyFilters();
        }}
        onSearchInput={handleSearchInput}
        onApplyFilters={applyFilters}
        onClearFilters={clearFilters}
        onRemoveTagTerm={removeTagTerm}
    />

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
        <div
            class="eggs-grid transition-opacity duration-150"
            class:opacity-65={filterSync.inFlight > 0}
        >
            {#each data.eggs as item (item.id)}
                <EggCard
                    egg={item}
                    creatorProfile={data.creatorProfiles[String(item.id)] ?? null}
                    canVote={Boolean(data.viewerDiscordId)}
                />
            {/each}
        </div>

        <PaginationBar page={data.page} totalPages={data.totalPages} {pageHref} />
    {/if}
</main>

<style lang="postcss">
    @reference "../../base.css";

    .explore-tools {
        @apply grid grid-cols-1 gap-4 md:grid-cols-2;

        &.expanded {
            @apply md:grid-cols-1;
        }
    }

    .jump-banner {
        @apply flex items-center justify-between gap-2 rounded-2xl border border-blurple-light/40 bg-blurple/15 px-4 py-3 text-sm transition hover:bg-blurple/25;
    }

    .jump-link {
        @apply font-bold text-blurple-light;
    }
</style>
