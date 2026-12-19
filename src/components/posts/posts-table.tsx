'use client';

import { useState } from 'react';
import { parseHookAlternatives } from '@/domain/hook-alternatives';
import { POSTS_LANE_LABEL, POSTS_LANE_WORD, type PostsLane, type PostsRowView } from '@/domain/posts-library';
import { useImageBatch } from '../backlog/image-backlog';
import { ImageSelectionBar } from '../backlog/image-selection-bar';
import { PostThumb } from '../panel/post-thumb';
import { OpenPanelLink } from '../panel/open-panel-link';
import { buttonClass } from '../button-styles';

/**
 * The Posts table (CS-099): grouped, one row per idea. The columns are Post,
 * Platforms, Hook, Image, Status and Open. Hook columns (template and
 * alternatives) and bulk image actions are behind "More", off by default, so the
 * default view stays calm and nothing the old Backlog did is lost.
 */
const IMAGE_TONE: Record<PostsRowView['image']['tone'], string> = {
  done: 'text-ink-soft', todo: 'text-ink-soft', problem: 'text-block font-medium', none: 'text-ink-soft',
};

function PlatformChip({ platform, lane, showLane }: { platform: string | null; lane: PostsLane; showLane: boolean }) {
  return <span className="inline-flex items-center rounded-full border border-line bg-card px-2 py-0.5 text-xs" data-testid="platform-chip">
    {platform ?? 'No platform'}{showLane ? <span className="ml-1 text-ink-soft">· {POSTS_LANE_LABEL[lane]}</span> : null}
  </span>;
}

function ScoreCell({ row }: { row: PostsRowView }) {
  if (!row.hook) return <span className="text-ink-soft">No hook yet</span>;
  return row.hookScore === null ? <span className="text-ink-soft">Not scored</span> : <span className="tabular-nums">{row.hookScore}</span>;
}

function Alternatives({ raw }: { raw: string }) {
  const items = parseHookAlternatives(raw);
  if (!items.length) return <span className="text-ink-soft">—</span>;
  return <span className="line-clamp-3 break-words text-xs">{items.length} {items.length === 1 ? 'alternative' : 'alternatives'}: {items.slice(0, 2).map((i) => i.hook).join(' · ')}</span>;
}

type Group = { label: string; rows: PostsRowView[] };
function groupRows(rows: PostsRowView[], grouped: boolean): Group[] {
  if (!grouped) return [{ label: '', rows }];
  const out: Group[] = [];
  for (const row of rows) {
    const last = out.at(-1);
    if (last && last.label === row.group) last.rows.push(row); else out.push({ label: row.group, rows: [row] });
  }
  return out;
}

export function PostsTable({ rows, lane, grouped, groupTotals, canEdit, pageOffset }: {
  rows: PostsRowView[];
  lane: PostsLane;
  grouped: boolean;
  groupTotals: Record<string, number>;
  canEdit: boolean;
  /** Position of the first row in the whole selection, for the "continued" marker. */
  pageOffset: number;
}) {
  const [showHooks, setShowHooks] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const batch = useImageBatch(rows.map((r) => ({ libraryId: r.openId, revision: r.revision })));
  const selecting = bulk && canEdit;
  const groups = groupRows(rows, grouped);
  const columns = 6 + (showHooks ? 2 : 0) + (selecting ? 1 : 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div className="relative">
          <button type="button" aria-haspopup="true" aria-expanded={moreOpen} onClick={() => setMoreOpen((v) => !v)} className={buttonClass('secondary')}>More</button>
          {moreOpen ? (
            <div role="group" aria-label="More table options" className="absolute right-0 z-20 mt-1 w-64 space-y-1 rounded-lg border border-line bg-card p-3 text-sm shadow-lg">
              <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={showHooks} onChange={(e) => setShowHooks(e.target.checked)} /> Show hook columns</label>
              {canEdit ? <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={bulk} onChange={(e) => setBulk(e.target.checked)} /> Bulk image actions</label> : null}
            </div>
          ) : null}
        </div>
      </div>
      {selecting ? (
        <>
          <ImageSelectionBar count={batch.active.length} all={batch.ids.length > 0 && batch.active.length === batch.ids.length} busy={batch.busy}
            onAll={(checked) => batch.setSelected(new Set(checked ? batch.ids : []))} onCheck={() => void batch.run('check')} onCreate={() => void batch.run('create')} />
          <p role="status" className="text-sm">{batch.summary || (batch.busy ? 'Working on selected posts...' : '')}</p>
        </>
      ) : null}

      <div role="region" aria-label="Posts table" tabIndex={0} className="relative overflow-x-auto rounded-lg border border-line bg-card max-md:hidden">
        <table className={`w-full border-collapse text-left text-sm ${showHooks ? 'min-w-[72rem]' : 'min-w-[52rem]'}`}>
          <thead>
            <tr className="border-b border-line text-xs text-ink-soft">
              {selecting ? <th scope="col" className="w-10 px-3 py-2"><span className="sr-only">Select</span></th> : null}
              <th scope="col" className="px-3 py-2 font-medium">Post</th>
              <th scope="col" className="px-3 py-2 font-medium">Platforms</th>
              <th scope="col" className="px-3 py-2 font-medium">Hook</th>
              {showHooks ? <><th scope="col" className="px-3 py-2 font-medium">Hook template</th><th scope="col" className="px-3 py-2 font-medium">Hook alternatives</th></> : null}
              <th scope="col" className="px-3 py-2 font-medium">Image</th>
              <th scope="col" className="px-3 py-2 font-medium">Status</th>
              <th scope="col" className="px-3 py-2 font-medium"><span className="sr-only">Open</span></th>
            </tr>
          </thead>
          {groups.map((group, gi) => (
            <tbody key={`${group.label}-${gi}`}>
              {grouped ? (
                <tr className="bg-paper-alt" data-testid="group-header">
                  <th scope="rowgroup" colSpan={columns} className="px-3 py-2 text-left text-xs font-semibold">
                    {group.label} <span className="font-normal text-ink-soft">· {groupTotals[group.label] ?? group.rows.length} {POSTS_LANE_WORD[lane]}{gi === 0 && pageOffset > 0 ? ' (continued)' : ''}</span>
                  </th>
                </tr>
              ) : null}
              {group.rows.map((row) => (
                <tr key={row.key} data-post-id={row.openId} className="border-b border-line align-top last:border-b-0">
                  {selecting ? <td className="px-3 py-3"><input type="checkbox" aria-label={`Select ${row.hook || row.openId}`} checked={batch.selected.has(row.openId)} disabled={batch.busy} onChange={() => batch.toggle(row.openId)} /></td> : null}
                  <td className="max-w-[28rem] px-3 py-3">
                    <OpenPanelLink target={{ post: row.openId }} className="flex min-h-11 items-center font-medium hover:underline">{row.hook || row.firstLine || 'Untitled post'}</OpenPanelLink>
                    {row.hook && row.firstLine ? <p className="mt-0.5 line-clamp-2 text-xs text-ink-soft">{row.firstLine}</p> : null}
                    {batch.progress[row.openId] ? <p role="status" className="mt-1 text-xs text-ink-soft">{batch.progress[row.openId]}</p> : null}
                  </td>
                  <td className="px-3 py-3"><div className="flex flex-wrap gap-1">{row.versions.map((v) => <PlatformChip key={v.id} platform={v.platform} lane={v.lane} showLane={v.lane !== lane} />)}</div></td>
                  <td className="px-3 py-3"><ScoreCell row={row} /></td>
                  {showHooks ? <><td className="px-3 py-3"><span className="line-clamp-3 break-words text-xs">{row.template || '—'}</span></td><td className="px-3 py-3"><Alternatives raw={row.alternatives} /></td></> : null}
                  <td className={`px-3 py-3 text-xs ${IMAGE_TONE[row.image.tone]}`}><div className="flex items-center gap-2"><PostThumb thumb={row.image} size="sm" showLabel={false} imageOnly />{row.image.label}</div></td>
                  <td className="px-3 py-3"><span className="inline-flex rounded-full bg-primary-soft px-2 py-0.5 text-xs font-medium">{POSTS_LANE_LABEL[row.lane]}</span></td>
                  <td className="px-3 py-3 text-right"><OpenPanelLink target={{ post: row.openId }} label={`Open ${row.hook || row.firstLine || row.openId}`} className="inline-flex min-h-11 items-center font-semibold underline">Open</OpenPanelLink></td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>

      {/* Phone: stacked rows, same data. */}
      <div className="md:hidden">
        {groups.map((group, gi) => (
          <section key={`${group.label}-${gi}`} aria-label={group.label || 'Posts'} className="mb-3">
            {grouped ? <h3 className="px-1 py-2 text-xs font-semibold">{group.label} <span className="font-normal text-ink-soft">· {groupTotals[group.label] ?? group.rows.length} {POSTS_LANE_WORD[lane]}</span></h3> : null}
            <ul className="divide-y divide-line rounded-lg border border-line bg-card">
              {group.rows.map((row) => (
                <li key={row.key} data-post-id={row.openId} className="flex gap-3 px-3 py-3">
                  {selecting ? <input type="checkbox" className="mt-1" aria-label={`Select ${row.hook || row.openId}`} checked={batch.selected.has(row.openId)} disabled={batch.busy} onChange={() => batch.toggle(row.openId)} /> : null}
                  <PostThumb thumb={row.image} size="sm" showLabel={false} imageOnly />
                  <div className="min-w-0 flex-1">
                    <OpenPanelLink target={{ post: row.openId }} className="block min-h-11 font-medium">{row.hook || row.firstLine || 'Untitled post'}</OpenPanelLink>
                    {row.hook && row.firstLine ? <p className="line-clamp-2 text-xs text-ink-soft">{row.firstLine}</p> : null}
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                      {row.versions.map((v) => <PlatformChip key={v.id} platform={v.platform} lane={v.lane} showLane={v.lane !== lane} />)}
                      <ScoreCell row={row} />
                      <span className={IMAGE_TONE[row.image.tone]}>{row.image.label}</span>
                      <span className="rounded-full bg-primary-soft px-2 py-0.5 font-medium">{POSTS_LANE_LABEL[row.lane]}</span>
                    </div>
                    {showHooks && row.template ? <p className="mt-1 text-xs text-ink-soft">Hook template: {row.template}</p> : null}
                    {batch.progress[row.openId] ? <p role="status" className="mt-1 text-xs text-ink-soft">{batch.progress[row.openId]}</p> : null}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
