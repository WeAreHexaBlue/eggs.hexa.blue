import { resolve } from "$app/paths";
import type { PathnameWithSearchOrHash } from "$app/types";
import { m } from "$lib/paraglide/messages";
import { localizeHref } from "$lib/paraglide/runtime";
import type { Rating } from "$lib/server/db/bot-schema";
import type { EggBadge } from "$lib/web-app";

export { resolveLocalizedText } from "$lib/achievements";

export function ratingLabel(rating: Rating | string): string {
    if (rating === "EXPLICIT") return m["dashboard.slug.ratings.explicit"]();
    if (rating === "QUESTIONABLE") return m["dashboard.slug.ratings.questionable"]();
    return m["dashboard.slug.ratings.safe"]();
}

export function badgeLabel(key: EggBadge["key"]): string {
    if (key === "eggboard") return m["eggs.badges.eggboard"]();
    if (key === "secret") return m["eggs.badges.secret"]();
    if (key === "explicit") return m["eggs.badges.explicit"]();
    if (key === "questionable") return m["eggs.badges.questionable"]();
    return m["eggs.badges.pending"]();
}

const displayNames = new Map<string, Intl.DisplayNames>();

export function localizedHref<T extends PathnameWithSearchOrHash>(path: T): T {
    return localizeHref(path) as T;
}

export function localizedResolve(path: string): string {
    return resolve(localizeHref(path) as "/");
}

export function localeName(locale: string): string {
    let names = displayNames.get(locale);

    if (!names) {
        try {
            names = new Intl.DisplayNames([locale], { type: "language" });
        } catch {
            return locale;
        }

        displayNames.set(locale, names);
    }

    const name = names.of(locale) ?? locale;

    return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
}

export function ogLocale(locale: string): string {
    try {
        const { language, region } = new Intl.Locale(locale).maximize();

        return region ? `${language}_${region}` : locale.replaceAll("-", "_");
    } catch {
        return locale.replaceAll("-", "_");
    }
}
