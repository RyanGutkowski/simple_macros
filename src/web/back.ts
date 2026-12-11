// The phone's back button (and the browser's back) closes the sheet on top, then goes from
// another tab to the Diary, and only then leaves the app.
//
// Anything back can close registers here; the most recent one closes first. Each one holds
// its own history entry, pushed when it opens (right after the tap that opened it). Back pops
// an entry and closes one thing; nothing is ever pushed in response to back. That matters:
// Chrome skips history entries a page pushes without a tap in between, so re-pushing after a
// back would make the next back leave the app. When something closes another way (Save,
// swipe, Escape), its entry is taken off again so the next back isn't spent on nothing.

import { useEffect, useRef } from 'react';

const closers: { close: () => void }[] = [];
/** How many of our entries sit above the page's own; history.state.macrosDepth on each. */
let depth = (history.state as { macrosDepth?: number } | null)?.macrosDepth ?? 0;
let pending = false;
let queued = false;

function sync() {
  queued = false;
  if (pending) return; // wait for our own history.go() to land; popstate syncs again
  if (closers.length > depth) {
    while (depth < closers.length) history.pushState({ macrosDepth: ++depth }, '');
  } else if (closers.length < depth) {
    pending = true;
    history.go(closers.length - depth);
  }
}

// After React has finished mounting and unmounting, so a sheet that closes as another opens
// is seen as one change.
function queueSync() {
  if (queued) return;
  queued = true;
  setTimeout(sync, 0);
}

addEventListener('popstate', () => {
  const now = (history.state as { macrosDepth?: number } | null)?.macrosDepth ?? 0;
  if (pending) {
    pending = false;
    depth = now;
  } else {
    depth = now;
    // The user went back: close as many things as entries were popped, newest first.
    for (let i = closers.length - 1; i >= depth; i--) closers[i].close();
  }
  queueSync();
});

/** While `active`, the back button calls `onBack` (newest registration first). */
export function useBackClose(onBack: () => void, active = true) {
  const ref = useRef(onBack);
  ref.current = onBack;
  useEffect(() => {
    if (!active) return;
    const entry = { close: () => ref.current() };
    closers.push(entry);
    queueSync();
    return () => {
      const i = closers.indexOf(entry);
      if (i >= 0) closers.splice(i, 1);
      queueSync();
    };
  }, [active]);
}
