import { escapeDiscordMarkdown, sanitizeDiscordInlineText } from "$lib/discord-markdown";

export { escapeDiscordMarkdown };

export interface EggCardLabels {
    dataHeading: string;
    creatorLabel: string;
    serverLabel: string;
    originName: string;
    originDesc: string;
    unknownOrigin: string;
    mediaCredit: string;
    statsHeading: string;
    votesLabel: string;
    collectionsLabel: string;
    battlesLabel: string;
    battlesRecord: string;
}

export function buildEggDataAndStatsBlocks(opts: {
    creatorValue: string;
    originName: string | null;
    originDescription: string | null;
    mediaCredit: string | null;
    voteScore: number;
    collectionsCount: number;
    labels: EggCardLabels;
}): [string, string] {
    const { labels } = opts;
    const dataLines = [
        `### ${labels.dataHeading}`,
        `**${labels.creatorLabel}**: ${opts.creatorValue}`
    ];

    if (opts.originName !== null) {
        dataLines.push(
            `**${labels.serverLabel}**:`,
            `- **${labels.originName}**: ${escapeDiscordMarkdown(opts.originName)}`
        );
        if (opts.originDescription) {
            dataLines.push(
                `- **${labels.originDesc}**: ${sanitizeDiscordInlineText(opts.originDescription)}`
            );
        }
    } else {
        dataLines.push(`**${labels.serverLabel}**: ${labels.unknownOrigin}`);
    }

    if (opts.mediaCredit) {
        dataLines.push(`**${labels.mediaCredit}**: ${sanitizeDiscordInlineText(opts.mediaCredit)}`);
    }

    const statsLines = [
        `### ${labels.statsHeading}`,
        `* **${labels.votesLabel}**: ${opts.voteScore}`,
        `* **${labels.collectionsLabel}**: ${opts.collectionsCount}`,
        `* **${labels.battlesLabel}**: ${labels.battlesRecord}`
    ];

    return [dataLines.join("\n"), statsLines.join("\n")];
}
