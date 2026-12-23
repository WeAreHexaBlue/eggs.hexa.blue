<script lang="ts">
    import { enhance } from "$app/forms";
    import { tick } from "svelte";

    import { resolve } from "$app/paths";
    import { RATINGS } from "$lib";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { GuildChannelRatings, GuildRatings, Rating } from "$lib/server/db/bot-schema";
    import type { ChannelRatingKey } from "$lib/server/guild-settings";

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
        boost_required: m["dashboard.slug.errors.boost_required"],
        boost_tier_2_required: m["dashboard.slug.errors.boost_tier_2_required"],
        invite_failed: m["dashboard.slug.errors.invite_failed"],
        save_failed: m["dashboard.slug.errors.save_failed"],
        unknown: m["dashboard.slug.errors.unknown"]
    };

    let formState = $state(initForm());
    let submitting = $state(false);
    let overrideOrder = $state(initialOverrideOrder());
    let lastGuildId = "";

    $effect(() => {
        const guildId = data.guild.id;
        if (lastGuildId && guildId !== lastGuildId) {
            formState = initForm();
            overrideOrder = overrideOrderFrom(data.settings.channelRatings);
        }
        lastGuildId = guildId;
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

    function initialOverrideOrder(): string[] {
        return overrideOrderFrom(data.settings.channelRatings);
    }

    function resetForm() {
        formState = initForm();
        overrideOrder = overrideOrderFrom(formState.channelRatings);
    }

    function channelName(channel: { name: string; parentId: string | null }): string {
        const parent = channel.parentId
            ? data.channels.find((entry) => entry.id === channel.parentId)
            : null;

        return parent ? `${parent.name} / #${channel.name}` : `#${channel.name}`;
    }

    function channelLabel(id: string): string {
        const channel = data.channels.find((entry) => entry.id === id);

        return channel ? channelName(channel) : m["dashboard.slug.channels.unknown"]({ id });
    }

    function channelRatingLabel(rating: ChannelRatingKey): string {
        return RATING_LABELS[rating.toUpperCase() as Rating]();
    }

    function isUsedElsewhere(id: string, except: string): boolean {
        return id !== except && usedOverrides.has(id);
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
            <img class="guild-icon" src={data.guild.icon} alt="" />
        {/if}
        <h1 class="title">
            {m["dashboard.slug.heading"]()}
            <span class="text-blurple-light">{data.guild.name}</span>
        </h1>
    </header>

    <section class="sect reach-card">
        <div class="reach-head">
            <div>
                <h2>📈 {m["dashboard.slug.reach.title"]()}</h2>
                <p>{m["dashboard.slug.reach.desc"]()}</p>
            </div>
            {#if data.reach.is_public}
                <div class="reach-actions">
                    {#if data.reach.public_rank}
                        <span class="rank-pill">#{data.reach.public_rank}</span>
                    {/if}
                    <a
                        href={resolve(localizedHref(`/servers/${data.guild.id}`) as "/")}
                        class="reach-link"
                    >
                        {m["dashboard.slug.reach.view_public"]()} ↗
                    </a>
                </div>
            {/if}
        </div>
        <div class="reach-grid">
            <div class="reach-stat">
                <span class="reach-label">🥚 {m["dashboard.slug.reach.eggs"]()}</span>
                <span class="reach-value">{data.reach.egg_count}</span>
                <span class="reach-sub">
                    {m["dashboard.slug.reach.eggs_sub"]({
                        secret: String(data.reach.secret_egg_count),
                        eggboard: String(data.reach.eggboard_count)
                    })}
                </span>
            </div>
            <div class="reach-stat">
                <span class="reach-label">🧺 {m["dashboard.slug.reach.collections"]()}</span>
                <span class="reach-value">{data.reach.collections_count}</span>
                <span class="reach-sub">
                    {m["dashboard.slug.reach.collectors_sub"]({
                        count: String(data.reach.unique_collectors)
                    })}
                </span>
            </div>
            <div class="reach-stat">
                <span class="reach-label">▲ {m["dashboard.slug.reach.votes"]()}</span>
                <span class="reach-value">{data.reach.total_vote_score}</span>
            </div>
            <div class="reach-stat">
                <span class="reach-label">⚔️ {m["dashboard.slug.reach.wins"]()}</span>
                <span class="reach-value">{data.reach.battle_wins_count}</span>
            </div>
            <div class="reach-stat">
                <span class="reach-label">↗ {m["dashboard.slug.reach.join_clicks"]()}</span>
                <span class="reach-value">{data.reach.join_clicks}</span>
            </div>
        </div>
        {#if !data.reach.is_public}
            <p class="hint mt-3">{m["dashboard.slug.reach.private_hint"]()}</p>
        {/if}
    </section>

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
                        <p>{m["dashboard.slug.general.lang.desc"]()}</p>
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
                        <label for="allowExtLang"
                            >{m["dashboard.slug.general.allowExtLang.title"]()}</label
                        >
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
                        <label for="description"
                            >{m["dashboard.slug.network.description.title"]()}</label
                        >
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

        <section class="section">
            <div class="section-label">
                <h2>{m["dashboard.slug.channels.title"]()}</h2>
                <p class="section-desc">{m["dashboard.slug.channels.desc"]()}</p>
            </div>

            <div class="settings-list">
                {#if textChannels.length === 0 && channelRatingOverrides.length === 0}
                    <p class="hint">{m["dashboard.slug.channels.noChannels"]()}</p>
                {:else if channelRatingOverrides.length === 0}
                    <p class="hint">{m["dashboard.slug.channels.none"]()}</p>
                {:else}
                    <ul class="override-list">
                        {#each channelRatingOverrides as override (override.id)}
                            <li class="override-row">
                                <select
                                    aria-label={m["dashboard.slug.channels.channel"]()}
                                    value={override.id}
                                    onchange={(event) =>
                                        changeOverrideChannel(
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
                                        changeOverrideRating(
                                            override.id,
                                            override.rating,
                                            event.currentTarget.value as ChannelRatingKey
                                        )}
                                >
                                    {#each CHANNEL_RATINGS as rating (rating)}
                                        {@const selectedChannel = data.channels.find(
                                            (channel) => channel.id === override.id
                                        )}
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
                                    onclick={() => removeOverride(override.id)}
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

                <button
                    type="button"
                    class="add-override"
                    disabled={!hasUnusedChannel}
                    onclick={addOverride}
                >
                    {m["dashboard.slug.channels.add"]()}
                </button>

                <p class="hint">{m["dashboard.slug.channels.note"]()}</p>
            </div>
        </section>

        <section class="section">
            <div class="section-label">
                <h2>{m["dashboard.slug.logging.title"]()}</h2>
                <p class="section-desc">{m["dashboard.slug.logging.desc"]()}</p>
            </div>

            <div class="settings-list">
                <div class="setting-row">
                    <div class="setting-info">
                        <label for="logch">{m["dashboard.slug.logging.logch.title"]()}</label>
                        <p>{m["dashboard.slug.logging.logch.desc"]()}</p>
                    </div>
                    <select id="logch" name="logch" bind:value={formState.logch}>
                        <option value="">{m["dashboard.slug.logging.none"]()}</option>
                        {#if formState.logch && !textChannels.some((channel) => channel.id === formState.logch)}
                            <option value={formState.logch}>
                                {m["dashboard.slug.channels.unknown"]({ id: formState.logch })}
                            </option>
                        {/if}
                        {#each textChannels as channel (channel.id)}
                            <option value={channel.id}>{channelName(channel)}</option>
                        {/each}
                    </select>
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
                        <p>{m["dashboard.slug.battles.time.desc"]()}</p>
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
                        <p>{m["dashboard.slug.eggboard.channel.desc"]()}</p>
                    </div>
                    <select
                        id="eggboardChannelId"
                        name="eggboardChannelId"
                        bind:value={formState.eggboardChannelId}
                    >
                        <option value="">{m["dashboard.slug.eggboard.none"]()}</option>
                        {#if formState.eggboardChannelId && !textChannels.some((channel) => channel.id === formState.eggboardChannelId)}
                            <option value={formState.eggboardChannelId}>
                                {m["dashboard.slug.channels.unknown"]({
                                    id: formState.eggboardChannelId
                                })}
                            </option>
                        {/if}
                        {#each textChannels as channel (channel.id)}
                            <option value={channel.id}>{channelName(channel)}</option>
                        {/each}
                    </select>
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

        <section class="section">
            <div class="section-label">
                <h2>💎 {m["dashboard.slug.boost.title"]()}</h2>
                <p class="section-desc">{m["dashboard.slug.boost.desc"]()}</p>
            </div>

            <div class="settings-list">
                <p class="text-xs font-semibold text-sky-200">
                    {#if data.boost.boost_tier >= 2}
                        {m["dashboard.slug.boost.tier_2"]({
                            count: String(data.boost.boost_count)
                        })}
                    {:else if data.boost.boost_tier === 1}
                        {m["dashboard.slug.boost.tier_1"]({
                            count: String(data.boost.boost_count)
                        })}
                    {:else}
                        {m["dashboard.slug.boost.tier_0"]()}
                    {/if}
                </p>

                {#if data.boost.boost_count > 0}
                    <p class="hint">
                        {m["dashboard.slug.boost.boosted_by"]()}
                        {#each data.boost.public_booster_ids as uid, idx (uid)}
                            {@const prof = data.boosterProfiles[uid]}
                            {#if idx > 0}<span>, </span>{/if}
                            <span>{prof?.displayName ?? uid}</span>
                        {/each}
                        {#if data.boost.private_booster_count > 0}
                            <span
                                >{data.boost.public_booster_ids.length > 0 ? " + " : ""}{m[
                                    "dashboard.slug.boost.private_boosters"
                                ]({
                                    count: String(data.boost.private_booster_count)
                                })}</span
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
                        disabled={data.boost.boost_tier < 1}
                        bind:value={formState.eggboardEmoji}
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
                    <select
                        id="autoDropChannelId"
                        name="autoDropChannelId"
                        disabled={data.boost.boost_tier < 1}
                        bind:value={formState.autoDropChannelId}
                    >
                        <option value=""
                            >{m["dashboard.slug.boost.auto_drop_channel.none"]()}</option
                        >
                        {#if formState.autoDropChannelId && !textChannels.some((channel) => channel.id === formState.autoDropChannelId)}
                            <option value={formState.autoDropChannelId}>
                                {m["dashboard.slug.channels.unknown"]({
                                    id: formState.autoDropChannelId
                                })}
                            </option>
                        {/if}
                        {#each textChannels as channel (channel.id)}
                            <option value={channel.id}>{channelName(channel)}</option>
                        {/each}
                    </select>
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
                        disabled={data.boost.boost_tier < 1}
                        bind:value={formState.autoDropIntervalHours}
                    >
                        <option value=""
                            >{m["dashboard.slug.boost.auto_drop_channel.none"]()}</option
                        >
                        <option value="24">
                            {m["dashboard.slug.boost.auto_drop_interval.hours"]({ hours: "24" })}
                        </option>
                        <option value="12">
                            {m["dashboard.slug.boost.auto_drop_interval.hours"]({ hours: "12" })}
                        </option>
                        <option value="6">
                            {m["dashboard.slug.boost.auto_drop_interval.hours"]({ hours: "6" })}
                        </option>
                        <option value="3" disabled={data.boost.boost_tier < 2}>
                            {m["dashboard.slug.boost.auto_drop_interval.hours"]({ hours: "3" })}
                            {data.boost.boost_tier < 2
                                ? ` ${m["dashboard.slug.boost.auto_drop_interval.tier_2_suffix"]()}`
                                : ""}
                        </option>
                    </select>
                </div>

                {#if data.boost.boost_tier < 1 && (formState.eggboardEmoji || formState.autoDropChannelId || formState.autoDropIntervalHours)}
                    <p class="hint">{m["dashboard.slug.boost.paused_note"]()}</p>
                {/if}
            </div>
        </section>

        <input
            type="hidden"
            name="channelRatings"
            value={JSON.stringify(formState.channelRatings)}
        />

        {#if modified || submitting}
            <div class="save-popup" role="dialog" aria-labelledby="save-popup-title">
                <span class="save-popup-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            d="M12 9v4m0 4h.01M10.3 3.9 2.4 17.5A1.7 1.7 0 0 0 3.9 20h16.2a1.7 1.7 0 0 0 1.5-2.5L13.7 3.9a1.7 1.7 0 0 0-3 0Z"
                        />
                    </svg>
                </span>
                <span id="save-popup-title" class="save-popup-status">
                    {#if submitting}
                        {m["dashboard.slug.saving"]()}
                    {:else}
                        {m["dashboard.slug.unsaved"]()}
                    {/if}
                </span>
                <span class="save-popup-actions">
                    <button
                        type="button"
                        class="secondary"
                        disabled={submitting}
                        onclick={resetForm}
                    >
                        {m["dashboard.slug.reset"]()}
                    </button>
                    <button type="submit" class="primary" disabled={submitting}>
                        {m["dashboard.slug.save"]()}
                    </button>
                </span>
            </div>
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

    .switch {
        @apply relative h-6 w-12 shrink-0 cursor-pointer appearance-none rounded-full bg-mist-950 transition-colors;
        @apply checked:bg-blurple;

        &::after {
            content: "";
            @apply absolute top-0.5 left-0.5 size-5 rounded-full bg-white transition-transform;
        }

        &:checked::after {
            @apply translate-x-6;
        }

        &:focus-visible {
            @apply outline-2 outline-offset-2 outline-white;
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

    .reach-card {
        @apply mb-4 w-full max-w-7xl justify-stretch rounded-2xl border border-white/10 bg-mist-800/95 p-5 text-center shadow-lg sm:text-left;
    }

    .reach-head {
        @apply mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between;

        h2 {
            @apply text-lg font-extrabold text-white;
        }

        p {
            @apply mx-auto text-xs text-gray-300 sm:mx-0;
        }
    }

    .reach-actions {
        @apply flex flex-wrap items-center justify-center gap-2 sm:justify-end;
    }

    .rank-pill {
        @apply rounded-full border border-blurple-light/40 bg-blurple/20 px-2.5 py-0.5 text-xs font-bold text-blurple-light;
    }

    .reach-link {
        @apply rounded-xl bg-mist-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-mist-600;
    }

    .reach-grid {
        @apply grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5;
    }

    .reach-stat {
        @apply flex flex-col items-center gap-0.5 rounded-xl border border-white/10 bg-mist-950 p-3 sm:items-start;
    }

    .reach-label {
        @apply text-[11px] font-semibold text-gray-400;
    }

    .reach-value {
        @apply text-xl font-extrabold text-white;
    }

    .reach-sub {
        @apply text-[11px] text-gray-400;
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

    .save-popup {
        @apply fixed inset-x-4 bottom-4 z-50 flex flex-wrap items-center gap-3;
        @apply rounded-2xl border border-white/15 bg-mist-950 px-4 py-3 shadow-2xl shadow-black/40;
        @apply sm:inset-x-0 sm:bottom-6 sm:mx-auto sm:max-w-xl sm:flex-nowrap;
        animation: save-popup-in 180ms ease-out;

        .save-popup-icon {
            @apply flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-400/15 text-amber-300;

            svg {
                @apply size-4;
            }
        }

        .save-popup-status {
            @apply min-w-0 flex-1 text-sm font-medium text-white;
        }

        .save-popup-actions {
            @apply flex w-full items-center justify-end gap-2 sm:w-auto;
        }

        button {
            @apply rounded-xl px-4 py-2 text-sm font-semibold transition-colors;

            &:disabled {
                @apply cursor-not-allowed opacity-40;
            }
        }

        .primary {
            @apply bg-blurple text-white hover:bg-blurple-dark;
        }

        .secondary {
            @apply border border-white/15 hover:border-white/40;
        }
    }

    @keyframes save-popup-in {
        from {
            opacity: 0;
            transform: translateY(0.75rem);
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .save-popup {
            animation: none;
        }
    }
</style>
