<script lang="ts">
    import { invalidateAll } from "$app/navigation";
    import { resolve } from "$app/paths";
    import { page } from "$app/state";
    import { authClient, signInWithDiscord } from "$lib/auth-client";

    import { m } from "$lib/paraglide/messages";
    import { localeName, localizedHref } from "$lib/i18n";
    import { DISCORD_SUPPORT_URL } from "$lib/web-app";

    import { fade, slide } from "svelte/transition";
    import { cubicOut } from "svelte/easing";
    import { prefersReducedMotion } from "svelte/motion";

    import logo from "$lib/assets/seggs.svg";

    import { getLocale, locales, setLocale, type Locale } from "$lib/paraglide/runtime";

    const currentUser = $derived(page.data.viewerUser ?? null);
    const unreadCount = $derived(Number(page.data.unreadNotifications ?? 0));

    let confirmSignout = $state(false);
    let signingOut = $state(false);

    async function login() {
        const returnTo = `${page.url.pathname}${page.url.search}` || resolve(localizedHref("/"));
        await signInWithDiscord(returnTo);
    }

    async function performLogout() {
        if (signingOut) return;
        signingOut = true;
        try {
            document.getElementById("acc-actions")?.hidePopover?.();
            await authClient.signOut({
                fetchOptions: {
                    onSuccess: () => {
                        location.href = resolve(localizedHref("/"));
                    }
                }
            });
        } finally {
            signingOut = false;
            confirmSignout = false;
        }
    }

    let menuOpen = $state(false);

    function toggleMenu() {
        menuOpen = !menuOpen;
    }

    function closeMenu() {
        menuOpen = false;
    }

    function handleKeydown(e: KeyboardEvent) {
        if (e.key === "Escape") closeMenu();
    }

    function handleResize() {
        if (window.innerWidth >= 1280) closeMenu();
    }

    function handleStorage(e: StorageEvent) {
        if (e.key !== "better-auth.message" || !e.newValue) return;
        try {
            const msg = JSON.parse(e.newValue) as { event?: string };
            if (msg?.event === "session") {
                void invalidateAll();
            }
        } catch {
            // Ignore malformed cross-tab storage payloads
        }
    }
</script>

<svelte:window onkeydown={handleKeydown} onresize={handleResize} onstorage={handleStorage} />

{#snippet brand()}
    <a href={resolve(localizedHref("/"))} class="brand" onclick={closeMenu}>
        <img src={logo} width="48" height="48" class="size-10 shrink-0 sm:size-12" alt="" />
        <span class="hidden title sm:inline">{m.seggs()}</span>
        <span class="title sm:hidden">{m.seggs_short()}</span>
    </a>
{/snippet}

{#snippet links(vertical = false)}
    <span class="links" class:vertical>
        <a
            href={resolve(localizedHref("/eggs") as "/")}
            onclick={closeMenu}
            aria-current={page.route.id?.startsWith("/eggs") ? "page" : undefined}
            >{m["nav.explore"]()}</a
        >
        <a
            href={resolve(localizedHref("/battles") as "/")}
            onclick={closeMenu}
            aria-current={page.route.id?.startsWith("/battles") ? "page" : undefined}
            >{m["nav.battles"]()}</a
        >
        <a
            href={resolve(localizedHref("/leaderboards") as "/")}
            onclick={closeMenu}
            aria-current={page.route.id?.startsWith("/leaderboards") ? "page" : undefined}
            >{m["nav.leaderboards"]()}</a
        >
        <a
            href={resolve(localizedHref("/servers") as "/")}
            onclick={closeMenu}
            aria-current={page.route.id?.startsWith("/servers") ? "page" : undefined}
            >{m["nav.servers"]()}</a
        >
        <a
            href={resolve(localizedHref("/dashboard"))}
            data-sveltekit-preload-data="off"
            onclick={closeMenu}
            aria-current={page.route.id?.startsWith("/dashboard") ? "page" : undefined}
            >{m["nav.dash"]()}</a
        >
        <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
        <a href={DISCORD_SUPPORT_URL} target="_blank" rel="noopener noreferrer" onclick={closeMenu}
            >{m["nav.support"]()}</a
        >
    </span>
{/snippet}

{#snippet sessionManager()}
    {#if currentUser}
        <button
            class="pfp"
            class:bg-mist-700={!currentUser.image}
            popovertarget="acc-actions"
            aria-label={currentUser.name || m["a11y.account"]()}
        >
            {#if currentUser.image}
                <img
                    src={currentUser.image}
                    width="48"
                    height="48"
                    alt=""
                    referrerpolicy="no-referrer"
                />
            {:else}
                <span aria-hidden="true">
                    {(currentUser.name ?? "?").slice(0, 1).toUpperCase()}
                </span>
            {/if}
            {#if unreadCount > 0}
                <span
                    class="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-red-500 ring-2 ring-mist-900"
                    aria-label={m["nav.actions.unread_notifications"]({
                        count: String(unreadCount)
                    })}
                ></span>
            {/if}
        </button>

        <div
            popover
            id="acc-actions"
            ontoggle={(e) => {
                if (!(e.currentTarget as HTMLElement).matches(":popover-open")) {
                    confirmSignout = false;
                }
            }}
        >
            <a
                href={resolve(localizedHref("/profile") as "/")}
                data-sveltekit-preload-data="off"
                class="acc-link flex items-center justify-between gap-2"
                onclick={() => document.getElementById("acc-actions")?.hidePopover?.()}
            >
                <span>{m["nav.actions.profile"]()}</span>
                {#if unreadCount > 0}
                    <span
                        class="rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold text-white"
                    >
                        {unreadCount > 99 ? "99+" : unreadCount}
                    </span>
                {/if}
            </a>
            <a
                href={resolve(localizedHref("/eggs?tab=collected") as "/")}
                class="acc-link"
                onclick={() => document.getElementById("acc-actions")?.hidePopover?.()}
                >{m["nav.actions.collection"]()}</a
            >
            <a
                href={resolve(localizedHref("/eggs?tab=created") as "/")}
                class="acc-link"
                onclick={() => document.getElementById("acc-actions")?.hidePopover?.()}
                >{m["nav.actions.my_eggs"]()}</a
            >
            <a
                href={resolve(localizedHref("/supporter") as "/")}
                class="acc-link"
                onclick={() => document.getElementById("acc-actions")?.hidePopover?.()}
                >{m["nav.actions.supporter"]()}</a
            >
            <hr class="w-full border-white/15" />
            {#if confirmSignout}
                <div class="flex w-full flex-col gap-1.5">
                    <button
                        type="button"
                        class="w-full cursor-pointer rounded-lg bg-red-600 px-2.5 py-1.5 text-left text-xs font-bold text-white hover:bg-red-500 disabled:opacity-60"
                        disabled={signingOut}
                        onclick={performLogout}
                    >
                        {m["nav.actions.signout_confirm_btn"]()}
                    </button>
                    <button
                        type="button"
                        class="w-full cursor-pointer rounded-lg bg-mist-700 px-2.5 py-1.5 text-left text-xs font-semibold text-gray-200 hover:bg-mist-600"
                        disabled={signingOut}
                        onclick={() => (confirmSignout = false)}
                    >
                        {m["app.common.cancel"]()}
                    </button>
                </div>
            {:else}
                <button
                    type="button"
                    class="cursor-pointer text-left text-sm text-red-400 hover:text-red-300"
                    onclick={() => (confirmSignout = true)}>{m["nav.actions.signout"]()}</button
                >
            {/if}
        </div>
    {:else}
        <button class="signin" onclick={login}>
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="size-5 shrink-0">
                <path
                    d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z"
                />
            </svg>
            <span class="hidden sm:inline">{m["nav.actions.signin"]()}</span>
            <span class="sm:hidden">{m["nav.actions.signin_short"]()}</span>
        </button>
    {/if}
{/snippet}

{#snippet langSelector()}
    <select
        name="lang"
        class="lang rounded-md"
        aria-label={m["a11y.language"]()}
        onchange={(e) => setLocale(e.currentTarget.value as Locale)}
    >
        {#each locales as locale (locale)}
            <option
                value={locale}
                class="bg-neutral-900 text-white"
                selected={getLocale() === locale}
            >
                {localeName(locale)}
            </option>
        {/each}
    </select>
{/snippet}

<nav class="nav">
    <div class="bar">
        <span class="main">
            {@render brand()}
            <span class="desktop-only">
                {@render links()}
            </span>
        </span>
        <span class="actions">
            <span class="desktop-only">
                {@render langSelector()}
            </span>

            {@render sessionManager()}

            <!-- Hamburger icon (or X) -->
            <button
                class="hamburger"
                aria-label={menuOpen ? m["app.common.close_menu"]() : m["app.common.open_menu"]()}
                aria-expanded={menuOpen}
                aria-controls="mobile-menu"
                onclick={toggleMenu}
            >
                <span class="ham-line ham-line-1" aria-hidden="true"></span>
                <span class="ham-line ham-line-2" aria-hidden="true"></span>
                <span class="ham-line ham-line-3" aria-hidden="true"></span>
            </button>
        </span>
    </div>
    {#if menuOpen}
        <div
            id="mobile-menu"
            class="mobile-panel"
            in:slide={{ duration: prefersReducedMotion.current ? 0 : 300, easing: cubicOut }}
            out:slide={{
                duration: prefersReducedMotion.current ? 0 : 250,
                delay: prefersReducedMotion.current ? 0 : 60,
                easing: cubicOut
            }}
        >
            <div
                class="mobile-inner"
                in:fade|global={{
                    delay: prefersReducedMotion.current ? 0 : 120,
                    duration: prefersReducedMotion.current ? 0 : 200
                }}
                out:fade|global={{ duration: prefersReducedMotion.current ? 0 : 120 }}
            >
                {@render links(true)}
                {@render langSelector()}
            </div>
        </div>
    {/if}
</nav>

<style lang="postcss">
    @reference "../../base.css";

    .nav {
        @apply fixed inset-x-0 z-50 mx-auto;
        @apply m-4 rounded-xl border border-gray-300 p-4 sm:m-8;
        @apply bg-blurple;
        @apply flex flex-col items-stretch gap-2;

        @apply transition-all duration-300;
    }

    .nav:hover {
        @apply border-white shadow-lg;
    }

    .bar {
        @apply flex w-full items-center justify-between gap-2;
    }

    .brand {
        @apply shrink-0 whitespace-nowrap;
    }

    .nav .title {
        @apply text-2xl sm:text-3xl 2xl:text-4xl;
    }

    .nav .main {
        @apply flex min-w-0 items-center gap-5 2xl:gap-8;
    }

    .desktop-only {
        @apply hidden items-center xl:flex;
    }

    .links {
        @apply flex items-center gap-4 text-base font-semibold whitespace-nowrap 2xl:gap-5 2xl:text-lg;

        :hover {
            @apply underline;
        }
    }

    .links.vertical {
        @apply flex-col gap-4 md:grid md:grid-cols-3 md:gap-8;
    }

    .actions {
        @apply flex shrink-0 items-center gap-2 sm:gap-3;
    }

    .signin {
        @apply flex items-center gap-2 whitespace-nowrap;
        @apply px-3 py-2 sm:px-4;
        @apply rounded-full bg-white;
        @apply text-sm font-bold text-blurple-dark;
        @apply cursor-pointer border-2 border-transparent;
        @apply transition-all duration-200;

        &:hover {
            @apply scale-[1.03] border-white bg-blurple-light text-blurple-dark shadow-lg;
        }

        &:focus-visible {
            @apply outline-2 outline-offset-2 outline-white;
        }
    }

    #acc-actions {
        @apply m-0 mt-7 md:mt-8;
        @apply min-w-44 px-6 py-4;
        @apply bg-mist-800 text-white;
        @apply rounded-xl border border-white/15 shadow-xl;

        position-anchor: --acc-actions;
        position-area: bottom span-left;
        position-try-fallbacks: flip-block;

        &:popover-open {
            @apply flex flex-col items-start gap-2.5;
        }
    }

    @supports not (position-anchor: --acc-actions) {
        #acc-actions {
            position: fixed;
            inset: 5rem 1.5rem auto auto;
            margin: 0;
        }
    }

    .acc-link {
        @apply text-sm font-medium text-gray-200 hover:text-white hover:underline;
    }

    .hamburger {
        @apply flex cursor-pointer flex-col items-center justify-center rounded-lg p-2;
        @apply border border-transparent;
        @apply xl:hidden;
        width: 2.75rem;
        height: 2.75rem;

        --ham-line: 2px;
        --ham-gap: 6px;
        --ham-shift: calc(var(--ham-line) + var(--ham-gap));
        gap: var(--ham-gap);

        &:hover {
            @apply border-white;
        }

        &[aria-expanded="true"] {
            .ham-line-1 {
                transform: translateY(var(--ham-shift)) rotate(45deg);
            }

            .ham-line-2 {
                opacity: 0;
            }

            .ham-line-3 {
                transform: translateY(calc(var(--ham-shift) * -1)) rotate(-45deg);
            }
        }
    }

    .ham-line {
        display: block;
        width: 1.5rem;
        height: var(--ham-line);
        border-radius: 9999px;
        background: currentColor;
        transition:
            transform 300ms cubic-bezier(0.4, 0, 0.2, 1),
            opacity 200ms ease;
    }

    @media (prefers-reduced-motion: reduce) {
        .ham-line {
            transition: none;
        }
    }

    .lang {
        @apply w-fit text-center [text-align-last:center];
    }

    .mobile-panel {
        @apply xl:hidden;
    }

    .mobile-inner {
        @apply grid content-center justify-center gap-5 border-t border-white/20 pt-4;
    }

    .mobile-inner .lang {
        @apply mx-auto;
    }
</style>
