<script lang="ts">
    import { resolve } from "$app/paths";
    import { page } from "$app/state";
    import { readApiError } from "$lib/api-error";
    import { useCopyLink } from "$lib/copy-link.svelte";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { SerializedChallenge } from "$lib/server/services/challenges";
    import type { SerializedEgg } from "$lib/server/services/eggs";
    import EggPoolSelect from "$lib/components/egg-pool-select.svelte";

    interface Props {
        poolEggs: SerializedEgg[];
        showExplicit: boolean;
        showHeading?: boolean;
        onClose: () => void;
        onCreated?: (challenge: SerializedChallenge) => void | Promise<void>;
        onSubmittingChange?: (submitting: boolean) => void;
    }

    let {
        poolEggs,
        showExplicit,
        showHeading = true,
        onClose,
        onCreated,
        onSubmittingChange
    }: Props = $props();

    let eggA = $state("");
    let durationMinutes = $state(10);
    let creating = $state(false);
    let errorMsg = $state<string | null>(null);
    let created = $state<SerializedChallenge | null>(null);
    const copyState = useCopyLink();

    function challengeUrl(code: string): string {
        return new URL(resolve(localizedHref(`/battles/challenge/${code}`) as "/"), page.url.origin)
            .href;
    }

    function setSubmitting(value: boolean) {
        creating = value;
        onSubmittingChange?.(value);
    }

    async function handleSubmit(e: Event) {
        e.preventDefault();
        if (creating) return;
        setSubmitting(true);
        errorMsg = null;
        try {
            const res = await fetch("/api/v1/battles/challenges", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    egg_a_id: eggA ? Number(eggA) : null,
                    duration_minutes: Number(durationMinutes) || 10,
                    is_nsfw: showExplicit
                })
            });
            if (!res.ok) {
                const err = await readApiError(res, "Could not create challenge invite.");
                errorMsg = err.message;
                return;
            }
            const body = (await res.json()) as { challenge?: SerializedChallenge };
            if (!body.challenge) {
                errorMsg = "Could not create challenge invite.";
                return;
            }
            created = body.challenge;
            await onCreated?.(body.challenge);
        } catch {
            errorMsg = "Could not create challenge invite.";
        } finally {
            setSubmitting(false);
        }
    }
</script>

<form class="action-card" onsubmit={handleSubmit}>
    {#if showHeading}
        <h2>{m["battles.create_challenge.title"]()}</h2>
        <p class="muted">{m["battles.create_challenge.desc"]()}</p>
    {/if}
    <div class="form-grid">
        <EggPoolSelect
            eggs={poolEggs}
            bind:value={eggA}
            label={m["battles.create_challenge.pick_egg"]()}
        />
        <label class="field-label">
            <span>{m["battles.start_public.duration"]()}</span>
            <input
                type="number"
                min="1"
                max="1440"
                bind:value={durationMinutes}
                class="field-input"
            />
        </label>
    </div>
    {#if errorMsg || copyState.error}
        <p class="error-msg" role="alert">{errorMsg ?? copyState.error}</p>
    {/if}
    {#if created}
        <div class="invite-ready">
            <span class="font-bold text-emerald-300">
                {m["battles.create_challenge.ready"]()}
            </span>
            <code class="invite-url">{challengeUrl(created.code)}</code>
            <div class="flex flex-wrap justify-center gap-2 sm:justify-start">
                <button
                    type="button"
                    class="btn-muted"
                    onclick={() =>
                        copyState.copy(
                            challengeUrl(created!.code),
                            created!.code,
                            "Could not copy invite link."
                        )}
                >
                    {copyState.copiedKey === created.code
                        ? m["app.common.copied"]()
                        : m["app.common.copy_link"]()}
                </button>
                <a
                    href={resolve(localizedHref(`/battles/challenge/${created.code}`) as "/")}
                    class="btn-primary"
                >
                    {m["battles.create_challenge.open_invite"]()} →
                </a>
            </div>
        </div>
    {/if}
    <div class="flex flex-wrap justify-center gap-2 sm:justify-end">
        <button type="button" class="btn-muted" onclick={onClose}>
            {m["app.common.cancel"]()}
        </button>
        <button type="submit" class="btn-primary" disabled={creating}>
            {creating ? m["app.common.loading"]() : m["battles.create_challenge.submit"]()}
        </button>
    </div>
</form>

<style lang="postcss">
    @reference "../../../base.css";

    .action-card {
        @apply grid gap-3 rounded-2xl border border-white/15 bg-mist-800/95 p-5 shadow-xl;

        h2 {
            @apply text-xl font-extrabold text-white;
        }
    }

    .muted {
        @apply text-sm text-gray-300;
    }

    .form-grid {
        @apply grid gap-3 sm:grid-cols-3;
    }

    .invite-ready {
        @apply grid justify-items-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-3 text-sm sm:justify-items-stretch;
    }

    .invite-url {
        @apply max-w-full overflow-x-auto rounded-lg bg-black/45 px-2.5 py-1.5 text-xs text-gray-200;
    }
</style>
