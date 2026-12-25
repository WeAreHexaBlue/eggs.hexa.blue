<script lang="ts">
    import { invalidateAll } from "$app/navigation";
    import { resolve } from "$app/paths";
    import { readApiError } from "$lib/api-error";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import { setExplicitCookie } from "$lib/web-app";
    import EggCard from "$lib/components/egg-card.svelte";
    import ExplicitGateModal from "$lib/components/explicit-gate-modal.svelte";
    import PageHead from "$lib/components/page-head.svelte";
    import banner from "$lib/assets/banner.png";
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

    function notifText(item: (typeof data.inbox.notifications)[number]): string {
        const id = item.egg_id !== null ? String(item.egg_id) : "?";
        if (item.kind === "collection_milestone") {
            return m["profile.notifications.collection"]({ id, count: String(item.threshold) });
        }
        if (item.kind === "vote_milestone") {
            return m["profile.notifications.vote"]({ id, count: String(item.threshold) });
        }
        if (item.kind === "eggboard_secret") {
            return m["profile.notifications.eggboard_secret"]({ id });
        }
        return m["profile.notifications.battle_win"]({ id, count: String(item.threshold) });
    }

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

<main class="shell">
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
                        <p>{m["profile.boost.paused_desc"]({ name: boostedGuildName })}</p>
                    {:else}
                        <p>
                            {m["profile.boost.active_desc"]({
                                name: boostedGuildName,
                                count: String(data.serverBoost.guild_boost_count),
                                tier: String(data.serverBoost.guild_boost_tier)
                            })}
                        </p>
                    {/if}
                {:else}
                    <p>{m["profile.boost.empty_desc"]()}</p>
                {/if}
                {#if boostError}
                    <p class="mt-1 text-xs font-semibold text-red-300">{boostError}</p>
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

    <section class="grid gap-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-xl font-extrabold text-white">
                {m["profile.showcase.title"]()} ({data.showcase.total_saved} / {data.showcase
                    .active_limit})
            </h2>
        </div>
        {#if data.showcase.hidden_count > 0}
            <p class="text-xs font-semibold text-sky-200">
                {m["profile.showcase.hidden_note"]({
                    count: String(data.showcase.hidden_count),
                    limit: String(data.showcase.active_limit)
                })}
            </p>
        {/if}
        {#if showcaseError}
            <p class="text-sm font-semibold text-red-300">{showcaseError}</p>
        {/if}
        {#if data.showcase.eggs.length === 0}
            <p class="rounded-2xl border border-white/10 bg-mist-800/70 p-6 text-sm text-gray-300">
                {m["profile.showcase.empty"]({ limit: String(data.showcase.active_limit) })}
            </p>
        {:else}
            <div class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {#each data.showcase.eggs as item (item.id)}
                    <div class="grid gap-2">
                        <EggCard
                            egg={item}
                            creatorProfile={data.showcase.creator_profiles[String(item.id)] ?? null}
                            canVote={true}
                        />
                        <button
                            type="button"
                            class="btn-muted text-xs"
                            disabled={unpinningId === item.id}
                            onclick={() => unpinShowcase(item.id)}
                        >
                            {unpinningId === item.id
                                ? m["profile.showcase.unpinning"]()
                                : `✕ ${m["profile.showcase.unpin"]()}`}
                        </button>
                    </div>
                {/each}
            </div>
        {/if}
    </section>

    {#if data.inbox && (data.settings.notify_web || data.inbox.notifications.length > 0)}
        <section class="settings-card">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <h2>
                    {m["profile.notifications.title"]()}
                    {#if data.inbox.unread_count > 0}
                        <span class="ml-1 rounded-full bg-red-500 px-2 py-0.5 text-xs text-white">
                            {data.inbox.unread_count}
                        </span>
                    {/if}
                </h2>
                {#if data.inbox.unread_count > 0}
                    <button
                        type="button"
                        class="btn-muted text-xs"
                        disabled={markingRead}
                        onclick={markAllRead}
                    >
                        {m["profile.notifications.mark_all_read"]()}
                    </button>
                {/if}
            </div>
            {#if data.inbox.notifications.length === 0}
                <p class="text-sm text-gray-400">{m["profile.notifications.empty"]()}</p>
            {:else}
                <ul class="m-0 grid list-none gap-2 p-0">
                    {#each data.inbox.notifications as item (item.id)}
                        <li class="list-none">
                            {#if item.egg_id !== null}
                                <a
                                    href={resolve(localizedHref(`/eggs/${item.egg_id}`) as "/")}
                                    class="notif-row clickable"
                                    class:unread={!item.read_at}
                                >
                                    <span class="text-gray-100">{notifText(item)}</span>
                                    <span class="notif-meta">#{item.egg_id} ›</span>
                                </a>
                            {:else}
                                <div class="notif-row" class:unread={!item.read_at}>
                                    <span class="text-gray-100">{notifText(item)}</span>
                                </div>
                            {/if}
                        </li>
                    {/each}
                </ul>
            {/if}
        </section>
    {/if}

    <form class="settings-card" onsubmit={savePreferences}>
        <h2>{m["profile.settings.title"]()}</h2>

        <label class="setting-row">
            <div>
                <strong>{m["profile.settings.public"]()}</strong>
                <p>{m["profile.settings.public_desc"]()}</p>
            </div>
            <input
                type="checkbox"
                bind:checked={isPublic}
                onchange={() => (savedMsg = null)}
                class="switch"
            />
        </label>

        <label class="setting-row">
            <div>
                <strong>{m["profile.settings.allow_explicit_dms"]()}</strong>
                <p>{m["profile.settings.allow_explicit_dms_desc"]()}</p>
            </div>
            <input
                type="checkbox"
                bind:checked={allowExplicitDms}
                onchange={() => (savedMsg = null)}
                class="switch"
            />
        </label>

        <div class="setting-row-stack">
            <div>
                <strong>{m["profile.settings.lang"]()}</strong>
            </div>
            <select bind:value={lang} onchange={() => (savedMsg = null)} class="field-select">
                <option value="">{m["app.common.auto_default"]()}</option>
                {#if lang && !data.languages.some((item) => item.code === lang)}
                    <option value={lang}>{lang}</option>
                {/if}
                {#each data.languages as item (item.code)}
                    <option value={item.code}>{item.name} ({item.code})</option>
                {/each}
            </select>
        </div>

        <div class="setting-row-stack">
            <div>
                <strong>{m["profile.settings.explicit_web"]()}</strong>
                <p>{m["profile.settings.explicit_web_desc"]()}</p>
            </div>
            <button
                type="button"
                class="explicit-toggle"
                class:active={data.showExplicit}
                onclick={toggleWebExplicit}
            >
                {data.showExplicit ? m["explicit.disable_btn"]() : m["explicit.enable_btn"]()}
            </button>
        </div>

        <h3 class="pt-2 text-base font-extrabold text-white">
            {m["profile.settings.notifications_heading"]()}
        </h3>

        <label class="setting-row">
            <div>
                <strong>{m["profile.settings.notify_web"]()}</strong>
            </div>
            <input
                type="checkbox"
                bind:checked={notifyWeb}
                onchange={() => (savedMsg = null)}
                class="switch"
            />
        </label>

        <label class="setting-row">
            <div>
                <strong>{m["profile.settings.notify_dm"]()}</strong>
                <p>{m["profile.settings.notify_dm_desc"]()}</p>
            </div>
            <input
                type="checkbox"
                bind:checked={notifyDm}
                onchange={() => (savedMsg = null)}
                class="switch"
            />
        </label>

        <label class="setting-row">
            <div>
                <strong>{m["profile.settings.notify_collections"]()}</strong>
            </div>
            <input
                type="checkbox"
                bind:checked={notifyCollections}
                onchange={() => (savedMsg = null)}
                class="switch"
            />
        </label>

        <label class="setting-row">
            <div>
                <strong>{m["profile.settings.notify_votes"]()}</strong>
            </div>
            <input
                type="checkbox"
                bind:checked={notifyVotes}
                onchange={() => (savedMsg = null)}
                class="switch"
            />
        </label>

        <label class="setting-row">
            <div>
                <strong>{m["profile.settings.notify_eggboard_secret"]()}</strong>
            </div>
            <input
                type="checkbox"
                bind:checked={notifyEggboardSecret}
                onchange={() => (savedMsg = null)}
                class="switch"
            />
        </label>

        <label class="setting-row">
            <div>
                <strong>{m["profile.settings.notify_battle_wins"]()}</strong>
            </div>
            <input
                type="checkbox"
                bind:checked={notifyBattleWins}
                onchange={() => (savedMsg = null)}
                class="switch"
            />
        </label>

        {#if savedMsg}
            <p class="text-sm font-semibold text-emerald-300">{savedMsg}</p>
        {/if}
        {#if errorMsg}
            <p class="text-sm font-semibold text-red-300">{errorMsg}</p>
        {/if}

        <div class="flex justify-end pt-2">
            <button type="submit" class="btn-primary" disabled={saving}>
                {saving ? m["app.common.saving"]() : m["app.common.save"]()}
            </button>
        </div>
    </form>
</main>

<style lang="postcss">
    @reference "../../base.css";

    .shell {
        @apply mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pb-16 text-left;
    }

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

    .notif-row {
        @apply flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/25 px-4 py-2.5 text-sm;

        &.unread {
            @apply border-sky-400;
        }

        &.clickable {
            @apply cursor-pointer transition hover:bg-white/10;
        }
    }

    .notif-meta {
        @apply shrink-0 text-xs font-bold text-gray-400;
    }

    .settings-card {
        @apply grid gap-4 rounded-2xl border border-white/10 bg-mist-800/95 p-6 shadow-xl;

        h2 {
            @apply text-xl font-extrabold text-white;
        }
    }

    .setting-row {
        @apply flex cursor-pointer items-center justify-between gap-4 border-b border-white/10 pb-3 text-left last:border-b-0 last:pb-0;

        strong {
            @apply block text-sm font-bold text-white;
        }

        p {
            @apply text-xs text-gray-400;
        }
    }

    .setting-row-stack {
        @apply flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3 text-left last:border-b-0 last:pb-0;

        strong {
            @apply block text-sm font-bold text-white;
        }

        p {
            @apply text-xs text-gray-400;
        }
    }

    .switch {
        @apply relative h-6 w-12 shrink-0 cursor-pointer appearance-none rounded-full bg-mist-950 transition-colors;
        @apply checked:bg-blurple;

        &::after {
            content: "";
            @apply absolute top-0.5 left-0.5 size-5 rounded-full bg-white transition-transform;
        }

        &:checked::after {
            @apply translate-x-6;
        }

        &:focus-visible {
            @apply outline-2 outline-offset-2 outline-white;
        }
    }

    .field-select {
        @apply rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-sm text-white focus:border-blurple-light focus:outline-none;
    }

    .explicit-toggle {
        @apply cursor-pointer rounded-xl border border-white/15 bg-black/40 px-3.5 py-2 text-xs font-bold text-gray-200 transition hover:border-red-400/50;

        &.active {
            @apply border-red-400/60 bg-red-500/20 text-red-200;
        }
    }

    .btn-primary {
        @apply shrink-0 cursor-pointer rounded-xl bg-blurple px-4 py-2 text-xs font-bold whitespace-nowrap text-white hover:bg-blurple-dark sm:text-sm;
    }

    .btn-muted {
        @apply shrink-0 cursor-pointer rounded-xl bg-mist-700 px-3.5 py-2 text-xs font-semibold whitespace-nowrap text-white hover:bg-mist-600 sm:text-sm;
    }
</style>
