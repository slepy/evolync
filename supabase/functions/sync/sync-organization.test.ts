// Run: supabase/functions/run-deno-tests.sh (or `deno test supabase/functions`)
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { syncOrganization } from "./sync-organization.ts";

/**
 * Supabase client stand-in: every query builder call chains, awaiting a query
 * resolves to no rows (the owner's organization for its lookup; an update the
 * row it matched by id, none for ids in `missing`; a products / school_members
 * lookup by ids the ones not in `missing` or upserted before), and writes are logged as
 * "<method> <table>" (upserts with the ids they carry).
 */
function recordingClient(writes: string[], missing: string[] = []) {
  const upserted = new Set<string>();
  const stored = (id: string) => !missing.includes(id) || upserted.has(id);
  const query = (table: string, calls: string[], id?: string, ids?: string[]): any =>
    new Proxy(() => {}, {
      get(_target, prop) {
        if (prop === "then") {
          const data = table === "organizations" && calls.includes("maybeSingle")
            ? { id: "org1" }
            : calls.includes("update") && id && !missing.includes(id)
            ? [{ id }]
            : ["products", "school_members", "orders", "payment_cycles"].includes(table) && calls.includes("select") && !calls.includes("update") && ids
            ? ids.filter(stored).map((i) => ({ id: i }))
            : [];
          return (resolve: (value: unknown) => void) => resolve({ data, error: null });
        }
        return (...args: any[]) => {
          if (prop === "upsert") {
            writes.push(`upsert ${table} ${args[0].map((r: any) => r.id).join(",")}`);
            for (const r of args[0]) upserted.add(r.id);
          } else if (prop === "update" || prop === "insert") writes.push(`${String(prop)} ${table}`);
          const matched = prop === "eq" && args[0] === "id" ? args[1] : id;
          const matchedIds = prop === "in" && args[0] === "id" ? args[1] : ids;
          return query(table, [...calls, String(prop)], matched, matchedIds);
        };
      },
    });
  return { from: (table: string) => query(table, []) };
}

Deno.test("a deleted session is pushed before the session that replaces it on the same day", async () => {
  const writes: string[] = [];
  const day = Date.UTC(2026, 9, 29);

  await syncOrganization({
    supabaseClient: recordingClient(writes),
    userId: "owner",
    lastPulledAt: 0,
    migratedTables: [],
    columnMigratedTables: [],
    changes: {
      training_sessions: {
        created: [{ id: "new", school_id: "s1", date: day + 18 * 3_600_000 }],
        updated: [{ id: "old", school_id: "s1", date: day + 17 * 3_600_000, deleted_at: day + 20 * 3_600_000 }],
        deleted: [],
      },
    },
  } as any);

  assertEquals(
    writes.filter((w) => w.includes(" training_sessions")),
    ["update training_sessions", "upsert training_sessions new"],
  );
});

Deno.test("an edited product the server doesn't hold is inserted before its new variant", async () => {
  const writes: string[] = [];

  await syncOrganization({
    supabaseClient: recordingClient(writes, ["gone"]),
    userId: "owner",
    lastPulledAt: 0,
    migratedTables: [],
    columnMigratedTables: [],
    changes: {
      products: {
        created: [],
        updated: [{ id: "gone", organization_id: "org1", name: "Belt" }, { id: "kept", organization_id: "org1", name: "Gi" }],
        deleted: [],
      },
      product_variants: { created: [{ id: "m", product_id: "gone", price: 80 }], updated: [], deleted: [] },
    },
  } as any);

  assertEquals(
    writes.filter((w) => w.includes(" product")),
    ["update products", "update products", "upsert products gone", "upsert product_variants m"],
  );
});

Deno.test("a new variant whose product is neither pushed nor stored is skipped, not failing the push", async () => {
  const writes: string[] = [];

  await syncOrganization({
    supabaseClient: recordingClient(writes, ["lost"]),
    userId: "owner",
    lastPulledAt: 0,
    migratedTables: [],
    columnMigratedTables: [],
    changes: {
      products: { created: [{ id: "new", organization_id: "org1", name: "Gloves" }], updated: [], deleted: [] },
      product_variants: {
        created: [
          { id: "new-m", product_id: "new", price: 50 },
          { id: "lost-m", product_id: "lost", price: 80 },
          { id: "kept-m", product_id: "kept", price: 30 },
        ],
        updated: [],
        deleted: [],
      },
    },
  } as any);

  assertEquals(
    writes.filter((w) => w.includes(" product")),
    ["upsert products new", "upsert product_variants new-m,kept-m"],
  );
});

for (const table of ["payment_records", "attendance_records", "orders"]) {
  Deno.test(`${table}: a hard-deleted member does not block created or updated rows of other members`, async () => {
    const writes: string[] = [];
    const row = (id: string, member: string) => ({
      id, school_id: "s1", school_member_id: member, payment_cycle_id: "cycle",
    });
    await syncOrganization({
      supabaseClient: recordingClient(writes, ["gone-member", "new-member"]),
      userId: "owner",
      lastPulledAt: 0,
      changes: {
        schools: { created: [{ id: "s1", organization_id: "org1" }], updated: [], deleted: [] },
        school_members: { created: [{ id: "new-member", school_id: "s1" }], updated: [], deleted: [] },
        [table]: {
          created: [row("fresh", "new-member"), row("kept", "member"), row("orphan", "gone-member")],
          updated: [row("edited", "member"), { ...row("orphan-edit", "gone-member"), deleted_at: 1 }],
          deleted: [],
        },
      },
    } as any);
    assertEquals(writes.filter((w) => w.includes(` ${table}`)), [
      `update ${table}`, `upsert ${table} fresh,kept`,
    ]);
  });
}

Deno.test("items of an order skipped for a missing member do not block the push", async () => {
  const writes: string[] = [];
  await syncOrganization({
    supabaseClient: recordingClient(writes, ["gone-member", "lost-order", "lost-edit"]),
    userId: "owner",
    lastPulledAt: 0,
    changes: {
      schools: { created: [{ id: "s1", organization_id: "org1" }], updated: [], deleted: [] },
      orders: {
        created: [
          { id: "good-order", school_id: "s1", school_member_id: "member" },
          { id: "lost-order", school_id: "s1", school_member_id: "gone-member" },
        ],
        updated: [{ id: "lost-edit", school_id: "s1", school_member_id: "gone-member" }],
        deleted: [],
      },
      order_items: {
        created: [{ id: "good-item", order_id: "good-order" }, { id: "lost-item", order_id: "lost-order" }],
        updated: [{ id: "lost-item-edit", order_id: "lost-edit", deleted_at: 1 }],
        deleted: [],
      },
    },
  } as any);
  assertEquals(writes.filter((w) => w.includes(" orders") || w.includes(" order_items")), [
    "upsert orders good-order", "upsert order_items good-item",
  ]);
});

Deno.test("a participant whose member is neither pushed nor stored is skipped, not failing the push", async () => {
  const writes: string[] = [];

  await syncOrganization({
    supabaseClient: recordingClient(writes, ["gone-member", "removed"]),
    userId: "owner",
    lastPulledAt: 0,
    migratedTables: [],
    columnMigratedTables: [],
    changes: {
      school_members: { created: [{ id: "new-member", school_id: "s1" }], updated: [], deleted: [] },
      events: { created: [{ id: "e1", organization_id: "org1" }], updated: [], deleted: [] },
      event_participants: {
        created: [
          { id: "joined", event_id: "e1", school_member_id: "new-member" },
          { id: "kept", event_id: "e1", school_member_id: "member" },
        ],
        // Soft-deleted when the audience was narrowed; the server holds neither it nor its member.
        updated: [{ id: "removed", event_id: "e1", school_member_id: "gone-member", deleted_at: 1 }],
        deleted: [],
      },
    },
  } as any);

  assertEquals(
    writes.filter((w) => w.includes(" event_participants")),
    ["upsert event_participants joined,kept"],
  );
});
