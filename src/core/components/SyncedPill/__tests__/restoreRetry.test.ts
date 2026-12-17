import { it } from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import TestRenderer, { type ReactTestRenderer } from "react-test-renderer";

const stub = (name: string, exports: unknown) => {
  const path = require.resolve(name);
  require.cache[path] = { id: path, filename: path, loaded: true, exports } as any;
};
let confirmations = 0;
let reports = 0;
let normalSyncs = 0;
const state = {
  restorePending: true,
  sync: { isOnline: true, isSyncing: false, lastSyncTime: null, lastSyncError: "Download failed" },
  performSync: async () => { normalSyncs++; },
  restoreFromServer: async () => ({ success: true }),
};
const useStore = Object.assign((selector: any) => selector(state), { getState: () => state });
stub("@/store", { useStore });
stub("@/core/utils/confirmAction", { confirmAction: () => { confirmations++; }, showError: () => {} });
stub("@/core/utils/diagnostics", { showSyncErrorReport: () => { reports++; } });
stub("../SyncedPillView", { SyncedPillView: (props: any) => React.createElement("Pill", props) });
const { SyncedPill } = require("../SyncedPill") as typeof import("../SyncedPill");
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

it("tap during recovery offers restore confirmation, never normal-sync retry", () => {
  let renderer!: ReactTestRenderer;
  act(() => { renderer = TestRenderer.create(React.createElement(SyncedPill)); });
  (renderer as any).root.findByType("Pill").props.onPress();
  assert.equal(confirmations, 1);
  assert.equal(reports, 0);
  assert.equal(normalSyncs, 0);
  act(() => renderer.unmount());
});

it("ordinary sync errors keep the existing diagnostics action", () => {
  state.restorePending = false;
  let renderer!: ReactTestRenderer;
  act(() => { renderer = TestRenderer.create(React.createElement(SyncedPill)); });
  (renderer as any).root.findByType("Pill").props.onPress();
  assert.equal(reports, 1);
  assert.equal(normalSyncs, 0);
  act(() => renderer.unmount());
});
