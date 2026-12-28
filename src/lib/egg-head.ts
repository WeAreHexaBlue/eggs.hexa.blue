import { resolve } from "$app/paths";
import { localizedHref } from "$lib/i18n";
import { m } from "$lib/paraglide/messages";
import {
    escapeDiscordMarkdown,
    extractEggEmbedMedia,
    hexToIntColor,
    truncateDiscordMarkdown,
    type EmbedButton,
    type EmbedMediaItem
} from "$lib/page-head";
import type { SerializedEgg } from "$lib/server/services/eggs";
import type { WebGuildSummary, WebUserProfile } from "$lib/server/web-profiles";
import {
    classifyWebMedia,
    DEFAULT_EMBED_ACCENT_COLOR,
    eggAccentHex,
    isSafeHttpUrl
} from "$lib/web-app";

export interface EggHeadProps {
    embedTitle: string;
    description: string;
    accentColor: number;
    images: EmbedMediaItem[];
    image?: string;
    primaryButton: EmbedButton;
    buttons: EmbedButton[];
}

export function buildEggHeadProps(opts: {
    egg: SerializedEgg;
    hideMeta: boolean;
    eventEmoji?: string | null;
    creatorProfile?: WebUserProfile | null;
    originGuild?: WebGuildSummary | null;
}): EggHeadProps {
    const { egg, hideMeta, eventEmoji, creatorProfile, originGuild } = opts;
    const media = classifyWebMedia(egg);
    const eggHeadingBase = m["eggs.embed.heading"]({ id: String(egg.id) });

    let embedTitle: string = eggHeadingBase;
    if (!hideMeta) {
        const icons: string[] = [];
        if (egg.eggboard) icons.push("🍳");
        if (egg.rating === "QUESTIONABLE") icons.push("⚠️");
        if (eventEmoji) icons.push(eventEmoji);
        if (icons.length > 0) embedTitle = `${eggHeadingBase} ${icons.join(" ")}`;
    }

    const embedMedia = hideMeta ? { images: [] } : extractEggEmbedMedia(egg, eggHeadingBase);

    let description: string = m["eggs.embed.protected_description"]();
    if (!hideMeta) {
        const body = egg.text
            ? truncateDiscordMarkdown(egg.text, 280)
            : media.kind === "embed" && egg.embed_preview?.title
              ? `**${escapeDiscordMarkdown(egg.embed_preview.title)}**`
              : m["eggs.embed.media_description"]();
        const metaParts: string[] = [];
        if (creatorProfile?.linkable) {
            metaParts.push(
                `**${escapeDiscordMarkdown(creatorProfile.displayName)}**${creatorProfile.isSupporter ? " 💎" : ""}`
            );
        }
        if (originGuild?.name) {
            metaParts.push(escapeDiscordMarkdown(originGuild.name));
        }
        metaParts.push(`▲ ${egg.vote_score}`, `🥚 ${egg.collections_count}`);
        if (egg.battle_wins_count > 0) {
            metaParts.push(`⚔️ ${egg.battle_wins_count}W`);
        }
        if (egg.tags?.length) {
            metaParts.push(egg.tags.map((t) => `#${t}`).join(" "));
        }
        description = `${body}\n-# ${metaParts.join(" · ")}`;
    }

    const buttons: EmbedButton[] = hideMeta
        ? [{ label: m["home.embed.explore"](), url: resolve(localizedHref("/eggs") as "/") }]
        : [
              ...(egg.origin_id && egg.origin_invite && isSafeHttpUrl(egg.origin_invite)
                  ? [
                        {
                            label: m["eggs.embed.join_server"](),
                            url: resolve(localizedHref(`/servers/${egg.origin_id}/join`) as "/")
                        }
                    ]
                  : []),
              ...(egg.creator_id && creatorProfile?.linkable
                  ? [
                        {
                            label: m["eggs.embed.view_creator"](),
                            url: resolve(localizedHref(`/users/${egg.creator_id}`) as "/")
                        }
                    ]
                  : []),
              {
                  label: m["eggs.embed.battle"](),
                  url: resolve(localizedHref(`/battles?egg_a=${egg.id}`) as "/")
              },
              {
                  label: m["eggs.embed.explore"](),
                  url: resolve(localizedHref("/eggs") as "/")
              }
          ];

    return {
        embedTitle,
        description,
        accentColor: hideMeta ? DEFAULT_EMBED_ACCENT_COLOR : hexToIntColor(eggAccentHex(egg)),
        images: embedMedia.images,
        image: embedMedia.image,
        primaryButton: {
            label: m["eggs.embed.open_egg"](),
            url: resolve(localizedHref(`/eggs/${egg.id}`) as "/")
        },
        buttons
    };
}
