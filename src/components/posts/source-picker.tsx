'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { parsePostsUrl, serializePostsUrl } from '@/domain/posts-library';
import { useLeaveConfirmation } from '../leave-confirm';

/** Phone version of the sources column: one picker above the list. The choice is in the URL (`source`). */
export function SourcePicker({ options }: { options: { value: string; label: string }[] }) {
  const router = useRouter();
  const pathname = usePathname() ?? '/review';
  const params = useSearchParams();
  const { guard, dialog } = useLeaveConfirmation();
  const state = parsePostsUrl(params);
  return (
    <div className="md:hidden">
      <label htmlFor="source-picker" className="text-xs font-medium text-ink-soft">Source</label>
      <select id="source-picker" className="mt-1 block min-h-11 w-full rounded-md border border-line bg-card px-2 text-sm" value={state.source ?? ''}
        onChange={(e) => {
          const q = serializePostsUrl({ ...state, source: e.target.value || undefined, theme: undefined, page: 1 }, new URLSearchParams(params.toString()));
          q.delete('post');
          guard(() => router.push(q.size ? `${pathname}?${q}` : pathname, { scroll: false }));
        }}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {dialog}
    </div>
  );
}
