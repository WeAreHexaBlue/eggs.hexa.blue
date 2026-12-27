<script lang="ts">
    import { onMount } from "svelte";
    import { afterNavigate, goto, invalidateAll } from "$app/navigation";
    import { resolve } from "$app/paths";
    import type { Snapshot } from "./$types";
    import { readApiError } from "$lib/api-error";
    import {
        isPlainPrimaryClick,
        resolveReferrerTarget,
        resolveReturnTarget,
        type BackNavSnapshot
    } from "$lib/back-nav";
    import { localizedHref, ratingLabel, resolveLocalizedText } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import { getLocale } from "$lib/paraglide/runtime";
    import type { Rating } from "$lib/server/db/bot-schema";
    import {
        escapeDiscordMarkdown,
        extractEggEmbedMedia,
        hexToIntColor,
        truncateDiscordMarkdown
    } from "$lib/page-head";
    import {
        classifyWebMedia,
        eggAccentHex,
        eggBadges,
        isSafeHttpUrl,
        type EggBadge
    } from "$lib/web-app";
    import EggMarkdown from "$lib/components/egg-markdown.svelte";
    import EggMedia from "$lib/components/egg-media.svelte";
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
    const media = $derived(classifyWebMedia(egg));

    const accent = $derived(eggAccentHex(egg));
    const badges = $derived(eggBadges(egg));
    const eggHeadingBase = $derived(m["eggs.embed.heading"]({ id: String(egg.id) }));
    const eggEmbedTitle = $derived.by(() => {
        if (hideMeta) return eggHeadingBase;
        const icons: string[] = [];
        if (egg.eggboard) icons.push("🍳");
        if (egg.rating === "QUESTIONABLE") icons.push("⚠️");
        if (data.eventBadge?.emoji) icons.push(data.eventBadge.emoji);
        return icons.length > 0 ? `${eggHeadingBase} ${icons.join(" ")}` : eggHeadingBase;
    });
    const eggEmbedMedia = $derived(
        hideMeta ? { images: [] } : extractEggEmbedMedia(egg, eggHeadingBase)
    );
    const eggEmbedDescription = $derived.by(() => {
        if (hideMeta) return m["eggs.embed.protected_description"]();
        const body = egg.text
            ? truncateDiscordMarkdown(egg.text, 280)
            : media.kind === "embed" && egg.embed_preview?.title
              ? `**${escapeDiscordMarkdown(egg.embed_preview.title)}**`
              : m["eggs.embed.media_description"]();
        const metaParts: string[] = [];
        if (data.creatorProfile?.linkable) {
            metaParts.push(
                `**${escapeDiscordMarkdown(data.creatorProfile.displayName)}**${data.creatorProfile.isSupporter ? " 💎" : ""}`
            );
        }
        if (data.originGuild?.name) {
            metaParts.push(escapeDiscordMarkdown(data.originGuild.name));
        }
        metaParts.push(`▲ ${egg.vote_score}`, `🥚 ${egg.collections_count}`);
        if (egg.battle_wins_count > 0) {
            metaParts.push(`⚔️ ${egg.battle_wins_count}W`);
        }
        if (egg.tags?.length) {
            metaParts.push(egg.tags.map((t) => `#${t}`).join(" "));
        }
        return `${body}\n-# ${metaParts.join(" · ")}`;
    });
    const eggEmbedButtons = $derived.by(() => {
        if (hideMeta) {
            return [
                { label: m["home.embed.explore"](), url: resolve(localizedHref("/eggs") as "/") }
            ];
        }
        const list: Array<{ label: string; url: string }> = [];
        if (egg.origin_id && egg.origin_invite && isSafeHttpUrl(egg.origin_invite)) {
            list.push({
                label: m["eggs.embed.join_server"](),
                url: resolve(localizedHref(`/servers/${egg.origin_id}/join`) as "/")
            });
        }
        if (egg.creator_id && data.creatorProfile?.linkable) {
            list.push({
                label: m["eggs.embed.view_creator"](),
                url: resolve(localizedHref(`/users/${egg.creator_id}`) as "/")
            });
        }
        list.push({
            label: m["eggs.embed.battle"](),
            url: resolve(localizedHref(`/battles?egg_a=${egg.id}`) as "/")
        });
        list.push({
            label: m["eggs.embed.explore"](),
            url: resolve(localizedHref("/eggs") as "/")
        });
        return list;
    });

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

    function handleBackClick(e: MouseEvent) {
        if (canHistoryBack && isPlainPrimaryClick(e)) {
            e.preventDefault();
            window.history.back();
        }
    }

    // Voting state
    let voteOverride = $state<{ id: number; score: number; myVote: -1 | 0 | 1 } | null>(null);
    let voting = $state(false);
    const voteScore = $derived(voteOverride?.id === egg.id ? voteOverride.score : egg.vote_score);
    const myVote = $derived(voteOverride?.id === egg.id ? voteOverride.myVote : (egg.my_vote ?? 0));

    // Favorites & Showcase state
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

    // Report modal state
    let reportOpen = $state(false);
    let reportReason = $state("");
    let reportStatus = $state<string | null>(null);
    let reporting = $state(false);

    // Manage edit/delete state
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

    function badgeLabel(key: EggBadge["key"]): string {
        if (key === "eggboard") return m["eggs.badges.eggboard"]();
        if (key === "secret") return m["eggs.badges.secret"]();
        if (key === "explicit") return m["eggs.badges.explicit"]();
        if (key === "questionable") return m["eggs.badges.questionable"]();
        return m["eggs.badges.pending"]();
    }

    async function castVote(value: -1 | 1) {
        if (!data.viewerDiscordId || voting) return;
        voting = true;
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
                const err = await readApiError(res, "Could not cast vote.");
                manageError = err.message;
            }
        } catch {
            manageError = "Could not cast vote.";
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
                const err = await readApiError(res, "Could not update favorite.");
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
            manageError = "Could not update favorite.";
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
                const err = await readApiError(res, "Could not update Showcase.");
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
            manageError = "Could not update Showcase.";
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
                const err = await readApiError(res, "Could not send report.");
                reportStatus = err.message;
            }
        } catch {
            reportStatus = "Could not send report.";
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
                clearAttachment ||
                (Boolean(egg.attach_link) && !trimmedLink && !egg.media_filename);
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
                const err = await readApiError(res, "Could not save changes.");
                manageError = err.message;
                return;
            }
            editOpen = false;
            await invalidateAll();
        } catch {
            manageError = "Could not save changes.";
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
                const err = await readApiError(res, "Could not delete Egg.");
                manageError = err.message;
                confirmDelete = false;
            }
        } catch {
            manageError = "Could not delete Egg.";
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
    embedTitle={eggEmbedTitle}
    description={eggEmbedDescription}
    accentColor={hideMeta ? undefined : hexToIntColor(accent)}
    images={eggEmbedMedia.images}
    image={eggEmbedMedia.image}
    primaryButton={{
        label: m["eggs.embed.open_egg"](),
        url: resolve(localizedHref(`/eggs/${egg.id}`) as "/")
    }}
    buttons={eggEmbedButtons}
/>

<ExplicitGateModal open={explicitModalOpen} onClose={() => (explicitModalOpen = false)} />

<main class="shell">
    <div class="crumbs">
        <a href={resolve(backHref as "/")} class="back-link" onclick={handleBackClick}>
            ← {m["back"]()}
        </a>
    </div>

    {#if blockedByExplicit}
        <section class="gate-card">
            <h2>{m["explicit.gate_title"]()}</h2>
            <p>{m["explicit.gate_desc"]()}</p>
            <button type="button" class="btn-danger" onclick={() => (explicitModalOpen = true)}>
                {m["explicit.enable_btn"]()}
            </button>
        </section>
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
                    {/if}
                    {#if data.viewerDiscordId}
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
                <p class="status-note">{cartonNotice}</p>
            {/if}

            {#if reportStatus}
                <p class="status-note">{reportStatus}</p>
            {/if}

            {#if manageError}
                <p class="error-note">{manageError}</p>
            {/if}

            {#if reportOpen}
                <form class="inline-form" onsubmit={submitReport}>
                    <textarea
                        rows="3"
                        bind:value={reportReason}
                        placeholder={m["eggs.detail.report_placeholder"]()}
                        required
                        class="field-textarea"></textarea>
                    <div class="flex justify-end gap-2">
                        <button
                            type="button"
                            class="btn-muted"
                            onclick={() => (reportOpen = false)}
                        >
                            {m["app.common.cancel"]()}
                        </button>
                        <button type="submit" class="btn-danger" disabled={reporting}>
                            {m["eggs.detail.report_submit"]()}
                        </button>
                    </div>
                </form>
            {/if}

            {#if editOpen && data.canManage}
                <form class="inline-form" onsubmit={saveEdit}>
                    <label class="field-label">
                        <span>{m["eggs.detail.edit_text"]()}</span>
                        <textarea rows="3" bind:value={editText} class="field-textarea"></textarea>
                    </label>
                    <div class="grid gap-3 sm:grid-cols-2">
                        <label class="field-label">
                            <span>{m["eggs.detail.edit_link"]()}</span>
                            <input type="url" bind:value={editLink} class="field-input" />
                        </label>
                        <label class="field-label">
                            <span>{m["eggs.detail.edit_credit"]()}</span>
                            <input type="text" bind:value={editCredit} class="field-input" />
                        </label>
                        <label class="field-label">
                            <span>{m["app.common.rating"]()}</span>
                            <select bind:value={editRating} class="field-input">
                                <option value="SAFE">{ratingLabel("SAFE")}</option>
                                <option value="QUESTIONABLE">{ratingLabel("QUESTIONABLE")}</option>
                                <option value="EXPLICIT">{ratingLabel("EXPLICIT")}</option>
                            </select>
                        </label>
                        <label class="field-label">
                            <span>{m["app.common.language"]()}</span>
                            <select bind:value={editLang} class="field-input">
                                {#if editLang && !data.languages.some((l) => l.code === editLang)}
                                    <option value={editLang}>{editLang}</option>
                                {/if}
                                {#each data.languages as lang (lang.code)}
                                    <option value={lang.code}>{lang.name} ({lang.code})</option>
                                {/each}
                            </select>
                        </label>
                        <label class="field-label sm:col-span-2">
                            <span>{m["eggs.detail.edit_tags"]()}</span>
                            <input
                                type="text"
                                bind:value={editTags}
                                placeholder={m["eggs.detail.edit_tags_placeholder"]()}
                                class="field-input"
                            />
                        </label>
                    </div>
                    {#if egg.media_filename || egg.attach_link}
                        <label class="check-row">
                            <input type="checkbox" bind:checked={clearAttachment} />
                            <span>{m["app.common.remove_attachment"]()}</span>
                        </label>
                    {/if}
                    <label class="check-row">
                        <input type="checkbox" bind:checked={editSecret} />
                        <span>{m["eggs.detail.edit_secret"]()}</span>
                    </label>
                    <div class="flex justify-end gap-2">
                        <button type="button" class="btn-muted" onclick={() => (editOpen = false)}>
                            {m["app.common.cancel"]()}
                        </button>
                        <button type="submit" class="btn-primary" disabled={saving}>
                            {saving ? m["app.common.saving"]() : m["app.common.save"]()}
                        </button>
                    </div>
                </form>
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
                            : new Date(egg.created_at).toISOString().slice(0, 10)}
                    </p>
                </div>
            </div>
        </article>
    {/if}
</main>

<style lang="postcss">
    @reference "../../../base.css";

    .shell {
        @apply mx-auto flex w-full max-w-4xl flex-col gap-5 px-4 pb-16 text-left;
    }

    .crumbs {
        @apply text-left;
    }

    .back-link {
        @apply text-sm font-semibold text-gray-300 hover:text-white hover:underline;
    }

    .gate-card {
        @apply grid justify-items-start gap-3 rounded-2xl border border-red-400/40 bg-mist-800 p-6 text-left;

        h2 {
            @apply text-xl font-bold text-white;
        }
        p {
            @apply text-sm text-gray-300;
        }
    }

    .detail-card {
        @apply grid gap-5 rounded-2xl border border-white/10 bg-mist-800/95 p-6 shadow-xl;
        border-left: 5px solid var(--accent, #5865f2);
    }

    .detail-head {
        @apply flex flex-wrap items-center justify-between gap-3;

        h1 {
            @apply text-2xl font-extrabold text-white sm:text-3xl;
        }
    }

    .badges {
        @apply flex flex-wrap items-center gap-2;
    }

    .badge {
        @apply rounded-full bg-white/10 px-2.5 py-1 text-xs font-semibold text-gray-100;
    }

    .lang-meta {
        @apply font-mono text-xs font-semibold text-gray-400;
    }

    .egg-body {
        @apply text-left text-base leading-relaxed break-words text-gray-100;
    }

    .actions-bar {
        @apply flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4;
    }

    .vote-box {
        @apply flex items-center gap-2;
    }

    .vote-btn {
        @apply cursor-pointer rounded-xl bg-black/40 px-3 py-1.5 text-xs font-bold text-gray-200 transition hover:bg-white/15;

        &.up.active {
            @apply bg-emerald-500/30 text-emerald-200;
        }

        &.down.active {
            @apply bg-red-500/30 text-red-200;
        }
    }

    .score {
        @apply min-w-8 text-center text-base font-extrabold text-white;
    }

    .chip {
        @apply rounded-xl bg-black/40 px-3 py-1.5 text-xs font-bold text-gray-200;
    }

    .action-buttons {
        @apply flex flex-wrap items-center gap-2;
    }

    .btn-primary {
        @apply cursor-pointer rounded-xl bg-blurple px-4 py-2 text-xs font-bold text-white hover:bg-blurple-dark sm:text-sm;
    }

    .btn-muted {
        @apply cursor-pointer rounded-xl bg-mist-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-mist-600 sm:text-sm;
    }

    .btn-danger {
        @apply cursor-pointer rounded-xl bg-red-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-red-500 disabled:opacity-60 sm:text-sm;
    }

    .btn-danger-ghost {
        @apply cursor-pointer rounded-xl border border-red-400/35 px-3.5 py-2 text-xs font-semibold text-red-300 transition hover:border-red-400/60 hover:bg-red-500/15 sm:text-sm;
    }

    .inline-form {
        @apply grid gap-3 rounded-xl border border-white/10 bg-black/30 p-4 text-left;
    }

    .field-label {
        @apply grid gap-1 text-xs font-semibold text-gray-300;
    }

    .field-input,
    .field-textarea {
        @apply w-full rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-sm text-white focus:border-blurple-light focus:outline-none;
    }

    .check-row {
        @apply inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-gray-200;
    }

    .meta-grid {
        @apply grid gap-4 border-t border-white/10 pt-4 sm:grid-cols-3;
    }

    .meta-box {
        @apply rounded-xl bg-black/25 p-3.5 text-left;

        h3 {
            @apply mb-1.5 text-xs font-bold tracking-wide text-gray-400 uppercase;
        }
    }

    .creator-link {
        @apply inline-flex items-center gap-2 text-sm font-bold text-white hover:text-blurple-light hover:underline;
    }

    .avatar {
        @apply size-7 rounded-full object-cover;
    }

    .muted {
        @apply text-sm text-gray-300;
    }

    .status-note {
        @apply text-sm font-semibold text-emerald-300;
    }

    .error-note {
        @apply text-sm font-semibold text-red-300;
    }
</style>
