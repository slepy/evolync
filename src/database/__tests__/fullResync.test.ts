import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { database } from "@/database";

const session = { user: { id: "owner" }, access_token: "token", expires_at: 9_999_999_999 };
let activeSession: typeof session | null = session;
let signOutCalls = 0;
const pendingStorage = new Map<string, string>();
const storagePath = require.resolve("@react-native-async-storage/async-storage");
require.cache[storagePath] = { id: storagePath, filename: storagePath, loaded: true, exports: { default: {
  getItem: async (key: string) => pendingStorage.get(key) ?? null,
  setItem: async (key: string, value: string) => { pendingStorage.set(key, value); },
  removeItem: async (key: string) => { pendingStorage.delete(key); },
} } } as any;
const configPath = require.resolve("@/config/supabase");
require.cache[configPath] = { id: configPath, filename: configPath, loaded: true, exports: {
  supabase: { auth: {
    getSession: async () => ({ data: { session: activeSession }, error: null }),
    signOut: async () => { signOutCalls++; },
  } },
} } as any;
const { fullResync, sync, isSyncInProgress } = require("../sync") as typeof import("../sync");
const empty = () => ({ created: [], updated: [], deleted: [] });
const snapshot = () => ({ restoreSnapshotVersion: 1, timestamp: 1000, changes: {
  organizations: { ...empty(), created: [{ id: "server", owner_id: "owner", name: "Server", created_at: 1, updated_at: 1, deleted_at: null }] },
  school_members: empty(),
} });
const originalFetch = globalThis.fetch;

describe("server-authoritative fullResync", () => {
  beforeEach(async () => {
    activeSession = session;
    pendingStorage.clear();
    signOutCalls = 0;
    await database.write(async () => {
      await database.unsafeResetDatabase();
      await database.get("organizations").create((r: any) => {
        r._raw = { ...r._raw, id: "local-only", owner_id: "owner", name: "Unsent", created_at: 1, updated_at: 1, deleted_at: null };
      });
    });
  });

  it("downloads first, replaces unsent rows without pushing, and keeps the session", async () => {
    const requests: any[] = [];
    globalThis.fetch = (async (_url: any, options: any) => {
      requests.push(JSON.parse(options.body));
      return { ok: true, json: async () => snapshot() };
    }) as any;
    try {
      const result = await fullResync(async () => {
        assert.equal(await database.get("organizations").query().fetchCount(), 1);
        assert.equal(isSyncInProgress(), true);
      });
      assert.equal(result.success, true);
      assert.deepEqual((await database.get("organizations").query().fetch()).map((r) => r.id), ["server"]);
      assert.equal((await database.get("organizations").find("server"))._raw._status, "synced");
      assert.deepEqual(requests, [{ changes: {}, lastPulledAt: 0, fullMemberPull: true, restoreSnapshot: true }]);
      assert.equal(activeSession, session);
      assert.equal(signOutCalls, 0);
      assert.equal(pendingStorage.has("@evolync:restorePendingUser"), false);
      assert.equal(isSyncInProgress(), false);
    } finally { globalThis.fetch = originalFetch; }
  });

  for (const failure of ["network", "http", "invalid", "legacy", "session"]) {
    it(`${failure} failure leaves local data untouched`, async () => {
      if (failure === "session") activeSession = null;
      globalThis.fetch = (async () => {
        if (failure === "network") throw new Error("Offline");
        return { ok: failure !== "http", status: 500, text: async () => "Failed", json: async () => failure === "legacy" ? { ...snapshot(), restoreSnapshotVersion: undefined } : {} };
      }) as any;
      try {
        let prepared = false;
        const result = await fullResync(async () => { prepared = true; });
        assert.equal(result.success, false);
        assert.equal(prepared, false);
        assert.equal((await database.get("organizations").find("local-only"))._raw._status, "created");
        assert.equal(isSyncInProgress(), false);
        // Nothing was destroyed, so no recovery is required and the unsent
        // local changes can still be uploaded by normal sync.
        assert.equal(result.recoveryRequired, false);
        assert.equal(pendingStorage.has("@evolync:restorePendingUser"), false);
        if (failure !== "session") {
          let normalRequests = 0;
          globalThis.fetch = (async () => { normalRequests++; throw new Error("offline"); }) as any;
          const normal = await sync();
          assert.notEqual(normal.recoveryRequired, true);
          assert.equal(normalRequests > 0, true);
        }
      } finally { globalThis.fetch = originalFetch; }
    });
  }

  it("a failure after the reset requires recovery and blocks uploads", async () => {
    const dup = { id: "dup", owner_id: "owner", name: "X", created_at: 1, updated_at: 1, deleted_at: null };
    globalThis.fetch = (async () => ({ ok: true, json: async () => {
      const bad = snapshot();
      (bad.changes.organizations.created as any[]) = [dup, dup];
      return bad;
    } })) as any;
    try {
      const result = await fullResync(async () => {
        assert.equal(pendingStorage.has("@evolync:restorePendingUser"), false);
      });
      assert.equal(result.success, false);
      assert.equal(result.recoveryRequired, true);
      assert.equal(pendingStorage.get("@evolync:restorePendingUser"), "owner");
      globalThis.fetch = (async () => assert.fail("Must not upload")) as any;
      assert.equal((await sync()).recoveryRequired, true);
    } finally { globalThis.fetch = originalFetch; }
  });

  it("a persisted recovery marker blocks sync after restart, before any request", async () => {
    pendingStorage.set("@evolync:restorePendingUser", "owner");
    globalThis.fetch = (async () => assert.fail("No network requests during pending restore")) as any;
    try {
      assert.equal((await sync()).recoveryRequired, true);
      // A successful explicit retry clears the marker.
      globalThis.fetch = (async () => ({ ok: true, json: async () => snapshot() })) as any;
      assert.equal((await fullResync(async () => {})).success, true);
      assert.equal(pendingStorage.has("@evolync:restorePendingUser"), false);
    } finally { globalThis.fetch = originalFetch; }
  });

  it("ignores the legacy step_techniques table the server still sends", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ ...snapshot(), changes: { ...snapshot().changes, step_techniques: empty() } }), { status: 200 })) as any;
    const result = await fullResync(async () => {});
    assert.equal(result.success, true);
  });

  it("waits for screen cleanup before resetting local data", async () => {
    let release!: () => void;
    let prepared!: () => void;
    const waiting = new Promise<void>((resolve) => { prepared = resolve; });
    const unmounted = new Promise<void>((resolve) => { release = resolve; });
    globalThis.fetch = (async () => ({ ok: true, json: async () => snapshot() })) as any;
    try {
      const restoring = fullResync(async () => { prepared(); await unmounted; });
      await waiting;
      assert.equal((await database.get("organizations").find("local-only")).id, "local-only");
      release();
      assert.equal((await restoring).success, true);
    } finally { release(); globalThis.fetch = originalFetch; }
  });

  it("does not reset if the account changes during download", async () => {
    globalThis.fetch = (async () => {
      activeSession = null;
      return { ok: true, json: async () => snapshot() };
    }) as any;
    try {
      assert.equal((await fullResync(async () => {})).success, false);
      assert.equal((await database.get("organizations").find("local-only")).id, "local-only");
    } finally { globalThis.fetch = originalFetch; }
  });

  it("reserves the sync lock through download and rejects a second reset", async () => {
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      await wait;
      return { ok: true, json: async () => snapshot() };
    }) as any;
    try {
      const restoring = fullResync(async () => {});
      const concurrent = sync();
      assert.equal((await fullResync(async () => {})).success, false);
      release();
      assert.equal((await restoring).success, true);
      assert.equal((await concurrent).success, true);
      assert.equal(calls, 1);
    } finally { release(); globalThis.fetch = originalFetch; }
  });
});
