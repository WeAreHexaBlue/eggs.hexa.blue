export interface ParsedApiError {
    message: string;
    code?: string;
    retryAfterMs?: number;
}

export async function readApiError(res: Response, fallback: string): Promise<ParsedApiError> {
    try {
        const body = (await res.json()) as {
            error?: { code?: string; message?: string; retry_after_ms?: number };
            message?: string;
            details?: { retry_after_ms?: number };
        };
        const message =
            (typeof body?.error?.message === "string" && body.error.message) ||
            (typeof body?.message === "string" && body.message) ||
            fallback;
        const code = typeof body?.error?.code === "string" ? body.error.code : undefined;
        const retryAfterMs =
            typeof body?.error?.retry_after_ms === "number"
                ? body.error.retry_after_ms
                : typeof body?.details?.retry_after_ms === "number"
                  ? body.details.retry_after_ms
                  : undefined;

        return { message, code, retryAfterMs };
    } catch {
        return { message: fallback };
    }
}
