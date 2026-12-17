import { it } from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import TestRenderer, { type ReactTestRenderer } from "react-test-renderer";

const host = (name: string) => ({ children, ...props }: any) => React.createElement(name, props, children);
const stub = (name: string, exports: unknown) => {
  const path = require.resolve(name);
  require.cache[path] = { id: path, filename: path, loaded: true, exports } as any;
};
stub("react-native", { Pressable: host("Pressable") });
stub("tamagui", { XStack: host("XStack"), Text: host("Text") });
stub("lucide-react-native", Object.fromEntries(["Check", "RefreshCw", "CloudOff", "AlertTriangle"].map((name) => [name, host(name)])));
const { SyncedPillView } = require("../SyncedPillView") as typeof import("../SyncedPillView");
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

it("long press restores without also starting normal sync; the next tap still syncs", () => {
  let taps = 0;
  let holds = 0;
  let renderer!: ReactTestRenderer;
  act(() => { renderer = TestRenderer.create(React.createElement(SyncedPillView, {
    status: "synced", onPress: () => taps++, onLongPress: () => holds++,
  })); });
  const props = (renderer as any).root.findByType("Pressable").props;
  assert.equal(props.delayLongPress, 800);
  props.onPressIn();
  props.onLongPress();
  props.onPress();
  assert.equal(holds, 1);
  assert.equal(taps, 0);
  props.onPressIn();
  props.onPress();
  assert.equal(taps, 1);
  props.onAccessibilityAction({ nativeEvent: { actionName: "longpress" } });
  assert.equal(holds, 2);
  act(() => renderer.unmount());
});

it("disables tap, hold and accessibility restore while syncing", () => {
  let renderer!: ReactTestRenderer;
  act(() => { renderer = TestRenderer.create(React.createElement(SyncedPillView, {
    status: "syncing", onPress: () => assert.fail("tap"), onLongPress: () => assert.fail("hold"),
  })); });
  const props = (renderer as any).root.findByType("Pressable").props;
  assert.equal(props.onPress, undefined);
  assert.equal(props.onLongPress, undefined);
  assert.equal(props.accessibilityActions, undefined);
  props.onAccessibilityAction({ nativeEvent: { actionName: "longpress" } });
  act(() => renderer.unmount());
});
