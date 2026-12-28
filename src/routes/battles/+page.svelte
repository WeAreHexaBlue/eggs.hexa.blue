<script lang="ts">
    import { onMount } from "svelte";
    import { afterNavigate, invalidate, invalidateAll } from "$app/navigation";
    import { resolve } from "$app/paths";
    import { page } from "$app/state";
    import { signInWithDiscord } from "$lib/auth-client";
    import { hasPlayingVideo, startAutoRefresh, type AutoRefreshHandle } from "$lib/auto-refresh";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import { DISCORD_DISCOVERY_URL, setExplicitCookie } from "$lib/web-app";
    import banner from "$lib/assets/banner.png";
    import BattleCard from "$lib/components/battle-card.svelte";
    import ChallengeForm from "$lib/components/battles/challenge-form.svelte";
    import ChallengesList from "$lib/components/battles/challenges-list.svelte";
    import PublicBattleForm from "$lib/components/battles/public-battle-form.svelte";
    import ExplicitGateModal from "$lib/components/explicit-gate-modal.svelte";
    import ExplicitToggle from "$lib/components/explicit-toggle.svelte";
    import PageHead from "$lib/components/page-head.svelte";
    import TabBar from "$lib/components/tab-bar.svelte";

    let { data } = $props();

    let explicitModalOpen = $state(false);
    let publicOpen = $state(false);
    let eggAInput = $state("");
    let eggBInput = $state("");
    let battleTag = $state("");
    let startingPublic = $state(false);

    // Track prefillEggA / prefillTag cleanly if present on navigation
    let appliedPrefill = $state("");
    let appliedPrefillTag = $state("");
    $effect(() => {
        if (data.prefillEggA && data.prefillEggA !== appliedPrefill) {
            appliedPrefill = data.prefillEggA;
            eggAInput = data.prefillEggA;
            publicOpen = true;
        }
        if (data.prefillTag && data.prefillTag !== appliedPrefillTag) {
            appliedPrefillTag = data.prefillTag;
            battleTag = data.prefillTag;
            publicOpen = true;
        }
    });

    let challengeOpen = $state(false);
    let creatingChallenge = $state(false);
    let cancellingChallenge = $state(false);

    let refresher: AutoRefreshHandle | null = null;

    onMount(() => {
        refresher = startAutoRefresh({
            intervalMs: 20_000,
            minVisibilityGapMs: 10_000,
            shouldPause: () =>
                explicitModalOpen ||
                publicOpen ||
                challengeOpen ||
                startingPublic ||
                creatingChallenge ||
                cancellingChallenge ||
                (data.tab === "challenges" && !data.viewerDiscordId) ||
                hasPlayingVideo(),
            refresh: () => invalidate("app:battles")
        });
        return () => {
            refresher?.stop();
            refresher = null;
        };
    });

    afterNavigate(() => {
        refresher?.reset();
    });

    async function toggleExplicit() {
        if (data.showExplicit) {
            setExplicitCookie(false);
            await invalidateAll();
        } else {
            explicitModalOpen = true;
        }
    }

    async function signInHere() {
        await signInWithDiscord(`${page.url.pathname}${page.url.search}`);
    }

    function tabHref(nextTab: "open" | "finished" | "all" | "challenges"): string {
        return localizedHref(nextTab === "open" ? "/battles" : `/battles?tab=${nextTab}`);
    }

    const tabItems = $derived([
        { key: "open", label: m["battles.tabs.open"](), href: tabHref("open") },
        { key: "finished", label: m["battles.tabs.finished"](), href: tabHref("finished") },
        { key: "all", label: m["battles.tabs.all"](), href: tabHref("all") },
        {
            key: "challenges",
            label: m["battles.tabs.challenges"](),
            href: tabHref("challenges")
        }
    ]);

    const showdownVisible = $derived(
        Boolean(
            data.showdown &&
            !data.showdown.egg_a_redacted &&
            !data.showdown.egg_b_redacted &&
            data.showdown.egg_a?.rating !== "EXPLICIT" &&
            data.showdown.egg_b?.rating !== "EXPLICIT" &&
            !data.showdown.egg_a?.secret &&
            !data.showdown.egg_b?.secret
        )
    );
    const battlesEmbedDescription = $derived(
        showdownVisible && data.showdown
            ? `${m["battles.embed.description"]()}\n-# 🔥 ${m["battles.embed.showdown_line"]({
                  eggA: String(data.showdown.egg_a_id ?? "?"),
                  eggB: String(data.showdown.egg_b_id ?? "?"),
                  votesA: String(data.showdown.votes_a),
                  votesB: String(data.showdown.votes_b)
              })}`
            : m["battles.embed.description"]()
    );
    const battlesEmbedButtons = $derived([
        ...(data.showdown
            ? [
                  {
                      label: m["battles.embed.showdown_button"](),
                      url: resolve(localizedHref(`/battles/${data.showdown.id}`) as "/")
                  }
              ]
            : []),
        { label: m["home.embed.explore"](), url: resolve(localizedHref("/eggs") as "/") },
        { label: m["nav.leaderboards"](), url: resolve(localizedHref("/leaderboards") as "/") },
        { label: m["home.embed.add"](), url: DISCORD_DISCOVERY_URL }
    ]);
</script>

<svelte:head>
    <title>{m["battles.title"]()} - Server Eggs</title>
</svelte:head>

<PageHead
    title={`${m["battles.title"]()} - Server Eggs`}
    embedTitle={m["battles.title"]()}
    description={battlesEmbedDescription}
    images={[banner]}
    primaryButton={{
        label: m["battles.embed.open_battles"](),
        url: resolve(localizedHref("/battles") as "/")
    }}
    buttons={battlesEmbedButtons}
/>

<ExplicitGateModal open={explicitModalOpen} onClose={() => (explicitModalOpen = false)} />

<main class="shell">
    <header class="page-head">
        <h1>{m["battles.title"]()}</h1>

        <div class="head-actions">
            <ExplicitToggle enabled={data.showExplicit} onToggle={toggleExplicit} />
            {#if data.viewerDiscordId}
                <button
                    type="button"
                    class="btn-primary"
                    onclick={() => (publicOpen = !publicOpen)}
                >
                    {m["battles.start_public.title"]()}
                </button>
                <button
                    type="button"
                    class="btn-secondary"
                    onclick={() => (challengeOpen = !challengeOpen)}
                >
                    {m["battles.create_challenge.title"]()}
                </button>
            {:else}
                <button type="button" class="btn-primary" onclick={signInHere}>
                    {m["app.common.sign_in_cta"]()}
                </button>
            {/if}
        </div>
    </header>

    {#if publicOpen && data.viewerDiscordId}
        <PublicBattleForm
            showExplicit={data.showExplicit}
            bind:eggAInput
            bind:eggBInput
            bind:battleTag
            onClose={() => (publicOpen = false)}
            onSubmittingChange={(value) => (startingPublic = value)}
        />
    {/if}

    {#if challengeOpen && data.viewerDiscordId}
        <ChallengeForm
            poolEggs={data.poolEggs}
            showExplicit={data.showExplicit}
            onClose={() => (challengeOpen = false)}
            onCreated={async () => {
                if (data.tab === "challenges") {
                    await invalidateAll();
                }
            }}
            onSubmittingChange={(value) => (creatingChallenge = value)}
        />
    {/if}

    <TabBar items={tabItems} activeKey={data.tab} ariaLabel="Battle filters" />

    {#if data.showdown}
        <section class="showdown-section">
            <h2 class="showdown-eyebrow">
                {m["battles.showdown.title"]()} · {data.showdown.showdown_date ?? ""} UTC
            </h2>
            <BattleCard battle={data.showdown} />
        </section>
    {/if}

    {#if data.tab === "challenges"}
        <ChallengesList
            outgoing={data.challenges.outgoing}
            incoming={data.challenges.incoming}
            profiles={data.profiles}
            viewerDiscordId={data.viewerDiscordId}
            onSignIn={signInHere}
            onChanged={() => invalidateAll()}
            onCancellingChange={(value) => (cancellingChallenge = value)}
        />
    {:else if data.battles.length === 0}
        <div class="empty-box">
            <p>{m["battles.empty"]()}</p>
        </div>
    {:else}
        <div class="battles-grid">
            {#each data.battles as b (b.id)}
                <BattleCard battle={b} profiles={data.profiles} guilds={data.guilds} />
            {/each}
        </div>
    {/if}
</main>

<style lang="postcss">
    @reference "../../base.css";

    .head-actions {
        @apply flex flex-wrap items-center gap-2;
    }

    .showdown-section {
        @apply grid gap-2;
    }

    .showdown-eyebrow {
        @apply text-xs font-bold tracking-wide text-amber-300 uppercase;
    }

    .battles-grid {
        @apply grid grid-cols-1 gap-4 lg:grid-cols-2;
    }
</style>
