<script lang="ts">
    import { resolve } from "$app/paths";
    import { signInWithDiscord } from "$lib/auth-client";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import {
        DISCORD_STORE_URL,
        DISCORD_SUPPORT_URL,
        GITHUB_REPO_URL,
        KOFI_URL,
        SUPPORTER_EMBED_ACCENT_COLOR
    } from "$lib/web-app";
    import banner from "$lib/assets/banner.png";
    import PageHead from "$lib/components/page-head.svelte";

    let { data } = $props();

    async function signInHere() {
        await signInWithDiscord(localizedHref("/supporter"));
    }

    const perks = $derived([
        {
            emoji: "💎",
            title: m["supporter.perks.badge.title"](),
            desc: m["supporter.perks.badge.desc"]()
        },
        {
            emoji: "🥚",
            title: m["supporter.perks.daily.title"](),
            desc: m["supporter.perks.daily.desc"]()
        },
        {
            emoji: "✨",
            title: m["supporter.perks.secret.title"](),
            desc: m["supporter.perks.secret.desc"]()
        },
        {
            emoji: "⚡",
            title: m["supporter.perks.limits.title"](),
            desc: m["supporter.perks.limits.desc"]()
        },
        {
            emoji: "🔕",
            title: m["supporter.perks.quiet.title"](),
            desc: m["supporter.perks.quiet.desc"]()
        },
        {
            emoji: "📌",
            title: m["supporter.perks.showcase.title"](),
            desc: m["supporter.perks.showcase.desc"]()
        },
        {
            emoji: "🚀",
            title: m["supporter.perks.boost.title"](),
            desc: m["supporter.perks.boost.desc"]()
        }
    ]);
</script>

<svelte:head>
    <title>{m["supporter.page_title"]()}</title>
</svelte:head>

<PageHead
    title={m["supporter.page_title"]()}
    embedTitle={m["supporter.title"]()}
    description={m["supporter.embed.description"]({ price: data.supporterPrice })}
    accentColor={SUPPORTER_EMBED_ACCENT_COLOR}
    images={[banner]}
    primaryButton={{
        label: m["supporter.embed.subscribe"]({ price: data.supporterPrice }),
        url: DISCORD_STORE_URL
    }}
    buttons={[
        { label: m["supporter.embed.kofi"](), url: KOFI_URL },
        { label: m["home.embed.explore"](), url: resolve(localizedHref("/eggs") as "/") },
        { label: m["home.embed.support"](), url: DISCORD_SUPPORT_URL },
        { label: m["home.embed.source"](), url: GITHUB_REPO_URL }
    ]}
/>

<main class="shell">
    <section class="hero-card" class:active={data.viewerIsSupporter}>
        <div class="hero-top">
            <h1>{m["supporter.title"]()}</h1>
            <p class="subtitle">{m["supporter.subtitle"]({ price: data.supporterPrice })}</p>
        </div>

        {#if data.viewerIsSupporter}
            <div class="status-banner">
                <div>
                    <h2>{m["supporter.active_banner_title"]()}</h2>
                    <p>{m["supporter.active_banner_desc"]()}</p>
                </div>
                <div class="cta-row">
                    <a href={resolve(localizedHref("/eggs") as "/")} class="btn-primary">
                        {m["supporter.go_roll"]()}
                    </a>
                    <a
                        href={resolve(localizedHref("/profile") as "/")}
                        data-sveltekit-preload-data="off"
                        class="btn-muted"
                    >
                        {m["supporter.manage_profile"]()}
                    </a>
                    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
                    <a href={KOFI_URL} target="_blank" rel="noopener noreferrer" class="btn-muted">
                        {m["supporter.kofi_cta"]()} ↗
                    </a>
                </div>
            </div>
        {:else}
            <div class="cta-row">
                <!-- eslint-disable svelte/no-navigation-without-resolve -->
                <a
                    href={DISCORD_STORE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="btn-diamond"
                >
                    {m["supporter.subscribe_cta"]({ price: data.supporterPrice })} ↗
                </a>
                <!-- eslint-enable svelte/no-navigation-without-resolve -->
                <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
                <a href={KOFI_URL} target="_blank" rel="noopener noreferrer" class="btn-muted">
                    {m["supporter.kofi_cta"]()} ↗
                </a>
            </div>
            {#if !data.viewerDiscordId}
                <p class="signin-hint">
                    {m["supporter.signin_hint"]()}
                    <button type="button" class="signin-link" onclick={signInHere}>
                        {m["app.common.sign_in_cta"]()}
                    </button>
                </p>
            {/if}
        {/if}
    </section>

    <section class="perks-section">
        <h2>{m["supporter.perks_title"]()}</h2>
        <div class="perks-grid">
            {#each perks as perk (perk.title)}
                <article class="perk-card">
                    <span class="perk-emoji" aria-hidden="true">{perk.emoji}</span>
                    <div>
                        <h3>{perk.title}</h3>
                        <p>{perk.desc}</p>
                    </div>
                </article>
            {/each}
        </div>
    </section>

    <p class="fair-play-note">{m["supporter.fair_play_desc"]()}</p>
</main>

<style lang="postcss">
    @reference "../../base.css";

    .shell {
        @apply mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pb-16 text-left;
    }

    .hero-card {
        @apply grid gap-5 rounded-2xl border border-white/10 bg-mist-800/95 p-6 shadow-xl sm:p-8;

        &.active {
            @apply border-sky-400/50;
        }
    }

    .hero-top {
        @apply grid justify-items-start gap-2;

        h1 {
            @apply text-3xl font-extrabold text-white sm:text-4xl;
        }
    }

    .subtitle {
        @apply max-w-2xl text-sm leading-relaxed text-gray-300 sm:text-base;
    }

    .status-banner {
        @apply grid gap-4 rounded-xl border border-sky-400/40 bg-sky-400/10 p-5;

        h2 {
            @apply text-lg font-extrabold text-sky-200;
        }

        p {
            @apply mt-1 text-sm text-gray-200;
        }
    }

    .cta-row {
        @apply flex flex-wrap items-center gap-3;
    }

    .btn-diamond {
        @apply cursor-pointer rounded-xl bg-sky-400 px-5 py-2.5 text-sm font-extrabold text-slate-950 transition hover:bg-sky-300;
    }

    .btn-primary {
        @apply cursor-pointer rounded-xl bg-blurple px-4 py-2.5 text-sm font-bold text-white transition hover:bg-blurple-dark;
    }

    .btn-muted {
        @apply cursor-pointer rounded-xl border border-white/10 bg-mist-700 px-4 py-2.5 text-sm font-semibold text-gray-100 transition hover:bg-mist-600;
    }

    .signin-hint {
        @apply text-xs text-gray-400;
    }

    .signin-link {
        @apply ml-1 cursor-pointer font-bold text-blurple-light hover:underline;
    }

    .perks-section {
        @apply grid gap-4;

        h2 {
            @apply text-2xl font-extrabold text-white;
        }
    }

    .perks-grid {
        @apply grid grid-cols-1 gap-4 sm:grid-cols-2;
    }

    .perk-card {
        @apply flex items-start gap-3 rounded-2xl border border-white/10 bg-mist-800/90 p-5 text-left shadow-lg;

        &:last-child:nth-child(odd) {
            @apply sm:col-span-2;
        }

        h3 {
            @apply text-base font-extrabold text-white;
        }

        p {
            @apply mt-1 text-sm leading-relaxed text-gray-300;
        }
    }

    .perk-emoji {
        @apply shrink-0 text-2xl;
    }

    .fair-play-note {
        @apply text-xs leading-relaxed text-gray-400;
    }
</style>
