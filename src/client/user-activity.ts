/**
 * When this person last used the page: typed, clicked, scrolled or moved the
 * pointer. Presence reports it, so others can tell an open tab from someone at
 * work. Slide frames are documents of their own and are watched as well
 * (slide-frame.ts), since edits on the canvas happen inside them.
 */

const EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;

/** After this long without input, the next input counts as coming back. */
export const IDLE_AFTER_MS = 60_000;

let lastInputAt = Date.now();
const resumeListeners = new Set<() => void>();

export function noteUserActivity(): void {
  const now = Date.now();
  const wasIdle = now - lastInputAt >= IDLE_AFTER_MS;
  lastInputAt = now;
  if (wasIdle) resumeListeners.forEach((fn) => fn());
}

/**
 * Counts input on a window or document as activity. Safe to call again for
 * the same target; a document that is rewritten (document.open) loses its
 * listeners and needs another call.
 */
export function watchUserActivity(target: Window | Document): void {
  for (const type of EVENTS) {
    target.addEventListener(type, noteUserActivity, { capture: true, passive: true });
  }
}

export function msSinceUserActivity(): number {
  return Math.max(0, Date.now() - lastInputAt);
}

/** Calls `fn` when someone uses the page again after a minute or more without input. */
export function onUserActivityResume(fn: () => void): () => void {
  resumeListeners.add(fn);
  return () => resumeListeners.delete(fn);
}
