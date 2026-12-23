import type { Reroute } from "@sveltejs/kit";
import { deLocalizeUrl } from "$lib/paraglide/runtime";

export const reroute: Reroute = (request) => {
    const delocalized = deLocalizeUrl(request.url).pathname;
    if (
        (delocalized === "/api" || delocalized.startsWith("/api/")) &&
        request.url.pathname !== delocalized
    ) {
        return request.url.pathname;
    }
    return delocalized;
};
