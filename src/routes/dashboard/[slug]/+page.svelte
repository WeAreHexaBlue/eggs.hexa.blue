<script lang="ts">
    import { enhance } from "$app/forms";
    import { tick, untrack } from "svelte";

    import { RATINGS } from "$lib";
    import { m } from "$lib/paraglide/messages";
    import type { GuildChannelRatings, GuildRatings, Rating } from "$lib/server/db/bot-schema";
    import type { ChannelRatingKey } from "$lib/server/guild-settings";
    import BoostPerksSection from "$lib/components/dashboard/boost-perks-section.svelte";
    import ChannelOverridesEditor from "$lib/components/dashboard/channel-overrides-editor.svelte";
    import ChannelSelect from "$lib/components/dashboard/channel-select.svelte";
    import GuildReachCard from "$lib/components/dashboard/guild-reach-card.svelte";
    import UnsavedBar from "$lib/components/dashboard/unsaved-bar.svelte";

    const { data, form } = $props();

    type RatingContext = "normal" | "nsfw";

    const CHANNEL_RATINGS: ChannelRatingKey[] = ["safe", "questionable", "explicit"];
    const RATING_CONTEXTS: RatingContext[] = ["normal", "nsfw"];
    const NORMAL_RATINGS = RATINGS.filter((rating) => rating !== "EXPLICIT");

    const RATING_LABELS: Record<Rating, () => string> = {
        SAFE: m["dashboard.slug.ratings.safe"],
        QUESTIONABLE: m["dashboard.slug.ratings.questionable"],
        EXPLICIT: m["dashboard.slug.ratings.explicit"]
    };

    const RATING_CONTEXT_LABELS: Record<RatingContext, () => string> = {
        normal: m["dashboard.slug.ratings.normal"],
        nsfw: m["dashboard.slug.ratings.nsfw"]
    };

    const errorMessages: Record<string, () => string> = {
        unauthorized: m["dashboard.slug.errors.unauthorized"],
        not_found: m["dashboard.slug.errors.not_found"],
        bot_missing: m["dashboard.slug.errors.bot_missing"],
        invalid_lang: m["dashboard.slug.errors.invalid_lang"],
        invalid_ratings: m["dashboard.slug.errors.invalid_ratings"],
        explicit_normal: m["dashboard.slug.errors.explicit_normal"],
        invalid_channel_ratings: m["dashboard.slug.errors.invalid_channel_ratings"],
        invalid_logch: m["dashboard.slug.errors.invalid_logch"],
        invalid_battle_time: m["dashboard.slug.errors.invalid_battle_time"],
        invalid_eggboard_channel: m["dashboard.slug.errors.invalid_eggboard_channel"],
        invalid_eggboard_threshold: m["dashboard.slug.errors.invalid_eggboard_threshold"],
        invalid_eggboard_emoji: m["dashboard.slug.errors.invalid_eggboard_emoji"],
        invalid_auto_drop_channel: m["dashboard.slug.errors.invalid_auto_drop_channel"],
        invalid_auto_drop_interval: m["dashboard.slug.errors.invalid_auto_drop_interval"],
        boost_tier_2_required: m["dashboard.slug.errors.boost_tier_2_required"],
        invite_failed: m["dashboard.slug.errors.invite_failed"],
        save_failed: m["dashboard.slug.errors.save_failed"],
        unknown: m["dashboard.slug.errors.unknown"]
    };

    let formState = $state(initForm());
    let submitting = $state(false);
    let overrideOrder = $state(untrack(() => overrideOrderFrom(data.settings.channelRatings)));
    let lastGuildId = "";
    let lastSettingsJson = "";

    $effect(() => {
        const guildId = data.guild.id;
        const settingsJson = JSON.stringify(data.settings);
        if (lastGuildId && guildId !== lastGuildId) {
            formState = initForm();
            overrideOrder = overrideOrderFrom(data.settings.channelRatings);
        } else if (lastSettingsJson && settingsJson !== lastSettingsJson && !modified) {
            formState = initForm();
            overrideOrder = overrideOrderFrom(data.settings.channelRatings);
        }
        lastGuildId = guildId;
        lastSettingsJson = settingsJson;
    });

    const textChannels = $derived(
        data.channels.filter((channel) => channel.type === 0 || channel.type === 5)
    );

    const channelRatingOverrides = $derived(
        overrideOrder.flatMap((id) => {
            const rating = CHANNEL_RATINGS.find((entry) =>
                formState.channelRatings[entry].includes(id)
            );
            return rating ? [{ id, rating }] : [];
        })
    );

    const usedOverrides = $derived(new Set(channelRatingOverrides.map((entry) => entry.id)));
    const hasUnusedChannel = $derived(
        textChannels.some((channel) => !usedOverrides.has(channel.id))
    );
    const descriptionLength = $derived(formState.description.length);
    const currentLangIsSupported = $derived(
        data.languages.some((language) => language.code === formState.lang)
    );

    let modified = $derived(
        formState.lang !== data.settings.lang ||
            formState.allowExtLang !== data.settings.allowExtLang ||
            formState.viewJoinButton !== data.settings.viewJoinButton ||
            formState.description.trim() !== data.settings.description.trim() ||
            formState.public !== data.settings.public ||
            ratingsKey(formState.ratings) !== ratingsKey(data.settings.ratings) ||
            channelRatingsKey(formState.channelRatings) !==
                channelRatingsKey(data.settings.channelRatings) ||
            formState.logch !== data.settings.logch ||
            formState.battleTime !== data.settings.battleTime ||
            formState.eggboardChannelId !== data.settings.eggboardChannelId ||
            formState.eggboardThreshold !== data.settings.eggboardThreshold ||
            formState.eggboardSecretEnabled !== data.settings.eggboardSecretEnabled ||
            formState.eggboardEmoji.trim() !== data.settings.eggboardEmoji.trim() ||
            formState.autoDropChannelId !== data.settings.autoDropChannelId ||
            formState.autoDropIntervalHours !== data.settings.autoDropIntervalHours
    );

    function initForm() {
        return {
            lang: data.settings.lang,
            allowExtLang: data.settings.allowExtLang,
            viewJoinButton: data.settings.viewJoinButton,
            description: data.settings.description,
            public: data.settings.public,
            ratings: structuredClone(data.settings.ratings) as GuildRatings,
            channelRatings: structuredClone(data.settings.channelRatings) as GuildChannelRatings,
            logch: data.settings.logch,
            battleTime: data.settings.battleTime,
            eggboardChannelId: data.settings.eggboardChannelId,
            eggboardThreshold: data.settings.eggboardThreshold,
            eggboardSecretEnabled: data.settings.eggboardSecretEnabled,
            eggboardEmoji: data.settings.eggboardEmoji,
            autoDropChannelId: data.settings.autoDropChannelId,
            autoDropIntervalHours: data.settings.autoDropIntervalHours
        };
    }

    function overrideOrderFrom(ratings: GuildChannelRatings): string[] {
        const ids = CHANNEL_RATINGS.flatMap((rating) => ratings[rating]);
        return ids.filter((id, index) => ids.indexOf(id) === index);
    }

    function resetForm() {
        formState = initForm();
        overrideOrder = overrideOrderFrom(formState.channelRatings);
    }

    function addOverride() {
        const unused = textChannels.find((channel) => !usedOverrides.has(channel.id));
        if (!unused) return;
        formState.channelRatings.questionable = [
            ...formState.channelRatings.questionable,
            unused.id
        ];
        overrideOrder = [...overrideOrder, unused.id];
    }

    function removeOverride(id: string) {
        for (const rating of CHANNEL_RATINGS) {
            formState.channelRatings[rating] = formState.channelRatings[rating].filter(
                (entry) => entry !== id
            );
        }
        overrideOrder = overrideOrder.filter((entry) => entry !== id);
    }

    function changeOverrideChannel(oldId: string, newId: string, rating: ChannelRatingKey) {
        if (oldId === newId || usedOverrides.has(newId)) return;
        const targetChannel = textChannels.find((channel) => channel.id === newId);
        if (rating === "explicit" && !targetChannel?.nsfw) {
            formState.channelRatings.explicit = formState.channelRatings.explicit.filter(
                (entry) => entry !== oldId
            );
            if (!formState.channelRatings.questionable.includes(newId)) {
                formState.channelRatings.questionable = [
                    ...formState.channelRatings.questionable,
                    newId
                ];
            }
        } else {
            formState.channelRatings[rating] = formState.channelRatings[rating].map((entry) =>
                entry === oldId ? newId : entry
            );
        }
        overrideOrder = overrideOrder.map((entry) => (entry === oldId ? newId : entry));
    }

    function changeOverrideRating(
        id: string,
        oldRating: ChannelRatingKey,
        newRating: ChannelRatingKey
    ) {
        if (oldRating === newRating) return;
        formState.channelRatings[oldRating] = formState.channelRatings[oldRating].filter(
            (entry) => entry !== id
        );
        if (!formState.channelRatings[newRating].includes(id)) {
            formState.channelRatings[newRating] = [...formState.channelRatings[newRating], id];
        }
    }

    function toggleRating(context: RatingContext, rating: Rating, input?: HTMLInputElement) {
        const current = formState.ratings[context];
        if (current.includes(rating)) {
            if (current.length > 1) {
                formState.ratings[context] = current.filter((entry) => entry !== rating);
            } else if (input) {
                input.checked = true;
            }
            return;
        }
        formState.ratings[context] = [...current, rating];
    }

    function ratingsKey(ratings: GuildRatings): string {
        return RATING_CONTEXTS.map((context) =>
            [...ratings[context]].sort((a, b) => RATINGS.indexOf(a) - RATINGS.indexOf(b)).join(",")
        ).join("|");
    }

    function channelRatingsKey(ratings: GuildChannelRatings): string {
        return CHANNEL_RATINGS.map((rating) => [...ratings[rating]].sort().join(",")).join("|");
    }

    function errorText(code: string): string {
        return (errorMessages[code] ?? errorMessages.unknown)();
    }
</script>

<svelte:head>
    <title>{m["dashboard.slug.title"]({ name: data.guild.name })}</title>
    <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main class="flex flex-col items-center">
    <header class="settings-header">
        {#if data.guild.icon}
            <img class="guild-icon" src={data.guild.icon} width="56" height="56" alt="" />
        {/if}
        <h1 class="title">
            {m["dashboard.slug.heading"]()}
            <span class="text-blurple-light">{data.guild.name}</span>
        </h1>
    </header>

    <GuildReachCard guildId={data.guild.id} reach={data.reach} />

    <form
        method="POST"
        class="sect settings"
        class:busy={submitting}
        class:has-popup={modified || submitting}
        use:enhance={() => {
            submitting = true;
            return async ({ result, update }) => {
                try {
                    await update({ reset: false });
                    if (result.type === "success") {
                        await tick();
                        formState = initForm();
                        overrideOrder = overrideOrderFrom(formState.channelRatings);
                    }
                } finally {
                    submitting = false;
                }
            };
        }}
    >
        {#if form?.ok && !modified}
            <div class="alert success" role="status">{m["dashboard.slug.saved"]()}</div>
        {:else if form?.error}
            <div class="alert error" role="alert">{errorText(form.error)}</div>
        {/if}

        <section class="section">
            <div class="section-label">
                <h2>{m["dashboard.slug.general.title"]()}</h2>
            </div>

            <div class="settings-list">
                <div class="setting-row">
                    <div class="setting-info">
                        <label for="lang">{m["dashboard.slug.general.lang.title"]()}</label>
                    </div>
                    <select id="lang" name="lang" bind:value={formState.lang}>
                        {#if !currentLangIsSupported}
                            <option value={formState.lang} disabled>
                                {m["dashboard.slug.general.lang.unsupported"]({
                                    lang: formState.lang
                                })}
                            </option>
                        {/if}
                        {#each data.languages as language (language.code)}
                            <option value={language.code}>{language.name}</option>
                        {/each}
                    </select>
                </div>

                <div class="setting-row">
                    <div class="setting-info">
                        <label for="allowExtLang">
                            {m["dashboard.slug.general.allowExtLang.title"]()}
                        </label>
                        <p>{m["dashboard.slug.general.allowExtLang.desc"]()}</p>
                    </div>
                    <input
                        class="switch"
                        type="checkbox"
                        id="allowExtLang"
                        name="allowExtLang"
                        bind:checked={formState.allowExtLang}
                    />
                </div>

                <div class="setting-row">
                    <div class="setting-info">
                        <label for="viewJoinButton">
                            {m["dashboard.slug.general.viewJoinButton.title"]()}
                        </label>
                        <p>{m["dashboard.slug.general.viewJoinButton.desc"]()}</p>
                    </div>
                    <input
                        class="switch"
                        type="checkbox"
                        id="viewJoinButton"
                        name="viewJoinButton"
                        bind:checked={formState.viewJoinButton}
                    />
                </div>
            </div>
        </section>

        <section class="section">
            <div class="section-label">
                <h2>{m["dashboard.slug.network.title"]()}</h2>
            </div>

            <div class="settings-list">
                <div class="setting-row">
                    <div class="setting-info">
                        <label for="public">{m["dashboard.slug.network.public.title"]()}</label>
                        <p>{m["dashboard.slug.network.public.desc"]()}</p>
                    </div>
                    <input
                        class="switch"
                        type="checkbox"
                        id="public"
                        name="public"
                        bind:checked={formState.public}
                    />
                </div>

                <div class="setting-row">
                    <div class="setting-info">
                        <label for="description">
                            {m["dashboard.slug.network.description.title"]()}
                        </label>
                        <p>{m["dashboard.slug.network.description.desc"]()}</p>
                    </div>
                    <div class="field">
                        <textarea
                            id="description"
                            name="description"
                            maxlength="300"
                            rows="4"
                            placeholder={m["dashboard.slug.network.description.placeholder"]()}
                            bind:value={formState.description}></textarea>
                        <span class="hint">
                            {m["dashboard.slug.network.characters"]({ count: descriptionLength })}
                        </span>
                    </div>
                </div>
            </div>
        </section>

        <section class="section">
            <div class="section-label">
                <h2>{m["dashboard.slug.ratings.title"]()}</h2>
                <p class="section-desc">{m["dashboard.slug.ratings.desc"]()}</p>
            </div>

            <div class="settings-list">
                <div class="ratings-grid">
                    {#each RATING_CONTEXTS as context (context)}
                        <fieldset class="rating-group">
                            <legend>{RATING_CONTEXT_LABELS[context]()}</legend>
                            {#each context === "normal" ? NORMAL_RATINGS : RATINGS as rating (rating)}
                                <label class="rating-option">
                                    <input
                                        type="checkbox"
                                        name={`ratings.${context}`}
                                        value={rating}
                                        checked={formState.ratings[context].includes(rating)}
                                        onchange={(event) =>
                                            toggleRating(context, rating, event.currentTarget)}
                                    />
                                    <span>{RATING_LABELS[rating]()}</span>
                                </label>
                            {/each}
                        </fieldset>
                    {/each}
                </div>
                <p class="hint">{m["dashboard.slug.ratings.atLeastOne"]()}</p>
            </div>
        </section>

        <ChannelOverridesEditor
            overrides={channelRatingOverrides}
            {textChannels}
            allChannels={data.channels}
            {hasUnusedChannel}
            onAdd={addOverride}
            onRemove={removeOverride}
            onChangeChannel={changeOverrideChannel}
            onChangeRating={changeOverrideRating}
        />

        <section class="section">
            <div class="section-label">
                <h2>{m["dashboard.slug.logging.title"]()}</h2>
                <p class="section-desc">{m["dashboard.slug.logging.desc"]()}</p>
            </div>

            <div class="settings-list">
                <div class="setting-row">
                    <div class="setting-info">
                        <label for="logch">{m["dashboard.slug.logging.logch.title"]()}</label>
                    </div>
                    <ChannelSelect
                        id="logch"
                        name="logch"
                        bind:value={formState.logch}
                        channels={textChannels}
                        allChannels={data.channels}
                        noneLabel={m["dashboard.slug.logging.none"]()}
                    />
                </div>
            </div>
        </section>

        <section class="section">
            <div class="section-label">
                <h2>{m["dashboard.slug.battles.title"]()}</h2>
            </div>

            <div class="settings-list">
                <div class="setting-row">
                    <div class="setting-info">
                        <label for="battleTime">{m["dashboard.slug.battles.time.title"]()}</label>
                    </div>
                    <div class="field inline">
                        <input
                            id="battleTime"
                            name="battleTime"
                            type="number"
                            min="1"
                            max="1000000"
                            step="1"
                            required
                            bind:value={formState.battleTime}
                        />
                        <span>{m["dashboard.slug.battles.minutes"]()}</span>
                    </div>
                </div>
            </div>
        </section>

        <section class="section">
            <div class="section-label">
                <h2>{m["dashboard.slug.eggboard.title"]()}</h2>
                <p class="section-desc">{m["dashboard.slug.eggboard.desc"]()}</p>
            </div>

            <div class="settings-list">
                <div class="setting-row">
                    <div class="setting-info">
                        <label for="eggboardChannelId">
                            {m["dashboard.slug.eggboard.channel.title"]()}
                        </label>
                    </div>
                    <ChannelSelect
                        id="eggboardChannelId"
                        name="eggboardChannelId"
                        bind:value={formState.eggboardChannelId}
                        channels={textChannels}
                        allChannels={data.channels}
                        noneLabel={m["dashboard.slug.eggboard.none"]()}
                    />
                </div>

                <div class="setting-row">
                    <div class="setting-info">
                        <label for="eggboardThreshold">
                            {m["dashboard.slug.eggboard.threshold.title"]()}
                        </label>
                        <p>{m["dashboard.slug.eggboard.threshold.desc"]()}</p>
                    </div>
                    <div class="field inline">
                        <input
                            id="eggboardThreshold"
                            name="eggboardThreshold"
                            type="number"
                            min="1"
                            max="1000"
                            step="1"
                            required
                            bind:value={formState.eggboardThreshold}
                        />
                        <span>{m["dashboard.slug.eggboard.reactions"]()}</span>
                    </div>
                </div>

                <div class="setting-row">
                    <div class="setting-info">
                        <label for="eggboardSecretEnabled">
                            {m["dashboard.slug.eggboard.secret.title"]()}
                        </label>
                        <p>{m["dashboard.slug.eggboard.secret.desc"]()}</p>
                    </div>
                    <input
                        class="switch"
                        type="checkbox"
                        id="eggboardSecretEnabled"
                        name="eggboardSecretEnabled"
                        bind:checked={formState.eggboardSecretEnabled}
                    />
                </div>
            </div>
        </section>

        <BoostPerksSection
            boost={data.boost}
            boosterProfiles={data.boosterProfiles}
            bind:eggboardEmoji={formState.eggboardEmoji}
            bind:autoDropChannelId={formState.autoDropChannelId}
            bind:autoDropIntervalHours={formState.autoDropIntervalHours}
            {textChannels}
            allChannels={data.channels}
        />

        <input
            type="hidden"
            name="channelRatings"
            value={JSON.stringify(formState.channelRatings)}
        />

        {#if modified || submitting}
            <UnsavedBar {submitting} onReset={resetForm} />
        {/if}
    </form>
</main>

<style lang="postcss">
    @reference "../../../base.css";

    .settings-header {
        @apply mt-10 flex items-center justify-center gap-4 px-4;
    }

    .guild-icon {
        @apply size-14 rounded-full border border-white/20 object-cover;
    }

    .settings {
        @apply w-full max-w-7xl justify-stretch text-left;

        &.busy {
            @apply cursor-wait;
        }

        &.has-popup {
            @apply pb-32 sm:pb-24;
        }

        .section {
            @apply grid grid-cols-1 items-start gap-6 rounded-2xl bg-mist-900 p-6 md:grid-cols-3 md:gap-10 lg:p-8;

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

                .setting-row {
                    @apply grid gap-4 sm:grid-cols-2 sm:items-center;

                    .setting-info {
                        @apply space-y-1 text-left;

                        label {
                            @apply block text-base font-medium text-balance text-white;
                        }

                        p {
                            @apply text-sm text-mist-400;
                        }
                    }

                    select,
                    textarea,
                    input[type="number"] {
                        @apply w-full rounded-xl border border-white/10 bg-mist-950 p-2.5 text-sm text-white;
                        @apply focus:border-blurple focus:ring-1 focus:ring-blurple focus:outline-none;
                    }

                    textarea {
                        @apply resize-y;
                    }
                }

                .field {
                    @apply grid gap-1;

                    &.inline {
                        @apply flex items-center gap-2;

                        input {
                            @apply w-28;
                        }
                    }
                }
            }
        }
    }

    .ratings-grid {
        @apply grid gap-4 sm:grid-cols-2;
    }

    .rating-group {
        @apply grid content-start gap-2 rounded-xl border border-white/10 bg-mist-950 p-4;

        legend {
            @apply px-1 text-sm font-semibold text-white;
        }
    }

    .rating-option {
        @apply flex cursor-pointer items-center gap-2 text-sm;

        input {
            @apply size-4 accent-blurple;
        }
    }

    .hint {
        @apply text-xs text-mist-400;
    }

    .alert {
        @apply rounded-xl border px-4 py-3 text-sm;

        &.success {
            @apply border-emerald-400/30 bg-emerald-400/10 text-emerald-200;
        }

        &.error {
            @apply border-red-400/30 bg-red-400/10 text-red-200;
        }
    }
</style>
