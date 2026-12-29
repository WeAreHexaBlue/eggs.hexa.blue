<script lang="ts">
    import { goto } from "$app/navigation";
    import { resolve } from "$app/paths";
    import { page } from "$app/state";
    import { m } from "$lib/paraglide/messages";
    import { localizedHref } from "$lib/i18n";
    import { DISCORD_DISCOVERY_URL, DISCORD_SUPPORT_URL, GITHUB_REPO_URL } from "$lib/web-app";

    import EggMarkdown from "$lib/components/egg-markdown.svelte";
    import PageHead from "$lib/components/page-head.svelte";

    import seggs from "$lib/assets/seggs.svg";
    import banner from "$lib/assets/banner.png";

    import card0 from "$lib/assets/cards/card0.webp";
    import card1 from "$lib/assets/cards/card1.webp";
    import card2 from "$lib/assets/cards/card2.webp";

    let { data } = $props();

    const softwareApplication = {
        "@type": "SoftwareApplication",
        name: "Server Eggs",
        applicationCategory: "SocialNetworkingApplication",
        operatingSystem: "Discord",
        url: "https://eggs.hexa.blue/",
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        sameAs: [GITHUB_REPO_URL]
    };

    const cards = [
        { src: card0, alt: "Promotional Card 1", width: 512, height: 799 },
        { src: card1, alt: "Promotional Card 2", width: 488, height: 660 },
        { src: card2, alt: "Promotional Card 3", width: 462, height: 866 }
    ];

    let raised = $state<number | null>(null);

    const authError = $derived(page.url.searchParams.get("error")?.trim() || null);
    const authErrorDesc = $derived(page.url.searchParams.get("error_description")?.trim() || null);

    function dismissAuthError() {
        void goto(resolve(localizedHref("/")), { replaceState: true, noScroll: true });
    }

    function handleCardClick(event: MouseEvent, index: number) {
        if (window.matchMedia("(hover: none)").matches && raised !== index) {
            event.preventDefault();
            raised = index;
            (event.currentTarget as HTMLAnchorElement).focus();
        }
    }
</script>

<svelte:head>
    <title>{m.seggs()}</title>
</svelte:head>

<PageHead
    title={m.seggs()}
    description={m["home.embed.description"]()}
    images={[banner]}
    schemas={[softwareApplication]}
    primaryButton={{ label: m["home.embed.add"](), url: DISCORD_DISCOVERY_URL }}
    buttons={[
        { label: m["home.embed.explore"](), url: resolve(localizedHref("/eggs") as "/") },
        { label: m["home.embed.dashboard"](), url: resolve(localizedHref("/dashboard")) },
        { label: m["home.embed.support"](), url: DISCORD_SUPPORT_URL },
        { label: m["home.embed.source"](), url: GITHUB_REPO_URL }
    ]}
/>

<main class="text-center">
    {#snippet ctabtn()}
        <div class="cta-row">
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
            <a class="cta" href={DISCORD_DISCOVERY_URL} target="_blank" rel="noopener">
                <EggMarkdown text={m["home.cta.button"]()} inlineOnly interactive={false} />
            </a>
            <a class="cta cta-secondary" href={resolve(localizedHref("/eggs") as "/")}>
                {m["home.cta.explore"]()}
            </a>
        </div>
    {/snippet}

    <section class="intro">
        <span class="herosect">
            <h1 class="hero">{m.seggs()}</h1>
            <p class="text-lg sm:text-xl">
                <EggMarkdown text={m["home.hero"]()} inlineOnly interactive={false} />
            </p>
            {@render ctabtn()}
            {#if authError}
                <div class="auth-error" role="alert">
                    <div class="auth-error-body">
                        <strong>Sign-in failed ({authError})</strong>
                        {#if authErrorDesc}
                            <span>{authErrorDesc}</span>
                        {/if}
                    </div>
                    <button
                        type="button"
                        class="auth-error-close"
                        aria-label="Dismiss"
                        onclick={dismissAuthError}
                    >
                        ×
                    </button>
                </div>
            {/if}
        </span>
        <span class="flex items-center justify-center">
            <img src={seggs} width="400" height="400" class="egg -rotate-12" alt="" />
            <span class="deck">
                {#each cards as card, i (card.src)}
                    <a
                        href={resolve(localizedHref("/#features"))}
                        class="card"
                        class:raised={raised === i}
                        style:--slot={i + 1}
                        aria-label={card.alt}
                        onclick={(e) => handleCardClick(e, i)}
                        onblur={() => {
                            if (raised === i) raised = null;
                        }}
                    >
                        <img
                            src={card.src}
                            alt={card.alt}
                            width={card.width}
                            height={card.height}
                            decoding="async"
                        />
                    </a>
                {/each}
            </span>
            <img src={seggs} width="400" height="400" class="egg rotate-12" alt="" />
        </span>
    </section>

    <section id="about" class="sect">
        <h2>{m["home.about.title"]()}</h2>
        <p>
            <EggMarkdown
                text={m["home.about.desc"]()}
                inlineOnly
                interactive={false}
                preserveLineBreaks
            />
        </p>
    </section>

    <section id="features" class="sect">
        <h2>{m["home.features.title"]()}</h2>
        <span class="spangrid grid-cols-1 xl:grid-cols-3">
            <span>
                <h3>{m["home.features.fun.title"]()}</h3>
                <p>
                    <EggMarkdown
                        text={m["home.features.fun.desc"]()}
                        inlineOnly
                        interactive={false}
                        preserveLineBreaks
                    />
                </p>
            </span>
            <span>
                <h3>{m["home.features.customizable.title"]()}</h3>
                <p>
                    <EggMarkdown
                        text={m["home.features.customizable.desc"]()}
                        inlineOnly
                        interactive={false}
                        preserveLineBreaks
                    />
                </p>
            </span>
            <span>
                <h3>{m["home.features.friendly.title"]()}</h3>
                <p>
                    <EggMarkdown
                        text={m["home.features.friendly.desc"]()}
                        inlineOnly
                        interactive={false}
                        preserveLineBreaks
                    />
                </p>
            </span>
            <span>
                <h3>{m["home.features.mod.title"]()}</h3>
                <p>
                    <EggMarkdown
                        text={m["home.features.mod.desc"]()}
                        inlineOnly
                        interactive={false}
                        preserveLineBreaks
                    />
                </p>
            </span>
            <span>
                <h3>{m["home.features.extras.title"]()}</h3>
                <p>
                    <EggMarkdown
                        text={m["home.features.extras.desc"]()}
                        inlineOnly
                        interactive={false}
                        preserveLineBreaks
                    />
                </p>
            </span>
            <span>
                <h3>{m["home.features.premium.title"]()}</h3>
                <p>
                    <EggMarkdown
                        text={m["home.features.premium.desc"]({ price: data.supporterPrice })}
                        inlineOnly
                        interactive={false}
                        preserveLineBreaks
                    />
                </p>
                <a class="premium-link" href={resolve(localizedHref("/supporter") as "/")}>
                    {m["home.features.premium.cta"]()} →
                </a>
            </span>
        </span>
    </section>

    <section class="sect">
        <h2>{m["home.cta.title"]()}</h2>
        {@render ctabtn()}
    </section>
</main>

<style lang="postcss">
    @reference "../base.css";

    .intro {
        @apply grid gap-y-6;
        @apply relative -mt-28 w-full overflow-hidden sm:-mt-36;
        @apply bg-bpgrad;
        @apply pt-28 pb-15 sm:pt-42;
    }

    .herosect {
        @apply grid gap-4 px-10 sm:px-0;
    }

    .hero {
        @apply text-4xl font-extrabold sm:text-6xl;
    }

    .egg {
        @apply hidden size-100 lg:block;
    }

    .deck {
        @apply flex items-end justify-center;
        @apply px-4 pt-12 pb-4 sm:px-6;
    }

    .card {
        @apply block overflow-hidden rounded-3xl border border-white;
        @apply shrink-0 origin-bottom;

        z-index: var(--slot);

        img {
            @apply block h-56 w-auto sm:h-72 lg:h-80 xl:h-96;
        }

        & + & {
            @apply -ml-12 sm:-ml-14;
        }

        &:nth-child(1) {
            transform: rotate(-10deg) translateY(0.75rem);
        }
        &:nth-child(2) {
            transform: rotate(0deg);
        }
        &:nth-child(3) {
            transform: rotate(10deg) translateY(0.75rem);
        }

        box-shadow: 0 12px 24px rgb(0 0 0 / 0.35);
        transition:
            transform 0.35s ease,
            box-shadow 0.35s ease;

        &:hover,
        &:focus-visible,
        &:focus-within,
        &.raised {
            transform: rotate(0deg) translateY(-1.5rem) scale(1.05);
            z-index: 10;
            box-shadow: 0 28px 56px rgb(0 0 0 / 0.45);
        }

        &:focus-visible {
            @apply outline-3 outline-offset-4 outline-white;
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .card {
            transition: none;
        }
    }

    .cta-row {
        @apply mt-3 flex flex-wrap items-center justify-center gap-3 md:mt-6;
    }

    .cta {
        @apply w-fit justify-self-center bg-blurple p-4 hover:bg-blurple-dark sm:p-6;
        @apply rounded-2xl border border-transparent hover:border-white;
        @apply text-2xl;
        @apply transition-transform duration-200 hover:scale-105;
        @apply cursor-pointer;
    }

    .cta-secondary {
        @apply border-white/25 bg-mist-800/85 hover:bg-mist-700;
    }

    .herosect .cta-secondary {
        @apply border-white/50 bg-blurple-dark/10 hover:bg-blurple-dark;
    }

    .premium-link {
        @apply mt-2 inline-block text-sm font-bold text-sky-300 hover:underline;
    }

    .auth-error {
        @apply mx-auto mt-2 flex w-full max-w-xl items-start justify-between gap-3 rounded-2xl border border-red-300/60 bg-mist-950/90 px-4 py-3 text-left text-sm text-red-100 shadow-lg;
    }

    .auth-error-body {
        @apply grid min-w-0 gap-0.5 break-words;
    }

    .auth-error-close {
        @apply shrink-0 cursor-pointer rounded-lg px-2 py-0.5 text-lg leading-none font-bold text-red-200 hover:bg-white/10 hover:text-white;
    }
</style>
