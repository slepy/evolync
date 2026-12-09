# Event edit: changing "Who can see it?" to fewer people does not stick

## Goal

When an organizer edits an event created for the entire organization (or a school) and switches
"Who can see it?" to selected members, unchecks people and taps Save, the change must be saved:
members outside the new audience stop being participants.

## Root cause

`useUpdateEvent` saves the new visibility but only **adds** participants for the new audience
(`addParticipantsToEvent`). It never removes participants outside it. An event created for the
whole organization keeps every member as a participant; the edit form (`eventToForm`) then shows
all of them checked again and the details list still shows everyone — the edit looks unsaved.
The same happens when unchecking members of a "selected members" event, or narrowing to one school.

## Scope

- Pure helper picking participants outside the new audience (paid participants are kept — they
  cannot be removed, same rule as `removeParticipant`).
- Service `removeParticipantsOutsideAudience(eventId, keepMemberIds)` — one `database.write`, soft delete, sync.
- `useUpdateEvent`: after adding, remove participants outside the audience for `whitelist`
  (selected ids) and `school` (all members of the school, archived ones included).
- Unit tests for the helper.

## Non-goals

- "Entire organization" removes nothing (all members are in it).
- No UI changes; no change to event creation.

## Risks

- Removing participants that were marked Attending: intended — the organizer narrowed the audience.
  Paid participants are never removed.

## Progress

PR: #91

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles.

### Phase 1: Fix

- [x] 1.1 Helper + service removing participants outside the audience, with tests — f7ebd2d
- [x] 1.2 useUpdateEvent removes participants outside the new audience on Save — f0a4abb

### Phase 2: Review fixes

- [x] 2.1 Partial unique index on event_participants so a removed member can be re-added — 5835231
