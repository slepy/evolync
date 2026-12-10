# Event form: the chosen school is lost, Save says "choose a school"

## Goal

Choosing "A specific school" in the event form (10A new / 10B edit) and
picking a school keeps that school, so Save goes through instead of showing
`eventValidationSchoolIdRequired`.

## Cause

`AudienceChoice` reports a picked school with two callbacks in one tap:
`onSchoolChange(id)` then `onVisibilityChange("school")` (from the school
sheet, and when the organization has a single school). `EventFormScreen`
builds every change from the `form` of the current render
(`setForm({ ...form, ...patch })`), so the second change starts from the form
without the school and overwrites it. The training form already uses a
functional update (`setForm((f) => ({ ...f, ...patch }))`) and is not affected.

## Scope

- `src/modules/events/components/eventFormState.ts`: `withPatch(patch)`, a
  functional form updater.
- `src/modules/events/components/EventFormScreen.tsx`: every change goes
  through `setForm(updater)`, so changes in one tap build on each other.
- Unit test in `src/modules/events/__tests__/eventFormState.test.ts`.

## Non-goals

- No change to `AudienceChoice`, the training form, validation or translations.

## Risks

- Low: same pattern as the training form.

## Progress

PR: #93

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles.

### Phase 1: Keep the chosen school

- [x] 1.1 Event form applies changes as functional updates, with a test — 1e2a3ee
