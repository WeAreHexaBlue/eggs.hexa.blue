import { resolve } from "$app/paths";
import { localizedHref } from "$lib/i18n";
import { m } from "$lib/paraglide/messages";
import {
    escapeDiscordMarkdown,
    extractEggEmbedMedia,
    truncateDiscordMarkdown,
    type EmbedButton,
    type EmbedMediaItem
} from "$lib/page-head";
import type { SerializedBattle } from "$lib/server/services/battles";
import type { WebUserProfile } from "$lib/server/web-profiles";
import { DEFAULT_EMBED_ACCENT_COLOR, SHOWDOWN_EMBED_ACCENT_COLOR } from "$lib/web-app";

export interface BattleHeadProps {
    embedTitle: string;
    description: string;
    accentColor: number;
    images: EmbedMediaItem[];
    primaryButton: EmbedButton;
    buttons: EmbedButton[];
}

export function buildBattleHeadProps(opts: {
    battle: SerializedBattle;
    hideMeta: boolean;
    isShowdown: boolean;
    isChallenge: boolean;
    originGuildName?: string | null;
    userAProfile?: WebUserProfile | null;
    userBProfile?: WebUserProfile | null;
}): BattleHeadProps {
    const {
        battle,
        hideMeta,
        isShowdown,
        isChallenge,
        originGuildName,
        userAProfile,
        userBProfile
    } = opts;

    const embedTitle = hideMeta
        ? m["battles.embed.detail_heading"]({ id: battle.id })
        : isShowdown
          ? m["battles.embed.showdown_heading"]({ id: battle.id })
          : isChallenge
            ? m["battles.embed.challenge_detail_heading"]({ id: battle.id })
            : m["battles.embed.detail_heading"]({ id: battle.id });

    let description: string = m["battles.embed.protected_description"]();
    if (!hideMeta) {
        const lines: string[] = [
            m["battles.embed.matchup"]({
                eggA: String(battle.egg_a_id ?? "?"),
                eggB: String(battle.egg_b_id ?? "?"),
                votesA: String(battle.votes_a),
                votesB: String(battle.votes_b)
            })
        ];
        if (isChallenge && userAProfile && userBProfile) {
            lines.push(
                `**${escapeDiscordMarkdown(userAProfile.displayName)}** vs **${escapeDiscordMarkdown(userBProfile.displayName)}**`
            );
        }
        if (battle.egg_a?.text) {
            lines.push(
                `**#${battle.egg_a.id}:** ${truncateDiscordMarkdown(battle.egg_a.text.replace(/\s+/g, " "), 70)}`
            );
        }
        if (battle.egg_b?.text) {
            lines.push(
                `**#${battle.egg_b.id}:** ${truncateDiscordMarkdown(battle.egg_b.text.replace(/\s+/g, " "), 70)}`
            );
        }
        const statusParts: string[] = [];
        const endMs = Date.parse(battle.ends_at);
        if (battle.status === "OPEN" && Number.isFinite(endMs)) {
            statusParts.push(
                m["battles.embed.status_live"]({ time: `<t:${Math.floor(endMs / 1000)}:R>` })
            );
        } else if (battle.winner_id !== null) {
            statusParts.push(m["battles.embed.status_winner"]({ id: String(battle.winner_id) }));
        } else {
            statusParts.push(m["battles.embed.status_tie"]());
        }
        if (!isShowdown && originGuildName) {
            statusParts.push(escapeDiscordMarkdown(originGuildName));
        }
        lines.push(`-# ${statusParts.join(" · ")}`);
        description = lines.join("\n");
    }

    const images: EmbedMediaItem[] = hideMeta
        ? []
        : [
              ...(battle.egg_a
                  ? extractEggEmbedMedia(battle.egg_a, `Egg #${battle.egg_a.id}`).images
                  : []),
              ...(battle.egg_b
                  ? extractEggEmbedMedia(battle.egg_b, `Egg #${battle.egg_b.id}`).images
                  : [])
          ];

    const primaryButton: EmbedButton = {
        label: hideMeta
            ? m["battles.embed.open_battle"]()
            : battle.status === "OPEN"
              ? m["battles.embed.vote_now"]()
              : m["battles.embed.view_results"](),
        url: resolve(localizedHref(`/battles/${battle.id}`) as "/")
    };

    const buttons: EmbedButton[] = hideMeta
        ? [{ label: m["battles.title"](), url: resolve(localizedHref("/battles") as "/") }]
        : [
              ...(battle.egg_a
                  ? [
                        {
                            label: `Egg #${battle.egg_a.id}`,
                            url: resolve(localizedHref(`/eggs/${battle.egg_a.id}`) as "/")
                        }
                    ]
                  : []),
              ...(battle.egg_b
                  ? [
                        {
                            label: `Egg #${battle.egg_b.id}`,
                            url: resolve(localizedHref(`/eggs/${battle.egg_b.id}`) as "/")
                        }
                    ]
                  : []),
              { label: m["battles.title"](), url: resolve(localizedHref("/battles") as "/") }
          ];

    return {
        embedTitle,
        description,
        accentColor: hideMeta
            ? DEFAULT_EMBED_ACCENT_COLOR
            : isShowdown
              ? SHOWDOWN_EMBED_ACCENT_COLOR
              : DEFAULT_EMBED_ACCENT_COLOR,
        images,
        primaryButton,
        buttons
    };
}
