import { requireBot, resolveActor } from "$lib/server/api/auth";
import {
    handleApi,
    jsonOk,
    parseNonNegativeInt,
    parseMultipartOrJsonBody,
    parseOptionalSnowflake,
    parseSnowflake
} from "$lib/server/api/http";
import { recordEggboardMessage } from "$lib/server/services/eggboard";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const guildId = parseSnowflake(event.params.id, "guild_id");
        const { fields, file: fileInput } = await parseMultipartOrJsonBody(event.request);

        const sourceChannelId = parseSnowflake(fields.source_channel_id, "source_channel_id");
        const parentChannelId = parseOptionalSnowflake(
            fields.parent_channel_id,
            "parent_channel_id"
        );
        const sourceMessageId = parseSnowflake(fields.source_message_id, "source_message_id");
        const boardChannelId = parseSnowflake(fields.board_channel_id, "board_channel_id");
        const creatorId = parseSnowflake(fields.creator_id, "creator_id");
        const sourceIsNsfw = Boolean(fields.source_is_nsfw);
        const boardIsNsfw = Boolean(fields.board_is_nsfw);
        const reactionCount = parseNonNegativeInt(fields.reaction_count, "reaction_count");
        const rawText = typeof fields.raw_text === "string" ? fields.raw_text : null;
        const strippedText = typeof fields.stripped_text === "string" ? fields.stripped_text : null;
        const link = typeof fields.link === "string" ? fields.link : null;

        const result = await recordEggboardMessage({
            guildId,
            sourceChannelId,
            parentChannelId,
            sourceMessageId,
            boardChannelId,
            sourceIsNsfw,
            boardIsNsfw,
            creatorId,
            reactionCount,
            rawText,
            strippedText,
            link,
            file: fileInput
        });

        return jsonOk(result, result.created ? 201 : 200);
    });
}
