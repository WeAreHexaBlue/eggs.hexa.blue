export interface BackNavSnapshot {
    href: string | null;
    canHistoryBack: boolean;
}

export interface BackNavSource {
    type?: string | null;
    fromUrl?: URL | null;
    toUrl?: URL | null;
}

export function sanitizeInternalReturnUrl(candidateUrl: URL, currentUrl: URL): string | null {
    if (candidateUrl.origin !== currentUrl.origin) return null;
    if (candidateUrl.pathname === currentUrl.pathname) return null;
    if (candidateUrl.pathname === "/api" || candidateUrl.pathname.startsWith("/api/")) return null;

    const path = `${candidateUrl.pathname}${candidateUrl.search}${candidateUrl.hash}`;
    if (!path.startsWith("/") || path.startsWith("//")) return null;

    return path;
}

export function resolveReturnTarget(nav: BackNavSource): string | null {
    if (nav.type === "popstate" || !nav.fromUrl || !nav.toUrl) return null;
    return sanitizeInternalReturnUrl(nav.fromUrl, nav.toUrl);
}

export function resolveReferrerTarget(referrer: string, currentUrl: URL): string | null {
    if (!referrer) return null;
    let refUrl: URL;
    try {
        refUrl = new URL(referrer);
    } catch {
        return null;
    }
    return sanitizeInternalReturnUrl(refUrl, currentUrl);
}

export function isPlainPrimaryClick(event: {
    defaultPrevented: boolean;
    button: number;
    metaKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
}): boolean {
    return (
        !event.defaultPrevented &&
        event.button === 0 &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        !event.altKey
    );
}
