'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { isAnyDirty, subscribeDirty, serverSnapshot } from '../dirty-store';
import { useRouter } from 'next/navigation';
import { slotLabel } from '@/domain/slot-label';
import type { PostPanelData } from '@/domain/board';
import type { Gate } from '@/domain/gates';
import type { ReviewCard } from '@/domain/views';
import { newOperationId, postJson } from '@/lib/client/api';
import { buttonClass } from '../button-styles';
import { EditorWorkspace, type WorkspaceControl } from '../editor/editor-workspace';
import { ReviewActions } from '../review/review-actions';
import { GuardedLink } from '../guarded-link';
import { InlineResult } from '../inline-result';
import { ScheduledDone } from '../schedule/promote-confirm';
import { TYPEFULLY_STATUSES, type TypefullyStatus } from '@/domain/enums';
import type { SlotPanelData } from '@/domain/board';
import { OpenPanelLink } from './open-panel-link';
import { StepLine } from './step-line';
import { FreeSlots, ScheduleBar, WhatHappensNext } from './after-approve';
import { useScheduleFlow } from './schedule-flow';
import { StateView } from '../state-view';
import { GateChip } from '../status';
import { ImageSection } from './image-section';
import { PostThumb } from './post-thumb';

/**
 * Post side panel (UX redesign). Everything for one post in place: how it will
 * read on the platform, the single next step with its action, inline editing
 * (with English QA and hooks), the image, scheduling into a slot, and details.
 * Every write uses the same guarded APIs as the full pages.
 */
type Tab = 'edit' | 'details';
type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ok'; data: PostPanelData };
type Transition = 'approve' | 'approve_and_queue' | 'queue' | 'unqueue' | 'skip' | 'request_changes' | 'reopen';
type TransitionOutcome = { ok: true; card: ReviewCard } | { ok: false; code: string; message?: string; blockers?: Gate[] };
type Preview = { ok: true; contentId: string; libraryRevision: string; scheduleRevision: string; preview: { field: string; header: string; before: string; after: string }[] } | { ok: false; problems?: string[]; message?: string };

const DONE: Record<Transition, string> = {
  approve: 'Approved.',
  approve_and_queue: 'Approved and queued for scheduling.',
  queue: 'Queued for scheduling.',
  unqueue: 'Removed from the queue.',
  skip: 'Skipped.',
  request_changes: 'Changes requested.',
  reopen: 'Reopened for review.',
};

const WIDE = '(min-width: 1280px)';
const hasMedia = () => typeof window.matchMedia === 'function';
const subscribeWide = (notify: () => void) => { if (!hasMedia()) return () => {}; const query = window.matchMedia(WIDE); query.addEventListener('change', notify); return () => query.removeEventListener('change', notify); };
const isWide = () => hasMedia() && window.matchMedia(WIDE).matches;

export function PostPanel({ libraryId, headerHost = null, onSaved, onSaveFailed }: {
  /** Desktop: the host's header row, where the title, meta and tabs are shown (CS-100). */
  headerHost?: HTMLElement | null;
  libraryId: string;
  /** A draft was saved; the panel host uses it for Save & next. */
  onSaved?: () => void;
  onSaveFailed?: () => void;
}) {
  const dirty = useSyncExternalStore(subscribeDirty, isAnyDirty, serverSnapshot);
  const router = useRouter();
  const wide = useSyncExternalStore(subscribeWide, isWide, () => false);
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [tab, setTab] = useState<Tab>('edit');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewWarning, setPreviewWarning] = useState<string | null>(null);
  const previewRequest = useRef(0);
  const control = useRef<WorkspaceControl>(null);
  /** Bumped when a change made outside the editor needs the editor to reload; a plain save never remounts it. */
  const [editorEpoch, setEditorEpoch] = useState(0);
  const scheduledRef = useRef<HTMLDivElement>(null);
  /** The label of the slot the owner pressed the button for; the list changes under it once the slot is written. */
  const [pressedLabel, setPressedLabel] = useState('');
  const [writtenSlot, setWrittenSlot] = useState<string | null>(null);
  const slotOptionsRef = useRef<PostPanelData['slotOptions']>([]);
  useEffect(() => { slotOptionsRef.current = load.state === 'ok' ? load.data.slotOptions : []; }, [load]);
  const pickSlot = useCallback(async (contentId: string, fallback: string[] = []) => {
    const request = ++previewRequest.current;
    setPreview(null);
    setPreviewWarning(null);
    for (const id of [contentId, ...fallback]) {
      const res = await fetch(`/api/schedule/promote/preview?libraryId=${encodeURIComponent(libraryId)}&contentId=${encodeURIComponent(id)}`, { credentials: 'same-origin' }).catch(() => null);
      const body = await res?.json().catch(() => null);
      if (request !== previewRequest.current) return;
      if (res?.ok && body?.ok) { setPreview(body); return; }
      const failedSlot = slotOptionsRef.current?.find(option => option.contentId === id);
      const label = failedSlot ? slotLabel(failedSlot.isoDate, failedSlot.time) : id;
      setPreviewWarning(`${label}: ${body?.problems?.join(' ') || body?.message || 'This slot cannot be used.'}`);
      setPreview(body?.ok === false ? body : { ok: false });
    }
  }, [libraryId]);
  const firstSlot = load.state === 'ok' ? load.data.slotOptions[0]?.contentId : undefined;
  const initialPreview = load.state === 'ok' ? load.data.initialPreview : null;
  const slotOptions = load.state === 'ok' ? load.data.slotOptions : null;
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      if (initialPreview?.contentId === firstSlot) { setPreview(initialPreview ?? null); setPreviewWarning(null); }
      else if (firstSlot) void pickSlot(firstSlot, slotOptions?.slice(1).map((o) => o.contentId));
      else setPreview(null);
    });
    const requests = previewRequest;
    return () => { active = false; requests.current++; };
  }, [firstSlot, initialPreview, slotOptions, pickSlot]);

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/panel/post/${encodeURIComponent(libraryId)}`, { credentials: 'same-origin' }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { ok: boolean; data?: PostPanelData; message?: string } | null;
    if (!res?.ok || !body?.ok || !body.data) {
      setLoad({ state: 'error', message: body?.message ?? 'This post could not be loaded. Nothing was changed.' });
      return;
    }
    const next = body.data;
    setLoad(previous => ({ state: 'ok', data: previous.state === 'ok' && isAnyDirty() ? { ...next, model: previous.data.model } : next }));
  }, [libraryId]);

  useEffect(() => {
    queueMicrotask(() => void refresh());
  }, [refresh]);

  // The press that writes the slot and then creates the planned Typefully draft (CS-100). Both are existing guarded calls.
  const okData = load.state === 'ok' ? load.data : null;
  const selectedSlot = preview?.ok && okData ? okData.slotOptions.find((o) => o.contentId === preview.contentId) : undefined;
  const selectedLabel = selectedSlot ? slotLabel(selectedSlot.isoDate, selectedSlot.time) : '';
  const flow = useScheduleFlow({
    target: preview?.ok ? { libraryId, contentId: preview.contentId, expectedLibraryRevision: preview.libraryRevision, expectedScheduleRevision: preview.scheduleRevision } : null,
    slotLabel: selectedLabel,
    onSlotWritten: useCallback((contentId: string) => { setWrittenSlot(contentId); router.refresh(); void refresh(); }, [router, refresh]),
  });
  const flowPhase = flow.state.phase;
  useEffect(() => { if (flowPhase === 'slot_failed') queueMicrotask(() => void refresh()); }, [flowPhase, refresh]);
  useEffect(() => { if (flowPhase === 'done' || flowPhase === 'draft_attention') scheduledRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [flowPhase]);

  // What Typefully says about the slot this post sits in, for the five-step line.
  const slotContentId = okData ? okData.summary.scheduledAs[0] ?? writtenSlot : null;
  const scheduledKey = okData?.summary.scheduledAs.join('|') ?? '';
  const cardRevision = okData?.card.revision ?? '';
  const [slotInfo, setSlotInfo] = useState<{ contentId: string; status: TypefullyStatus | null; chineseNeeded: boolean } | null>(null);
  useEffect(() => {
    if (!slotContentId) return;
    let live = true;
    void (async () => {
      const res = await fetch(`/api/panel/slot/${encodeURIComponent(slotContentId)}`, { credentials: 'same-origin' }).catch(() => null);
      const body = await res?.json().catch(() => null) as { ok: boolean; data?: SlotPanelData } | null;
      if (!live) return;
      if (!res?.ok || !body?.ok || !body.data) { setSlotInfo({ contentId: slotContentId, status: null, chineseNeeded: false }); return; }
      const raw = body.data.typefully?.row.typefullyStatus ?? '';
      const status = (TYPEFULLY_STATUSES as readonly string[]).includes(raw) ? raw as TypefullyStatus : null;
      setSlotInfo({ contentId: slotContentId, status, chineseNeeded: ['translate', 'update_chinese', 'review_chinese'].includes(body.data.slot?.step.kind ?? '') });
    })();
    return () => { live = false; };
  }, [slotContentId, flowPhase, scheduledKey, cardRevision]);

  if (load.state === 'loading') return <StateView kind="loading" title="Loading the post" />;
  if (load.state === 'error') return <StateView kind="provider_error" title="Could not open this post" detail={load.message} />;
  const { data } = load;
  const { summary, card, model, canEdit } = data;
  const step = summary.step;
  const slotted = Boolean(slotContentId);
  const stepInfo = slotInfo && slotInfo.contentId === slotContentId ? slotInfo : null;
  const approved = card.reviewStatus === 'Approved' || slotted;
  const scheduling = step.kind === 'schedule' && canEdit && !slotted;
  const flowActive = flowPhase !== 'idle';
  const reopenable = card.reviewStatus === 'Skipped' || card.reviewStatus === 'Changes Requested';
  const showScheduleBar = (scheduling || flowActive) && flowPhase !== 'done' && flowPhase !== 'draft_attention';

  async function transition(action: Transition) {
    if (dirty) { setResult({ tone: 'warning', text: 'Save or undo the draft before changing its review status.' }); return; }
    setBusy(true);
    setResult(null);
    const res = await postJson<TransitionOutcome>('/api/review/transition', { operationId: newOperationId('review'), libraryId, expectedRevision: card.revision, action });
    setBusy(false);
    const body = res.body as TransitionOutcome;
    if (body.ok) {
      setResult({ tone: 'success', text: DONE[action] });
      router.refresh();
      await refresh();
      setEditorEpoch((n) => n + 1);
      return;
    }
    const why = body.blockers?.map((b) => b.message).join(' ');
    setResult({ tone: body.code === 'STALE_READ' ? 'warning' : 'error', text: body.code === 'STALE_READ' ? 'This post changed. The latest version is loaded; check it and try again.' : why || body.message || 'Not done. Nothing was written.' });
    await refresh();
  }

  const draft = model.markdown.state === 'ok' ? model.markdown.body : model.sheet.draft;
  const firstLine = draft.split('\n').find((line) => line.trim())?.trim() ?? '';
  const meta = [summary.platform, data.theme || 'No theme', `${summary.reviewStatus}${summary.scheduledAs.length ? ' · scheduled' : ''}`].join(' · ');
  const draftOpen = slotted && stepInfo && (stepInfo.status === 'Not Sent' || stepInfo.status === 'Error');
  const stepNotes = slotContentId && stepInfo?.chineseNeeded
    ? { draft: <>Needs the Chinese Threads version first. <OpenPanelLink target={{ slot: slotContentId }} className="underline">Open it</OpenPanelLink></> }
    : slotContentId && draftOpen
      ? { draft: <>Not in Typefully yet. <OpenPanelLink target={{ slot: slotContentId }} className="underline">Open the slot to create the draft</OpenPanelLink></> }
      : slotted && !stepInfo?.status ? { draft: 'Typefully has not been read yet.' } : {};

  const header = (
    <header className="flex items-start gap-3 min-[1280px]:items-center">
        <PostThumb thumb={summary.thumb} size="sm" showLabel={false} />
        <div className="min-w-0 flex-1">
          <h2 id="panel-title" className="text-lg font-semibold first-letter:uppercase">
            {summary.title || summary.libraryId}
          </h2>
          <p className="text-sm text-ink-soft" data-testid="panel-meta">{meta}</p>
        </div>
      <div role="tablist" aria-label="Post views" className="flex shrink-0 gap-1 self-end">
        {(['edit', 'details'] as const).map((t) => (
          <button
            key={t}
            role="tab"
            type="button"
            aria-selected={tab === t}
            onClick={() => { if (dirty && tab === 'edit' && t !== 'edit') setResult({ tone: 'warning', text: 'Save or undo the draft before changing views.' }); else setTab(t); }}
            className={`min-h-11 px-3 text-sm ${tab === t ? 'border-b-2 border-ink font-semibold' : 'text-ink-soft hover:text-ink'}`}
          >
            {t === 'edit' ? 'Edit' : 'Details'}
          </button>
        ))}
      </div>
    </header>
  );

  return (
    <div className="flex flex-col gap-3">
      {wide && headerHost ? createPortal(header, headerHost) : wide ? null : header}

      <section aria-label="Next step" className={`rounded-lg border p-3 min-[1280px]:flex min-[1280px]:flex-wrap min-[1280px]:items-center min-[1280px]:gap-x-4 min-[1280px]:py-2 ${step.urgency === 'now' ? 'border-block bg-block-soft' : 'border-line bg-card'}`}>
        {showScheduleBar ? null : <p className="text-sm">
          <span className="rounded bg-primary-soft px-1.5 py-0.5 text-xs font-semibold text-primary">Next</span>{' '}
          <strong>
            {step.action}
          </strong>
          <span className="text-ink-soft">: {step.why}</span>
        </p>}
        {showScheduleBar ? <p className="text-sm"><span className="rounded bg-primary-soft px-1.5 py-0.5 text-xs font-semibold text-primary">Next</span></p> : null}
        {showScheduleBar ? (
          <ScheduleBar
            platform={summary.platform}
            slotLabel={selectedLabel || null}
            hasSlots={data.slotOptions.length > 0}
            preview={Boolean(preview?.ok && selectedSlot)}
            previewProblem={preview && !preview.ok ? preview.problems?.join(' ') || preview.message || 'This slot cannot be used.' : null}
            dirty={dirty}
            flow={flow.state}
            onPress={() => { setPressedLabel(selectedLabel); void flow.press(); }}
            onRetry={() => void flow.press()}
          />
        ) : null}
        {canEdit && step.kind !== 'review' && (!showScheduleBar || reopenable) ? (
          <div className="mt-3 flex flex-wrap gap-2 min-[1280px]:mt-0">
            {step.kind === 'queue' ? <button type="button" className={buttonClass('primary')} disabled={busy || dirty} onClick={() => void transition('queue')}>Queue for scheduling</button> : null}
            {step.kind === 'fix_copy' || step.kind === 'decide_duplicate' ? (
              <button type="button" className={buttonClass('primary')} onClick={() => setTab('edit')}>
                Edit the post
              </button>
            ) : null}
            {['choose_image', 'finish_image', 'approve_image'].includes(step.kind) ? (
              <a href="#panel-image" className={buttonClass('primary')}>Edit image decision</a>
            ) : null}
            {card.reviewStatus === 'Skipped' || card.reviewStatus === 'Changes Requested' ? (
              <button type="button" className={buttonClass()} disabled={busy} onClick={() => void transition('reopen')}>
                Reopen for review
              </button>
            ) : null}
          </div>
        ) : null}
        {!canEdit ? <p className="mt-2 text-xs text-ink-soft">Read-only access.</p> : null}
        {canEdit ? (
          <ReviewActions
            key={`${card.reviewStatus}:${card.revision}`}
            variant="band"
            extra={step.kind === 'review' ? <button type="button" className={buttonClass()} disabled={busy || dirty} onClick={() => void transition('skip')}>Skip</button> : undefined}
            imageHref="#panel-image"
            onShowQa={() => { const more = document.querySelector<HTMLDetailsElement>('details[data-more-checks]'); if (more) { more.open = true; more.scrollIntoView({ block: 'nearest' }); } }}
            libraryId={libraryId}
            reviewStatus={card.reviewStatus}
            blockers={card.gates.blockers}
            sheetRevision={card.revision}
            dirty={dirty}
            getDirty={() => Boolean(control.current?.isDirty()) || isAnyDirty()}
            saveFirst={async () => {
              // Only the draft itself is saved here; anything else unsaved (an image reason) still has to be dealt with.
              if (!control.current?.isDirty()) return { ok: false, message: 'Save or undo your other changes first, then approve.' };
              return control.current.save();
            }}
            onDone={(doneCard, message) => {
              if (control.current) control.current.reviewed(doneCard, message);
              else { router.refresh(); void refresh().then(() => setResult({ tone: 'success', text: message })); }
            }}
          />
        ) : null}
        {result ? (
          <div className="mt-3 min-[1280px]:mt-0 min-[1280px]:basis-full">
            <InlineResult tone={result.tone}>{result.text}</InlineResult>
          </div>
        ) : null}
      </section>

      {approved ? (
        <section aria-label="After approval" className="rounded-lg border border-line bg-card p-3">
          <StepLine input={{ approved: card.reviewStatus === 'Approved' || slotted, slotted, typefully: stepInfo?.status ?? null, typefullyKnown: !slotted || Boolean(stepInfo && stepInfo.status) }} notes={stepNotes} />
        </section>
      ) : null}

      {flow.state.phase === 'done' || flow.state.phase === 'draft_attention' ? (
        <section aria-label="Scheduled" ref={scheduledRef} className="rounded-lg border border-line bg-card p-3">
          {flow.state.phase === 'draft_attention' ? <div className="mb-3"><InlineResult tone="warning">The slot is saved. The Typefully draft needs a decision first: {flow.state.reason}</InlineResult></div> : null}
          <ScheduledDone info={{ contentId: flow.state.contentId, slotLabel: pressedLabel || selectedLabel, platform: summary.platform, replayed: flow.state.phase === 'done' && flow.state.draft !== 'created' }} />
        </section>
      ) : null}

      {scheduling || (flowActive && flowPhase !== 'done' && flowPhase !== 'draft_attention' && flowPhase !== 'draft_failed') ? (
        <div className="grid gap-3 min-[1280px]:grid-cols-2">
          <div className="flex flex-col gap-3">
            <FreeSlots platform={summary.platform} slots={data.slotOptions} selected={preview?.ok ? preview.contentId : null} disabled={flowPhase === 'working'} onPick={(id) => void pickSlot(id)} />
            {preview?.ok && previewWarning ? <InlineResult tone="warning">{previewWarning}</InlineResult> : null}
            {previewSlot(preview, data) ? <p className="copy line-clamp-2 text-sm text-ink-soft" data-schedule-summary>{slotLabel(previewSlot(preview, data)!.isoDate, previewSlot(preview, data)!.time)} · {summary.platform} · {firstLine || '(no text yet)'}</p> : null}
          </div>
          <WhatHappensNext />
        </div>
      ) : null}

      {tab === 'edit' ? (
        <div role="tabpanel" aria-label="Edit">
          <EditorWorkspace key={`${libraryId}-${editorEpoch}`} controlRef={control} model={model} canEdit={canEdit} ns={data.ns} autoFocus={editorEpoch === 0} inlineImage workspace
            imageSection={({ checkHost, decisionShown }) => <ImageSection bare collapsible libraryId={libraryId} canEdit={canEdit} dirty={dirty} checkHost={checkHost} decisionShown={decisionShown} />}
            onSaved={() => { void refresh().then(() => { setResult({ tone: 'success', text: model.contentProvider === 'db' ? 'Saved in the database. Drive export is queued.' : 'Saved.' }); onSaved?.(); }); }}
            onSaveFailed={onSaveFailed}
            onChanged={() => void refresh()}
            onReviewed={(text) => { void refresh().then(() => setResult({ tone: 'success', text })); }} />
        </div>
      ) : null}

      {tab === 'details' ? (
        <div role="tabpanel" aria-label="Details" className="flex flex-col gap-3 text-sm">
          <ul className="flex flex-col gap-1.5">
            {[...card.gates.blockers, ...card.gates.warnings].map((g, i) => (
              <li key={`${g.code}-${i}`}>
                <GateChip gate={g} />
              </li>
            ))}
            {card.gates.blockers.length === 0 && card.gates.warnings.length === 0 ? <li>Every check passes.</li> : null}
          </ul>
          <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-1">
            <dt className="text-ink-soft">Library ID</dt>
            <dd className="font-mono">{summary.libraryId}</dd>
            <dt className="text-ink-soft">Source</dt>
            <dd>{summary.source}</dd>
            <dt className="text-ink-soft">Scheduled as</dt>
            <dd className="font-mono">{summary.scheduledAs.join(', ') || 'Not yet'}</dd>
            <dt className="text-ink-soft">Content revision</dt>
            <dd className="font-mono text-xs">{model.sheet.revision}</dd>
            <dt className="text-ink-soft">{model.contentProvider === 'db' ? 'Draft source' : 'Markdown'}</dt>
            <dd className="text-xs">{model.contentProvider === 'db' ? 'Database; Drive is an export' : model.markdown.state === 'ok' ? `rev ${model.markdown.fileRevision}` : `Unavailable (${model.markdown.reason.replace(/_/g, ' ')})`}</dd>
          </dl>
          <GuardedLink href={`/review/${encodeURIComponent(libraryId)}`} className="underline">
            Open the full editor page
          </GuardedLink>
        </div>
      ) : null}
    </div>
  );
}

function previewSlot(preview: Preview | null, data: PostPanelData) {
  return preview?.ok ? data.slotOptions.find((o) => o.contentId === preview.contentId) : undefined;
}
