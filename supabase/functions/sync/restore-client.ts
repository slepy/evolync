import { describeError } from "./utils.ts";

/** Restore-only reader: every query must succeed and every result must be complete.
 * Exact counts also detect a server row cap smaller than our requested page.
 * Never use the best-effort incremental reader directly for destructive restores.
 */
export function restoreReadClient(client: any, pageSize = 500): any {
  return {
    from(table: string) {
      const wrap = (query: any, single = false): any => new Proxy(query, {
        get(target, prop) {
          if (prop === "then") {
            const read = async () => {
              if (single) {
                const result = await target;
                if (result.error) throw new Error(`Restore read ${table}: ${describeError(result.error)}`);
                return result;
              }
              const rows: any[] = [];
              const ids = new Set<string>();
              let expected: number | null = null;
              const ordered = target.order("id", { ascending: true });
              for (;;) {
                const result = await ordered.range(rows.length, rows.length + pageSize - 1);
                if (result.error) throw new Error(`Restore read ${table}: ${describeError(result.error)}`);
                if (!Number.isSafeInteger(result.count) || result.count < 0 || !Array.isArray(result.data)) {
                  throw new Error(`Restore read ${table}: missing completeness count`);
                }
                if (expected !== null && result.count !== expected) {
                  throw new Error(`Restore read ${table}: rows changed during download; retry`);
                }
                expected = result.count;
                for (const row of result.data) {
                  if (!row.id || ids.has(row.id)) throw new Error(`Restore read ${table}: duplicate or missing id`);
                  ids.add(row.id);
                  rows.push(row);
                }
                if (rows.length === expected) return { ...result, data: rows };
                if (!result.data.length || rows.length > expected!) {
                  throw new Error(`Restore read ${table}: incomplete result`);
                }
              }
            };
            return (resolve: any, reject: any) => read().then(resolve, reject);
          }
          if (["insert", "upsert", "update", "delete", "rpc"].includes(String(prop))) {
            return () => { throw new Error("Restore must not write server data"); };
          }
          return (...args: any[]) => {
            if (prop === "select") {
              const columns = args[0] || "*";
              // Some scope queries project only foreign keys. Include the PK
              // for stable ordering and duplicate detection across pages.
              args[0] = /(^|,)\s*(id|\*)\s*(,|$)/.test(columns) ? columns : `${columns},id`;
              args[1] = { ...args[1], count: "exact" };
            }
            return wrap(target[prop](...args), single || prop === "single" || prop === "maybeSingle");
          };
        },
      });
      return wrap(client.from(table));
    },
  };
}
