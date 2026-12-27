<script lang="ts">
    import { untrack } from "svelte";
    import { resolve } from "$app/paths";
    import { badgeLabel, localizedHref, resolveLocalizedText } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import { getLocale } from "$lib/paraglide/runtime";
    import type { SerializedEgg } from "$lib/server/services/eggs";
    import type { WebUserProfile } from "$lib/server/web-profiles";
    import { eggAccentHex, eggBadges } from "$lib/web-app";
    import EggMarkdown from "$lib/components/egg-markdown.svelte";
    import EggMedia from "$lib/components/egg-media.svelte";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";

    interface Props {
        egg: SerializedEgg;
        creatorProfile?: WebUserProfile | null;
        canVote?: boolean;
        compact?: boolean;
        eventBadge?: { name: string; emoji: string; accent_color: string } | null;
    }

    let {
        egg,
        creatorProfile = null,
        canVote = false,
        compact = true,
        eventBadge = null
    }: Props = $props();

    let voteOverride = $state<{ id: number; score: number; myVote: -1 | 0 | 1 } | null>(null);
    let voting = $state(false);
    let voteError = $state<string | null>(null);

    $effect(() => {
        void egg;
        if (untrack(() => !voting)) {
            voteOverride = null;
            voteError = null;
        }
    });

    const currentLocale = $derived(getLocale());
    const resolvedEventBadge = $derived(
        eventBadge ??
            (egg.event
                ? {
                      name: resolveLocalizedText(egg.event, currentLocale).name,
                      emoji: egg.event.emoji,
                      accent_color: egg.event.accent_color
                  }
                : null)
    );
    const voteScore = $derived(voteOverride?.id === egg.id ? voteOverride.score : egg.vote_score);
    const myVote = $derived(voteOverride?.id === egg.id ? voteOverride.myVote : (egg.my_vote ?? 0));
    const accent = $derived(
        eggAccentHex(resolvedEventBadge ? { ...egg, event: resolvedEventBadge } : egg)
    );
    const badges = $derived(eggBadges(egg));

    async function castVote(value: -1 | 1) {
        if (!canVote || voting) return;
        voting = true;
        voteError = null;
        try {
            const res = await fetch(`/api/v1/eggs/${egg.id}/vote`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ value })
            });
            if (res.ok) {
                const data = (await res.json()) as {
                    vote_score: number;
                    my_vote: -1 | 0 | 1;
                };
                voteOverride = { id: egg.id, score: data.vote_score, myVote: data.my_vote };
            } else {
                const payload = (await res.json().catch(() => null)) as {
                    error?: { message?: string };
                } | null;
                voteError = payload?.error?.message ?? m["eggs.detail.vote_error"]();
            }
        } catch {
            voteError = m["eggs.detail.vote_error"]();
        } finally {
            voting = false;
        }
    }
</script>

<article class="egg-card" style:--accent={accent}>
    <header class="card-head">
        <div class="title-row">
            <a href={resolve(localizedHref(`/eggs/${egg.id}`) as "/")} class="egg-id">
                Egg #{egg.id}
            </a>
            {#each badges as badge (badge.key)}
                <span class={`badge badge-${badge.key}`} title={badgeLabel(badge.key)}>
                    {badge.emoji}
                    <span class="sr-only sm:not-sr-only">{badgeLabel(badge.key)}</span>
                </span>
            {/each}
            {#if resolvedEventBadge}
                <span
                    class="badge badge-event"
                    style:border-color={resolvedEventBadge.accent_color}
                    style:color={resolvedEventBadge.accent_color}
                    title={resolvedEventBadge.name}
                >
                    {resolvedEventBadge.emoji}
                    <span class="sr-only sm:not-sr-only">{resolvedEventBadge.name}</span>
                </span>
            {/if}
        </div>
        <span class="lang-pill">{egg.lang.toUpperCase()}</span>
    </header>

    {#if egg.text}
        <div class="egg-text" class:compact>
            <EggMarkdown text={egg.text} {compact} />
        </div>
    {/if}

    <EggMedia {egg} {compact} />

    {#if egg.tags?.length}
        <div class="tag-row">
            {#each egg.tags as tag (tag)}
                <a
                    href={resolve(localizedHref(`/eggs?tag=${encodeURIComponent(tag)}`) as "/")}
                    class="tag-link"
                >
                    #{tag}
                </a>
            {/each}
        </div>
    {/if}

    <footer class="card-foot">
        <div class="creator">
            {#if creatorProfile?.linkable && creatorProfile.id}
                <a
                    href={resolve(localizedHref(`/users/${creatorProfile.id}`) as "/")}
                    class="creator-link"
                >
                    {#if creatorProfile.avatarUrl}
                        <img
                            src={creatorProfile.avatarUrl}
                            width="20"
                            height="20"
                            alt=""
                            class="avatar"
                            referrerpolicy="no-referrer"
                        />
                    {/if}
                    <span class="truncate">{creatorProfile.displayName}</span>
                    {#if creatorProfile.isSupporter}
                        <SupporterBadge />
                    {/if}
                </a>
            {:else if egg.creator_id || creatorProfile}
                <span class="creator-anon">
                    {creatorProfile?.displayName ?? m["app.common.private_user"]()}
                </span>
            {:else}
                <span class="creator-anon">{m["app.common.anonymous_egg"]()}</span>
            {/if}
        </div>

        <div class="metrics">
            {#if canVote}
                <span class="vote-group">
                    <button
                        type="button"
                        class="vote-btn up"
                        class:active={myVote === 1}
                        disabled={voting}
                        aria-label={m["eggs.detail.upvote"]()}
                        onclick={() => castVote(1)}
                    >
                        ▲
                    </button>
                    <span class="score">{voteScore}</span>
                    <button
                        type="button"
                        class="vote-btn down"
                        class:active={myVote === -1}
                        disabled={voting}
                        aria-label={m["eggs.detail.downvote"]()}
                        onclick={() => castVote(-1)}
                    >
                        ▼
                    </button>
                </span>
            {:else}
                <span class="chip" title={m["app.common.votes"]()}>▲ {voteScore}</span>
            {/if}
            <span class="chip" title={m["app.common.collections"]()}
                >🥚 {egg.collections_count}</span
            >
            <span class="chip" title={m["app.common.battles_record"]()}>
                ⚔️ {egg.battle_wins_count}
            </span>
        </div>
        {#if voteError}
            <p class="vote-error" role="alert">{voteError}</p>
        {/if}
    </footer>
</article>

<style lang="postcss">
    @reference "../../base.css";

    .egg-card {
        @apply relative isolate flex cursor-pointer flex-col justify-between gap-3 rounded-2xl border border-white/10 bg-mist-800/90 p-4 text-left shadow-lg;
        border-left: 4px solid var(--accent, #5865f2);
        transition:
            border-color 0.2s ease,
            transform 0.2s ease;

        &:hover {
            @apply border-blurple-light/60;
        }

        &:has(.egg-id:focus-visible) {
            @apply ring-2 ring-blurple-light;
        }
    }

    .card-head {
        @apply flex flex-wrap items-center justify-between gap-2;
    }

    .title-row {
        @apply flex flex-wrap items-center gap-1.5;
    }

    .egg-id {
        @apply text-base font-extrabold text-white hover:text-blurple-light hover:underline focus-visible:outline-none;

        &::after {
            content: "";
            position: absolute;
            inset: 0;
            z-index: 1;
        }
    }

    .badge {
        @apply inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-xs font-semibold text-gray-200;
    }

    .badge-eggboard {
        @apply bg-teal-500/20 text-teal-200;
    }

    .badge-secret {
        @apply bg-yellow-400/20 text-yellow-200;
    }

    .badge-questionable {
        @apply bg-amber-500/20 text-amber-200;
    }

    .badge-explicit {
        @apply bg-red-500/25 text-red-200;
    }

    .badge-event {
        @apply border bg-black/35;
    }

    .lang-pill {
        @apply font-mono text-xs font-semibold text-gray-400;
    }

    .egg-text {
        @apply text-sm leading-relaxed break-words text-gray-100;
    }

    .egg-text.compact {
        @apply max-h-36 overflow-hidden;
    }

    .tag-row {
        @apply flex flex-wrap items-center gap-1.5;
    }

    .tag-link {
        @apply relative z-10 inline-flex items-center rounded-full border border-white/10 bg-black/30 px-2 py-0.5 text-xs font-semibold text-gray-200 transition hover:border-blurple-light/60 hover:text-white;
    }

    .card-foot {
        @apply mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5 text-xs text-gray-300;
    }

    .creator {
        @apply min-w-0 flex-1;
    }

    .creator-link {
        @apply relative z-10 inline-flex max-w-full items-center gap-1.5 font-medium text-gray-200 hover:text-white hover:underline;
    }

    .avatar {
        @apply size-5 shrink-0 rounded-full object-cover;
    }

    .creator-anon {
        @apply text-gray-400;
    }

    .metrics {
        @apply flex items-center gap-2;
    }

    .vote-group {
        @apply relative z-10 inline-flex items-center overflow-hidden rounded-lg bg-black/35;
    }

    .vote-btn {
        @apply cursor-pointer px-2 py-1 text-xs text-gray-400 transition hover:bg-white/10 hover:text-white disabled:cursor-wait;

        &.up.active {
            @apply bg-emerald-500/25 text-emerald-300;
        }

        &.down.active {
            @apply bg-red-500/25 text-red-300;
        }
    }

    .score {
        @apply min-w-6 px-1 text-center font-bold text-white;
    }

    .chip {
        @apply inline-flex items-center gap-1 text-xs font-semibold text-gray-300;
    }

    .vote-error {
        @apply basis-full text-right text-[11px] font-semibold text-red-300;
    }
</style>
