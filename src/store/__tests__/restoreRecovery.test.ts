import { beforeEach, it } from "node:test";
import assert from "node:assert/strict";
import { database } from "@/database";

const stub = (name: string, exports: unknown) => {
  const path = require.resolve(name);
  require.cache[path] = { id: path, filename: path, loaded: true, exports } as any;
};
let uploads = 0;
let restoreSucceeds = false;
let diskRecovery = false;
let markerSet = true;
stub("@/database/sync", {
  fullResync: async () => ({ success: restoreSucceeds, recoveryRequired: !restoreSucceeds && markerSet, error: restoreSucceeds ? undefined : "Download failed", timestamp: Date.now() }),
  isSyncInProgress: () => false,
  shouldSync: (last: number | null) => !last,
  sync: async () => {
    if (diskRecovery) return { success: false, recoveryRequired: true, error: "Restore required", timestamp: Date.now() };
    uploads++;
    return { success: true, timestamp: Date.now() };
  },
});
stub("@react-native-async-storage/async-storage", { default: { setItem: async () => {} } });
stub("@/modules/auth/services/secureStorage", { safeStorageSet: async () => true, safeStorageDelete: async () => true });
const { useStore } = require("../index") as typeof import("../index");

beforeEach(async () => {
  uploads = 0; restoreSucceeds = false; diskRecovery = false; markerSet = true;
  await database.write(() => database.unsafeResetDatabase());
  useStore.setState({
    user: { id: "owner" }, session: { user: { id: "owner" }, access_token: "test", refresh_token: "test" },
    restorePending: false, isRestoring: false, restoreReady: null, restoreEpoch: 0,
    sync: { isOnline: true, isSyncing: false, lastSyncTime: null, lastSyncError: null },
  });
});

it("failed restore blocks remount/online/foreground automatic sync AND forced normal sync", async () => {
  const session = useStore.getState().session;
  assert.equal((await useStore.getState().restoreFromServer()).success, false);
  assert.equal(useStore.getState().isRestoring, false);
  assert.equal(useStore.getState().restorePending, true);
  assert.equal(useStore.getState().restoreEpoch, 1);
  for (const force of [false, false, true]) {
    assert.equal((await useStore.getState().performSync(force)).recoveryRequired, true);
  }
  assert.equal(uploads, 0);
  assert.equal(useStore.getState().session, session);
});

it("a restore that failed before anything was destroyed does not block normal sync", async () => {
  markerSet = false;
  assert.equal((await useStore.getState().restoreFromServer()).success, false);
  assert.equal(useStore.getState().restorePending, false);
  await useStore.getState().performSync(true);
  assert.equal(uploads, 1);
});

it("explicit successful restore retry clears recovery and allows normal sync", async () => {
  await useStore.getState().restoreFromServer();
  restoreSucceeds = true;
  assert.equal((await useStore.getState().restoreFromServer()).success, true);
  assert.equal(useStore.getState().restorePending, false);
  await useStore.getState().performSync(true);
  assert.equal(uploads, 1);
});

it("startup discovers persisted recovery and promotes it into UI state", async () => {
  diskRecovery = true;
  assert.equal((await useStore.getState().performSync()).recoveryRequired, true);
  assert.equal(useStore.getState().restorePending, true);
  assert.equal(uploads, 0);
});

it("changing accounts releases only the in-memory guard for the previous account", async () => {
  useStore.setState({ restorePending: true });
  useStore.getState().setUser({ id: "owner" });
  assert.equal(useStore.getState().restorePending, true);
  useStore.getState().setUser({ id: "other" });
  assert.equal(useStore.getState().restorePending, false);
});
