<script lang="ts">
    import { resolve } from "$app/paths";
    import { m } from "$lib/paraglide/messages";

    export interface TabBarItem {
        key: string;
        label: string;
        href: string;
    }

    interface Props {
        items: TabBarItem[];
        activeKey: string;
        ariaLabel: string;
        variant?: "tabs" | "pills";
    }

    let { items, activeKey, ariaLabel, variant = "tabs" }: Props = $props();

    let scrollerEl = $state<HTMLElement | null>(null);
    let canScrollLeft = $state(false);
    let canScrollRight = $state(false);

    function scrollByDirection(direction: -1 | 1) {
        if (!scrollerEl) return;
        const step = Math.max(140, Math.round(scrollerEl.clientWidth * 0.65));
        const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        scrollerEl.scrollBy({
            left: direction * step,
            behavior: reduced ? "auto" : "smooth"
        });
    }

    function horizontalTabScroll(node: HTMLElement, initialKey: string) {
        let currentKey = initialKey;
        let destroyed = false;

        function updateScrollState() {
            const maxScroll = node.scrollWidth - node.clientWidth;
            if (maxScroll <= 1) {
                canScrollLeft = false;
                canScrollRight = false;
                return;
            }
            canScrollLeft = node.scrollLeft > 1;
            canScrollRight = node.scrollLeft < maxScroll - 1;
        }

        function ensureActiveVisible(instant: boolean) {
            const active = Array.from(node.querySelectorAll<HTMLElement>("a[data-tab-key]")).find(
                (el) => el.dataset.tabKey === currentKey
            );
            if (!active) return;
            const nodeRect = node.getBoundingClientRect();
            const activeRect = active.getBoundingClientRect();
            if (activeRect.left < nodeRect.left + 40 || activeRect.right > nodeRect.right - 40) {
                const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
                const left = Math.max(
                    0,
                    node.scrollLeft +
                        (activeRect.left - nodeRect.left) -
                        (node.clientWidth - activeRect.width) / 2
                );
                node.scrollTo({ left, behavior: instant || reduced ? "auto" : "smooth" });
            }
        }

        function onWheel(e: WheelEvent) {
            const maxScroll = node.scrollWidth - node.clientWidth;
            if (maxScroll <= 1) return;
            if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
            if (e.deltaY === 0) return;

            let delta = e.deltaY;
            if (e.deltaMode === WheelEvent.DOM_DELTA_LINE) {
                delta *= 16;
            } else if (e.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
                delta *= node.clientWidth;
            }

            const prev = node.scrollLeft;
            const next = Math.min(maxScroll, Math.max(0, prev + delta));
            if (next !== prev) {
                e.preventDefault();
                node.scrollLeft = next;
            }
        }

        ensureActiveVisible(true);
        updateScrollState();

        const wheelTarget = node.parentElement ?? node;
        wheelTarget.addEventListener("wheel", onWheel, { passive: false });
        node.addEventListener("scroll", updateScrollState, { passive: true });
        const ro =
            typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateScrollState) : null;
        ro?.observe(node);

        void document.fonts?.ready.then(() => {
            if (!destroyed) {
                ensureActiveVisible(true);
                updateScrollState();
            }
        });

        return {
            update(nextKey: string) {
                if (nextKey !== currentKey) {
                    currentKey = nextKey;
                    ensureActiveVisible(false);
                }
                updateScrollState();
            },
            destroy() {
                destroyed = true;
                wheelTarget.removeEventListener("wheel", onWheel);
                node.removeEventListener("scroll", updateScrollState);
                ro?.disconnect();
            }
        };
    }
</script>

<div class:tabs-wrap={variant === "tabs"} class:pills-wrap={variant === "pills"}>
    <div class="tab-track">
        {#if canScrollLeft}
            <button
                type="button"
                class="scroll-btn scroll-btn-left"
                class:compact={variant === "pills"}
                aria-label={m["app.common.previous"]()}
                onclick={() => scrollByDirection(-1)}
            >
                <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                    <path
                        d="M12.5 5L7.5 10L12.5 15"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                    />
                </svg>
            </button>
        {/if}

        <nav
            bind:this={scrollerEl}
            class="tab-scroller"
            class:tabs={variant === "tabs"}
            class:sort-pills={variant === "pills"}
            aria-label={ariaLabel}
            data-fade-left={canScrollLeft ? "true" : undefined}
            data-fade-right={canScrollRight ? "true" : undefined}
            use:horizontalTabScroll={activeKey}
        >
            {#each items as item (item.key)}
                <a
                    href={resolve(item.href as "/")}
                    data-tab-key={item.key}
                    class:active={activeKey === item.key}
                    aria-current={activeKey === item.key ? "page" : undefined}
                >
                    {item.label}
                </a>
            {/each}
        </nav>

        {#if canScrollRight}
            <button
                type="button"
                class="scroll-btn scroll-btn-right"
                class:compact={variant === "pills"}
                aria-label={m["app.common.next"]()}
                onclick={() => scrollByDirection(1)}
            >
                <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                    <path
                        d="M7.5 5L12.5 10L7.5 15"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                    />
                </svg>
            </button>
        {/if}
    </div>
</div>

<style lang="postcss">
    @reference "../../base.css";

    .tabs-wrap {
        @apply min-w-0 border-b border-white/10 pb-2;
    }

    .pills-wrap {
        @apply max-w-full min-w-0;
    }

    .tab-track {
        @apply relative min-w-0;
    }

    .scroll-btn {
        @apply absolute top-1/2 z-10 flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-mist-900/90 text-gray-200 shadow-md backdrop-blur-xs transition hover:border-white/30 hover:bg-mist-800 hover:text-white;

        svg {
            @apply size-4;
        }

        &.compact {
            @apply size-6;

            svg {
                @apply size-3.5;
            }
        }
    }

    .scroll-btn-left {
        @apply left-0;
    }

    .scroll-btn-right {
        @apply right-0;
    }

    .tabs {
        --fade: 2.75rem;
        @apply gap-2;

        a {
            @apply rounded-xl px-4 py-2 text-sm font-bold text-gray-300 hover:bg-mist-800 hover:text-white;
        }
    }

    .sort-pills {
        --fade: 2.25rem;
        @apply gap-1.5;

        a {
            @apply rounded-xl bg-mist-800 px-3 py-1.5 text-xs font-bold text-gray-300 hover:bg-mist-700 hover:text-white;
        }
    }

    .tab-scroller {
        @apply flex flex-nowrap overflow-x-auto;
        scrollbar-width: none;
        -ms-overflow-style: none;
        overscroll-behavior-x: contain;

        &::-webkit-scrollbar {
            display: none;
        }

        &[data-fade-left="true"] {
            mask-image: linear-gradient(to right, transparent 0.25rem, black var(--fade, 2.75rem));
        }

        &[data-fade-right="true"] {
            mask-image: linear-gradient(to left, transparent 0.25rem, black var(--fade, 2.75rem));
        }

        &[data-fade-left="true"][data-fade-right="true"] {
            mask-image: linear-gradient(
                to right,
                transparent 0.25rem,
                black var(--fade, 2.75rem),
                black calc(100% - var(--fade, 2.75rem)),
                transparent calc(100% - 0.25rem)
            );
        }

        a {
            @apply shrink-0 whitespace-nowrap transition;

            &.active {
                @apply bg-blurple text-white hover:bg-blurple hover:text-white;
            }
        }
    }
</style>
