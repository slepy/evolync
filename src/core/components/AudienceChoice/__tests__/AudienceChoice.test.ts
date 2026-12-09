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
stub("tamagui", { Text: host("Text"), YStack: host("YStack") });
stub("lucide-react-native", new Proxy({}, { get: (_, name) => host(String(name)) }));
stub(path.join(components, "ChoiceList"), { ChoiceList: host("ChoiceList") });
stub(path.join(components, "MemberAvatar"), { MemberAvatar: host("MemberAvatar") });
stub(path.join(components, "SelectField"), { SelectField: host("SelectField") });
stub(path.join(__dirname, "..", "SchoolSheet"), { SchoolSheet: host("SchoolSheet") });
stub(path.join(components, "List"), {
  ListCard: host("ListCard"),
  ListCheck: host("ListCheck"),
  ListCheckbox: host("ListCheckbox"),
  ListIcon: host("ListIcon"),
  ListRow: host("ListRow"),
  ListSection: host("ListSection"),
});

const { AudienceChoice } = require("../AudienceChoice") as typeof import("../AudienceChoice");

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

type Node = ReactTestRendererJSON;
const all = (node: Node | Node[] | null): Node[] => {
  if (!node) return [];
  if (Array.isArray(node)) return node.flatMap(all);
  return [node, ...(node.children ?? []).flatMap((c) => (typeof c === "string" ? [] : all(c)))];
};
const byType = (tree: Node | Node[] | null, type: string) => all(tree).filter((n) => n.type === type);

const SCHOOLS = [
  { id: "s1", name: "Mokotów" },
  { id: "s2", name: "Kraków" },
];

const render = (props: Partial<React.ComponentProps<typeof AudienceChoice>> = {}) => {
  const calls: string[] = [];
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(
      React.createElement(AudienceChoice, {
        title: "Who can see it?",
        accent: "events",
        visibility: "school",
        inviteeIds: [],
        schools: SCHOOLS,
        members: [],
        onVisibilityChange: (v: string) => calls.push(`visibility ${v}`),
        onSchoolChange: (id: string) => calls.push(`school ${id}`),
        onInviteesChange: (ids: string[]) => calls.push(`invitees ${ids.join(",")}`),
        ...props,
      } as any),
    );
  });
  return { tree: renderer.toJSON(), calls };
};

describe("AudienceChoice", () => {
  it("Specific school shows the SCHOOL select field under the choice (board S section 7)", () => {
    const { tree } = render({ schoolId: "s2" });
    const [field] = byType(tree, "SelectField");
    assert.equal(field.props.label, "school");
    assert.equal(field.props.value, "Kraków");
    assert.equal(field.props.placeholder, "audienceSelectSchool");
    assert.equal(byType(tree, "SchoolSheet")[0].props.open, false);
  });

  it("the field opens the school sheet; a pick there changes only the school", () => {
    const { tree, calls } = render({ schoolId: "s2" });
    act(() => byType(tree, "SelectField")[0].props.onPress());
    const sheet = byType(tree, "SchoolSheet")[0];
    // toJSON() is a snapshot: read the sheet again after the state change.
    assert.equal(sheet.props.value, "s2");
    act(() => sheet.props.onSelect("s1"));
    assert.deepEqual(calls, ["school s1"]);
  });

  it("an empty field shows the placeholder, the school error under it", () => {
    const { tree } = render({ errors: { schoolId: "eventValidationSchoolIdRequired" } });
    assert.equal(byType(tree, "SelectField")[0].props.value, undefined);
    const texts = byType(tree, "Text").flatMap((n) => n.children ?? []);
    assert.ok(texts.includes("eventValidationSchoolIdRequired"));
    assert.equal(byType(tree, "ChoiceList")[0].props.error, undefined);
  });

  it("no school field for the other audiences", () => {
    for (const visibility of ["organization", "whitelist"] as const) {
      const { tree } = render({ visibility });
      assert.equal(byType(tree, "SelectField").length, 0);
    }
  });

  it("choosing the school audience with one school picks it", () => {
    const { tree, calls } = render({ visibility: "organization", schools: [SCHOOLS[0]] });
    act(() => byType(tree, "ChoiceList")[0].props.onChange("school"));
    assert.deepEqual(calls, ["school s1", "visibility school"]);
  });

  it("choosing the school audience with several schools leaves the pick to the field", () => {
    const { tree, calls } = render({ visibility: "organization" });
    act(() => byType(tree, "ChoiceList")[0].props.onChange("school"));
    assert.deepEqual(calls, ["visibility school"]);
  });
});
