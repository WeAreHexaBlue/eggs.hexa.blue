<script lang="ts">
    import { resolve } from "$app/paths";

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

    function horizontalTabScroll(node: HTMLElement, initialKey: string) {
        let currentKey = initialKey;
        let destroyed = false;

        function updateFade() {
            const maxScroll = node.scrollWidth - node.clientWidth;
            if (maxScroll <= 1) {
                node.removeAttribute("data-fade-left");
                node.removeAttribute("data-fade-right");
                return;
            }
            if (node.scrollLeft > 1) {
                node.setAttribute("data-fade-left", "true");
            } else {
                node.removeAttribute("data-fade-left");
            }
            if (node.scrollLeft < maxScroll - 1) {
                node.setAttribute("data-fade-right", "true");
            } else {
                node.removeAttribute("data-fade-right");
            }
        }

        function ensureActiveVisible(instant: boolean) {
            const active = Array.from(node.querySelectorAll<HTMLElement>("a[data-tab-key]")).find(
                (el) => el.dataset.tabKey === currentKey
            );
            if (!active) return;
            const nodeRect = node.getBoundingClientRect();
            const activeRect = active.getBoundingClientRect();
            if (activeRect.left < nodeRect.left + 24 || activeRect.right > nodeRect.right - 24) {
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
        updateFade();

        node.addEventListener("wheel", onWheel, { passive: false });
        node.addEventListener("scroll", updateFade, { passive: true });
        const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateFade) : null;
        ro?.observe(node);

        void document.fonts?.ready.then(() => {
            if (!destroyed) {
                ensureActiveVisible(true);
                updateFade();
            }
        });

        return {
            update(nextKey: string) {
                if (nextKey !== currentKey) {
                    currentKey = nextKey;
                    ensureActiveVisible(false);
                }
                updateFade();
            },
            destroy() {
                destroyed = true;
                node.removeEventListener("wheel", onWheel);
                node.removeEventListener("scroll", updateFade);
                ro?.disconnect();
            }
        };
    }
</script>

<div class:tabs-wrap={variant === "tabs"} class:pills-wrap={variant === "pills"}>
    <nav
        class="tab-scroller"
        class:tabs={variant === "tabs"}
        class:sort-pills={variant === "pills"}
        aria-label={ariaLabel}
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
</div>

<style lang="postcss">
    @reference "../../base.css";

    .tabs-wrap {
        @apply min-w-0 border-b border-white/10 pb-2;
    }

    .pills-wrap {
        @apply max-w-full min-w-0;
    }

    .tabs {
        @apply gap-2;

        a {
            @apply rounded-xl px-4 py-2 text-sm font-bold text-gray-300 hover:bg-mist-800 hover:text-white;
        }
    }

    .sort-pills {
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

        &:global([data-fade-left="true"]) {
            mask-image: linear-gradient(to right, transparent, black 1.5rem);
        }

        &:global([data-fade-right="true"]) {
            mask-image: linear-gradient(to left, transparent, black 1.5rem);
        }

        &:global([data-fade-left="true"][data-fade-right="true"]) {
            mask-image: linear-gradient(
                to right,
                transparent,
                black 1.5rem,
                black calc(100% - 1.5rem),
                transparent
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
