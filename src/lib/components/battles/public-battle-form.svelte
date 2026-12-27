<script lang="ts">
    import { goto } from "$app/navigation";
    import { resolve } from "$app/paths";
    import { readApiError } from "$lib/api-error";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";

    interface Props {
        showExplicit: boolean;
        eggAInput?: string;
        eggBInput?: string;
        battleTag?: string;
        onClose: () => void;
        onSubmittingChange?: (submitting: boolean) => void;
    }

    let {
        showExplicit,
        eggAInput = $bindable(""),
        eggBInput = $bindable(""),
        battleTag = $bindable(""),
        onClose,
        onSubmittingChange
    }: Props = $props();

    let durationMinutes = $state(10);
    let allowExplicitBattle = $state(false);
    let starting = $state(false);
    let errorMsg = $state<string | null>(null);

    function setSubmitting(value: boolean) {
        starting = value;
        onSubmittingChange?.(value);
    }

    async function handleSubmit(e: Event) {
        e.preventDefault();
        if (starting) return;
        setSubmitting(true);
        errorMsg = null;
        try {
            const rawA = String(eggAInput ?? "").trim();
            const rawB = String(eggBInput ?? "").trim();
            const payload: Record<string, unknown> = {
                duration_minutes: Number(durationMinutes) || 10,
                is_nsfw: showExplicit && allowExplicitBattle
            };
            if (rawA) payload.egg_a_id = Number(rawA);
            if (rawB) payload.egg_b_id = Number(rawB);
            if (battleTag.trim()) payload.tag = battleTag.trim();

            const res = await fetch("/api/v1/battles", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });
            if (!res.ok) {
                const err = await readApiError(res, "Could not start battle.");
                errorMsg = err.message;
                return;
            }
            const body = (await res.json()) as { battle?: { id: string } };
            if (!body.battle) {
                errorMsg = "Could not start battle.";
                return;
            }
            await goto(resolve(localizedHref(`/battles/${body.battle.id}`) as "/"));
        } catch {
            errorMsg = "Could not start battle.";
        } finally {
            setSubmitting(false);
        }
    }
</script>

<form class="action-card" onsubmit={handleSubmit}>
    <h2>{m["battles.start_public.title"]()}</h2>
    <div class="form-grid">
        <label class="field-label">
            <span>{m["battles.start_public.egg_a"]()}</span>
            <input
                type="number"
                min="1"
                bind:value={eggAInput}
                placeholder={m["battles.start_public.egg_placeholder"]()}
                class="field-input"
            />
        </label>
        <label class="field-label">
            <span>{m["battles.start_public.egg_b"]()}</span>
            <input
                type="number"
                min="1"
                bind:value={eggBInput}
                placeholder={m["battles.start_public.egg_placeholder"]()}
                class="field-input"
            />
        </label>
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
        <label class="field-label">
            <span>{m["battles.start_public.tag"]()}</span>
            <input
                type="text"
                bind:value={battleTag}
                placeholder={m["battles.start_public.tag_placeholder"]()}
                class="field-input"
            />
        </label>
    </div>
    {#if showExplicit}
        <label class="check-row">
            <input type="checkbox" bind:checked={allowExplicitBattle} />
            <span>{m["battles.start_public.allow_explicit"]()}</span>
        </label>
    {/if}
    {#if errorMsg}
        <p class="error-msg" role="alert">{errorMsg}</p>
    {/if}
    <div class="flex flex-wrap justify-end gap-2">
        <button type="button" class="btn-muted" onclick={onClose}>
            {m["app.common.cancel"]()}
        </button>
        <button type="submit" class="btn-primary" disabled={starting}>
            {starting ? m["app.common.loading"]() : m["battles.start_public.submit"]()}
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

    .form-grid {
        @apply grid gap-3 sm:grid-cols-3;
    }

    .check-row {
        @apply inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-gray-200;
    }
</style>
