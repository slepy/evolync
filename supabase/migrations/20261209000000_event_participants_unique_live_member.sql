/*
  Migration: One live participation per member per event
  Date: 2026-12-09
  Description: Narrowing an event's audience (edit, 10B) soft-deletes the
  participants left out. The old unique (event_id, school_member_id) constraint
  also counted deleted rows, so adding the member back later (a new row with a
  new id) failed the sync push. Uniqueness now applies to live rows only — the
  same fix as training_sessions (20261015000000).
*/

alter table public.event_participants
  drop constraint if exists unique_event_member;

create unique index if not exists unique_event_member_live
  on public.event_participants (event_id, school_member_id)
  where deleted_at is null;
