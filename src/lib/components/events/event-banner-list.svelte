<script lang="ts">
    import { resolve } from "$app/paths";
    import { localizedHref, resolveLocalizedText } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { SeasonalEventDefinition } from "$lib/server/events";

    interface Props {
        events: SeasonalEventDefinition[];
        locale: string;
    }

    let { events, locale }: Props = $props();
</script>

{#if events.length > 0}
    <section class="grid gap-2.5">
        {#each events as ev (ev.id)}
            <div class="event-banner">
                <a
                    href={resolve(localizedHref(`/eggs?tag=${encodeURIComponent(ev.tag)}`) as "/")}
                    class="event-banner-link"
                >
                    <span class="text-sm font-extrabold text-white">
                        {ev.emoji}
                        {resolveLocalizedText(ev, locale).name}
                    </span>
                    <span
                        class="rounded-full border bg-black/35 px-2 py-0.5 text-xs font-bold"
                        style:border-color={ev.accent_color}
                        style:color={ev.accent_color}
                    >
                        #{ev.tag}
                    </span>
                </a>
                <a href={resolve(localizedHref("/events") as "/")} class="event-banner-secondary">
                    {m["events.banner_leaderboard"]()} →
                </a>
            </div>
        {/each}
    </section>
{/if}

<style lang="postcss">
    @reference "../../../base.css";

    .event-banner {
        @apply relative isolate flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-mist-800/90 px-4 py-3 transition hover:border-blurple-light/60;

        &:has(.event-banner-link:focus-visible) {
            @apply ring-2 ring-blurple-light;
        }
    }

    .event-banner-link {
        @apply flex min-w-0 flex-wrap items-center gap-2 focus-visible:outline-none;

        &::after {
            content: "";
            position: absolute;
            inset: 0;
            z-index: 1;
        }
    }

    .event-banner-secondary {
        @apply relative z-10 shrink-0 text-xs font-bold text-blurple-light hover:underline;
    }
</style>
