import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { restoreReadClient } from "./restore-client.ts";
import { createFetchTableChanges } from "./sync-member.ts";

function fake(options: { size?: number; cap?: number; errorAt?: number; missingCount?: boolean; emptyAt?: number; changedCount?: boolean; duplicate?: boolean } = {}) {
  const calls: any[] = [];
  const all = Array.from({ length: options.size ?? 1203 }, (_, i) => ({ id: `id-${String(i).padStart(6, "0")}` }));
  let start = 0;
  let end = 0;
  const query: any = new Proxy({}, { get(_target, prop) {
    if (prop === "then") return (resolve: any) => {
      const error = options.errorAt === start ? { message: "statement timeout" } : null;
      let data = start === options.emptyAt ? [] : all.slice(start, Math.min(end + 1, start + (options.cap ?? 1000)));
      if (options.duplicate && start > 0) data = [all[0], ...data.slice(1)];
      return Promise.resolve(resolve({ data, error, count: options.missingCount ? null : all.length + (options.changedCount && start > 0 ? 1 : 0) }));
    };
    return (...args: any[]) => {
      calls.push([prop, ...args]);
      if (prop === "range") [start, end] = args;
      return query;
    };
  } });
  return { client: { from: () => query }, calls };
}

Deno.test("restore reads every page, even when the server cap is below requested page size", async () => {
  const { client, calls } = fake({ cap: 200 });
  const { data } = await restoreReadClient(client).from("techniques").select("*");
  assertEquals(data.length, 1203);
  assertEquals(calls.filter((c) => c[0] === "range").map((c) => c[1]), [0, 200, 400, 600, 800, 1000, 1200]);
  assertEquals(calls.find((c) => c[0] === "select")[2], { count: "exact" });
});

Deno.test("restore includes primary keys on scope projections", async () => {
  const { client, calls } = fake({ size: 0 });
  await restoreReadClient(client).from("events").select("type_id, organization_id");
  assertEquals(calls.find((c) => c[0] === "select")[1], "type_id, organization_id,id");
});

for (const [name, options] of Object.entries({
  "first page query failure": { errorAt: 0 },
  "later page query failure": { errorAt: 500 },
  "missing exact count": { missingCount: true },
  "premature empty page": { emptyAt: 500 },
  "changing row count": { changedCount: true },
  "duplicate across pages": { duplicate: true },
})) {
  Deno.test(`restore fails closed on ${name}`, async () => {
    const { client } = fake(options);
    await assertRejects(async () => { await restoreReadClient(client).from("techniques").select("*"); });
  });
}

Deno.test("best-effort member reader cannot swallow strict restore query errors", async () => {
  const { client } = fake({ errorAt: 0 });
  const fetch = createFetchTableChanges({ supabaseClient: restoreReadClient(client), lastPulledAt: 0 } as any, () => true, "TEST");
  await assertRejects(() => fetch("techniques"), Error, "statement timeout");
});

Deno.test("restore client refuses server writes", async () => {
  const { client } = fake();
  await assertRejects(async () => { await restoreReadClient(client).from("techniques").upsert([]); }, Error, "must not write");
});
