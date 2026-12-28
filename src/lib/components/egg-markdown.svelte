<script lang="ts">
    import { onMount } from "svelte";
    import { SvelteSet } from "svelte/reactivity";
    import { m } from "$lib/paraglide/messages";
    import {
        formatDiscordTimestamp,
        parseEggMarkdown,
        parseEggMarkdownInline,
        type EggMarkdownBlock,
        type EggMarkdownInline
    } from "$lib/egg-markdown";

    interface Props {
        text: string;
        compact?: boolean;
        inlineOnly?: boolean;
        interactive?: boolean;
        preserveLineBreaks?: boolean;
    }

    let {
        text,
        compact = false,
        inlineOnly = false,
        interactive = true,
        preserveLineBreaks = false
    }: Props = $props();

    const blocks = $derived(inlineOnly ? [] : parseEggMarkdown(text));
    const inlines = $derived(
        inlineOnly ? parseEggMarkdownInline(text, { preserveLineBreaks }) : []
    );

    const revealedIds = new SvelteSet<number>();
    let lastText = "";
    let mounted = $state(false);

    onMount(() => {
        mounted = true;
    });

    $effect(() => {
        if (text !== lastText) {
            lastText = text;
            revealedIds.clear();
        }
    });

    function revealSpoiler(e: MouseEvent | KeyboardEvent, id: number) {
        if (revealedIds.has(id)) return;
        e.preventDefault();
        e.stopPropagation();
        revealedIds.add(id);
    }

    function spoilerKeydown(e: KeyboardEvent, id: number) {
        if (e.key === "Enter" || e.key === " ") {
            revealSpoiler(e, id);
        }
    }

    function isoTimestamp(unix: number): string {
        const d = new Date(unix * 1000);
        return Number.isFinite(d.getTime()) ? d.toISOString() : `<t:${unix}>`;
    }

    function ssrTimestampLabel(unix: number): string {
        const d = new Date(unix * 1000);
        return Number.isFinite(d.getTime())
            ? `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`
            : `<t:${unix}>`;
    }
    function emojiUrl(node: Extract<EggMarkdownInline, { type: "emoji" }>): string {
        const ext = node.animated ? "gif" : "webp";
        return `https://cdn.discordapp.com/emojis/${node.id}.${ext}?size=48`;
    }
</script>

{#snippet renderInlines(nodes: EggMarkdownInline[])}
    {#each nodes as node, idx (idx)}
        {#if node.type === "text"}
            {node.value}
        {:else if node.type === "break"}
            <br />
        {:else if node.type === "bold"}
            <strong>{@render renderInlines(node.children)}</strong>
        {:else if node.type === "italic"}
            <em>{@render renderInlines(node.children)}</em>
        {:else if node.type === "underline"}
            <u>{@render renderInlines(node.children)}</u>
        {:else if node.type === "strike"}
            <s>{@render renderInlines(node.children)}</s>
        {:else if node.type === "code"}
            <code class="md-code">{node.value}</code>
        {:else if node.type === "emoji"}
            <img
                src={emojiUrl(node)}
                alt={`:${node.name}:`}
                title={`:${node.name}:`}
                class="md-emoji"
                loading="lazy"
                referrerpolicy="no-referrer"
            />
        {:else if node.type === "timestamp"}
            <time
                class="md-timestamp"
                datetime={isoTimestamp(node.unix)}
                title={mounted ? formatDiscordTimestamp(node.unix, "F") : isoTimestamp(node.unix)}
            >
                {mounted
                    ? formatDiscordTimestamp(node.unix, node.style)
                    : ssrTimestampLabel(node.unix)}
            </time>
        {:else if node.type === "spoiler"}
            {#if interactive}
                {@const isRevealed = revealedIds.has(node.id)}
                {#if isRevealed}
                    <span class="md-spoiler revealed">
                        {@render renderInlines(node.children)}
                    </span>
                {:else}
                    <span
                        role="button"
                        tabindex="0"
                        class="md-spoiler"
                        aria-label={m["app.common.reveal_spoiler"]()}
                        onclick={(e) => revealSpoiler(e, node.id)}
                        onkeydown={(e) => spoilerKeydown(e, node.id)}
                    >
                        <span class="spoiler-concealed" inert aria-hidden="true">
                            {@render renderInlines(node.children)}
                        </span>
                    </span>
                {/if}
            {:else}
                <span class="md-spoiler-static" aria-label={m["app.common.spoiler"]()}>
                    <span class="spoiler-concealed" inert aria-hidden="true">
                        {@render renderInlines(node.children)}
                    </span>
                </span>
            {/if}
        {:else if node.type === "link"}
            {#if interactive}
                <a
                    href={node.url}
                    target="_blank"
                    rel="external noopener noreferrer"
                    class="md-link"
                    onclick={(e) => e.stopPropagation()}
                >
                    {@render renderInlines(node.children)}
                </a>
            {:else}
                <span class="md-link-static">{@render renderInlines(node.children)}</span>
            {/if}
        {/if}
    {/each}
{/snippet}

{#snippet renderBlocks(blockList: EggMarkdownBlock[])}
    {#each blockList as block, idx (idx)}
        {#if block.type === "paragraph"}
            <p class="md-p">{@render renderInlines(block.children)}</p>
        {:else if block.type === "heading"}
            {#if block.level === 1}
                <h3 class="md-h1">{@render renderInlines(block.children)}</h3>
            {:else if block.level === 2}
                <h4 class="md-h2">{@render renderInlines(block.children)}</h4>
            {:else}
                <h5 class="md-h3">{@render renderInlines(block.children)}</h5>
            {/if}
        {:else if block.type === "subtext"}
            <p class="md-subtext">{@render renderInlines(block.children)}</p>
        {:else if block.type === "blockquote"}
            <blockquote class="md-quote">
                {@render renderBlocks(block.children)}
            </blockquote>
        {:else if block.type === "list"}
            {#if block.ordered}
                <ol class="md-ol">
                    {#each block.items as item, itemIdx (itemIdx)}
                        <li>{@render renderInlines(item)}</li>
                    {/each}
                </ol>
            {:else}
                <ul class="md-ul">
                    {#each block.items as item, itemIdx (itemIdx)}
                        <li>{@render renderInlines(item)}</li>
                    {/each}
                </ul>
            {/if}
        {:else if block.type === "codeblock"}
            <pre class="md-pre"><code>{block.code}</code></pre>
        {/if}
    {/each}
{/snippet}

{#if inlineOnly}
    <span class="md-inline">{@render renderInlines(inlines)}</span>
{:else}
    <div class="md-root" class:compact>
        {@render renderBlocks(blocks)}
    </div>
{/if}

<style lang="postcss">
    @reference "../../base.css";

    .md-root {
        @apply grid gap-1.5 break-words;
    }

    .md-inline {
        @apply break-words;
    }

    .md-p {
        @apply m-0 leading-relaxed;
    }

    .md-h1 {
        @apply m-0 text-lg font-extrabold text-white;
    }

    .md-h2 {
        @apply m-0 text-base font-extrabold text-white;
    }

    .md-h3 {
        @apply m-0 text-sm font-bold text-white;
    }

    .compact {
        .md-h1,
        .md-h2,
        .md-h3 {
            @apply text-sm;
        }
    }

    .md-subtext {
        @apply m-0 text-xs text-gray-400;
    }

    .md-quote {
        @apply m-0 grid gap-1 border-l-3 border-white/30 pl-3 text-gray-200;
    }

    .md-ul,
    .md-ol {
        @apply m-0 grid gap-0.5 pl-4;
    }

    .md-ul li {
        @apply list-outside list-disc;
    }

    .md-ol li {
        @apply list-outside list-decimal;
    }

    .md-code {
        @apply rounded bg-black/45 px-1.5 py-0.5 font-mono text-[0.85em] text-gray-100;
    }

    .md-pre {
        @apply m-0 overflow-x-auto rounded-lg border border-white/10 bg-black/50 p-2.5 font-mono text-xs leading-relaxed text-gray-100;
    }

    .md-link {
        @apply relative z-10 text-blurple-light underline decoration-blurple-light/60 hover:text-white;
    }

    .md-link-static {
        @apply text-blurple-light underline decoration-blurple-light/60;
    }

    .md-spoiler {
        @apply relative z-10 inline cursor-pointer rounded bg-white/20 px-1 py-0.5 transition select-none hover:bg-white/25;

        &.revealed {
            @apply cursor-auto bg-white/10 select-text;
        }
    }

    .md-spoiler-static {
        @apply inline rounded bg-white/20 px-1 py-0.5 select-none;
    }

    .spoiler-concealed {
        @apply pointer-events-none opacity-0;
    }

    .md-emoji {
        @apply inline-block size-5 object-contain align-text-bottom;
    }

    .md-timestamp {
        @apply rounded bg-white/10 px-1 py-0.5 text-[0.9em] text-gray-200;
    }
</style>
