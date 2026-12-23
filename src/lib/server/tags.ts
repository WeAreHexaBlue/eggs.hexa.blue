import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import type { TagQuery } from "../tags";

export * from "../tags";

function pgTextArray(values: readonly string[]): SQL {
    return sql`ARRAY[${sql.join(
        values.map((value) => sql`${value}`),
        sql`, `
    )}]::text[]`;
}

export function buildTagQuerySql(column: AnyPgColumn, q: TagQuery): SQL[] {
    const clauses: SQL[] = [];
    if (q.include.length > 0) {
        clauses.push(sql`COALESCE(${column}, '{}'::text[]) @> ${pgTextArray(q.include)}`);
    }
    if (q.anyOf.length > 0) {
        clauses.push(sql`COALESCE(${column}, '{}'::text[]) && ${pgTextArray(q.anyOf)}`);
    }
    if (q.exclude.length > 0) {
        clauses.push(sql`NOT (COALESCE(${column}, '{}'::text[]) && ${pgTextArray(q.exclude)})`);
    }
    return clauses;
}
