<script lang="ts">
    import { m } from "$lib/paraglide/messages";

    interface ChannelItem {
        id: string;
        name: string;
        parentId: string | null;
    }

    interface Props {
        id: string;
        name: string;
        value: string;
        channels: ChannelItem[];
        allChannels: ChannelItem[];
        noneLabel: string;
        disabled?: boolean;
    }

    let {
        id,
        name,
        value = $bindable(""),
        channels,
        allChannels,
        noneLabel,
        disabled = false
    }: Props = $props();

    function channelName(channel: ChannelItem): string {
        const parent = channel.parentId
            ? allChannels.find((entry) => entry.id === channel.parentId)
            : null;
        return parent ? `${parent.name} / #${channel.name}` : `#${channel.name}`;
    }
</script>

<select {id} {name} {disabled} bind:value class="field-select w-full">
    <option value="">{noneLabel}</option>
    {#if value && !channels.some((channel) => channel.id === value)}
        <option {value}>{m["dashboard.slug.channels.unknown"]({ id: value })}</option>
    {/if}
    {#each channels as channel (channel.id)}
        <option value={channel.id}>{channelName(channel)}</option>
    {/each}
</select>
