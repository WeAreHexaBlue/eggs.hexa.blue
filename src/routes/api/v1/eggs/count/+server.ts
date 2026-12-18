import { handleApi, jsonOk } from "$lib/server/api/http";
import { countEggs } from "$lib/server/services/eggs";

export async function GET({ url }) {
    return handleApi(async () => {
        const includePending = url.searchParams.get("include_pending") === "true";
        const count = await countEggs(includePending);
        return jsonOk({ count });
    });
}
