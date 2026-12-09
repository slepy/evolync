# Student event participation: Save button and Paid lock

Goal: on the student's event details screen, the Attending / Absent answer is saved with a Save button (not on a row tap), and a participation the instructor marked Paid is shown as paid and can't be edited.

## Scope

- `src/modules/events/components/StudentEventDetailsScreen.tsx` — local draft answer, `SubScreenPage` `footer` `PrimaryButton` (shown only once the draft differs from the saved status), clear Paid state.
- `src/modules/events/hooks/useParticipantStatus.ts` — observe the participant record (`observeWithColumns`) so a Paid set by the instructor and pulled by sync shows up without reopening the screen.
- Pure draft logic in `studentEvents.ts` + tests.

Non-goals: instructor screens, the student events list, payments module.

Follow-up (user request): `supabase/functions/sync` — the student push skips a participant row stored as paid and any pushed status other than absent / attending (sync uses the service role, so RLS did not guard it).

## Root cause

- `ChoiceList` `onChange` called `setStatus` directly → every row tap saved.
- `useParticipantStatus` fetched once (no `.observe()`), so the Paid status stayed stale; the Paid card was a plain row that didn't read as "already paid".

## Risks

- Students without a participant record still can't answer (unchanged).

## Progress

PR: #89

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles.

### Phase 1: Participation save and paid lock

- [x] 1.1 Observe the participant record in useParticipantStatus — 1c8bce3
- [x] 1.2 Draft answer with Save button and visible Paid state — 830b5e0

### Phase 2: Server guard for Paid

- [x] 2.1 Sync push refuses student changes to a Paid participation — d53a041
