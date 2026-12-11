// The phone's back button (and the browser's back) closes the sheet on top, then goes from
// another tab to the Diary, and only then leaves the app.
//
// Anything back can close registers here; the most recent one closes first. While anything
// is registered, one extra history entry (the "trap") sits on top of the page's own, so back
// lands on the page instead of leaving it. When the last thing closes some other way (Save,
// swipe, Escape), the trap is taken off again so the next back isn't spent on nothing.

import { useEffect, useRef } from 'react';

const closers: { close: () => void }[] = [];
let pendingBack = false;
let queued = false;

const onTrap = () => (history.state as { macrosTrap?: boolean } | null)?.macrosTrap === true;

function sync() {
  queued = false;
  if (pendingBack) return; // settle once our own history.back() has landed
  if (closers.length > 0 && !onTrap()) history.pushState({ macrosTrap: true }, '');
  else if (closers.length === 0 && onTrap()) {
    pendingBack = true;
    history.back();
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
  if (pendingBack) {
    pendingBack = false;
  } else {
    // The user went back off the trap: close the newest thing; if more remain, sync re-arms.
    closers[closers.length - 1]?.close();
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
