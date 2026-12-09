import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { participantsOutsideAudience, type AudienceParticipant } from "../services/audienceParticipants";

const p = (id: string, schoolMemberId: string, status: AudienceParticipant["status"] = "absent"): AudienceParticipant => ({
  id,
  schoolMemberId,
  status,
});

describe("participantsOutsideAudience", () => {
  it("entire organization → selected members: drops everyone left unchecked", () => {
    const all = [p("p1", "a"), p("p2", "b", "attending"), p("p3", "c")];
    assert.deepEqual(
      participantsOutsideAudience(all, ["a"]).map((x) => x.id),
      ["p2", "p3"],
    );
  });

  it("keeps paid participants even when unchecked", () => {
    const all = [p("p1", "a"), p("p2", "b", "paid")];
    assert.deepEqual(participantsOutsideAudience(all, []).map((x) => x.id), ["p1"]);
  });

  it("removes nothing when every participant is still in the audience", () => {
    const all = [p("p1", "a"), p("p2", "b")];
    assert.deepEqual(participantsOutsideAudience(all, ["a", "b", "c"]), []);
  });
});
