const FORM_CONTENT_TYPES = new Set([
    "application/x-www-form-urlencoded",
    "multipart/form-data",
    "text/plain"
]);

export function isFormContentType(request: Request): boolean {
    const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
    return contentType !== undefined && FORM_CONTENT_TYPES.has(contentType);
}

export function isAllowedSameOriginRequest(
    request: Request,
    urlOrigin: string,
    configuredOrigin: string | null
): boolean {
    const origin = request.headers.get("origin");
    const fetchSite = request.headers.get("sec-fetch-site");

    if (origin) {
        return origin === urlOrigin || (configuredOrigin !== null && origin === configuredOrigin);
    }

    return fetchSite === "same-origin";
}
