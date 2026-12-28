import type { EntityLocalizations, LocalizedNameDescription } from "$lib/server/db/bot-schema";

export type { EntityLocalizations, LocalizedNameDescription };

const LOCALE_TAG_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;

export function normalizeLocaleTag(raw: string): string | null {
    const cleaned = raw.trim().replaceAll("_", "-");
    if (!cleaned || cleaned.length > 16 || !LOCALE_TAG_RE.test(cleaned)) {
        return null;
    }
    try {
        return Intl.getCanonicalLocales(cleaned)[0] ?? cleaned;
    } catch {
        return cleaned;
    }
}

export type EntityLocalizationPatch = Record<
    string,
    { name?: string | null; description?: string | null } | null
>;

export function mergeEntityLocalizations(
    existing: EntityLocalizations | null | undefined,
    patch: EntityLocalizationPatch,
    opts: { maxNameLength?: number; maxDescriptionLength?: number } = {}
): EntityLocalizations {
    const maxNameLength = opts.maxNameLength ?? 100;
    const maxDescriptionLength = opts.maxDescriptionLength ?? 200;
    const next: EntityLocalizations = {};
    if (existing && typeof existing === "object" && !Array.isArray(existing)) {
        for (const [k, v] of Object.entries(existing)) {
            if (v && typeof v === "object" && !Array.isArray(v)) {
                const copy: LocalizedNameDescription = {};
                if (typeof v.name === "string" && v.name.trim()) copy.name = v.name.trim();
                if (typeof v.description === "string" && v.description.trim()) {
                    copy.description = v.description.trim();
                }
                if (copy.name !== undefined || copy.description !== undefined) {
                    next[k] = copy;
                }
            }
        }
    }

    for (const [rawLang, entry] of Object.entries(patch)) {
        const lang = normalizeLocaleTag(rawLang);
        if (!lang) {
            throw new Error(`Invalid locale code: "${rawLang}".`);
        }

        const lower = lang.toLowerCase();
        let current: LocalizedNameDescription = {};
        for (const existingKey of Object.keys(next)) {
            if (existingKey.toLowerCase() === lower) {
                current = { ...next[existingKey] };
                delete next[existingKey];
            }
        }

        if (entry === null) {
            continue;
        }
        if (typeof entry !== "object" || Array.isArray(entry)) {
            throw new Error(`Invalid localization entry for "${lang}".`);
        }

        if ("name" in entry) {
            if (entry.name === null || entry.name === "") {
                delete current.name;
            } else if (typeof entry.name !== "string") {
                throw new Error(`Localized name for "${lang}" must be a string.`);
            } else {
                const trimmed = entry.name.trim();
                if (!trimmed) {
                    delete current.name;
                } else if (trimmed.length > maxNameLength) {
                    throw new Error(
                        `Localized name for "${lang}" must be between 1 and ${maxNameLength} characters.`
                    );
                } else {
                    current.name = trimmed;
                }
            }
        }

        if ("description" in entry) {
            if (entry.description === null || entry.description === "") {
                delete current.description;
            } else if (typeof entry.description !== "string") {
                throw new Error(`Localized description for "${lang}" must be a string.`);
            } else {
                const trimmed = entry.description.trim();
                if (!trimmed) {
                    delete current.description;
                } else if (trimmed.length > maxDescriptionLength) {
                    throw new Error(
                        `Localized description for "${lang}" must be at most ${maxDescriptionLength} characters.`
                    );
                } else {
                    current.description = trimmed;
                }
            }
        }

        if (current.name !== undefined || current.description !== undefined) {
            next[lang] = current;
        }
    }

    return next;
}
