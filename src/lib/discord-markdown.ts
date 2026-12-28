export function escapeDiscordMarkdown(text: string): string {
    return text.replace(/([\\_*~|`>#[\]()])/g, "\\$1");
}

export function sanitizeDiscordInlineText(text: string): string {
    return escapeDiscordMarkdown(text.replace(/[\r\n]+/g, " ").trim());
}
