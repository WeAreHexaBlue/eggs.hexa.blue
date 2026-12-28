<script lang="ts">
    import { onMount } from "svelte";
    import { afterNavigate, goto, invalidateAll } from "$app/navigation";
    import { resolve } from "$app/paths";
    import type { Snapshot } from "./$types";
    import { readApiError } from "$lib/api-error";
    import {
        resolveReferrerTarget,
        resolveReturnTarget,
        type BackNavSnapshot
    } from "$lib/back-nav";
    import { buildEggHeadProps } from "$lib/egg-head";
    import { badgeLabel, localizedHref, resolveLocalizedText } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import { getLocale } from "$lib/paraglide/runtime";
    import type { Rating } from "$lib/server/db/bot-schema";
    import { eggAccentHex, eggBadges, isSafeHttpUrl } from "$lib/web-app";
    import BackLink from "$lib/components/back-link.svelte";
    import EggMarkdown from "$lib/components/egg-markdown.svelte";
    import EggMedia from "$lib/components/egg-media.svelte";
    import EggEditForm from "$lib/components/eggs/egg-edit-form.svelte";
    import EggReportForm from "$lib/components/eggs/egg-report-form.svelte";
    import ExplicitGateCard from "$lib/components/explicit-gate-card.svelte";
    import ExplicitGateModal from "$lib/components/explicit-gate-modal.svelte";
    import PageHead from "$lib/components/page-head.svelte";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";

    let { data } = $props();

    const egg = $derived(data.egg);
    const blockedByExplicit = $derived(
        data.blockedByExplicit || (egg.rating === "EXPLICIT" && !data.showExplicit)
    );
    const hideMeta = $derived(
        data.blockedByExplicit || egg.secret || egg.rating === "EXPLICIT" || egg.pending_scan
    );
    const accent = $derived(eggAccentHex(egg));
    const badges = $derived(eggBadges(egg));
    const headProps = $derived(
        buildEggHeadProps({
            egg,
            hideMeta,
            eventEmoji: data.eventBadge?.emoji,
            creatorProfile: data.creatorProfile,
            originGuild: data.originGuild
        })
    );

    let explicitModalOpen = $state(false);
    let mounted = $state(false);
    onMount(() => {
        mounted = true;
    });

    let returnTarget = $state<string | null>(null);
    let canHistoryBack = $state(false);
    const backHref = $derived(returnTarget ?? localizedHref("/eggs"));

    export const snapshot: Snapshot<BackNavSnapshot> = {
        capture: () => ({ href: returnTarget, canHistoryBack }),
        restore: (value) => {
            returnTarget = value.href;
            canHistoryBack = value.canHistoryBack;
        }
    };

    afterNavigate((nav) => {
        const target = resolveReturnTarget({
            type: nav.type,
            fromUrl: nav.from?.url ?? null,
            toUrl: nav.to?.url ?? null
        });
        if (target) {
            returnTarget = target;
            canHistoryBack = true;
        } else if (
            nav.type === "enter" &&
            returnTarget === null &&
            nav.to?.url &&
            typeof document !== "undefined"
        ) {
            const refTarget = resolveReferrerTarget(document.referrer, nav.to.url);
            if (refTarget) {
                returnTarget = refTarget;
                canHistoryBack = false;
            }
        }
    });

    let voteOverride = $state<{ id: number; score: number; myVote: -1 | 0 | 1 } | null>(null);
    let voting = $state(false);
    const voteScore = $derived(voteOverride?.id === egg.id ? voteOverride.score : egg.vote_score);
    const myVote = $derived(voteOverride?.id === egg.id ? voteOverride.myVote : (egg.my_vote ?? 0));

    let cartonOverride = $state<{
        eggId: number;
        isFavorite: boolean;
        isPinned: boolean;
        showcaseCount: number;
        showcaseLimit: number;
    } | null>(null);
    let togglingFavorite = $state(false);
    let togglingPin = $state(false);
    let cartonNotice = $state<string | null>(null);

    const isFavorite = $derived(
        cartonOverride?.eggId === egg.id
            ? cartonOverride.isFavorite
            : Boolean(data.carton?.is_favorite)
    );
    const isPinned = $derived(
        cartonOverride?.eggId === egg.id ? cartonOverride.isPinned : Boolean(data.carton?.is_pinned)
    );
    const showcaseCount = $derived(
        cartonOverride?.eggId === egg.id
            ? cartonOverride.showcaseCount
            : (data.carton?.showcase_count ?? 0)
    );
    const showcaseLimit = $derived(
        cartonOverride?.eggId === egg.id
            ? cartonOverride.showcaseLimit
            : (data.carton?.showcase_limit ?? 3)
    );

    let reportOpen = $state(false);
    let reportReason = $state("");
    let reportStatus = $state<string | null>(null);
    let reporting = $state(false);

    let editOpen = $state(false);
    let editText = $state("");
    let editLink = $state("");
    let editCredit = $state("");
    let editRating = $state<Rating>("SAFE");
    let editSecret = $state(false);
    let editLang = $state("en");
    let editTags = $state("");
    let clearAttachment = $state(false);
    let saving = $state(false);
    let deleting = $state(false);
    let confirmDelete = $state(false);
    let manageError = $state<string | null>(null);

    $effect(() => {
        void data.egg;
        void data.carton;
        voteOverride = null;
        cartonOverride = null;
    });

    $effect(() => {
        void egg.id;
        editOpen = false;
        reportOpen = false;
        confirmDelete = false;
        manageError = null;
        reportStatus = null;
        cartonNotice = null;
        clearAttachment = false;
    });

    function openEdit() {
        editText = egg.text ?? "";
        editLink = egg.attach_link ?? "";
        editCredit = egg.media_credit ?? "";
        editRating = egg.rating;
        editSecret = egg.secret;
        editLang = egg.lang;
        editTags = (egg.tags ?? []).join(", ");
        clearAttachment = false;
        manageError = null;
        editOpen = !editOpen;
    }

    async function castVote(value: -1 | 1) {
        if (!data.viewerDiscordId || voting) return;
        voting = true;
        manageError = null;
        try {
            const res = await fetch(`/api/v1/eggs/${egg.id}/vote`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ value })
            });
            if (res.ok) {
                const payload = (await res.json()) as {
                    vote_score: number;
                    my_vote: -1 | 0 | 1;
                };
                voteOverride = { id: egg.id, score: payload.vote_score, myVote: payload.my_vote };
            } else {
                const err = await readApiError(res, m["eggs.detail.vote_error"]());
                manageError = err.message;
            }
        } catch {
            manageError = m["eggs.detail.vote_error"]();
        } finally {
            voting = false;
        }
    }

    async function toggleFavorite() {
        if (!data.viewerDiscordId || togglingFavorite) return;
        togglingFavorite = true;
        manageError = null;
        cartonNotice = null;
        const nextFav = !isFavorite;
        try {
            const res = await fetch(`/api/v1/eggs/${egg.id}/favorite`, {
                method: nextFav ? "POST" : "DELETE"
            });
            if (!res.ok) {
                const err = await readApiError(res, m["eggs.detail.favorite_error"]());
                manageError = err.message;
                return;
            }
            cartonOverride = {
                eggId: egg.id,
                isFavorite: nextFav,
                isPinned,
                showcaseCount,
                showcaseLimit
            };
            cartonNotice = nextFav
                ? m["eggs.detail.favorited_notice"]()
                : m["eggs.detail.unfavorited_notice"]();
        } catch {
            manageError = m["eggs.detail.favorite_error"]();
        } finally {
            togglingFavorite = false;
        }
    }

    async function toggleShowcasePin() {
        if (!data.viewerDiscordId || togglingPin) return;
        togglingPin = true;
        manageError = null;
        cartonNotice = null;
        const nextPin = !isPinned;
        try {
            const res = await fetch(`/api/v1/eggs/${egg.id}/showcase`, {
                method: nextPin ? "POST" : "DELETE"
            });
            if (!res.ok) {
                const err = await readApiError(res, m["eggs.detail.showcase_error"]());
                manageError = err.message;
                return;
            }
            const payload = (await res.json()) as {
                pinned: boolean;
                showcase_count: number;
                showcase_limit: number;
            };
            cartonOverride = {
                eggId: egg.id,
                isFavorite,
                isPinned: payload.pinned,
                showcaseCount: payload.showcase_count,
                showcaseLimit: payload.showcase_limit
            };
            cartonNotice = payload.pinned
                ? m["eggs.detail.pinned_notice"]({
                      count: String(payload.showcase_count),
                      limit: String(payload.showcase_limit)
                  })
                : m["eggs.detail.unpinned_notice"]();
        } catch {
            manageError = m["eggs.detail.showcase_error"]();
        } finally {
            togglingPin = false;
        }
    }

    async function submitReport(e: Event) {
        e.preventDefault();
        if (!reportReason.trim() || reporting) return;
        reporting = true;
        reportStatus = null;
        try {
            const res = await fetch("/api/v1/reports", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ egg_id: egg.id, reason: reportReason.trim() })
            });
            if (res.ok) {
                reportStatus = m["eggs.detail.report_sent"]();
                reportReason = "";
                reportOpen = false;
            } else {
                const err = await readApiError(res, m["eggs.detail.report_error"]());
                reportStatus = err.message;
            }
        } catch {
            reportStatus = m["eggs.detail.report_error"]();
        } finally {
            reporting = false;
        }
    }

    async function saveEdit(e: Event) {
        e.preventDefault();
        if (saving) return;
        saving = true;
        manageError = null;
        try {
            const trimmedLink = editLink.trim();
            const linkChanged = trimmedLink !== (egg.attach_link ?? "");
            const shouldClearAttachment =
                clearAttachment || (Boolean(egg.attach_link) && !trimmedLink);
            const payload: Record<string, unknown> = {
                text: editText.trim() || null,
                clear_attachment: shouldClearAttachment,
                media_credit: editCredit.trim() || null,
                rating: editRating,
                secret: editSecret,
                lang: editLang,
                tags: editTags,
                is_nsfw: data.showExplicit || editRating === "EXPLICIT"
            };
            if (trimmedLink && linkChanged && !shouldClearAttachment) {
                payload.link = trimmedLink;
            }
            const res = await fetch(`/api/v1/eggs/${egg.id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });
            if (!res.ok) {
                const err = await readApiError(res, m["eggs.detail.save_error"]());
                manageError = err.message;
                return;
            }
            editOpen = false;
            await invalidateAll();
        } catch {
            manageError = m["eggs.detail.save_error"]();
        } finally {
            saving = false;
        }
    }

    async function deleteEgg() {
        if (deleting) return;
        deleting = true;
        manageError = null;
        try {
            const res = await fetch(`/api/v1/eggs/${egg.id}`, { method: "DELETE" });
            if (res.ok) {
                await goto(resolve(backHref as "/"), { replaceState: true });
            } else {
                const err = await readApiError(res, m["eggs.detail.delete_error"]());
                manageError = err.message;
                confirmDelete = false;
            }
        } catch {
            manageError = m["eggs.detail.delete_error"]();
            confirmDelete = false;
        } finally {
            deleting = false;
        }
    }
</script>

<svelte:head>
    <title>{m["eggs.detail.title"]({ id: String(egg.id) })}</title>
    {#if hideMeta}
        <meta name="robots" content="noindex, nofollow" />
    {/if}
</svelte:head>

<PageHead
    title={m["eggs.detail.title"]({ id: String(egg.id) })}
    embedTitle={headProps.embedTitle}
    description={headProps.description}
    accentColor={headProps.accentColor}
    images={headProps.images}
    image={headProps.image}
    primaryButton={headProps.primaryButton}
    buttons={headProps.buttons}
/>

<ExplicitGateModal open={explicitModalOpen} onClose={() => (explicitModalOpen = false)} />

<main class="shell max-w-4xl">
    <BackLink href={backHref} {canHistoryBack} />

    {#if blockedByExplicit}
        <ExplicitGateCard onEnable={() => (explicitModalOpen = true)} />
    {:else}
        <article class="detail-card" style:--accent={accent}>
            <header class="detail-head">
                <div class="badges">
                    <h1>Egg #{egg.id}</h1>
                    {#each badges as badge (badge.key)}
                        <span class="badge">{badge.emoji} {badgeLabel(badge.key)}</span>
                    {/each}
                    {#if data.eventBadge}
                        <span
                            class="badge border bg-black/35"
                            style:border-color={data.eventBadge.accent_color}
                            style:color={data.eventBadge.accent_color}
                        >
                            {data.eventBadge.emoji}
                            {resolveLocalizedText(data.eventBadge, getLocale()).name}
                        </span>
                    {/if}
                </div>
                <span class="lang-meta">{egg.lang.toUpperCase()}</span>
            </header>

            {#if egg.text}
                <div class="egg-body">
                    <EggMarkdown text={egg.text} />
                </div>
            {/if}

            <EggMedia {egg} />

            {#if egg.tags?.length}
                <div class="flex flex-wrap items-center justify-center gap-1.5 sm:justify-start">
                    {#each egg.tags as tag (tag)}
                        <a
                            href={resolve(
                                localizedHref(`/eggs?tag=${encodeURIComponent(tag)}`) as "/"
                            )}
                            class="inline-flex items-center rounded-full border border-white/10 bg-black/35 px-2.5 py-0.5 text-xs font-semibold text-gray-200 transition hover:border-blurple-light/60 hover:text-white"
                        >
                            #{tag}
                        </a>
                    {/each}
                </div>
            {/if}

            <div class="actions-bar">
                <div class="vote-box">
                    {#if data.viewerDiscordId}
                        <button
                            type="button"
                            class="vote-btn up"
                            class:active={myVote === 1}
                            disabled={voting}
                            onclick={() => castVote(1)}
                        >
                            ▲ {m["eggs.detail.upvote"]()}
                        </button>
                        <span class="score">{voteScore}</span>
                        <button
                            type="button"
                            class="vote-btn down"
                            class:active={myVote === -1}
                            disabled={voting}
                            onclick={() => castVote(-1)}
                        >
                            ▼ {m["eggs.detail.downvote"]()}
                        </button>
                    {:else}
                        <span class="chip">▲ {voteScore} {m["app.common.votes"]()}</span>
                    {/if}
                </div>

                <div class="action-buttons">
                    {#if data.viewerDiscordId}
                        <button
                            type="button"
                            class="btn-muted"
                            disabled={togglingFavorite}
                            onclick={toggleFavorite}
                        >
                            {isFavorite
                                ? `★ ${m["eggs.detail.favorited"]()}`
                                : `☆ ${m["eggs.detail.favorite"]()}`}
                        </button>
                    {/if}
                    {#if data.viewerDiscordId && data.carton?.can_pin}
                        <button
                            type="button"
                            class="btn-muted"
                            disabled={togglingPin}
                            onclick={toggleShowcasePin}
                        >
                            {isPinned
                                ? `${m["eggs.detail.pinned"]()} (${showcaseCount}/${showcaseLimit})`
                                : `${m["eggs.detail.pin_showcase"]()} (${showcaseCount}/${showcaseLimit})`}
                        </button>
                    {/if}
                    {#if data.viewerDiscordId}
                        <a
                            href={resolve(localizedHref(`/battles?egg_a=${egg.id}`) as "/")}
                            class="btn-primary"
                        >
                            {m["eggs.detail.battle_this"]()}
                        </a>
                        <button
                            type="button"
                            class="btn-muted"
                            onclick={() => (reportOpen = !reportOpen)}
                        >
                            {m["eggs.detail.report"]()}
                        </button>
                    {/if}
                    {#if data.canManage}
                        <button type="button" class="btn-muted" onclick={openEdit}>
                            {m["eggs.detail.edit"]()}
                        </button>
                        {#if confirmDelete}
                            <button
                                type="button"
                                class="btn-danger"
                                disabled={deleting}
                                onclick={deleteEgg}
                            >
                                {m["eggs.detail.delete_confirm_btn"]()}
                            </button>
                            <button
                                type="button"
                                class="btn-muted"
                                disabled={deleting}
                                onclick={() => (confirmDelete = false)}
                            >
                                {m["app.common.cancel"]()}
                            </button>
                        {:else}
                            <button
                                type="button"
                                class="btn-danger-ghost"
                                onclick={() => (confirmDelete = true)}
                            >
                                {m["eggs.detail.delete"]()}
                            </button>
                        {/if}
                    {/if}
                </div>
            </div>

            {#if cartonNotice}
                <p class="status-note" role="status">{cartonNotice}</p>
            {/if}
            {#if reportStatus}
                <p class="status-note" role="status">{reportStatus}</p>
            {/if}
            {#if manageError}
                <p class="error-note" role="alert">{manageError}</p>
            {/if}

            {#if reportOpen}
                <EggReportForm
                    bind:reason={reportReason}
                    {reporting}
                    onSubmit={submitReport}
                    onCancel={() => (reportOpen = false)}
                />
            {/if}

            {#if editOpen && data.canManage}
                <EggEditForm
                    bind:editText
                    bind:editLink
                    bind:editCredit
                    bind:editRating
                    bind:editSecret
                    bind:editLang
                    bind:editTags
                    bind:clearAttachment
                    hasAttachment={Boolean(egg.media_filename || egg.attach_link)}
                    languages={data.languages}
                    {saving}
                    onSubmit={saveEdit}
                    onCancel={() => (editOpen = false)}
                />
            {/if}

            <div class="meta-grid">
                <div class="meta-box">
                    <h3>{m["app.common.creator"]()}</h3>
                    {#if egg.creator_id && data.creatorProfile?.linkable}
                        <a
                            href={resolve(localizedHref(`/users/${egg.creator_id}`) as "/")}
                            class="creator-link"
                        >
                            {#if data.creatorProfile.avatarUrl}
                                <img
                                    src={data.creatorProfile.avatarUrl}
                                    width="28"
                                    height="28"
                                    alt=""
                                    class="avatar"
                                    referrerpolicy="no-referrer"
                                />
                            {/if}
                            <span>{data.creatorProfile.displayName}</span>
                            {#if data.creatorProfile.isSupporter}
                                <SupporterBadge />
                            {/if}
                        </a>
                    {:else}
                        <p class="muted">
                            {data.creatorProfile?.displayName ?? m["app.common.anonymous_egg"]()}
                        </p>
                    {/if}
                </div>

                {#if egg.origin_id}
                    <div class="meta-box">
                        <h3>{m["app.common.origin"]()}</h3>
                        {#if egg.origin_invite && isSafeHttpUrl(egg.origin_invite)}
                            <a
                                href={resolve(localizedHref(`/servers/${egg.origin_id}`) as "/")}
                                class="font-semibold text-white hover:text-blurple-light hover:underline"
                            >
                                {data.originGuild?.name ?? `Server #${egg.origin_id.slice(-4)}`}
                            </a>
                        {:else}
                            <p class="font-semibold text-white">
                                {data.originGuild?.name ?? `Server #${egg.origin_id.slice(-4)}`}
                            </p>
                        {/if}
                        {#if egg.origin_description}
                            <p class="muted mt-1 text-xs">{egg.origin_description}</p>
                        {/if}
                        {#if egg.origin_invite && isSafeHttpUrl(egg.origin_invite)}
                            <a
                                href={resolve(
                                    localizedHref(`/servers/${egg.origin_id}/join`) as "/"
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                data-sveltekit-reload
                                class="mt-2 inline-block text-xs font-bold text-blurple-light hover:underline"
                            >
                                {m["eggs.detail.join_server"]()} ↗
                            </a>
                        {/if}
                    </div>
                {/if}

                <div class="meta-box">
                    <h3>{m["app.common.stats"]()}</h3>
                    <p class="text-sm text-gray-200">
                        🥚 {egg.collections_count}
                        {m["app.common.collections"]()}
                    </p>
                    <p class="text-sm text-gray-200">
                        ⚔️ {egg.battle_wins_count}W · {egg.battle_losses_count}L ·
                        {egg.battle_ties_count}T
                    </p>
                    <p class="muted mt-1 text-xs">
                        {m["eggs.detail.created_at"]()}: {mounted
                            ? new Date(egg.created_at).toLocaleDateString()
                            : egg.created_at.slice(0, 10)}
                    </p>
                </div>
            </div>
        </article>
    {/if}
</main>

<style lang="postcss">
    @reference "../../../base.css";

    .detail-card {
        @apply flex flex-col gap-5 rounded-3xl border border-white/10 bg-mist-800/95 p-6 shadow-2xl;
        border-left: 5px solid var(--accent, #5865f2);
    }

    .detail-head {
        @apply flex flex-wrap items-center justify-between gap-2;
    }

    .badges {
        @apply flex flex-wrap items-center gap-2;

        h1 {
            @apply text-2xl font-extrabold text-white sm:text-3xl;
        }
    }

    .badge {
        @apply inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-semibold text-gray-200;
    }

    .lang-meta {
        @apply font-mono text-xs font-semibold text-gray-400;
    }

    .egg-body {
        @apply text-base leading-relaxed break-words text-gray-100;
    }

    .actions-bar {
        @apply flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4;
    }

    .vote-box {
        @apply inline-flex items-center overflow-hidden rounded-xl border border-white/10 bg-black/35;
    }

    .vote-btn {
        @apply cursor-pointer px-3 py-2 text-xs font-bold text-gray-300 transition hover:bg-white/10 hover:text-white disabled:cursor-wait;

        &.up.active {
            @apply bg-emerald-500/25 text-emerald-300;
        }

        &.down.active {
            @apply bg-red-500/25 text-red-300;
        }
    }

    .score {
        @apply min-w-8 px-2 text-center text-sm font-extrabold text-white;
    }

    .chip {
        @apply px-3 py-2 text-xs font-semibold text-gray-300;
    }

    .action-buttons {
        @apply flex flex-wrap items-center gap-2;
    }

    .status-note {
        @apply rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-2 text-xs font-semibold text-emerald-200;
    }

    .error-note {
        @apply rounded-xl border border-red-400/35 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-200;
    }

    .meta-grid {
        @apply grid grid-cols-1 gap-3 border-t border-white/10 pt-4 sm:grid-cols-3;
    }

    .meta-box {
        @apply rounded-2xl border border-white/10 bg-black/25 p-4;

        h3 {
            @apply mb-2 text-xs font-bold tracking-wide text-gray-400 uppercase;
        }
    }

    .creator-link {
        @apply inline-flex items-center gap-2 text-sm font-bold text-white hover:text-blurple-light hover:underline;
    }

    .avatar {
        @apply size-7 rounded-full object-cover;
    }

    .muted {
        @apply text-sm text-gray-400;
    }
</style>
