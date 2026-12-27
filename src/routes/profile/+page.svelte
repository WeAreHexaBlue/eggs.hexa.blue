<script lang="ts">
    import { invalidateAll } from "$app/navigation";
    import { resolve } from "$app/paths";
    import { readApiError } from "$lib/api-error";
    import { escapeDiscordMarkdown } from "$lib/discord-markdown";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import { setExplicitCookie } from "$lib/web-app";
    import banner from "$lib/assets/banner.png";
    import EggMarkdown from "$lib/components/egg-markdown.svelte";
    import ExplicitGateModal from "$lib/components/explicit-gate-modal.svelte";
    import PageHead from "$lib/components/page-head.svelte";
    import NotificationsCard from "$lib/components/profile/notifications-card.svelte";
    import PreferencesForm from "$lib/components/profile/preferences-form.svelte";
    import ShowcaseSection from "$lib/components/profile/showcase-section.svelte";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";
    import UserStatsView from "$lib/components/user-stats-view.svelte";

    let { data } = $props();

    let isPublic = $state(true);
    let allowExplicitDms = $state(false);
    let lang = $state("");
    let notifyWeb = $state(true);
    let notifyDm = $state(false);
    let notifyCollections = $state(true);
    let notifyVotes = $state(true);
    let notifyEggboardSecret = $state(true);
    let notifyBattleWins = $state(true);
    let saving = $state(false);
    let markingRead = $state(false);
    let savedMsg = $state<string | null>(null);
    let errorMsg = $state<string | null>(null);
    let explicitModalOpen = $state(false);
    let unpinningId = $state<number | null>(null);
    let showcaseError = $state<string | null>(null);
    let removingBoost = $state(false);
    let boostError = $state<string | null>(null);

    let syncedVersion = $state("");
    $effect(() => {
        const s = data.settings;
        const token = `${s.id}:${s.public}:${s.allow_explicit_dms}:${s.lang}:${s.notify_web}:${s.notify_dm}:${s.notify_collections}:${s.notify_votes}:${s.notify_eggboard_secret}:${s.notify_battle_wins}`;
        if (token !== syncedVersion) {
            syncedVersion = token;
            isPublic = s.public;
            allowExplicitDms = s.allow_explicit_dms;
            lang = s.lang;
            notifyWeb = s.notify_web;
            notifyDm = s.notify_dm;
            notifyCollections = s.notify_collections;
            notifyVotes = s.notify_votes;
            notifyEggboardSecret = s.notify_eggboard_secret;
            notifyBattleWins = s.notify_battle_wins;
        }
    });

    async function markAllRead() {
        if (markingRead || data.inbox.unread_count === 0) return;
        markingRead = true;
        errorMsg = null;
        try {
            const res = await fetch("/api/v1/notifications/read", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({})
            });
            if (res.ok) {
                await invalidateAll();
            } else {
                const err = await readApiError(res, "Could not mark notifications as read.");
                errorMsg = err.message;
            }
        } catch {
            errorMsg = "Could not mark notifications as read.";
        } finally {
            markingRead = false;
        }
    }

    async function savePreferences(e: Event) {
        e.preventDefault();
        if (saving) return;
        saving = true;
        savedMsg = null;
        errorMsg = null;
        try {
            const res = await fetch(`/api/v1/users/${data.discordId}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    public: isPublic,
                    allow_explicit_dms: allowExplicitDms,
                    lang,
                    notify_web: notifyWeb,
                    notify_dm: notifyDm,
                    notify_collections: notifyCollections,
                    notify_votes: notifyVotes,
                    notify_eggboard_secret: notifyEggboardSecret,
                    notify_battle_wins: notifyBattleWins
                })
            });
            if (!res.ok) {
                const err = await readApiError(res, "Could not save preferences.");
                errorMsg = err.message;
                return;
            }
            savedMsg = m["app.common.saved"]();
            await invalidateAll();
        } catch {
            errorMsg = "Could not save preferences.";
        } finally {
            saving = false;
        }
    }

    async function unpinShowcase(eggId: number) {
        if (unpinningId !== null) return;
        unpinningId = eggId;
        showcaseError = null;
        try {
            const res = await fetch(`/api/v1/eggs/${eggId}/showcase`, { method: "DELETE" });
            if (!res.ok) {
                const err = await readApiError(res, "Could not unpin Egg.");
                showcaseError = err.message;
                return;
            }
            await invalidateAll();
        } catch {
            showcaseError = "Could not unpin Egg.";
        } finally {
            unpinningId = null;
        }
    }

    async function removeServerBoost() {
        if (removingBoost || !data.serverBoost) return;
        removingBoost = true;
        boostError = null;
        try {
            const res = await fetch(`/api/v1/users/${data.discordId}/boost`, { method: "DELETE" });
            if (!res.ok) {
                const err = await readApiError(res, "Could not remove Server Boost.");
                boostError = err.message;
                return;
            }
            await invalidateAll();
        } catch {
            boostError = "Could not remove Server Boost.";
        } finally {
            removingBoost = false;
        }
    }

    async function toggleWebExplicit() {
        if (data.showExplicit) {
            setExplicitCookie(false);
            await invalidateAll();
        } else {
            explicitModalOpen = true;
        }
    }
</script>

<svelte:head>
    <title>{m["profile.title"]()}</title>
    <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<PageHead
    title={m["profile.title"]()}
    embedTitle={m["app.common.my_profile"]()}
    description={m["profile.embed.description"]()}
    images={[banner]}
    primaryButton={{
        label: m["nav.actions.profile"](),
        url: resolve(localizedHref("/profile") as "/")
    }}
    buttons={[
        { label: m["home.embed.explore"](), url: resolve(localizedHref("/eggs") as "/") },
        { label: m["nav.battles"](), url: resolve(localizedHref("/battles") as "/") }
    ]}
/>

<ExplicitGateModal open={explicitModalOpen} onClose={() => (explicitModalOpen = false)} />

<main class="shell max-w-5xl gap-6">
    <header class="profile-head">
        <div class="identity">
            {#if data.profile?.avatarUrl}
                <img
                    src={data.profile.avatarUrl}
                    width="64"
                    height="64"
                    alt=""
                    class="avatar"
                    referrerpolicy="no-referrer"
                />
            {/if}
            <div class="name-row">
                <h1>{data.profile?.displayName ?? m["app.common.my_profile"]()}</h1>
                {#if data.viewerIsSupporter}
                    <a href={resolve(localizedHref("/supporter") as "/")} class="hover:opacity-90">
                        <SupporterBadge variant="pill" />
                    </a>
                {/if}
            </div>
        </div>

        <div class="quick-links">
            <a href={resolve(localizedHref(`/users/${data.discordId}`) as "/")} class="btn-muted">
                {m["profile.view_public"]()}
            </a>
            <a href={resolve(localizedHref("/eggs?tab=collected") as "/")} class="btn-muted">
                {m["profile.view_collection"]()}
            </a>
            <a href={resolve(localizedHref("/eggs?tab=favorites") as "/")} class="btn-muted">
                {m["profile.view_favorites"]()}
            </a>
            <a href={resolve(localizedHref("/eggs?tab=created") as "/")} class="btn-primary">
                {m["profile.view_created"]()}
            </a>
        </div>
    </header>

    {#if !data.viewerIsSupporter}
        <section class="supporter-banner">
            <div>
                <h2>{m["profile.supporter.inactive_title"]()}</h2>
                <p>{m["profile.supporter.inactive_desc"]({ price: data.supporterPrice })}</p>
            </div>
            <a href={resolve(localizedHref("/supporter") as "/")} class="btn-primary">
                {m["profile.supporter.learn_more"]()}
            </a>
        </section>
    {/if}

    {#if data.viewerIsSupporter || data.serverBoost}
        <section
            class="supporter-banner"
            class:active={Boolean(data.serverBoost && !data.serverBoost.paused)}
        >
            <div>
                <h2>{m["profile.boost.title"]()}</h2>
                {#if data.serverBoost}
                    {@const boostedGuildName =
                        data.boostedGuildSummary?.name ??
                        `Server #${data.serverBoost.guild_id.slice(-4)}`}
                    {#if data.serverBoost.paused}
                        <p>
                            <EggMarkdown
                                text={m["profile.boost.paused_desc"]({
                                    name: escapeDiscordMarkdown(boostedGuildName)
                                })}
                                inlineOnly
                                interactive={false}
                            />
                        </p>
                    {:else}
                        <p>
                            <EggMarkdown
                                text={m["profile.boost.active_desc"]({
                                    name: escapeDiscordMarkdown(boostedGuildName),
                                    count: String(data.serverBoost.guild_boost_count),
                                    tier: String(data.serverBoost.guild_boost_tier)
                                })}
                                inlineOnly
                                interactive={false}
                            />
                        </p>
                    {/if}
                {:else}
                    <p>{m["profile.boost.empty_desc"]()}</p>
                {/if}
                {#if boostError}
                    <p class="mt-1 text-xs font-semibold text-red-300" role="alert">{boostError}</p>
                {/if}
            </div>
            {#if data.serverBoost}
                <button
                    type="button"
                    class="btn-muted"
                    disabled={removingBoost}
                    onclick={removeServerBoost}
                >
                    {m["profile.boost.remove"]()}
                </button>
            {/if}
        </section>
    {/if}

    {#if data.stats}
        <UserStatsView stats={data.stats} showSecretLinks={true} showLockedAchievements={true} />
    {/if}

    <ShowcaseSection
        showcase={data.showcase}
        {unpinningId}
        {showcaseError}
        onUnpin={unpinShowcase}
    />

    {#if data.inbox && (data.settings.notify_web || data.inbox.notifications.length > 0)}
        <NotificationsCard
            notifications={data.inbox.notifications}
            unreadCount={data.inbox.unread_count}
            {markingRead}
            onMarkAllRead={markAllRead}
        />
    {/if}

    <PreferencesForm
        bind:isPublic
        bind:allowExplicitDms
        bind:lang
        bind:notifyWeb
        bind:notifyDm
        bind:notifyCollections
        bind:notifyVotes
        bind:notifyEggboardSecret
        bind:notifyBattleWins
        showExplicit={data.showExplicit}
        languages={data.languages}
        {saving}
        bind:savedMsg
        {errorMsg}
        onSubmit={savePreferences}
        onToggleWebExplicit={toggleWebExplicit}
    />
</main>

<style lang="postcss">
    @reference "../../base.css";

    .profile-head {
        @apply flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-mist-800/95 p-6 shadow-xl;

        h1 {
            @apply text-2xl font-extrabold text-white sm:text-3xl;
        }
    }

    .identity {
        @apply flex items-center gap-4;
    }

    .avatar {
        @apply size-16 shrink-0 rounded-full border-2 border-white/25 object-cover;
    }

    .quick-links {
        @apply flex flex-wrap items-center gap-2;
    }

    .name-row {
        @apply flex flex-wrap items-center gap-2;
    }

    .supporter-banner {
        @apply flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-mist-800/90 px-5 py-4 text-left shadow-lg;

        > div {
            @apply min-w-0 flex-1;
        }

        &.active {
            @apply border-sky-400/45 bg-sky-400/10;

            h2 {
                @apply text-sky-200;
            }
        }

        h2 {
            @apply text-base font-extrabold text-white;
        }

        p {
            @apply mt-0.5 text-sm text-gray-300;
        }
    }
</style>
