import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import React, { act } from "react";
import TestRenderer, { type ReactTestRenderer, type ReactTestRendererJSON } from "react-test-renderer";

const host =
  (name: string) =>
  ({ children, ...props }: { children?: React.ReactNode }) =>
    React.createElement(name, props, children);

const stub = (request: string, exports: unknown) => {
  const resolved = require.resolve(request);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports } as any;
};

const components = path.join(__dirname, "..", "..");
stub("tamagui", { YStack: host("YStack") });
stub("react-native", { ScrollView: host("ScrollView") });
stub("lucide-react-native", new Proxy({}, { get: (_, name) => host(String(name)) }));
stub(path.join(components, "FormSheet"), { FormSheet: host("FormSheet") });
stub(path.join(components, "List"), {
  ListCard: host("ListCard"),
  ListCheck: host("ListCheck"),
  ListIcon: host("ListIcon"),
  ListRow: host("ListRow"),
});
const { matchesSearch } = require("../../SearchField/matchesSearch");
stub(path.join(components, "SearchField"), { SearchField: host("SearchField"), matchesSearch });

const { SchoolSheet } = require("../SchoolSheet") as typeof import("../SchoolSheet");

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

type Node = ReactTestRendererJSON;
const all = (node: Node | Node[] | null): Node[] => {
  if (!node) return [];
  if (Array.isArray(node)) return node.flatMap(all);
  return [node, ...(node.children ?? []).flatMap((c) => (typeof c === "string" ? [] : all(c)))];
};
const byType = (renderer: ReactTestRenderer, type: string) => all(renderer.toJSON()).filter((n) => n.type === type);

const schools = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, name: i === 1 ? "Łódź Bałuty" : `School ${i}` }));

const render = (count: number, value?: string) => {
  const calls: string[] = [];
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(
      React.createElement(SchoolSheet, {
        open: true,
        onOpenChange: (open: boolean) => calls.push(`open ${open}`),
        schools: schools(count),
        value,
        onSelect: (id: string) => calls.push(`select ${id}`),
        accent: "events",
      }),
    );
  });
  return { renderer, calls };
};

describe("SchoolSheet", () => {
  it("lists the schools as options, the chosen one checked", () => {
    const { renderer } = render(3, "s2");
    assert.equal(byType(renderer, "FormSheet")[0].props.title, "school");
    const rows = byType(renderer, "ListRow");
    assert.deepEqual(rows.map((r) => [r.props.role, r.props["aria-selected"]]), [
      ["option", false],
      ["option", false],
      ["option", true],
    ]);
    assert.deepEqual(rows.map((r) => !!r.props.trailing), [false, false, true]);
  });

  it("a tap chooses the school and closes the sheet", () => {
    const { renderer, calls } = render(3, "s2");
    act(() => byType(renderer, "ListRow")[0].props.onPress());
    assert.deepEqual(calls, ["select s0", "open false"]);
  });

  it("no search up to 8 schools; with more, a search filters them", () => {
    assert.equal(byType(render(8).renderer, "SearchField").length, 0);
    const { renderer } = render(9);
    act(() => byType(renderer, "SearchField")[0].props.onChangeText("lodz"));
    assert.deepEqual(byType(renderer, "ListRow").map((r) => r.props.title), ["Łódź Bałuty"]);
  });
});
