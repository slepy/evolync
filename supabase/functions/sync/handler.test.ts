import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createSyncHandler } from "./handler.ts";

type Row = Record<string, any>;
const dated = (row: Row): Row => ({
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  deleted_at: null,
  ...row,
});

/** A PostgREST HTTP boundary, not a fluent-query fake. No request leaves this
 * transport. It evaluates the actual URLs emitted by the pinned production SDK.
 * Deliberately no RLS: service-role isolation must come from sync's predicates. */
function fixture(
  actor: string,
  options: { invalid?: boolean; missingCount?: boolean; failPage?: boolean } =
    {},
) {
  const rows: Record<string, Row[]> = {
    organizations: [
      dated({ id: "org-owner", owner_id: "owner" }),
      dated({ id: "foreign-org", owner_id: "foreign-user" }),
    ],
    schools: [
      dated({ id: "school-owner", organization_id: "org-owner" }),
      dated({ id: "foreign-school", organization_id: "foreign-org" }),
    ],
    tags: [
      ...Array.from({ length: 503 }, (_, i) =>
        dated({
          id: `tag-${String(i).padStart(4, "0")}`,
          user_id: actor,
          name: `tag ${i}`,
        })),
      dated({ id: "foreign-tag", user_id: "foreign-user" }),
    ],
    technique_note_documents: [
      dated({ id: "note-own", user_id: actor }),
      dated({ id: "foreign-note", user_id: "foreign-user" }),
    ],
    school_members: [
      dated({
        id: "student-member",
        user_id: "student",
        school_id: "school-owner",
        status: "active",
      }),
      dated({
        id: "foreign-member",
        user_id: "foreign-user",
        school_id: "foreign-school",
        status: "active",
      }),
    ],
  };
  const requests: { url: URL; headers: Headers }[] = [];
  const transport: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    assertEquals(url.origin, "https://sync.test.invalid");
    requests.push({ url, headers: req.headers });
    if (url.pathname === "/auth/v1/user") {
      assertEquals(req.headers.get("authorization"), "Bearer test-token");
      return Response.json(
        options.invalid
          ? { message: "invalid token" }
          : { id: actor, aud: "authenticated" },
        { status: options.invalid ? 401 : 200 },
      );
    }
    assertEquals(req.method, "GET", "restore must never write");
    const table = url.pathname.split("/").pop()!;
    let data = [...(rows[table] ?? [])];
    for (const [column, filter] of url.searchParams) {
      if (["select", "order", "offset", "limit"].includes(column)) continue;
      if (column === "or") {
        const clauses = filter.slice(1, -1).split(",").map((clause) => {
          const match = clause.match(/^([a-z_]+)\.gte\.(.+)$/);
          assert(match, `Unsupported OR clause ${clause}`);
          return { column: match[1], value: match[2] };
        });
        data = data.filter((r) => clauses.some((c) => r[c.column] >= c.value));
      } else if (filter.startsWith("eq.")) {
        data = data.filter((r) => String(r[column]) === filter.slice(3));
      } else if (filter === "not.is.null") {
        data = data.filter((r) => r[column] != null);
      } else if (filter === "is.null") {
        data = data.filter((r) => r[column] == null);
      } else if (filter.startsWith("in.(")) {
        const values = filter.slice(4, -1).split(",").map((v) =>
          v.replaceAll('"', "")
        );
        data = data.filter((r) => values.includes(String(r[column])));
      } else if (filter.startsWith("gte.")) {
        data = data.filter((r) => r[column] >= filter.slice(4));
      } else throw new Error(`Unsupported HTTP predicate: ${column}=${filter}`);
    }
    const count = data.length;
    const offset = Number(url.searchParams.get("offset") ?? 0);
    if (options.failPage && table === "tags" && offset > 0) {
      return Response.json({ message: "page failed" }, { status: 503 });
    }
    if (url.searchParams.has("order")) {
      data.sort((a, b) => a.id.localeCompare(b.id));
    }
    data = data.slice(
      offset,
      offset + Number(url.searchParams.get("limit") ?? count),
    );
    const single = req.headers.get("accept")?.includes(
      "application/vnd.pgrst.object+json",
    );
    const headers: Record<string, string> = {};
    if (!options.missingCount) {
      headers["content-range"] = `${offset}-${
        Math.max(offset, offset + data.length - 1)
      }/${count}`;
    }
    return Response.json(single ? data[0] ?? null : data, { headers });
  };
  const handler = createSyncHandler((actorId) =>
    createClient("https://sync.test.invalid", "test-service-key", {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        headers: actorId ? { "x-evolync-actor": actorId } : {},
        fetch: transport,
      },
    })
  );
  return { handler, requests };
}

function request(body: Row = {}, authorized = true) {
  return new Request("https://endpoint.invalid/sync", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(authorized ? { Authorization: "Bearer test-token" } : {}),
    },
    body: JSON.stringify({
      changes: {},
      lastPulledAt: 0,
      restoreSnapshot: true,
      ...body,
    }),
  });
}

Deno.test("restore handler rejects absent and invalid auth without snapshot acknowledgement or DB reads", async () => {
  for (const authorized of [false, true]) {
    const { handler, requests } = fixture("student", { invalid: true });
    const response = await handler(request({}, authorized));
    assertEquals(response.status, 401);
    assertEquals((await response.json()).restoreSnapshotVersion, undefined);
    assertEquals(
      requests.filter((r) => r.url.pathname.startsWith("/rest/")).length,
      0,
    );
  }
});

for (const actor of ["student", "owner"]) {
  Deno.test(`restore handler scopes ${actor} snapshot and completes strict pagination with version ack`, async () => {
    const { handler, requests } = fixture(actor);
    // Body identities must not override the verified JWT user.
    const response = await handler(
      request({ userId: "foreign-user", organizationId: "foreign-org" }),
    );
    const body = await response.json();
    assertEquals(response.status, 200, JSON.stringify(body));
    assertEquals(body.restoreSnapshotVersion, 1);
    assertEquals(body.changes.tags.created.length, 503);
    assertEquals(
      body.changes.technique_note_documents.created.map((r: Row) => r.id),
      ["note-own"],
    );
    assert(!JSON.stringify(body).includes("foreign-"));
    assertEquals(
      body.changes.organizations.created.map((r: Row) => r.id),
      actor === "owner" ? ["org-owner"] : [],
    );
    assertEquals(body.changes.schools.created.map((r: Row) => r.id), [
      "school-owner",
    ]);
    const reads = requests.filter((r) =>
      r.url.pathname.startsWith("/rest/") && r.headers.has("x-evolync-actor")
    );
    assert(reads.length > 0);
    for (const read of reads) {
      assertEquals(read.headers.get("x-evolync-actor"), actor);
    }
    const pages = reads.filter((r) =>
      r.url.pathname.endsWith("/tags") &&
      r.url.searchParams.get("offset") === "500"
    );
    assert(pages.length > 0, "real SDK must request the second page");
    for (const page of pages) {
      assertEquals(page.url.searchParams.get("user_id"), `eq.${actor}`);
      assertEquals(page.url.searchParams.get("order"), "id.asc");
      assert(page.headers.get("prefer")?.includes("count=exact"));
    }
  });
}

Deno.test("restore handler never acknowledges incomplete or failed paginated snapshots", async () => {
  for (const options of [{ missingCount: true }, { failPage: true }]) {
    const { handler } = fixture("student", options);
    const response = await handler(request());
    assertEquals(response.status, 500);
    const body = await response.json();
    assertEquals(body.restoreSnapshotVersion, undefined);
    assert(
      String(body.error).includes(
        options.missingCount ? "missing completeness count" : "page failed",
      ),
    );
  }
});

Deno.test("handler keeps CORS, regular sync response and restore read-only validation", async () => {
  const { handler, requests } = fixture("student");
  assertEquals(
    (await handler(
      new Request("https://endpoint.invalid", { method: "OPTIONS" }),
    )).status,
    200,
  );
  assertEquals(requests.length, 0);
  for (
    const body of [{ lastPulledAt: 1 }, {
      changes: { tags: { created: [], updated: [], deleted: [] } },
    }]
  ) {
    const response = await handler(request(body));
    assertEquals(response.status, 500);
    assertEquals((await response.json()).restoreSnapshotVersion, undefined);
  }
  const response = await handler(request({ restoreSnapshot: false }));
  assertEquals(response.status, 200);
  const body = await response.json();
  assertEquals(body.restoreSnapshotVersion, undefined);
  assert(body.changes);
});
