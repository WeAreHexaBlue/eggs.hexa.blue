<script lang="ts">
    import { m } from "$lib/paraglide/messages";
    import type { Rating } from "$lib/server/db/bot-schema";
    import type { ChannelRatingKey } from "$lib/server/guild-settings";

    interface ChannelItem {
        id: string;
        name: string;
        parentId: string | null;
        nsfw: boolean;
    }

    interface Props {
        overrides: Array<{ id: string; rating: ChannelRatingKey }>;
        textChannels: ChannelItem[];
        allChannels: ChannelItem[];
        hasUnusedChannel: boolean;
        onAdd: () => void;
        onRemove: (id: string) => void;
        onChangeChannel: (oldId: string, newId: string, rating: ChannelRatingKey) => void;
        onChangeRating: (
            id: string,
            oldRating: ChannelRatingKey,
            newRating: ChannelRatingKey
        ) => void;
    }

    let {
        overrides,
        textChannels,
        allChannels,
        hasUnusedChannel,
        onAdd,
        onRemove,
        onChangeChannel,
        onChangeRating
    }: Props = $props();

    const CHANNEL_RATINGS: ChannelRatingKey[] = ["safe", "questionable", "explicit"];
    const RATING_LABELS: Record<Rating, () => string> = {
        SAFE: m["dashboard.slug.ratings.safe"],
        QUESTIONABLE: m["dashboard.slug.ratings.questionable"],
        EXPLICIT: m["dashboard.slug.ratings.explicit"]
    };

    const usedIds = $derived(new Set(overrides.map((entry) => entry.id)));

    function channelName(channel: { name: string; parentId: string | null }): string {
        const parent = channel.parentId
            ? allChannels.find((entry) => entry.id === channel.parentId)
            : null;
        return parent ? `${parent.name} / #${channel.name}` : `#${channel.name}`;
    }

    function channelLabel(id: string): string {
        const channel = allChannels.find((entry) => entry.id === id);
        return channel ? channelName(channel) : m["dashboard.slug.channels.unknown"]({ id });
    }

    function channelRatingLabel(rating: ChannelRatingKey): string {
        return RATING_LABELS[rating.toUpperCase() as Rating]();
    }

    function isUsedElsewhere(id: string, except: string): boolean {
        return id !== except && usedIds.has(id);
    }
</script>

<section class="section">
    <div class="section-label">
        <h2>{m["dashboard.slug.channels.title"]()}</h2>
        <p class="section-desc">{m["dashboard.slug.channels.desc"]()}</p>
    </div>

    <div class="settings-list">
        {#if textChannels.length === 0 && overrides.length === 0}
            <p class="hint">{m["dashboard.slug.channels.noChannels"]()}</p>
        {:else if overrides.length === 0}
            <p class="hint">{m["dashboard.slug.channels.none"]()}</p>
        {:else}
            <ul class="override-list">
                {#each overrides as override (override.id)}
                    {@const selectedChannel = allChannels.find(
                        (channel) => channel.id === override.id
                    )}
                    <li class="override-row">
                        <select
                            aria-label={m["dashboard.slug.channels.channel"]()}
                            value={override.id}
                            onchange={(event) =>
                                onChangeChannel(
                                    override.id,
                                    event.currentTarget.value,
                                    override.rating
                                )}
                        >
                            {#if !textChannels.some((channel) => channel.id === override.id)}
                                <option value={override.id}>
                                    {channelLabel(override.id)}
                                </option>
                            {/if}
                            {#each textChannels as channel (channel.id)}
                                <option
                                    value={channel.id}
                                    disabled={isUsedElsewhere(channel.id, override.id)}
                                >
                                    {channelName(channel)}
                                </option>
                            {/each}
                        </select>

                        <select
                            aria-label={m["dashboard.slug.channels.rating"]()}
                            value={override.rating}
                            onchange={(event) =>
                                onChangeRating(
                                    override.id,
                                    override.rating,
                                    event.currentTarget.value as ChannelRatingKey
                                )}
                        >
                            {#each CHANNEL_RATINGS as rating (rating)}
                                <option
                                    value={rating}
                                    disabled={rating === "explicit" &&
                                        override.rating !== "explicit" &&
                                        selectedChannel !== undefined &&
                                        !selectedChannel.nsfw}
                                >
                                    {channelRatingLabel(rating)}
                                </option>
                            {/each}
                        </select>

                        <button
                            type="button"
                            class="remove"
                            aria-label={m["dashboard.slug.channels.remove"]({
                                channel: channelLabel(override.id)
                            })}
                            onclick={() => onRemove(override.id)}
                        >
                            <svg
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="2"
                                aria-hidden="true"
                            >
                                <path stroke-linecap="round" d="M6 6l12 12M18 6L6 18" />
                            </svg>
                        </button>
                    </li>
                {/each}
            </ul>
        {/if}

        <button type="button" class="add-override" disabled={!hasUnusedChannel} onclick={onAdd}>
            {m["dashboard.slug.channels.add"]()}
        </button>
    </div>
</section>

<style lang="postcss">
    @reference "../../../base.css";

    .section {
        @apply grid grid-cols-1 items-start gap-6 rounded-2xl bg-mist-900 p-6 md:grid-cols-3 md:gap-10 lg:p-8;
    }

    .section-label {
        @apply text-left md:col-span-1;

        h2 {
            @apply text-2xl font-bold text-white;
        }

        .section-desc {
            @apply mt-2 text-sm text-mist-400;
        }
    }

    .settings-list {
        @apply grid gap-4 text-left md:col-span-2;
    }

    .override-list {
        @apply m-0 grid list-none gap-2 p-0;

        li {
            @apply list-none;
        }
    }

    .override-row {
        @apply grid grid-cols-1 items-center gap-2 sm:grid-cols-[1fr_10rem_auto];

        select {
            @apply w-full rounded-xl border border-white/10 bg-mist-950 p-2.5 text-sm text-white;
            @apply focus:border-blurple focus:ring-1 focus:ring-blurple focus:outline-none;
        }
    }

    .remove {
        @apply flex size-10 items-center justify-center justify-self-end rounded-xl border border-white/10;
        @apply text-red-300 transition-colors;

        &:hover,
        &:focus-visible {
            @apply border-red-400/50 bg-red-400/10 text-red-200;
        }

        svg {
            @apply size-4;
        }
    }

    .add-override {
        @apply w-fit justify-self-start rounded-xl border border-white/15 px-3 py-2 text-sm font-semibold transition-colors;
        @apply hover:border-white/40 hover:bg-mist-950;
        @apply disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-white/15 disabled:hover:bg-transparent;
    }

    .hint {
        @apply text-xs text-mist-400;
    }
</style>
