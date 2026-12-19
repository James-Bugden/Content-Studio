'use client';

import { useEffect, useState } from 'react';
import { InlineResult } from '../inline-result';

/** "N posts added" after Add posts, shown once: the `added` parameter is dropped from the address so filters and reloads stay clean. */
export function AddedNotice({ count, held = 0 }: { count: number; held?: number }) {
  const [shown] = useState(count);
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('added')) { url.searchParams.delete('added'); url.searchParams.delete('held'); window.history.replaceState(window.history.state, '', url); }
    } catch { /* The notice still shows. */ }
  }, []);
  return <InlineResult tone="success">{shown} {shown === 1 ? 'post' : 'posts'} added. {held > 0 ? `${shown - held} ${shown - held === 1 ? 'is' : 'are'} in the To review lane; ${held} looked like an existing post and ${held === 1 ? 'is' : 'are'} in Blocked until you decide.` : 'They are in the To review lane.'}</InlineResult>;
}
