<script lang="ts">
    import { resolve } from "$app/paths";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { SerializedNotification } from "$lib/server/services/notifications";

    interface Props {
        notifications: SerializedNotification[];
        unreadCount: number;
        markingRead: boolean;
        onMarkAllRead: () => void;
    }

    let { notifications, unreadCount, markingRead, onMarkAllRead }: Props = $props();

    function notifText(item: SerializedNotification): string {
        const id = item.egg_id !== null ? String(item.egg_id) : "?";
        if (item.kind === "collection_milestone") {
            return m["profile.notifications.collection"]({ id, count: String(item.threshold) });
        }
        if (item.kind === "vote_milestone") {
            return m["profile.notifications.vote"]({ id, count: String(item.threshold) });
        }
        if (item.kind === "eggboard_secret") {
            return m["profile.notifications.eggboard_secret"]({ id });
        }
        return m["profile.notifications.battle_win"]({ id, count: String(item.threshold) });
    }
</script>

<section class="settings-card">
    <div class="flex flex-wrap items-center justify-between gap-2">
        <h2>
            {m["profile.notifications.title"]()}
            {#if unreadCount > 0}
                <span class="ml-1 rounded-full bg-red-500 px-2 py-0.5 text-xs text-white">
                    {unreadCount}
                </span>
            {/if}
        </h2>
        {#if unreadCount > 0}
            <button
                type="button"
                class="btn-muted text-xs"
                disabled={markingRead}
                onclick={onMarkAllRead}
            >
                {m["profile.notifications.mark_all_read"]()}
            </button>
        {/if}
    </div>
    {#if notifications.length === 0}
        <p class="text-sm text-gray-400">{m["profile.notifications.empty"]()}</p>
    {:else}
        <ul class="m-0 grid list-none gap-2 p-0">
            {#each notifications as item (item.id)}
                <li class="list-none">
                    {#if item.egg_id !== null}
                        <a
                            href={resolve(localizedHref(`/eggs/${item.egg_id}`) as "/")}
                            class="notif-row clickable"
                            class:unread={!item.read_at}
                        >
                            <span class="text-gray-100">{notifText(item)}</span>
                            <span class="notif-meta">#{item.egg_id} ›</span>
                        </a>
                    {:else}
                        <div class="notif-row" class:unread={!item.read_at}>
                            <span class="text-gray-100">{notifText(item)}</span>
                        </div>
                    {/if}
                </li>
            {/each}
        </ul>
    {/if}
</section>

<style lang="postcss">
    @reference "../../../base.css";

    .settings-card {
        @apply grid gap-4 rounded-2xl border border-white/10 bg-mist-800/95 p-6 shadow-xl;

        h2 {
            @apply text-xl font-extrabold text-white;
        }
    }

    .notif-row {
        @apply flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/25 px-4 py-2.5 text-sm;

        &.unread {
            @apply border-sky-400;
        }

        &.clickable {
            @apply cursor-pointer transition hover:bg-white/10;
        }
    }

    .notif-meta {
        @apply shrink-0 text-xs font-bold text-gray-400;
    }
</style>
