import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { database } from "@/database";

const session = { user: { id: "owner" }, access_token: "token", expires_at: 9_999_999_999 };
let activeSession: typeof session | null = session;
let signOutCalls = 0;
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
      } finally { globalThis.fetch = originalFetch; }
    });
  }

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
