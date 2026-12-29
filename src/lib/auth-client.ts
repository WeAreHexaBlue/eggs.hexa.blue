import { createAuthClient } from "better-auth/svelte";

export const authClient = createAuthClient();

export function sanitizeCallbackPath(raw: string | null | undefined, fallback = "/"): string {
    if (!raw || typeof raw !== "string") return fallback;
    const trimmed = raw.trim();
    if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
        return fallback;
    }
    try {
        const parsed = new URL(trimmed, "https://eggs.invalid");
        if (parsed.origin !== "https://eggs.invalid") return fallback;
        parsed.searchParams.delete("error");
        parsed.searchParams.delete("error_description");
        return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
        return fallback;
    }
}

export async function signInWithDiscord(callbackPath: string): Promise<void> {
    const res = await authClient.signIn.social({
        provider: "discord",
        callbackURL: sanitizeCallbackPath(callbackPath)
    });
    if (res?.error) {
        console.error("Discord sign-in failed:", res.error);
    }
}
