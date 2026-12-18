import { sql } from "drizzle-orm";

import { db } from "$lib/server/db";
import { handleApi, jsonOk } from "$lib/server/api/http";

export async function GET() {
    return handleApi(async () => {
        await db.execute(sql`SELECT 1`);
        return jsonOk({ ok: true });
    });
}
