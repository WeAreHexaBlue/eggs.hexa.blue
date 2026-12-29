<script lang="ts">
    import { resolve } from "$app/paths";
    import { m } from "$lib/paraglide/messages";
    import { localizedHref } from "$lib/i18n";
    import { DISCORD_SUPPORT_URL, GITHUB_REPO_URL } from "$lib/web-app";
    import EggMarkdown from "$lib/components/egg-markdown.svelte";

    import seggsFlat from "$lib/assets/seggs_flat.svg";
    import hbWhite from "$lib/assets/hexablue_white.svg";
</script>

<footer class="footer">
    <span class="flex items-center gap-4">
        <a href={resolve(localizedHref("/"))} class="brand">
            <img src={seggsFlat} width="60" height="60" class="size-15" alt="" />
            <span class="hidden title md:block">{m.seggs()}</span>
        </a>

        <span class="separator" aria-hidden="true"></span>

        <a href="https://hexa.blue/" class="brand">
            <img src={hbWhite} width="60" height="60" class="size-15" alt="" />
            <span class="hidden font-inter title font-black md:block">{m.hexablue()}</span>
        </a>
    </span>
    <nav class="footer-links" aria-label={m["footer.links_label"]()}>
        <a href={resolve(localizedHref("/eggs") as "/")}>{m["nav.explore"]()}</a>
        <a href={resolve(localizedHref("/battles") as "/")}>{m["nav.battles"]()}</a>
        <a href={resolve(localizedHref("/leaderboards") as "/")}>{m["nav.leaderboards"]()}</a>
        <a href={resolve(localizedHref("/servers") as "/")}>{m["nav.servers"]()}</a>
        <a href={resolve(localizedHref("/events") as "/")}>{m["nav.events"]()}</a>
        <a href={resolve(localizedHref("/dashboard"))} data-sveltekit-preload-data="off"
            >{m["nav.dash"]()}</a
        >
        <a href={resolve(localizedHref("/supporter") as "/")}>{m["nav.supporter"]()}</a>
        <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
        <a href={DISCORD_SUPPORT_URL} target="_blank" rel="noopener noreferrer"
            >{m["nav.support"]()}</a
        >
        <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
        <a href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer">{m["nav.source"]()}</a>
    </nav>
    <p class="text-gray-300">
        <EggMarkdown text={m["footer.desc"]()} inlineOnly interactive={false} />
    </p>
</footer>

<style lang="postcss">
    @reference "../../base.css";

    .footer {
        @apply mx-auto mt-auto grid w-full;
        @apply justify-items-center gap-y-4 text-center;
        @apply rounded-t-4xl bg-mist-800 px-6 py-6 md:px-0;
    }

    .footer-links {
        @apply flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm font-semibold text-gray-200;

        a:hover {
            @apply text-white underline;
        }
    }

    .separator {
        @apply h-10 w-px bg-white/20;
    }
</style>
