import { ApiError } from "$lib/server/api/http";
import { getBotLanguages, langBase } from "$lib/server/languages";

const LANG_CODE_FALLBACK_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/;

export async function validateBotLanguageCode(
    lang: string,
    opts: {
        guildRow?: { allowExtLang: boolean; lang: string } | null;
        enforceGuildLang?: boolean;
    } = {}
): Promise<string> {
    const guildRow = opts.enforceGuildLang === false ? null : (opts.guildRow ?? null);
    try {
        const languages = await getBotLanguages();
        const found = languages.find((l) => l.code === lang);
        if (!found) {
            throw new ApiError(400, "bad_lang", "This language is not supported.");
        }

        if (guildRow && !guildRow.allowExtLang && langBase(lang) !== langBase(guildRow.lang)) {
            const guildBase = langBase(guildRow.lang);
            const guildLangName =
                languages.find((l) => l.code === guildBase)?.name ??
                languages.find((l) => l.code === guildRow.lang)?.name ??
                guildRow.lang;
            throw new ApiError(
                403,
                "lang_not_allowed",
                `You may not use a language other than ${guildLangName} in this server.`,
                { language: guildLangName }
            );
        }
    } catch (err) {
        if (err instanceof ApiError) throw err;
        if (!LANG_CODE_FALLBACK_RE.test(lang)) {
            throw new ApiError(400, "bad_lang", "This language is not supported.");
        }
        if (guildRow && !guildRow.allowExtLang && langBase(lang) !== langBase(guildRow.lang)) {
            throw new ApiError(403, "lang_not_allowed", "External languages are not allowed.", {
                language: guildRow.lang
            });
        }
    }

    return langBase(lang);
}
