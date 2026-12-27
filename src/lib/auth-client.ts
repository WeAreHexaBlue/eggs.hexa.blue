import { createAuthClient } from "better-auth/svelte";

export const authClient = createAuthClient();

export function sanitizeCallbackPath(raw: string | null | undefined, fallback = "/"): string {
    if (!raw || typeof raw !== "string") return fallback;
    const trimmed = raw.trim();
    if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
        return fallback;
    }
    return trimmed;
}

export async function signInWithDiscord(callbackPath: string): Promise<void> {
    await authClient.signIn.social({
        provider: "discord",
        callbackURL: sanitizeCallbackPath(callbackPath)
    });
}
