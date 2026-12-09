import { useCallback, useRef, useState, type ReactElement } from "react";

/**
 * Resolves once the UI has drawn what was rendered before the call: two
 * animation frames (one is not enough, the second starts after the first
 * frame's native mount). Without a frame loop (tests) a short timeout.
 */
export const afterNextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    const raf: ((cb: () => void) => unknown) | undefined = (globalThis as any).requestAnimationFrame;
    if (typeof raf !== "function") {
      setTimeout(resolve, 16);
      return;
    }
    raf(() => raf(() => resolve()));
  });

/**
 * Keeps a screen as it is while an action that leaves it (Save, Delete) runs
 * and after it succeeds. The action writes records the screen observes: they
 * re-emit, the Save footer hides (no changes left), a deleted record turns the
 * page into a loading / not-found view. Re-rendering that in the frame the
 * route is popped left Android with a black screen (attendance 4cc96d4,
 * event participants). `hold(view)` returns the view from the first render
 * after `leave` started (Save already shows its spinner) until the screen is
 * gone; a failure releases it and the screen shows what arrived meanwhile.
 *
 * `leave(action, onLeave)`: a second call while one runs is ignored; an
 * action resolving to `false` stays on the screen; a rejection stays and is
 * rethrown for the caller's error handling.
 *
 * The action starts only once the UI has drawn the leaving state (Save with
 * its spinner, disabled rows). A local write takes milliseconds: started at
 * once it could resolve before React rendered that state, so the records'
 * emission rendered together with it and `hold` kept the already-saved view
 * (attendance: "session exists", Open); and the route was popped while
 * Fabric was still mounting it — views of a screen changed in the frame it
 * is removed, the same black screen.
 */
export const useLeaveScreen = () => {
  const [leaving, setLeaving] = useState(false);
  const leavingRef = useRef(false);
  const heldRef = useRef<ReactElement | null>(null);

  const leave = useCallback(async (action: () => Promise<unknown>, onLeave: () => void): Promise<boolean> => {
    if (leavingRef.current) return false;
    leavingRef.current = true;
    setLeaving(true);
    try {
      await afterNextFrame();
      if ((await action()) === false) {
        leavingRef.current = false;
        setLeaving(false);
        return false;
      }
    } catch (err) {
      leavingRef.current = false;
      setLeaving(false);
      throw err;
    }
    onLeave();
    return true;
  }, []);

  /** Call on every return of the screen. */
  const hold = (view: ReactElement): ReactElement => {
    if (!leaving) {
      heldRef.current = null;
      return view;
    }
    if (!heldRef.current) heldRef.current = view;
    return heldRef.current;
  };

  return { leaving, leave, hold };
};
