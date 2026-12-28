<script lang="ts">
    import { m } from "$lib/paraglide/messages";
    import type { BotLanguage } from "$lib/server/languages";
    import ExplicitToggle from "$lib/components/explicit-toggle.svelte";

    interface Props {
        isPublic: boolean;
        allowExplicitDms: boolean;
        lang: string;
        notifyWeb: boolean;
        notifyDm: boolean;
        notifyCollections: boolean;
        notifyVotes: boolean;
        notifyEggboardSecret: boolean;
        notifyBattleWins: boolean;
        showExplicit: boolean;
        languages: BotLanguage[];
        saving: boolean;
        savedMsg: string | null;
        errorMsg: string | null;
        onSubmit: (e: Event) => void;
        onToggleWebExplicit: () => void;
    }

    let {
        isPublic = $bindable(),
        allowExplicitDms = $bindable(),
        lang = $bindable(),
        notifyWeb = $bindable(),
        notifyDm = $bindable(),
        notifyCollections = $bindable(),
        notifyVotes = $bindable(),
        notifyEggboardSecret = $bindable(),
        notifyBattleWins = $bindable(),
        showExplicit,
        languages,
        saving,
        savedMsg = $bindable(),
        errorMsg,
        onSubmit,
        onToggleWebExplicit
    }: Props = $props();
</script>

{#snippet toggleRow(
    title: string,
    desc: string | null,
    checked: boolean,
    onChange: (next: boolean) => void
)}
    <label class="setting-row">
        <div>
            <strong>{title}</strong>
            {#if desc}
                <p>{desc}</p>
            {/if}
        </div>
        <input
            type="checkbox"
            {checked}
            onchange={(e) => {
                onChange(e.currentTarget.checked);
                savedMsg = null;
            }}
            class="switch"
        />
    </label>
{/snippet}

<form class="settings-card" onsubmit={onSubmit}>
    <h2>{m["profile.settings.title"]()}</h2>

    {@render toggleRow(
        m["profile.settings.public"](),
        m["profile.settings.public_desc"](),
        isPublic,
        (v) => (isPublic = v)
    )}

    {@render toggleRow(
        m["profile.settings.allow_explicit_dms"](),
        m["profile.settings.allow_explicit_dms_desc"](),
        allowExplicitDms,
        (v) => (allowExplicitDms = v)
    )}

    <div class="setting-row-stack">
        <div>
            <strong>{m["profile.settings.lang"]()}</strong>
        </div>
        <select bind:value={lang} onchange={() => (savedMsg = null)} class="field-select">
            <option value="">{m["app.common.auto_default"]()}</option>
            {#if lang && !languages.some((item) => item.code === lang)}
                <option value={lang}>{lang}</option>
            {/if}
            {#each languages as item (item.code)}
                <option value={item.code}>{item.name} ({item.code})</option>
            {/each}
        </select>
    </div>

    <div class="setting-row-stack">
        <div>
            <strong>{m["profile.settings.explicit_web"]()}</strong>
            <p>{m["profile.settings.explicit_web_desc"]()}</p>
        </div>
        <ExplicitToggle enabled={showExplicit} onToggle={onToggleWebExplicit} />
    </div>

    <h3 class="pt-2 text-base font-extrabold text-white">
        {m["profile.settings.notifications_heading"]()}
    </h3>

    {@render toggleRow(m["profile.settings.notify_web"](), null, notifyWeb, (v) => (notifyWeb = v))}
    {@render toggleRow(
        m["profile.settings.notify_dm"](),
        m["profile.settings.notify_dm_desc"](),
        notifyDm,
        (v) => (notifyDm = v)
    )}
    {@render toggleRow(
        m["profile.settings.notify_collections"](),
        null,
        notifyCollections,
        (v) => (notifyCollections = v)
    )}
    {@render toggleRow(
        m["profile.settings.notify_votes"](),
        null,
        notifyVotes,
        (v) => (notifyVotes = v)
    )}
    {@render toggleRow(
        m["profile.settings.notify_eggboard_secret"](),
        null,
        notifyEggboardSecret,
        (v) => (notifyEggboardSecret = v)
    )}
    {@render toggleRow(
        m["profile.settings.notify_battle_wins"](),
        null,
        notifyBattleWins,
        (v) => (notifyBattleWins = v)
    )}

    {#if savedMsg}
        <p class="text-sm font-semibold text-emerald-300" role="status">{savedMsg}</p>
    {/if}
    {#if errorMsg}
        <p class="text-sm font-semibold text-red-300" role="alert">{errorMsg}</p>
    {/if}

    <div class="flex justify-end pt-2">
        <button type="submit" class="btn-primary" disabled={saving}>
            {saving ? m["app.common.saving"]() : m["app.common.save"]()}
        </button>
    </div>
</form>

<style lang="postcss">
    @reference "../../../base.css";

    .settings-card {
        @apply grid gap-4 rounded-2xl border border-white/10 bg-mist-800/95 p-6 shadow-xl;

        h2 {
            @apply text-xl font-extrabold text-white;
        }
    }

    .setting-row {
        @apply flex cursor-pointer items-center justify-between gap-4 border-b border-white/10 pb-3 text-left last:border-b-0 last:pb-0;

        strong {
            @apply block text-sm font-bold text-white;
        }

        p {
            @apply text-xs text-gray-400;
        }
    }

    .setting-row-stack {
        @apply flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3 text-left last:border-b-0 last:pb-0;

        strong {
            @apply block text-sm font-bold text-white;
        }

        p {
            @apply text-xs text-gray-400;
        }
    }
</style>
