<script lang="ts">
    import { resolve } from "$app/paths";
    import { m } from "$lib/paraglide/messages";

    interface Props {
        page: number;
        totalPages: number;
        pageHref: (nextPage: number) => string;
    }

    let { page, totalPages, pageHref }: Props = $props();
</script>

{#if totalPages > 1}
    <nav class="pagination" aria-label={m["a11y.pagination"]()}>
        {#if page > 1}
            <a href={resolve(pageHref(page - 1) as "/")} class="btn-muted">
                ← {m["app.common.previous"]()}
            </a>
        {/if}
        <span class="page-info">
            {m["app.common.page_of"]({
                page: String(page),
                total: String(totalPages)
            })}
        </span>
        {#if page < totalPages}
            <a href={resolve(pageHref(page + 1) as "/")} class="btn-muted">
                {m["app.common.next"]()} →
            </a>
        {/if}
    </nav>
{/if}
