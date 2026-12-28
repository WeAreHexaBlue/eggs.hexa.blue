<script lang="ts">
    import { ratingLabel } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { Rating } from "$lib/server/db/bot-schema";
    import type { BotLanguage } from "$lib/server/languages";

    interface Props {
        editText: string;
        editLink: string;
        editCredit: string;
        editRating: Rating;
        editSecret: boolean;
        editLang: string;
        editTags: string;
        clearAttachment: boolean;
        hasAttachment: boolean;
        languages: BotLanguage[];
        saving: boolean;
        onSubmit: (e: Event) => void;
        onCancel: () => void;
    }

    let {
        editText = $bindable(""),
        editLink = $bindable(""),
        editCredit = $bindable(""),
        editRating = $bindable<Rating>("SAFE"),
        editSecret = $bindable(false),
        editLang = $bindable("en"),
        editTags = $bindable(""),
        clearAttachment = $bindable(false),
        hasAttachment,
        languages,
        saving,
        onSubmit,
        onCancel
    }: Props = $props();
</script>

<form class="inline-form" onsubmit={onSubmit}>
    <label class="field-label">
        <span>{m["eggs.detail.edit_text"]()}</span>
        <textarea rows="3" bind:value={editText} class="field-textarea"></textarea>
    </label>
    <div class="grid gap-3 sm:grid-cols-2">
        <label class="field-label">
            <span>{m["eggs.detail.edit_link"]()}</span>
            <input type="url" bind:value={editLink} class="field-input" />
        </label>
        <label class="field-label">
            <span>{m["eggs.detail.edit_credit"]()}</span>
            <input type="text" bind:value={editCredit} class="field-input" />
        </label>
        <label class="field-label">
            <span>{m["app.common.rating"]()}</span>
            <select bind:value={editRating} class="field-input">
                <option value="SAFE">{ratingLabel("SAFE")}</option>
                <option value="QUESTIONABLE">{ratingLabel("QUESTIONABLE")}</option>
                <option value="EXPLICIT">{ratingLabel("EXPLICIT")}</option>
            </select>
        </label>
        <label class="field-label">
            <span>{m["app.common.language"]()}</span>
            <select bind:value={editLang} class="field-input">
                {#if editLang && !languages.some((l) => l.code === editLang)}
                    <option value={editLang}>{editLang}</option>
                {/if}
                {#each languages as lang (lang.code)}
                    <option value={lang.code}>{lang.name} ({lang.code})</option>
                {/each}
            </select>
        </label>
        <label class="field-label sm:col-span-2">
            <span>{m["eggs.detail.edit_tags"]()}</span>
            <input
                type="text"
                bind:value={editTags}
                placeholder={m["eggs.detail.edit_tags_placeholder"]()}
                class="field-input"
            />
        </label>
    </div>
    {#if hasAttachment}
        <label class="check-row">
            <input type="checkbox" bind:checked={clearAttachment} />
            <span>{m["app.common.remove_attachment"]()}</span>
        </label>
    {/if}
    <label class="check-row">
        <input type="checkbox" bind:checked={editSecret} />
        <span>{m["eggs.detail.edit_secret"]()}</span>
    </label>
    <div class="flex justify-end gap-2">
        <button type="button" class="btn-muted" onclick={onCancel}>
            {m["app.common.cancel"]()}
        </button>
        <button type="submit" class="btn-primary" disabled={saving}>
            {saving ? m["app.common.saving"]() : m["app.common.save"]()}
        </button>
    </div>
</form>

<style lang="postcss">
    @reference "../../../base.css";

    .inline-form {
        @apply grid gap-3 rounded-2xl border border-white/10 bg-black/25 p-4;
    }

    .check-row {
        @apply flex cursor-pointer items-center gap-2 text-xs font-semibold text-gray-200;
    }
</style>
