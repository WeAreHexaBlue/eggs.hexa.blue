<script lang="ts">
    import { page } from "$app/state";
    import { ogLocale } from "$lib/i18n";
    import {
        buildPageHeadMeta,
        type EmbedButton,
        type EmbedMediaItem,
        type EmbedThumbnail
    } from "$lib/page-head";
    import {
        baseLocale,
        deLocalizeHref,
        getLocale,
        localizeHref,
        locales
    } from "$lib/paraglide/runtime";
    import { DEFAULT_EMBED_ACCENT_COLOR } from "$lib/web-app";

    type Props = {
        title: string;
        embedTitle?: string;
        description: string;
        embedDescription?: string;
        images?: EmbedMediaItem[];
        image?: string;
        thumbnail?: EmbedThumbnail;
        buttons?: EmbedButton[];
        primaryButton?: EmbedButton;
        siteName?: string;
        accentColor?: number;
        schemas?: Record<string, unknown>[];
    };

    let {
        title,
        embedTitle,
        description,
        embedDescription,
        images = [],
        image,
        thumbnail,
        buttons = [],
        primaryButton,
        siteName = "Server Eggs",
        accentColor = DEFAULT_EMBED_ACCENT_COLOR,
        schemas = []
    }: Props = $props();

    const absoluteUrl = (value: string) => {
        try {
            return new URL(value, page.url.origin).href;
        } catch {
            return page.url.origin;
        }
    };

    function normalizePath(path: string) {
        return path.length > 1 ? path.replace(/\/+$/, "") : path;
    }

    const canonicalPath = $derived(normalizePath(page.url.pathname));
    const canonicalUrl = $derived(absoluteUrl(canonicalPath));

    const currentLocale = getLocale();
    const currentOgLocale = $derived(ogLocale(currentLocale));

    const alternates = $derived.by(() => {
        const path = deLocalizeHref(canonicalPath);

        return locales.map((locale) => ({
            locale,
            href: absoluteUrl(normalizePath(localizeHref(path, { locale })))
        }));
    });

    const xDefault = $derived(
        alternates.find((alternate) => alternate.locale === baseLocale)?.href
    );

    const alternateOgLocales = $derived(
        alternates
            .filter((alternate) => alternate.locale !== currentLocale)
            .map((alternate) => ogLocale(alternate.locale))
    );

    const headMeta = $derived(
        buildPageHeadMeta({
            title,
            embedTitle,
            description,
            embedDescription,
            images,
            image,
            thumbnail,
            buttons,
            primaryButton,
            accentColor,
            origin: page.url.origin
        })
    );

    const closingTag = "</" + "script>";
    const embedTag = $derived(
        headMeta.embedPayloadJson
            ? `<script id="discord:component-embed" type="application/json">${headMeta.embedPayloadJson}${closingTag}`
            : ""
    );

    const themeColor = $derived(
        `#${(typeof accentColor === "number" &&
        Number.isInteger(accentColor) &&
        accentColor >= 0 &&
        accentColor <= 0xffffff
            ? accentColor
            : DEFAULT_EMBED_ACCENT_COLOR
        )
            .toString(16)
            .padStart(6, "0")}`
    );

    const organizationId = `${page.url.origin}/#organization`;

    const structuredData = $derived.by(() => {
        const graph: Record<string, unknown>[] = [
            {
                "@type": "Organization",
                "@id": organizationId,
                name: "HexaBlue",
                url: "https://hexa.blue/",
                logo: "https://hexa.blue/logo.svg",
                sameAs: ["https://github.com/WeAreHexaBlue"]
            },
            {
                "@type": "WebSite",
                "@id": `${page.url.origin}/#website`,
                name: siteName,
                url: page.url.origin,
                inLanguage: currentLocale,
                publisher: { "@id": organizationId }
            },
            ...schemas
        ];

        return JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replaceAll(
            "<",
            "\\u003c"
        );
    });

    const structuredDataTag = $derived(
        `<script type="application/ld+json">${structuredData}${closingTag}`
    );
</script>

<svelte:head>
    <meta name="description" content={headMeta.metaDescription} />

    <link rel="canonical" href={canonicalUrl} />
    {#each alternates as alternate (alternate.locale)}
        <link rel="alternate" hreflang={alternate.locale} href={alternate.href} />
    {/each}
    {#if xDefault}
        <link rel="alternate" hreflang="x-default" href={xDefault} />
    {/if}

    <meta property="og:site_name" content={siteName} />
    <meta property="og:title" content={title} />
    <meta property="og:description" content={headMeta.plainDescription} />
    <meta property="og:url" content={canonicalUrl} />
    <meta property="og:type" content="website" />
    <meta property="og:locale" content={currentOgLocale} />
    {#each alternateOgLocales as locale (locale)}
        <meta property="og:locale:alternate" content={locale} />
    {/each}

    {#if headMeta.fallbackImageUrl}
        <meta property="og:image" content={headMeta.fallbackImageUrl} />
        <meta property="og:image:alt" content={title} />
    {/if}

    <meta name="theme-color" content={themeColor} />
    <meta name="twitter:card" content={headMeta.twitterCard} />
    <meta name="twitter:title" content={title} />
    <meta name="twitter:description" content={headMeta.plainDescription} />
    {#if headMeta.fallbackImageUrl}
        <meta name="twitter:image" content={headMeta.fallbackImageUrl} />
        <meta name="twitter:image:alt" content={title} />
    {/if}

    {#if embedTag}
        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
        {@html embedTag}
    {/if}
    <!-- eslint-disable-next-line svelte/no-at-html-tags -->
    {@html structuredDataTag}
</svelte:head>
