# Audience choice: the school is picked like the members, under the choice

## Goal

In "Who can see it?" (events, 10A / 10B) and "Who is it for?" (trainings,
11A / 11B) the school is picked the same way as the members: once
"Specific school" is chosen, a SELECT SCHOOL list (one choice) appears under
the options. The school sheet goes away.

## Today

| | Selected members | Specific school |
|---|---|---|
| List | inline, SELECT MEMBERS under the choice | separate bottom sheet |
| Opens | with the option | the sheet pops up on tap (one school: picked silently) |
| Shows the choice | list stays visible + "3 selected" | school name as the option hint |
| Change | on the list | tap the option again to reopen the sheet |
| Error | under the list | under the whole choice |

The only board (EventEdit) draws the members variant; the school sheet has no board.

## Scope

- `src/core/components/AudienceChoice/AudienceChoice.tsx`: SELECT SCHOOL
  `ListSection` (label variant, the module accent) with a `ListCard`
  radiogroup of school rows (`ListIcon` school, `ListCheck` on the chosen
  one), shown when the audience is the school; a row tap only calls
  `onSchoolChange`. The school error shows under that list. No `FormSheet`.
  Choosing the school audience with one school still picks it.
- Render test of `AudienceChoice` (`src/core/components/__tests__/`).
- Board `design/project/EventEditSchool.dc.html` (10B, Specific school) +
  `canvas.json` entry next to EventEdit.

## Non-goals

- Members list unchanged. No new translation keys (`audienceSelectSchool`
  exists in en / pl / hu). No change to validation or services.

## Risks

- Builds on #93 (functional form updates); the one-school auto-pick reports
  two changes in one tap and relies on it.

## Progress

PR: #94

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles.

### Phase 1: Inline school list

- [x] 1.1 AudienceChoice shows the school list under the choice, with a render test — 5797ef4

### Phase 2: Design

- [x] 2.1 Board for 10B with Specific school and canvas entry — 879d4d0

### Phase 3: Follow the design-mockups skill

- [x] 3.1 Specific school as a SCHOOL select field + School sheet (skill sections 4 and 7), boards 10B1 / 10B2 / 11B / 11C, skill note — ed6d52b
