# Attendance: black screen after Create / Save

## Goal

Adding attendance (New session → Create) or saving a session (Save) no longer leaves Android with a black, unresponsive screen. The write already succeeds (the session shows after a restart); only leaving the screen breaks.

## Diagnosis

- Not a redirect: after Create the route only goes `router.back()`, after Save / Delete `router.dismissTo(/school/{id}/attendance)`. No guard or layout redirects on attendance data.
- Earlier fixes (19b3d70, 4cc96d4, #87) stopped the screen re-rendering **after** the write. The render that starts saving (Create / Save turns into a spinner, every status button turns disabled) still commits right before the pop: the local write takes a few milliseconds, so `router.back()` runs while Fabric is still mounting that commit on the UI thread. Mutating the views of a screen in the frame it is removed is the failure those fixes describe (black screen / crash on Android).
- The attendance screens use their own ref-based holding, not the shared `useLeaveScreen` (`hold` returns the identical element, so nothing in the popped screen re-renders).

## Scope

- `useLeaveScreen.leave`: render the saving state and wait until the UI has drawn it (two animation frames) before the write starts; after the write the screen is held and `onLeave` navigates.
- `AttendanceCreateScreen` and `AttendanceSessionScreen` move to `useLeaveScreen` (`leave` + `hold`), so they get the same wait and freeze.

## Non-goals

- No change to navigation targets (Create → back, Save / Delete → sessions list).
- No change to the attendance services or sync.
- Other screens already on `useLeaveScreen` get the frame wait for free; they are not otherwise touched.

## Risks

- Not reproduced on a device in this run (no signed-in Android build available to the agent); the fix targets the only remaining render that coincides with the pop. Needs a manual check on Android.
- The write starts ~2 frames (≈33 ms) later — invisible behind the spinner.

## Implementation Plan

### Phase 1: Leave after the saving state is drawn

- 1.1 `useLeaveScreen` renders the leaving state, waits two animation frames, then runs the write and leaves; tests cover the order.

### Phase 2: Attendance screens on useLeaveScreen

- 2.1 `AttendanceCreateScreen` uses `leave` / `hold` (Create).
- 2.2 `AttendanceSessionScreen` uses `leave` / `hold` (Save, Delete).

## Progress

PR: #90

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles.

### Phase 1: Leave after the saving state is drawn

- [x] 1.1 useLeaveScreen waits for the saving state to be drawn before leaving — d97a066, ecde661

### Phase 2: Attendance screens on useLeaveScreen

- [x] 2.1 AttendanceCreateScreen uses leave / hold — 1c7031e
- [x] 2.2 AttendanceSessionScreen uses leave / hold — 1c7031e
