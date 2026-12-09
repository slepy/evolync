import { EVENT_PARTICIPANT_STATUS, type EventParticipantStatus } from "@/database/models/EventParticipant";

/** What the audience check needs from a participant record. */
export interface AudienceParticipant {
  id: string;
  schoolMemberId: string;
  status: EventParticipantStatus;
}

/**
 * Participants left out of a narrowed audience (Entire organization → Selected
 * members, unchecked members, another school): every one whose member is not in
 * `keepMemberIds`. Paid participants stay — a paid participation is never removed.
 */
export const participantsOutsideAudience = <P extends AudienceParticipant>(
  participants: P[],
  keepMemberIds: Iterable<string>,
): P[] => {
  const keep = new Set(keepMemberIds);
  return participants.filter(
    (p) => !keep.has(p.schoolMemberId) && p.status !== EVENT_PARTICIPANT_STATUS.PAID,
  );
};
