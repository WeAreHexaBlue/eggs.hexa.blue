import { requireBot, resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseJsonBody,
    parseOptionalSnowflake,
    parseSnowflake
} from "$lib/server/api/http";
import { UPLOAD_LIMIT } from "$lib/server/media";
import { recordEggboardMessage } from "$lib/server/services/eggboard";

function parseReactionCount(value: unknown): number {
    const num = typeof value === "number" ? value : Number(String(value ?? "").trim());
    if (!Number.isSafeInteger(num) || num < 0 || num > 2_147_483_647) {
        throw new ApiError(400, "invalid_reaction_count", "Invalid reaction count.");
    }
    return num;
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const guildId = parseSnowflake(event.params.id, "guild_id");
        const contentType = event.request.headers.get("content-type") ?? "";

        let fields: Record<string, unknown>;
        let fileInput: { bytes: Buffer; filename: string; mimeType?: string | null } | null = null;

        if (contentType.includes("multipart/form-data")) {
            let form: FormData;
            try {
                form = await event.request.formData();
            } catch {
                throw new ApiError(400, "invalid_payload", "Invalid multipart form data.");
            }
            const payloadRaw = form.get("payload");
            if (typeof payloadRaw !== "string") {
                throw new ApiError(400, "invalid_payload", "Missing JSON payload field.");
            }
            let parsedPayload: unknown;
            try {
                parsedPayload = JSON.parse(payloadRaw);
            } catch {
                throw new ApiError(400, "invalid_json", "Invalid JSON in payload field.");
            }
            if (
                !parsedPayload ||
                typeof parsedPayload !== "object" ||
                Array.isArray(parsedPayload)
            ) {
                throw new ApiError(400, "invalid_payload", "Payload must be a JSON object.");
            }
            fields = parsedPayload as Record<string, unknown>;

            const uploaded = form.get("file");
            if (uploaded instanceof File) {
                if (uploaded.size > UPLOAD_LIMIT) {
                    throw new ApiError(400, "too_big", "Attachment exceeds 20 MB limit.");
                }
                fileInput = {
                    bytes: Buffer.from(await uploaded.arrayBuffer()),
                    filename: uploaded.name || "upload.bin",
                    mimeType: uploaded.type || null
                };
            }
        } else {
            const parsedBody = await parseJsonBody<unknown>(event.request);
            if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
                throw new ApiError(400, "invalid_json", "Request body must be a JSON object.");
            }
            fields = parsedBody as Record<string, unknown>;
        }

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
        const reactionCount = parseReactionCount(fields.reaction_count);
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
