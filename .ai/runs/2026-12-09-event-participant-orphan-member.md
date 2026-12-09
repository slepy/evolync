# Event participant of a member missing on the server blocks the sync push

## Goal

An organization owner's sync push no longer fails with
`Failed to insert to event_participants … Key (school_member_id)=(…) is not present in table "school_members"`.

## Evidence

Sync function logs (2026-12-09 21:48–21:54 CET), organization `09cca196…`:

```
[SYNC:ORGANIZATION] Inserting 1 updated event_participants rows missing on the server
[SYNC] Sync error: Failed to insert to event_participants … Key (school_member_id)=(4c33b93b-…) is not present in table "school_members".
```

Neither the member `4c33b93b-…` nor any participant of it exists on the server.
The device holds a participant of that member (never stored on the server, or
removed there together with its member). Narrowing an event's audience (#91)
soft-deleted that participant, so it was pushed as an update; the server did
not hold it and inserted it (the missing-updated-row path), which failed the
foreign key and blocked every later push of the device.

## Scope

- `supabase/functions/sync/sync-organization.ts`: pushed `event_participants`
  whose `school_member_id` is neither stored nor pushed are skipped and logged
  (same pattern as orphan product variants, #88). `school_members` are pushed
  before `event_participants`, so a member pushed in the same sync is stored.
- Deno unit test in `sync-organization.test.ts`.

## Non-goals

- No client change, no migration.
- The student push path (`sync-member.ts`) is unchanged.

## Risks

- A skipped participant stays only on the device; it references a member the
  server will never hold, so it could never be stored anyway.
- Deploy: the sync edge function must be redeployed (`supabase functions deploy sync`).

## Progress

PR: #92

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles.

### Phase 1: Skip orphan participants on push

- [x] 1.1 Skip pushed event participants whose member is missing on the server, with a test — 160609c
