import type { EntityLocalizations } from "./server/db/bot-schema";

export function resolveLocalizedText(
    item: {
        name: string;
        description?: string | null;
        localizations?: EntityLocalizations | null;
    },
    locale?: string | null
): { name: string; description: string | null } {
    const baseName = item.name;
    const baseDescription = item.description ?? null;

    if (!locale || !item.localizations || typeof item.localizations !== "object") {
        return { name: baseName, description: baseDescription };
    }

    const lowerMap = new Map<string, { name?: string; description?: string }>();
    for (const [k, v] of Object.entries(item.localizations)) {
        if (v && typeof v === "object" && !Array.isArray(v)) {
            lowerMap.set(k.toLowerCase(), v);
        }
    }

    const normalized = locale.trim().replaceAll("_", "-").toLowerCase();
    const exactEntry = normalized ? lowerMap.get(normalized) : undefined;
    const baseLang = normalized.includes("-") ? normalized.split("-", 1)[0] : "";
    const baseEntry = baseLang ? lowerMap.get(baseLang) : undefined;

    const pick = (field: "name" | "description"): string | undefined => {
        for (const entry of [exactEntry, baseEntry]) {
            const val = entry?.[field];
            if (typeof val === "string") {
                const trimmed = val.trim();
                if (trimmed) return trimmed;
            }
        }
        return undefined;
    };

    return {
        name: pick("name") ?? baseName,
        description: pick("description") ?? baseDescription
    };
}

export const resolveAchievementText = resolveLocalizedText;
