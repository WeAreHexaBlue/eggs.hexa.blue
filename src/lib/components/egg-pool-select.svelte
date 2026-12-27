<script lang="ts">
    import { stripEggMarkdown } from "$lib/egg-markdown";
    import { ratingLabel } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { SerializedEgg } from "$lib/server/services/eggs";

    interface Props {
        eggs: SerializedEgg[];
        value?: string;
        label: string;
        emptyOptionLabel?: string;
        cssClass?: string;
    }

    let {
        eggs,
        value = $bindable(""),
        label,
        emptyOptionLabel,
        cssClass = "field-label sm:col-span-2"
    }: Props = $props();
</script>

<label class={cssClass}>
    <span>{label}</span>
    <select bind:value class="field-input w-full min-w-0">
        <option value="">{emptyOptionLabel ?? m["battles.create_challenge.random_egg"]()}</option>
        {#each eggs as item (item.id)}
            <option value={String(item.id)}>
                #{item.id} — {(item.text
                    ? stripEggMarkdown(item.text, { utcTimestamps: true }).slice(0, 60)
                    : "") || m["app.common.media_egg"]()} ({ratingLabel(item.rating)})
            </option>
        {/each}
    </select>
</label>
