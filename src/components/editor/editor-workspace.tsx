'use client';

import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { EditorModel, ReviewCard } from '@/domain/views';
import { InlineResult } from '../inline-result';
import { HookPanel } from './hook-panel';
import { initialEditorText, PostEditor, type EditorSnapshot, type PostEditorHandle, type SaveOutcome } from './post-editor';
import { AiAssist } from './ai-assist';
import { QaPanel, type QaSeed } from './qa-panel';
import { ReviewActions } from '../review/review-actions';
import { LibraryPestoField } from '../backlog/library-pesto-field';
import { HookChoice } from './hook-choice';
import { MismatchNotice } from './mismatch-notice';
import { SAVE_PLATFORMS, savedSelection, type SavePlatform, type SaveSelection } from '@/domain/post-versions';
import { PlatformPreview } from '../panel/platform-preview';
import { PlatformLogo } from '../panel/platform-logo';
import { SaveAs } from './save-as';
import { DeletePost } from './delete-post';
import { GuardedLink } from '../guarded-link';
import { ReviewChecks } from './review-checks';
import { PanelImage } from '../visuals/panel-image';
import { isAnyDirty } from '../dirty-store';

/** What a control outside the editor (the Approve buttons in the Next band) may ask of it. */
export type WorkspaceControl = {
  /** The editor's own guarded save. */
  save: () => Promise<SaveOutcome>;
  /** Unsaved edits to the draft itself (not other panel fields). */
  isDirty: () => boolean;
  revision: () => string;
  /** A review change was made elsewhere; carry on from it exactly as the Review section would. */
  reviewed: (card: ReviewCard, message: string) => void;
};

/**
 * Owns the editor's current text so the AI panels always bind to exactly what is
 * in the textarea (CS-009/CS-010). The Post Editor keeps its own save, recovery and
 * conflict behaviour; after a hook choice the whole editor reloads from the
 * authoritative model so the hook and the draft stay in step.
 */
export function EditorWorkspace({ model: initialModel, canEdit, ns, focusMode = false, autoFocus = false, reviewActions = false, inlineImage = false, workspace = false, onSaved, onSaveFailed, onReviewed, onChanged, controlRef, imageSection }: {
  /** The hook, PESTO or another field changed the row, so the panel's own copy of its review state is stale. */
  onChanged?: () => void;
  inlineImage?: boolean;
  /** The post panel's desktop workspace (CS-100): 1 Hook, 2 Post copy and the AI line on the left; preview, 3 Image and 4 Checks on the right. */
  workspace?: boolean;
  controlRef?: React.Ref<WorkspaceControl>;
  /** The image check and sketch options; its check button is placed under More checks. */
  imageSection?: (slot: { checkHost: HTMLElement | null; decisionShown: boolean }) => React.ReactNode;
  model: EditorModel; canEdit: boolean; ns: string; focusMode?: boolean;
  /** Start with the cursor in the post copy (the Backlog does this through focusMode). */
  autoFocus?: boolean;
  /** Show Approve / Request changes under the editor (CS-049). Owners only. */
  reviewActions?: boolean;
  /** After a successful review transition; the editor itself reloads its model. */
  onReviewed?: (message: string) => void;
  /** Focus mode only: replaces the default page refresh after a save (the Backlog defers it to close, CS-047). */
  onSaved?: () => void;
  onSaveFailed?: () => void;
}) {
  const router = useRouter();
  const contentStore = initialModel.contentProvider === 'db' ? 'database' as const : 'Content Studio' as const;
  const [model, setModel] = useState(initialModel);
  const [text, setText] = useState(() => initialEditorText(initialModel));
  const [reviewRevision, setReviewRevision] = useState<string>();
  const [editorKey, setEditorKey] = useState(0);
  const [selection, setSelection] = useState<SaveSelection>(() => savedSelection(initialModel.versions, initialModel.targetPlatform, initialEditorText(initialModel)));
  const [previewPlatform, setPreviewPlatform] = useState<SavePlatform>(SAVE_PLATFORMS.includes(initialModel.targetPlatform as SavePlatform) ? initialModel.targetPlatform as SavePlatform : 'LinkedIn');
  const [previewChinese, setPreviewChinese] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [checkHost, setCheckHost] = useState<HTMLElement | null>(null);
  const [toolbarHost, setToolbarHost] = useState<HTMLElement | null>(null);
  const [hookHost, setHookHost] = useState<HTMLElement | null>(null);
  const editorHandle = useRef<PostEditorHandle>(null);
  const [pendingHook, setPendingHook] = useState<string | null>(null);
  const [qaSeed, setQaSeed] = useState<QaSeed | null>(null);
  const aiRef = useRef<HTMLDivElement>(null);
  const [snapshot, setSnapshot] = useState<EditorSnapshot>({
    dirty: false,
    sheetRevision: initialModel.sheet.revision,
    sectionHash: initialModel.markdown.state === 'ok' ? initialModel.markdown.sectionHash : '',
    markdownOk: initialModel.markdown.state === 'ok',
    mismatch: initialModel.mismatch,
  });
  const [reloadFailed, setReloadFailed] = useState(false);
  const snapshotRef = useRef(snapshot);
  const onSnapshot = useCallback((s: EditorSnapshot) => { snapshotRef.current = s; setSnapshot(s); }, []);

  const reload = useCallback(async (refreshPage = true) => {
    try {
      const res = await fetch(`/api/library/${encodeURIComponent(model.libraryId)}/editor`, { credentials: 'same-origin', cache: 'no-store' });
      const body = (await res.json()) as { ok: boolean; model?: EditorModel };
      if (!res.ok || !body.ok || !body.model) throw new Error('reload');
      setModel(body.model);
      if (!snapshotRef.current.dirty) {
        setText(initialEditorText(body.model));
        setPendingHook(null);
        setSelection(savedSelection(body.model.versions, body.model.targetPlatform, initialEditorText(body.model)));
        setEditorKey((k) => k + 1);
      }
      setReloadFailed(false);
      if (refreshPage) router.refresh();
    } catch {
      setReloadFailed(true);
    }
  }, [model.libraryId, router]);

  useEffect(() => {
    const imageChanged = (event: Event) => {
      if ((event as CustomEvent<{ libraryId: string }>).detail?.libraryId === model.libraryId) { onChanged?.(); if (!snapshot.dirty) void reload(false); }
    };
    window.addEventListener('cs:post-image-changed', imageChanged);
    return () => window.removeEventListener('cs:post-image-changed', imageChanged);
  }, [model.libraryId, snapshot.dirty, reload, onChanged]);

  function reviewDone(card: ReviewCard, message: string) {
    if (snapshotRef.current.dirty || isAnyDirty()) {
      // Request changes changes review metadata only. Retain the local copy and
      // advance the save precondition to the revision returned by the mutation.
      setReviewRevision(card.revision);
      setModel(m => ({ ...m, reviewStatus: card.reviewStatus, gates: card.gates }));
    } else {
      void reload(!onReviewed);
      onReviewed?.(message);
    }
  }
  const reviewDoneRef = useRef(reviewDone);
  useEffect(() => { reviewDoneRef.current = reviewDone; });
  useImperativeHandle(controlRef, () => ({
    save: () => editorHandle.current?.save() ?? Promise.resolve({ ok: false, message: 'The editor is not ready yet.' } as SaveOutcome),
    isDirty: () => snapshotRef.current.dirty,
    revision: () => editorHandle.current?.currentRevision() ?? snapshotRef.current.sheetRevision,
    reviewed: (card, message) => reviewDoneRef.current(card, message),
  }));

  function showMoreChecks() {
    setMoreOpen(true);
    requestAnimationFrame(() => aiRef.current?.scrollIntoView({ block: 'start' }));
  }

  /** Gates come from the server; take them whatever the revision, since the caller just changed the row. */
  async function refreshGates() {
    const res = await fetch(`/api/library/${encodeURIComponent(model.libraryId)}/editor`, { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
    const body = await res?.json().catch(() => null) as { ok: boolean; model?: EditorModel } | null;
    if (res?.ok && body?.ok && body.model) { const fresh = body.model; setModel((m) => ({ ...m, gates: fresh.gates, reviewStatus: fresh.reviewStatus })); }
  }

  async function refreshSavedMetadata() {
    const res = await fetch(`/api/library/${encodeURIComponent(model.libraryId)}/editor`, { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
    const body = await res?.json().catch(() => null) as { ok: boolean; model?: EditorModel } | null;
    if (res?.ok && body?.ok && body.model && body.model.sheet.revision === snapshotRef.current.sheetRevision) {
      // Keep the mounted editor and any typing after Save; refresh gates only.
      const fresh = body.model;
      setModel(m => ({ ...m, gates: fresh.gates, reviewStatus: fresh.reviewStatus }));
    }
  }

  const aiAssist = <AiAssist libraryId={model.libraryId} text={text} canEdit={canEdit} decided={model.visual.trim() !== '' && model.visual !== 'Undecided'} dirty={snapshot.dirty} revision={snapshot.sheetRevision}
    compact={workspace} buttonHost={toolbarHost} onDetails={showMoreChecks}
    onUseHook={(hook) => editorHandle.current?.applyHook(hook)}
    onQaResult={(proposal) => { setQaSeed((s) => ({ proposal, nonce: (s?.nonce ?? 0) + 1 })); if (proposal.findings.length > 0) setMoreOpen(true); }}
    onDecided={(decision, revision) => {
      editorHandle.current?.setRevision(revision);
      // The decision clears the visual blocker at once; the server's gates then replace this guess.
      setModel((m) => { const blockers = m.gates.blockers.filter((g) => g.code !== 'VISUAL_UNDECIDED'); return { ...m, visual: decision, gates: { ...m.gates, blockers, status: blockers.length === 0 && m.gates.status === 'blocked' ? 'ready' : m.gates.status } }; });
      void refreshGates();
      onChanged?.();
    }}
    onRevision={(revision) => { editorHandle.current?.setRevision(revision); onChanged?.(); }} />;

  if (workspace) return workspaceLayout();

  return (
    <div className="flex flex-col gap-6">
      {reviewActions && canEdit ? (
        <ReviewActions
          imageHref={inlineImage ? '#panel-image' : `/visuals/${encodeURIComponent(model.libraryId)}`}
          onShowQa={showMoreChecks}
          libraryId={model.libraryId}
          reviewStatus={model.reviewStatus}
          blockers={model.gates.blockers}
          sheetRevision={snapshot.sheetRevision}
          dirty={snapshot.dirty}
          saveFirst={() => editorHandle.current?.save() ?? Promise.resolve({ ok: false, message: 'The editor is not ready yet.' })}
          onDone={reviewDone}
        />
      ) : null}
      {/* CS-054: PESTO beside the copy. It writes the Sheet row, so it waits for
          unsaved copy to be saved (the save is checked against the row revision),
          then reloads the editor onto the new revision. */}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-ink-soft">PESTO</span>
        <LibraryPestoField
          key={`${model.sheet.revision}:${model.pesto}`}
          libraryId={model.libraryId}
          value={model.pesto}
          revision={snapshot.sheetRevision}
          canEdit={canEdit && !snapshot.dirty}
          suggestions={model.pestoOptions}
          onSaved={() => {
            void reload(!focusMode);
            onChanged?.();
            if (focusMode) onSaved?.();
          }}
        />
        {canEdit && snapshot.dirty ? <span className="text-xs text-ink-soft">Save the draft first to change PESTO.</span> : null}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
        <span className="text-sm font-semibold">English master</span>
        <div className="flex items-center gap-3 text-sm">
          {inlineImage ? <a href="#panel-image" className="inline-flex min-h-11 items-center underline">Image</a> : <GuardedLink href={`/visuals/${encodeURIComponent(model.libraryId)}`} className="inline-flex min-h-11 items-center underline">Image</GuardedLink>}
        </div>
      </div>
      <div className="grid min-w-0 gap-5 min-[1100px]:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
        <div className="min-w-0">
          <PostEditor key={editorKey} externalRevision={reviewRevision} handleRef={editorHandle} onPendingHookChange={setPendingHook} onHookSaved={(hook) => setModel((m) => ({ ...m, sheet: { ...m.sheet, hook } }))}
            assist={aiAssist}
            model={model} canEdit={canEdit} ns={ns} value={text} onValueChange={setText} onSnapshot={onSnapshot} onSaved={() => { void refreshSavedMetadata(); if (onSaved) onSaved(); else if (focusMode) router.refresh(); }} onSaveFailed={onSaveFailed} autoFocus={focusMode || (autoFocus && editorKey === 0)}
            selection={model.contentProvider === 'db' ? selection : undefined}
            onSelectionChange={setSelection}
            saveAsControl={model.contentProvider === 'db' ? <SaveAs libraryId={model.libraryId} text={text} value={selection} onChange={setSelection} canEdit={canEdit} /> : undefined} />
        </div>
        <aside aria-label="Platform preview" className="min-w-0 min-[1100px]:sticky min-[1100px]:top-0 min-[1100px]:self-start">
          <div className="mb-3 flex flex-wrap items-center gap-1" role="group" aria-label="Preview platform">
            {SAVE_PLATFORMS.map(platform => <button key={platform} type="button" aria-label={`Preview ${platform}`} aria-pressed={previewPlatform === platform} onClick={() => setPreviewPlatform(platform)} className={`flex min-h-11 items-center gap-1.5 rounded-md px-2 text-xs ${previewPlatform === platform ? 'bg-primary-soft font-semibold' : 'text-ink-soft'}`}><PlatformLogo platform={platform} />{platform}</button>)}
          </div>
          {selection.chinese && selection.chinese.source === text ? <label className="mb-2 flex min-h-11 items-center gap-2 text-xs"><input type="checkbox" checked={previewChinese} onChange={e => setPreviewChinese(e.target.checked)} />Preview Chinese</label> : null}
          <PlatformPreview key={previewPlatform} platform={previewPlatform} text={previewChinese && selection.chinese?.source === text ? selection.chinese.content : text} thumb={model.thumb ?? null} language={previewChinese && selection.chinese?.source === text ? 'zh-Hant-TW' : 'en-GB'} />
        </aside>
      </div>
      {reloadFailed ? <InlineResult tone="warning">The change was saved, but the editor could not reload it. Reload the page to see the latest version.</InlineResult> : null}
      {inlineImage ? (
        <section id="panel-image" aria-labelledby="panel-image-heading" className="min-w-0 space-y-2 rounded-lg border border-line bg-card p-2.5">
          <h3 id="panel-image-heading" className="font-semibold">Image</h3>
          {model.visualItem ? <PanelImage key={model.visualItem.revision} bare initial={model.visualItem} imageBrief={model.imageBrief} canEdit={canEdit} copyDirty={snapshot.dirty} onChanged={() => { void reload(!onReviewed); onReviewed?.('Image saved.'); }} /> : null}
          {imageSection?.({ checkHost, decisionShown: Boolean(model.visualItem) })}
        </section>
      ) : imageSection?.({ checkHost, decisionShown: false })}
      <div id={`qa-${model.libraryId}`} ref={aiRef} className="space-y-4">
      {canEdit ? <ReviewChecks model={model} revision={snapshot.sheetRevision} disabled={snapshot.dirty} onSaved={() => { void reload(!onReviewed); onReviewed?.('QA decision saved.'); }} /> : null}
      <HookChoice
        key={`hook:${model.sheet.revision}:${model.sheet.hook}`}
        pendingHook={pendingHook}
        onUse={(hook) => editorHandle.current?.applyHook(hook)}
        libraryId={model.libraryId}
        contentStore={contentStore}
        alternatives={model.hookAlternatives}
        currentHook={model.sheet.hook}
        revision={snapshot.sheetRevision}
        canEdit={canEdit}
        blockedReason={snapshot.dirty ? `Save the draft first; the hook saves to the same post.` : undefined}
        onSaved={() => {
          void reload(!focusMode);
          onChanged?.();
          if (focusMode) onSaved?.();
        }}
      />
      </div>
      <details data-more-checks open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)} className="rounded-lg border border-line bg-card p-3">
        <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium">More checks</summary>
        <div className="mt-3 space-y-4">
          <QaPanel seed={qaSeed} libraryId={model.libraryId} text={text} canEdit={canEdit} onApply={(next) => editorHandle.current?.replaceText(next)} />
          {hookPanel()}
          <div ref={setCheckHost} className="flex flex-wrap gap-2" />
        </div>
      </details>
      {snapshot.mismatch ? <MismatchNotice contentStore={contentStore} sheetDraft={model.sheet.draft} canEdit={canEdit} onUseSheetVersion={() => editorHandle.current?.replaceText(model.sheet.draft)} /> : null}
      {model.contentProvider === 'db' && canEdit ? <DeletePost libraryId={model.libraryId} revision={snapshot.sheetRevision} disabled={snapshot.dirty} /> : null}
    </div>
  );

  function workspaceLayout() {
    const chinese = selection.chinese;
    const chineseState = !chinese ? 'Not made' : chinese.source === text ? 'Made from the current English' : 'Out of date: the English changed';
    const hasOptions = Boolean(model.visualItem);
    return (
      <div className="grid min-w-0 gap-4 min-[1280px]:grid-cols-[minmax(0,1fr)_21rem] min-[1280px]:items-start" data-workspace>
        <div className="flex min-w-0 flex-col gap-4">
          <section aria-labelledby={`hook-h-${model.libraryId}`} className="flex flex-col gap-3 rounded-lg border border-line bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <h2 id={`hook-h-${model.libraryId}`} className="text-base font-semibold"><span aria-hidden="true" className="mr-1.5 inline-flex size-6 items-center justify-center rounded-full bg-primary text-xs text-white">1</span>Hook</h2>
              <div ref={setHookHost} />
            </div>
            <HookChoice
              bare
              key={`hook:${model.sheet.revision}:${model.sheet.hook}`}
              template={model.hookTemplate ?? ''}
              score={model.hookScore ?? null}
              pendingHook={pendingHook}
              onUse={(hook) => editorHandle.current?.applyHook(hook)}
              libraryId={model.libraryId}
              contentStore={contentStore}
              alternatives={model.hookAlternatives}
              currentHook={model.sheet.hook}
              revision={snapshot.sheetRevision}
              canEdit={canEdit}
              blockedReason={snapshot.dirty ? `Save the draft first; the hook saves to the same post.` : undefined}
              onSaved={() => { void reload(!focusMode); onChanged?.(); if (focusMode) onSaved?.(); }}
            />
            {hookPanel(true, hookHost)}
          </section>
          <PostEditor key={editorKey} externalRevision={reviewRevision} handleRef={editorHandle} onPendingHookChange={setPendingHook} onHookSaved={(hook) => setModel((m) => ({ ...m, sheet: { ...m.sheet, hook } }))}
            workspace={{ toolbarRef: setToolbarHost, resultLine: aiAssist }}
            model={model} canEdit={canEdit} ns={ns} value={text} onValueChange={setText} onSnapshot={onSnapshot} onSaved={() => { void refreshSavedMetadata(); if (onSaved) onSaved(); else if (focusMode) router.refresh(); }} onSaveFailed={onSaveFailed} autoFocus={focusMode || (autoFocus && editorKey === 0)}
            selection={model.contentProvider === 'db' ? selection : undefined}
            onSelectionChange={setSelection} />
          {snapshot.mismatch ? <MismatchNotice contentStore={contentStore} sheetDraft={model.sheet.draft} canEdit={canEdit} onUseSheetVersion={() => editorHandle.current?.replaceText(model.sheet.draft)} /> : null}
          {reloadFailed ? <InlineResult tone="warning">The change was saved, but the editor could not reload it. Reload the page to see the latest version.</InlineResult> : null}
        </div>
        <aside aria-label="Preview, image and checks" className="flex min-w-0 flex-col gap-3">
          <section aria-label="Platform preview" className="min-w-0 rounded-lg border border-line bg-card p-2.5">
            <div className="mb-2 flex flex-wrap items-center gap-1" role="group" aria-label="Preview platform">
              {SAVE_PLATFORMS.map(platform => <button key={platform} type="button" aria-label={`Preview ${platform}`} aria-pressed={previewPlatform === platform} onClick={() => setPreviewPlatform(platform)} className={`flex min-h-11 items-center gap-1.5 rounded-md border px-2 text-xs ${previewPlatform === platform ? 'border-ink bg-primary-soft font-semibold' : 'border-transparent text-ink-soft hover:border-line'}`}><PlatformLogo platform={platform} />{platform}</button>)}
            </div>
            {selection.chinese && selection.chinese.source === text ? <label className="mb-2 flex min-h-11 items-center gap-2 text-xs"><input type="checkbox" checked={previewChinese} onChange={e => setPreviewChinese(e.target.checked)} />Preview Chinese</label> : null}
            <div className="max-h-28 overflow-y-auto" tabIndex={0} role="group" aria-label="Preview, scrolls">
              <PlatformPreview key={previewPlatform} platform={previewPlatform} text={previewChinese && selection.chinese?.source === text ? selection.chinese.content : text} thumb={model.thumb ?? null} language={previewChinese && selection.chinese?.source === text ? 'zh-Hant-TW' : 'en-GB'} />
            </div>
          </section>
          <section id="panel-image" aria-labelledby="panel-image-heading" className="min-w-0 space-y-2 rounded-lg border border-line bg-card p-2.5">
            <h3 id="panel-image-heading" className="text-base font-semibold"><span aria-hidden="true" className="mr-1.5 inline-flex size-6 items-center justify-center rounded-full bg-primary text-xs text-white">3</span>Image</h3>
            {model.visualItem ? <PanelImage key={model.visualItem.revision} bare workspace initial={model.visualItem} imageBrief={model.imageBrief} canEdit={canEdit} copyDirty={snapshot.dirty} onChanged={() => { void reload(!onReviewed); onReviewed?.('Image saved.'); }} /> : null}
            {imageSection?.({ checkHost, decisionShown: hasOptions })}
          </section>
          <section aria-labelledby={`checks-h-${model.libraryId}`} className="min-w-0 space-y-2 rounded-lg border border-line bg-card p-2.5">
            <h3 id={`checks-h-${model.libraryId}`} className="text-base font-semibold"><span aria-hidden="true" className="mr-1.5 inline-flex size-6 items-center justify-center rounded-full bg-primary text-xs text-white">4</span>Checks</h3>
            {canEdit ? <ReviewChecks bare model={model} revision={snapshot.sheetRevision} disabled={snapshot.dirty} onSaved={() => { void reload(!onReviewed); onReviewed?.('QA decision saved.'); }} /> : null}
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-ink-soft">Content type (PESTO)</span>
              <LibraryPestoField
                key={`${model.sheet.revision}:${model.pesto}`}
                libraryId={model.libraryId}
                value={model.pesto}
                revision={snapshot.sheetRevision}
                canEdit={canEdit && !snapshot.dirty}
                suggestions={model.pestoOptions}
                onSaved={() => { void reload(!focusMode); onChanged?.(); if (focusMode) onSaved?.(); }}
              />
              {canEdit && snapshot.dirty ? <span className="text-xs text-ink-soft">Save the draft first to change PESTO.</span> : null}
            </div>
            <p className="text-sm" data-testid="chinese-state"><span className="text-ink-soft">Chinese version: </span><strong>{chineseState}</strong></p>
            {model.contentProvider === 'db' ? <details>
              <summary className="inline-flex min-h-9 cursor-pointer items-center text-sm underline">Save as and Chinese from English</summary>
              <div className="mt-2"><SaveAs libraryId={model.libraryId} text={text} value={selection} onChange={setSelection} canEdit={canEdit} /></div>
            </details> : null}
          </section>
          {model.contentProvider === 'db' && canEdit ? <DeletePost compact libraryId={model.libraryId} revision={snapshot.sheetRevision} disabled={snapshot.dirty} /> : null}
        </aside>
        <details data-more-checks open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)} className="rounded-lg border border-line bg-card p-3 min-[1280px]:col-span-2">
          <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium">More checks</summary>
          <div className="mt-3 space-y-4" ref={aiRef}>
            <QaPanel seed={qaSeed} libraryId={model.libraryId} text={text} canEdit={canEdit} onApply={(next) => editorHandle.current?.replaceText(next)} />
            <div ref={setCheckHost} className="flex flex-wrap gap-2" />
          </div>
        </details>
      </div>
    );
  }

  function hookPanel(embedded = false, buttonHost: HTMLElement | null = null) {
    return <HookPanel
        embedded={embedded}
        buttonHost={buttonHost}
        contentStore={contentStore}
        libraryId={model.libraryId}
        platform={model.targetPlatform}
        currentHook={model.sheet.hook}
        text={text}
        dirty={snapshot.dirty}
        markdownOk={snapshot.markdownOk}
        sheetRevision={snapshot.sheetRevision}
        sectionHash={snapshot.sectionHash}
        canEdit={canEdit}
        onChanged={() => { void reload(); onChanged?.(); }}
        onUseHook={(hook) => editorHandle.current?.applyHook(hook)}
      />;
  }
}
