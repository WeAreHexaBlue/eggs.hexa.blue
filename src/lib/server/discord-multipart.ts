import { mimeForFilename } from "./media-files";

export function buildDiscordMessageFormData(
    payload: Record<string, unknown>,
    file: { bytes: Buffer; filename: string }
): FormData {
    const form = new FormData();
    const fullPayload = {
        ...payload,
        attachments: [{ id: 0, filename: file.filename }]
    };

    // payload_json must be appended as a plain string so Node/Undici does not add filename="blob"
    form.append("payload_json", JSON.stringify(fullPayload));
    form.append(
        "files[0]",
        new Blob([new Uint8Array(file.bytes)], { type: mimeForFilename(file.filename) }),
        file.filename
    );

    return form;
}
