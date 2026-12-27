<script lang="ts">
    import { resolve } from "$app/paths";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import { escapeDiscordMarkdown } from "$lib/page-head";
    import { DEFAULT_EMBED_ACCENT_COLOR, SUPPORTER_EMBED_ACCENT_COLOR } from "$lib/web-app";
    import EggCard from "$lib/components/egg-card.svelte";
    import PageHead from "$lib/components/page-head.svelte";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";
    import UserStatsView from "$lib/components/user-stats-view.svelte";

    let { data } = $props();

    const displayName = $derived(data.profile?.displayName ?? m["app.common.private_user"]());
    const isPrivate = $derived(Boolean(data.profile && !data.profile.linkable));
    const userEmbedTitle = $derived(
        isPrivate
            ? escapeDiscordMarkdown(displayName)
            : `${escapeDiscordMarkdown(displayName)}${data.profile?.isSupporter ? " 💎" : ""}`
    );
    const userEmbedAccent = $derived(
        !isPrivate && data.profile?.isSupporter
            ? SUPPORTER_EMBED_ACCENT_COLOR
            : DEFAULT_EMBED_ACCENT_COLOR
    );
    const userEmbedDescription = $derived.by(() => {
        if (isPrivate) return m["users.embed.private_description"]();
        const body = data.profile?.username
            ? `**@${escapeDiscordMarkdown(data.profile.username)}** · ${m["users.embed.description"]()}`
            : m["users.embed.description"]();
        if (!data.stats) return body;
        return `${body}\n-# ${m["users.embed.stats_line"]({
            collected: String(data.stats.collected),
            created: String(data.stats.created),
            wins: String(data.stats.wins)
        })}`;
    });

    function pageHref(nextPage: number): string {
        const suffix = nextPage > 1 ? `?page=${nextPage}` : "";
        return localizedHref(`/users/${data.targetId}${suffix}`);
    }
</script>

<svelte:head>
    <title>{m["users.title"]({ name: displayName })}</title>
    {#if isPrivate}
        <meta name="robots" content="noindex, nofollow" />
    {/if}
</svelte:head>

<PageHead
    title={m["users.title"]({ name: displayName })}
    embedTitle={userEmbedTitle}
    description={userEmbedDescription}
    accentColor={userEmbedAccent}
    thumbnail={!isPrivate && data.profile?.avatarUrl
        ? { url: data.profile.avatarUrl, description: displayName }
        : undefined}
    primaryButton={isPrivate
        ? { label: m["home.embed.explore"](), url: resolve(localizedHref("/eggs") as "/") }
        : {
              label: m["users.embed.view_profile"](),
              url: resolve(localizedHref(`/users/${data.targetId}`) as "/")
          }}
    buttons={isPrivate
        ? []
        : [
              {
                  label: m["users.discord_profile"](),
                  url: `https://discord.com/users/${data.targetId}`
              },
              { label: m["home.embed.explore"](), url: resolve(localizedHref("/eggs") as "/") },
              {
                  label: m["nav.leaderboards"](),
                  url: resolve(localizedHref("/leaderboards") as "/")
              }
          ]}
/>

<main class="shell">
    <header class="user-head" class:supporter={data.profile?.isSupporter}>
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
            <div>
                <div class="name-row">
                    <h1>{displayName}</h1>
                    {#if data.profile?.isSupporter}
                        <SupporterBadge variant="pill" />
                    {/if}
                </div>
                {#if data.profile?.username}
                    <p class="handle">@{data.profile.username}</p>
                {/if}
                {#if data.profile && !data.profile.isPublic}
                    <p class="private-note">{m["users.private_notice"]()}</p>
                {/if}
            </div>
        </div>

        {#if data.profile?.linkable}
            <a
                href={`https://discord.com/users/${data.targetId}`}
                target="_blank"
                rel="noopener noreferrer"
                class="btn-muted"
            >
                {m["users.discord_profile"]()} ↗
            </a>
        {/if}
    </header>

    {#if data.stats}
        <UserStatsView
            stats={data.stats}
            showSecretLinks={data.isSelf}
            secretEggIds={data.secretEggIds}
        />
    {/if}

    {#if data.showcase && (data.showcase.eggs.length > 0 || (data.isSelf && data.showcase.hidden_count > 0))}
        <section class="grid gap-4">
            <h2 class="text-2xl font-extrabold text-white">
                {m["users.showcase_title"]()} ({data.showcase.eggs.length})
            </h2>
            {#if data.isSelf && data.showcase.hidden_count > 0}
                <p class="text-xs font-semibold text-sky-200">
                    {m["users.showcase_hidden_note"]({
                        count: String(data.showcase.hidden_count),
                        limit: String(data.showcase.active_limit)
                    })}
                </p>
            {/if}
            <div class="eggs-grid">
                {#each data.showcase.eggs as item (item.id)}
                    <EggCard
                        egg={item}
                        creatorProfile={data.showcase.creator_profiles[String(item.id)] ?? null}
                        canVote={Boolean(data.viewerDiscordId)}
                    />
                {/each}
            </div>
        </section>
    {/if}

    <section class="grid gap-4">
        <h2 class="text-2xl font-extrabold text-white">
            {m["users.created_eggs"]()} ({data.total})
        </h2>

        {#if data.eggs.length === 0}
            <div class="empty-box">
                <p>{m["users.no_public_eggs"]()}</p>
            </div>
        {:else}
            <div class="eggs-grid">
                {#each data.eggs as item (item.id)}
                    <EggCard
                        egg={item}
                        creatorProfile={data.profile}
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
    </section>
</main>

<style lang="postcss">
    @reference "../../../base.css";

    .shell {
        @apply mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pb-16 text-left;
    }

    .user-head {
        @apply flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-mist-800/95 p-6 shadow-xl;

        &.supporter {
            @apply border-sky-400/45;
        }

        h1 {
            @apply text-2xl font-extrabold text-white sm:text-3xl;
        }
    }

    .name-row {
        @apply flex flex-wrap items-center gap-2;
    }

    .identity {
        @apply flex items-center gap-4;
    }

    .avatar {
        @apply size-16 rounded-full border-2 border-white/25 object-cover;
    }

    .handle {
        @apply text-sm font-semibold text-blurple-light;
    }

    .private-note {
        @apply mt-1 text-xs text-gray-400;
    }

    .eggs-grid {
        @apply grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3;
    }

    .empty-box {
        @apply rounded-2xl border border-white/10 bg-mist-800/70 p-10 text-center text-gray-300;
    }

    .pagination {
        @apply flex items-center justify-center gap-4 pt-2;
    }

    .page-info {
        @apply text-sm font-semibold text-gray-300;
    }

    .btn-muted {
        @apply cursor-pointer rounded-xl bg-mist-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-mist-600 sm:text-sm;
    }
</style>
