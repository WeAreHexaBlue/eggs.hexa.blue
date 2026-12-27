<script lang="ts">
    import { m } from "$lib/paraglide/messages";
    import type { GuildBoostSummary } from "$lib/server/services/boosts";
    import type { WebUserProfile } from "$lib/server/web-profiles";
    import ChannelSelect from "./channel-select.svelte";

    interface ChannelItem {
        id: string;
        name: string;
        parentId: string | null;
    }

    interface Props {
        boost: GuildBoostSummary;
        boosterProfiles: Record<string, WebUserProfile>;
        eggboardEmoji: string;
        autoDropChannelId: string;
        autoDropIntervalHours: string;
        textChannels: ChannelItem[];
        allChannels: ChannelItem[];
    }

    let {
        boost,
        boosterProfiles,
        eggboardEmoji = $bindable(""),
        autoDropChannelId = $bindable(""),
        autoDropIntervalHours = $bindable(""),
        textChannels,
        allChannels
    }: Props = $props();
</script>

<section class="section">
    <div class="section-label">
        <h2>{m["dashboard.slug.boost.title"]()}</h2>
        <p class="section-desc">{m["dashboard.slug.boost.desc"]()}</p>
    </div>

    <div class="settings-list">
        <p class="text-xs font-semibold text-sky-200">
            {#if boost.boost_tier >= 2}
                {m["dashboard.slug.boost.tier_2"]({ count: String(boost.boost_count) })}
            {:else if boost.boost_tier === 1}
                {m["dashboard.slug.boost.tier_1"]({ count: String(boost.boost_count) })}
            {:else}
                {m["dashboard.slug.boost.tier_0"]()}
            {/if}
        </p>

        {#if boost.boost_count > 0}
            <p class="hint">
                {m["dashboard.slug.boost.boosted_by"]()}
                {#each boost.public_booster_ids as uid, idx (uid)}
                    {@const prof = boosterProfiles[uid]}
                    {#if idx > 0}<span>, </span>{/if}
                    <span>{prof?.displayName ?? uid}</span>
                {/each}
                {#if boost.private_booster_count > 0}
                    <span
                        >{boost.public_booster_ids.length > 0 ? " + " : ""}{m[
                            "dashboard.slug.boost.private_boosters"
                        ]({ count: String(boost.private_booster_count) })}</span
                    >
                {/if}
            </p>
        {/if}

        <div class="setting-row">
            <div class="setting-info">
                <label for="eggboardEmoji">
                    {m["dashboard.slug.boost.emoji.title"]()}
                </label>
                <p>{m["dashboard.slug.boost.emoji.desc"]()}</p>
            </div>
            <input
                id="eggboardEmoji"
                name="eggboardEmoji"
                type="text"
                maxlength="64"
                placeholder={m["dashboard.slug.boost.emoji.placeholder"]()}
                disabled={boost.boost_tier < 1}
                bind:value={eggboardEmoji}
                class="rounded-xl border border-white/10 bg-mist-950 p-2.5 text-sm text-white disabled:opacity-50"
            />
        </div>

        <div class="setting-row">
            <div class="setting-info">
                <label for="autoDropChannelId">
                    {m["dashboard.slug.boost.auto_drop_channel.title"]()}
                </label>
                <p>{m["dashboard.slug.boost.auto_drop_channel.desc"]()}</p>
            </div>
            <ChannelSelect
                id="autoDropChannelId"
                name="autoDropChannelId"
                disabled={boost.boost_tier < 1}
                bind:value={autoDropChannelId}
                channels={textChannels}
                {allChannels}
                noneLabel={m["dashboard.slug.boost.auto_drop_channel.none"]()}
            />
        </div>

        <div class="setting-row">
            <div class="setting-info">
                <label for="autoDropIntervalHours">
                    {m["dashboard.slug.boost.auto_drop_interval.title"]()}
                </label>
                <p>{m["dashboard.slug.boost.auto_drop_interval.desc"]()}</p>
            </div>
            <select
                id="autoDropIntervalHours"
                name="autoDropIntervalHours"
                disabled={boost.boost_tier < 1}
                bind:value={autoDropIntervalHours}
                class="field-select w-full disabled:opacity-50"
            >
                <option value="">{m["dashboard.slug.boost.auto_drop_channel.none"]()}</option>
                <option value="24">
                    {m["dashboard.slug.boost.auto_drop_interval.hours"]({ hours: "24" })}
                </option>
                <option value="12">
                    {m["dashboard.slug.boost.auto_drop_interval.hours"]({ hours: "12" })}
                </option>
                <option value="6">
                    {m["dashboard.slug.boost.auto_drop_interval.hours"]({ hours: "6" })}
                </option>
                <option value="3" disabled={boost.boost_tier < 2 && autoDropIntervalHours !== "3"}>
                    {m["dashboard.slug.boost.auto_drop_interval.hours"]({ hours: "3" })}
                    {boost.boost_tier < 2
                        ? ` ${m["dashboard.slug.boost.auto_drop_interval.tier_2_suffix"]()}`
                        : ""}
                </option>
            </select>
        </div>

        {#if boost.boost_tier < 1 && (eggboardEmoji || autoDropChannelId || autoDropIntervalHours)}
            <p class="hint">{m["dashboard.slug.boost.paused_note"]()}</p>
        {/if}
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

    .setting-row {
        @apply grid gap-4 sm:grid-cols-2 sm:items-center;
    }

    .setting-info {
        @apply space-y-1 text-left;

        label {
            @apply block text-base font-medium text-balance text-white;
        }

        p {
            @apply text-sm text-mist-400;
        }
    }

    .hint {
        @apply text-xs text-mist-400;
    }
</style>
