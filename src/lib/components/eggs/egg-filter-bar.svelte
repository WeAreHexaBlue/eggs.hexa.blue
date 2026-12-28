<script lang="ts">
    import { resolve } from "$app/paths";
    import { localizedHref, ratingLabel } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { BotLanguage } from "$lib/server/languages";
    import { hasTagQueryTerms, type TagQuery } from "$lib/tags";
    import { EGG_SORT_OPTIONS, type EggSortOption } from "$lib/web-app";

    interface Props {
        tab: "explore" | "collected" | "created" | "favorites";
        viewerDiscordId: string | null;
        showExplicit: boolean;
        languages: BotLanguage[];
        tagQuery: TagQuery;
        searchQuery: string;
        filterRating: string;
        filterLang: string;
        filterTag: string;
        filterSort: EggSortOption;
        filterEggboard: boolean;
        filterSecret: boolean;
        hasActiveFilters: boolean;
        onSubmit: (e: Event) => void;
        onSearchInput: () => void;
        onApplyFilters: () => void;
        onClearFilters: () => void;
        onRemoveTagTerm: (bucket: "include" | "anyOf" | "exclude", value: string) => void;
    }

    let {
        tab,
        viewerDiscordId,
        showExplicit,
        languages,
        tagQuery,
        searchQuery = $bindable(""),
        filterRating = $bindable(""),
        filterLang = $bindable(""),
        filterTag = $bindable(""),
        filterSort = $bindable<EggSortOption>("newest"),
        filterEggboard = $bindable(false),
        filterSecret = $bindable(false),
        hasActiveFilters,
        onSubmit,
        onSearchInput,
        onApplyFilters,
        onClearFilters,
        onRemoveTagTerm
    }: Props = $props();

    function sortLabel(opt: EggSortOption): string {
        if (opt === "oldest") return m["eggs.filters.sort_oldest"]();
        if (opt === "top_voted") return m["eggs.filters.sort_top_voted"]();
        if (opt === "most_collected") return m["eggs.filters.sort_most_collected"]();
        return m["eggs.filters.sort_newest"]();
    }
</script>

<form
    method="GET"
    action={resolve(localizedHref("/eggs") as "/")}
    class="filter-bar"
    onsubmit={onSubmit}
>
    {#if tab !== "explore"}
        <input type="hidden" name="tab" value={tab} />
    {/if}
    <div class="search-row">
        <input
            type="search"
            name="q"
            bind:value={searchQuery}
            oninput={onSearchInput}
            aria-label={m["a11y.search"]()}
            placeholder={m["eggs.search.placeholder"]()}
            class="field-input w-full min-w-0 sm:w-auto sm:flex-1"
        />
        {#if hasActiveFilters}
            <button type="button" class="btn-muted" onclick={onClearFilters}>
                {m["eggs.search.clear"]()}
            </button>
        {/if}
    </div>

    <div class="filter-controls">
        <select
            name="rating"
            aria-label={m["a11y.filter_rating"]()}
            bind:value={filterRating}
            onchange={onApplyFilters}
            class="field-select"
        >
            <option value="">{m["eggs.filters.rating_all"]()}</option>
            <option value="SAFE">{ratingLabel("SAFE")}</option>
            <option value="QUESTIONABLE">{ratingLabel("QUESTIONABLE")}</option>
            {#if showExplicit}
                <option value="EXPLICIT">{ratingLabel("EXPLICIT")}</option>
            {/if}
        </select>

        <select
            name="lang"
            aria-label={m["a11y.filter_language"]()}
            bind:value={filterLang}
            onchange={onApplyFilters}
            class="field-select"
        >
            <option value="">{m["eggs.filters.lang_all"]()}</option>
            {#each languages as item (item.code)}
                <option value={item.code}>{item.name} ({item.code})</option>
            {/each}
        </select>

        <select
            name="sort"
            aria-label={m["a11y.filter_sort"]()}
            bind:value={filterSort}
            onchange={onApplyFilters}
            class="field-select"
        >
            {#each EGG_SORT_OPTIONS as opt (opt)}
                <option value={opt}>{sortLabel(opt)}</option>
            {/each}
        </select>

        <input
            type="text"
            name="tag"
            bind:value={filterTag}
            oninput={onSearchInput}
            placeholder={m["eggs.filters.tag_placeholder"]()}
            aria-label={m["eggs.filters.tag_hint"]()}
            title={m["eggs.filters.tag_hint"]()}
            class="field-input w-52 sm:w-64"
        />

        <label class="check-pill">
            <input
                type="checkbox"
                name="eggboard"
                value="1"
                bind:checked={filterEggboard}
                onchange={onApplyFilters}
            />
            <span>{m["eggs.filters.eggboard_only"]()}</span>
        </label>

        {#if tab !== "explore" && viewerDiscordId}
            <label class="check-pill">
                <input
                    type="checkbox"
                    name="secret"
                    value="1"
                    bind:checked={filterSecret}
                    onchange={onApplyFilters}
                />
                <span>{m["eggs.filters.secret_only"]()}</span>
            </label>
        {/if}
    </div>
    {#if hasTagQueryTerms(tagQuery)}
        <div class="flex flex-wrap items-center gap-2 pt-1">
            {#each tagQuery.include as t (t)}
                <button
                    type="button"
                    class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-blurple-light/45 bg-blurple/20 px-3 py-1 text-xs font-bold text-indigo-100 hover:bg-blurple/35"
                    onclick={() => onRemoveTagTerm("include", t)}
                >
                    <span>#{t}</span>
                    <span aria-hidden="true">×</span>
                </button>
            {/each}
            {#each tagQuery.anyOf as t (t)}
                <button
                    type="button"
                    class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-sky-400/45 bg-sky-500/20 px-3 py-1 text-xs font-bold text-sky-100 hover:bg-sky-500/35"
                    onclick={() => onRemoveTagTerm("anyOf", t)}
                >
                    <span>~#{t}</span>
                    <span aria-hidden="true">×</span>
                </button>
            {/each}
            {#each tagQuery.exclude as t (t)}
                <button
                    type="button"
                    class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-red-400/45 bg-red-500/20 px-3 py-1 text-xs font-bold text-red-100 hover:bg-red-500/35"
                    onclick={() => onRemoveTagTerm("exclude", t)}
                >
                    <span>-#{t}</span>
                    <span aria-hidden="true">×</span>
                </button>
            {/each}
        </div>
    {/if}
</form>

<style lang="postcss">
    @reference "../../../base.css";

    .filter-bar {
        @apply flex flex-col gap-3 rounded-2xl border border-white/10 bg-mist-800/90 p-3.5 shadow-lg;
    }

    .search-row {
        @apply flex flex-wrap items-center gap-2;
    }

    .filter-controls {
        @apply flex flex-wrap items-center gap-2;
    }

    .check-pill {
        @apply inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-mist-950 px-3 py-2 text-xs font-semibold text-gray-200 transition hover:border-white/25;

        input {
            @apply size-3.5 accent-blurple;
        }
    }
</style>
