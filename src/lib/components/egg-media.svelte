<script lang="ts">
    import { m } from "$lib/paraglide/messages";
    import type { SerializedEgg } from "$lib/server/services/eggs";
    import { classifyWebMedia, isImageUrl, isSafeHttpUrl, shouldMaskMedia } from "$lib/web-app";

    interface Props {
        egg: SerializedEgg;
        compact?: boolean;
    }

    let { egg, compact = false }: Props = $props();

    let revealedForId = $state<number | null>(null);
    const revealed = $derived(revealedForId === egg.id);
    const media = $derived(classifyWebMedia(egg));
    const masked = $derived(shouldMaskMedia(egg.rating) && !revealed);

    function reveal(e: MouseEvent) {
        e.preventDefault();
        e.stopPropagation();
        revealedForId = egg.id;
    }
</script>

{#if media.kind !== "none" || egg.media_credit}
    <div class="media-wrap" class:compact>
        {#if media.kind === "image" && media.url}
            <div class="frame">
                <img
                    src={media.url}
                    alt={`Egg #${egg.id}`}
                    class:blurred={masked}
                    loading="lazy"
                    referrerpolicy="no-referrer"
                />
                {#if masked}
                    <button type="button" class="mask-btn" onclick={reveal}>
                        <span>
                            {egg.rating === "EXPLICIT"
                                ? m["explicit.explicit_warning"]()
                                : m["explicit.questionable_warning"]()}
                        </span>
                        <span class="reveal-sub">{m["explicit.reveal_media"]()}</span>
                    </button>
                {/if}
            </div>
        {:else if media.kind === "video" && media.url}
            <div class="frame">
                <!-- svelte-ignore a11y_media_has_caption -->
                <video
                    src={media.url}
                    poster={media.posterUrl ?? undefined}
                    controls={!masked}
                    playsinline
                    preload="metadata"
                    class:blurred={masked}
                    class:interactive-media={!masked}
                ></video>
                {#if masked}
                    <button type="button" class="mask-btn" onclick={reveal}>
                        <span>
                            {egg.rating === "EXPLICIT"
                                ? m["explicit.explicit_warning"]()
                                : m["explicit.questionable_warning"]()}
                        </span>
                        <span class="reveal-sub">{m["explicit.reveal_media"]()}</span>
                    </button>
                {/if}
            </div>
        {:else if media.kind === "embed" && egg.embed_preview}
            {@const preview = egg.embed_preview}
            {@const rawThumb =
                preview.direct_media_url && isImageUrl(preview.direct_media_url)
                    ? preview.direct_media_url
                    : preview.thumbnail_url}
            {@const thumb = rawThumb && isSafeHttpUrl(rawThumb) ? rawThumb : null}
            <div class="embed-box">
                <div class="embed-meta">
                    {#if preview.site_name || preview.author_name}
                        <p class="embed-site">
                            {[preview.site_name, preview.author_name].filter(Boolean).join(" • ")}
                        </p>
                    {/if}
                    {#if preview.title}
                        <p class="embed-title">{preview.title}</p>
                    {/if}
                    {#if preview.description}
                        <p class="embed-desc">{preview.description}</p>
                    {/if}
                    {#if media.url}
                        <a
                            href={media.url}
                            target="_blank"
                            rel="external noopener noreferrer"
                            class="embed-open"
                            onclick={(e) => e.stopPropagation()}
                        >
                            {m["app.common.open_external"]()} ↗
                        </a>
                    {/if}
                </div>
                {#if thumb}
                    <div class="frame embed-frame">
                        <img
                            src={thumb}
                            alt={preview.title ?? `Egg #${egg.id}`}
                            class="embed-img"
                            class:blurred={masked}
                            loading="lazy"
                            referrerpolicy="no-referrer"
                        />
                        {#if masked}
                            <button type="button" class="mask-btn" onclick={reveal}>
                                <span>
                                    {egg.rating === "EXPLICIT"
                                        ? m["explicit.explicit_warning"]()
                                        : m["explicit.questionable_warning"]()}
                                </span>
                                <span class="reveal-sub">{m["explicit.reveal_media"]()}</span>
                            </button>
                        {/if}
                    </div>
                {/if}
            </div>
        {:else if media.kind === "link" && media.url}
            <a
                href={media.url}
                target="_blank"
                rel="external noopener noreferrer"
                class="link-box"
                onclick={(e) => e.stopPropagation()}
            >
                <span class="truncate">{media.url}</span>
                <span class="shrink-0 font-semibold">{m["app.common.open_external"]()} ↗</span>
            </a>
        {/if}

        {#if egg.media_credit}
            <p class="credit">{m["app.common.credit"]()}: {egg.media_credit}</p>
        {/if}
    </div>
{/if}

<style lang="postcss">
    @reference "../../base.css";

    .media-wrap {
        @apply grid gap-1.5 text-left;
    }

    .frame {
        @apply relative aspect-video max-h-96 w-full overflow-hidden rounded-xl bg-black/35;

        img,
        video {
            @apply size-full object-contain;
        }
    }

    .compact .frame {
        @apply aspect-[16/10] max-h-56;
    }

    .frame.embed-frame {
        @apply mt-2 aspect-video max-h-52;
    }

    .blurred {
        @apply scale-105 blur-xl brightness-75 transition-all duration-300;
    }

    .mask-btn {
        @apply absolute inset-0 z-10 flex cursor-pointer flex-col items-center justify-center gap-1 bg-black/45 p-3 text-center text-white transition hover:bg-black/55;
        @apply text-xs font-bold sm:text-sm;
    }

    .interactive-media {
        @apply relative z-10;
    }

    .reveal-sub {
        @apply rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur-sm;
    }

    .embed-box {
        @apply rounded-xl border border-white/10 bg-black/30 p-3 text-left;
    }

    .embed-site {
        @apply text-xs font-semibold text-gray-400;
    }

    .embed-title {
        @apply text-sm font-bold text-white;
    }

    .embed-desc {
        @apply mt-1 line-clamp-3 text-xs text-gray-300;
    }

    .embed-open {
        @apply relative z-10 mt-2 inline-flex items-center gap-1 text-xs font-semibold text-blurple-light hover:underline;
    }

    .embed-img {
        @apply size-full rounded-lg object-cover;
    }

    .link-box {
        @apply relative z-10 flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-blurple-light hover:border-blurple-light/60;
    }

    .credit {
        @apply text-xs text-gray-400 italic;
    }
</style>
