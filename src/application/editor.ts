import 'server-only';
import { evaluateLibraryGates } from '@/domain/gates';
import type { LibraryRecord } from '@/domain/records';
import { formatVisualSource } from '@/domain/visual';
import type { EditorModel } from '@/domain/views';

export type { EditorModel };
import { readSection } from './markdown-source';
import type { ContentRepository, DriveGateway } from './ports';
import { screenshotUses } from './review';
import { AppError } from '@/domain/errors';
import { thumbFor } from '@/domain/next-steps';
import { toVisualView } from './visuals';

/**
 * Editor view model (CS-008). Loads the authoritative Library row and its
 * Markdown section together, with both revisions, and says plainly when they
 * disagree. The editor never guesses which one is right.
 */

export async function loadEditor(repo: ContentRepository, drive: DriveGateway, libraryId: string): Promise<EditorModel> {
  const library = await repo.listLibrary();
  const record: LibraryRecord | undefined = library.find((r) => r.value.libraryId === libraryId);
  if (!record) throw new AppError('NOT_FOUND');
  const item = record.value;
  // CS-051: the Schedule tab is only needed to check screenshot reuse. Reading it
  // for every post doubled the Sheets requests per editor open (each tab page is
  // three API calls) and ran production into Google's per-minute read quota.
  const [read, schedule] = await Promise.all([
    readSection(drive, record, repo.draftBodyAuthority?.()),
    item.visual.source.kind === 'screenshot' ? repo.listSchedule().catch(() => null) : Promise.resolve([]),
  ]);
  const mismatch = read.ok && read.section.body !== item.draftContent;
  const gates = evaluateLibraryGates(item, {
    purpose: 'review',
    markdown: read.ok ? (mismatch ? 'mismatch' : 'ok') : 'unknown',
    screenshotUses: schedule === null && item.visual.source.kind === 'screenshot' ? null : screenshotUses(item, library, schedule ?? []),
  });
  return {
    visualItem: toVisualView(record, library, schedule),
    imageBrief: item.visual.brief,
    qa: { copyright: item.copyrightQa.ok ? item.copyrightQa.value : '', duplicate: item.duplicateQa.ok ? item.duplicateQa.value : '' },
    thumb: thumbFor(libraryId, item),
    ...(repo.postProperties ? { versions: (await repo.postProperties(libraryId)).versions } : {}),
    refreshPending: repo.pendingRefresh?.('library', item.libraryId) ?? false,
    contentProvider: repo.mutationProvider?.() ?? (repo.capability().provider === 'db' ? 'db' : 'sheet'),
    libraryId: item.libraryId,
    slug: item.slug,
    source: item.contentSource,
    targetPlatform: item.targetPlatform.ok ? item.targetPlatform.value : 'Unrecognised',
    reviewStatus: item.reviewStatus.ok ? item.reviewStatus.value : 'Unrecognised',
    sheet: { revision: record.revision, draft: item.draftContent, hook: item.currentHook },
    pesto: item.pesto,
    hookAlternatives: item.hookAlternatives,
    hookTemplate: item.hookTemplate.trim(),
    hookScore: item.hookScore,
    pestoOptions: [...new Set(library.map((r) => r.value.pesto.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    markdown: read.ok
      ? {
          state: 'ok',
          body: read.section.body,
          sectionHash: read.section.bodyHash,
          fileRevision: read.meta.revision,
          modifiedTime: read.meta.modifiedTime,
          headingLine: read.section.headingLine,
        }
      : { state: 'unavailable', reason: read.reason, code: read.code },
    mismatch,
    visual: formatVisualSource(item.visual.source) || 'Undecided',
    gates,
  };
}
