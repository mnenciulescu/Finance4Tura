import { useEffect, useRef } from "react";

/**
 * Overlay stack mirrored in browser history (proposal §10.3).
 *
 * Every sheet, alert, action sheet and menu registers here while open:
 *
 *  1. Opening pushes a history entry (same URL, router state preserved).
 *  2. System back (Android button / gesture, browser back) pops that entry;
 *     the popstate closes the top overlay only.
 *  3. Closing from the UI (Cancel, scrim, drag, Save) removes the entry with
 *     history.back(), so history and UI stay in step.
 *  4. An overlay can veto a back press (dirty form): the entry is re-pushed
 *     and the overlay's own veto handler runs (e.g. "Discard changes?").
 *  5. An overlay that leads to a navigation must call `consume()` first and
 *     then navigate with `replace: true`: the overlay's entry becomes the new
 *     screen instead of being popped (which would undo the navigation).
 *
 * History is not touched on every open / close. Overlays often register,
 * unregister and register again within one tick (a sheet remounting while its
 * lazy code arrives), and history.back() is asynchronous: a pushState issued
 * before the back lands made the browser go back past the new entry, and the
 * next close then left the app (an empty tab when One-Page was opened
 * directly). Instead `sync()` runs once things settle and moves history to
 * one entry per open overlay, and waits for its own back to land first.
 *
 * Installed iPhone PWAs have no system back, so on iPhone only the app's own
 * controls drive this — through the same code path.
 */

interface Entry {
  id: number;
  close: () => void;
  veto?: () => boolean;
}

const stack: Entry[] = [];
let nextId = 1;
/** Overlay entries this module has put in history (above the screen's own). */
let pushed = 0;
/** A history.go(-n) of ours is in flight; its popstate is not a user back. */
let awaitingPop = false;
let awaitTimer: ReturnType<typeof setTimeout> | undefined;
let syncTimer: ReturnType<typeof setTimeout> | undefined;
let listening = false;

function pushEntry(id: number) {
  try {
    const state = (window.history.state && typeof window.history.state === "object") ? window.history.state : {};
    window.history.pushState({ ...state, __overlay: id }, "");
    pushed++;
  } catch {
    /* sandboxed history — overlays still work, just without back support */
  }
}

/** Brings history to one entry per open overlay. */
function sync() {
  syncTimer = undefined;
  if (awaitingPop || typeof window === "undefined") return;
  while (pushed < stack.length) pushEntry(stack[pushed].id);
  if (pushed > stack.length) {
    const n = pushed - stack.length;
    pushed = stack.length;
    awaitingPop = true;
    // Should a popstate never come, do not stay stuck.
    awaitTimer = setTimeout(() => { awaitingPop = false; sync(); }, 2000);
    try {
      window.history.go(-n);
    } catch {
      clearTimeout(awaitTimer);
      awaitingPop = false;
    }
  }
}

function scheduleSync() {
  if (syncTimer === undefined) syncTimer = setTimeout(sync, 0);
}

function onPopState() {
  if (awaitingPop) {
    // Our own back landed; apply whatever changed meanwhile.
    awaitingPop = false;
    clearTimeout(awaitTimer);
    scheduleSync();
    return;
  }
  if (pushed === 0) return; // an ordinary navigation, not one of our entries
  pushed--;
  const top = stack[stack.length - 1];
  if (!top) { scheduleSync(); return; }
  if (top.veto?.()) {
    // Keep the overlay open: sync restores the entry the back press removed.
    scheduleSync();
    return;
  }
  stack.pop();
  top.close();
}

function ensureListener() {
  if (listening || typeof window === "undefined") return;
  window.addEventListener("popstate", onPopState);
  listening = true;
}

/** Number of overlays currently open (used by the tab bar and tests). */
export const openOverlayCount = () => stack.length;

/**
 * Registers an overlay while `isOpen` is true. `onClose` is called when the
 * system back closes it; when the UI closes it (isOpen → false), the history
 * entry is removed automatically.
 *
 * `veto`, if given, is consulted on back presses: return true to keep the
 * overlay open (and show a confirmation of your own).
 */
export function useOverlayHistory(isOpen: boolean, onClose: () => void, veto?: () => boolean) {
  const closeRef = useRef(onClose);
  const vetoRef = useRef(veto);
  const entryRef = useRef<Entry | null>(null);

  useEffect(() => {
    closeRef.current = onClose;
    vetoRef.current = veto;
  });

  useEffect(() => {
    if (!isOpen) return;
    ensureListener();
    const entry: Entry = {
      id: nextId++,
      close: () => closeRef.current(),
      veto: () => !!vetoRef.current?.(),
    };
    stack.push(entry);
    entryRef.current = entry;
    scheduleSync();

    return () => {
      entryRef.current = null;
      const idx = stack.indexOf(entry);
      if (idx === -1) return; // already closed by a back press, or consumed
      stack.splice(idx, 1);
      scheduleSync();
    };
  }, [isOpen]);

  /** Call before navigating away from inside the overlay (then navigate with replace). */
  return {
    consume: () => {
      const e = entryRef.current;
      if (!e) return;
      const idx = stack.indexOf(e);
      if (idx === -1) return;
      stack.splice(idx, 1);
      // Its entry becomes the new screen's (navigate with replace).
      if (pushed > stack.length) pushed--;
    },
  };
}

/** Test helper: forget every overlay (between tests). */
export function __resetOverlays() {
  stack.length = 0;
  pushed = 0;
  awaitingPop = false;
  clearTimeout(awaitTimer);
  clearTimeout(syncTimer);
  syncTimer = undefined;
}
