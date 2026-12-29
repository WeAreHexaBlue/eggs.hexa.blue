import { sequence } from "@sveltejs/kit/hooks";
import { building } from "$app/environment";
import { env } from "$env/dynamic/private";
import { auth } from "$lib/server/auth";
import { isBotRequest } from "$lib/server/api/auth";
import { svelteKitHandler } from "better-auth/svelte-kit";
import type { Handle } from "@sveltejs/kit";
import { jsonError } from "$lib/server/api/http";
import { isAllowedSameOriginRequest, isFormContentType } from "$lib/server/api/csrf";
import { getTextDirection, deLocalizeUrl } from "$lib/paraglide/runtime";
import { paraglideMiddleware } from "$lib/paraglide/server";

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function applySecurityHeaders(response: Response, isHttps: boolean): Response {
    const setHeaders = (headers: Headers) => {
        if (!headers.has("X-Content-Type-Options")) {
            headers.set("X-Content-Type-Options", "nosniff");
        }
        if (!headers.has("Referrer-Policy")) {
            headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
        }
        if (!headers.has("X-Frame-Options")) {
            headers.set("X-Frame-Options", "DENY");
        }
        if (isHttps && !headers.has("Strict-Transport-Security")) {
            headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
        }
        if (
            headers.get("content-type")?.toLowerCase().startsWith("text/html") &&
            !headers.has("Cache-Control")
        ) {
            headers.set("Cache-Control", "private, no-store");
        }
    };

    try {
        setHeaders(response.headers);
        return response;
    } catch {
        const clonedHeaders = new Headers(response.headers);
        setHeaders(clonedHeaders);
        return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers: clonedHeaders
        });
    }
}

function isApiV1Request(event: Parameters<Handle>[0]["event"]): boolean {
    if (event.url.pathname.startsWith("/api/v1/")) return true;
    if (deLocalizeUrl(event.url).pathname.startsWith("/api/v1/")) return true;
    return Boolean(event.route.id?.startsWith("/api/v1/"));
}

function safeConfiguredOrigin(): string | null {
    const raw = env.ORIGIN?.trim();
    if (!raw) return null;
    try {
        return new URL(raw).origin;
    } catch {
        return null;
    }
}

function isHttpsRequest(event: Parameters<Handle>[0]["event"]): boolean {
    if (event.url.protocol === "https:") return true;
    const forwarded = event.request.headers.get("x-forwarded-proto");
    if (!forwarded) return false;
    const first = forwarded.split(",", 1)[0]?.trim().toLowerCase();
    return first === "https";
}

function isAuthRoutePath(pathname: string): boolean {
    return pathname === "/api/auth" || pathname.startsWith("/api/auth/");
}

function isSessionSkippedPath(pathname: string): boolean {
    return (
        pathname === "/api/v1/health" || pathname === "/sitemap.xml" || isAuthRoutePath(pathname)
    );
}

const handleSecurityAndCsrf: Handle = async ({ event, resolve }) => {
    const isHttps = isHttpsRequest(event);
    const isApiV1 = isApiV1Request(event);
    const isBot = isApiV1 && isBotRequest(event.request);
    event.locals.isBot = isBot;
    if (STATE_CHANGING_METHODS.has(event.request.method) && !isBot) {
        const configuredOrigin = safeConfiguredOrigin();
        if (isApiV1) {
            if (!isAllowedSameOriginRequest(event.request, event.url.origin, configuredOrigin)) {
                return applySecurityHeaders(
                    jsonError(403, "csrf_forbidden", "Cross-origin API requests are not allowed."),
                    isHttps
                );
            }
        } else if (
            !isAuthRoutePath(event.url.pathname) &&
            isFormContentType(event.request) &&
            !isAllowedSameOriginRequest(event.request, event.url.origin, configuredOrigin)
        ) {
            const message = `Cross-site ${event.request.method} form submissions are forbidden`;
            const response =
                event.request.headers.get("accept") === "application/json"
                    ? new Response(JSON.stringify({ message }), {
                          status: 403,
                          headers: {
                              "Content-Type": "application/json",
                              "Cache-Control": "no-store"
                          }
                      })
                    : new Response(message, {
                          status: 403,
                          headers: {
                              "Content-Type": "text/plain; charset=utf-8",
                              "Cache-Control": "no-store"
                          }
                      });
            return applySecurityHeaders(response, isHttps);
        }
    }

    const response = await resolve(event);
    return applySecurityHeaders(response, isHttps);
};

const handleParaglide: Handle = ({ event, resolve }) => {
    if (event.url.pathname === "/api" || event.url.pathname.startsWith("/api/")) {
        return resolve(event, {
            transformPageChunk: ({ html }) =>
                html.replace("%paraglide.lang%", "en").replace("%paraglide.dir%", "ltr")
        });
    }

    return paraglideMiddleware(event.request, ({ request, locale }) => {
        event.request = request;

        return resolve(event, {
            transformPageChunk: ({ html }) =>
                html
                    .replace("%paraglide.lang%", locale)
                    .replace("%paraglide.dir%", getTextDirection(locale))
        });
    });
};

const handleBetterAuth: Handle = async ({ event, resolve }) => {
    const pathname = event.url.pathname;
    if (!event.locals.isBot && !isSessionSkippedPath(pathname)) {
        const session = await auth.api.getSession({ headers: event.request.headers });

        if (session) {
            event.locals.session = session.session;
            event.locals.user = session.user;
        } else {
            const isHttps = isHttpsRequest(event);
            if (isHttps && event.cookies.get("__Secure-better-auth.session_token")) {
                event.cookies.delete("__Secure-better-auth.session_token", {
                    path: "/",
                    secure: true,
                    httpOnly: true,
                    sameSite: "lax"
                });
            }
            if (event.cookies.get("better-auth.session_token")) {
                event.cookies.delete("better-auth.session_token", {
                    path: "/",
                    secure: isHttps,
                    httpOnly: true,
                    sameSite: "lax"
                });
            }
        }
    }

    if (!building && isAuthRoutePath(pathname)) {
        return auth.handler(event.request);
    }

    return svelteKitHandler({ event, resolve, auth, building });
};

export const handle: Handle = sequence(handleSecurityAndCsrf, handleParaglide, handleBetterAuth);
