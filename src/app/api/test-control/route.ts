import { z } from 'zod';
import { getServices, resetServices } from '@/application/container';
import { PLATFORMS } from '@/domain/enums';
import { discoverHeaders, LIBRARY_HEADERS, SCHEDULE_HEADERS, SHEET_TABS } from '@/domain/sheet-schema';
import { toLibraryRecord } from '@/domain/mapping';
import type { ContentPostRow } from '@/application/content-db';
import { ERROR_CODES } from '@/domain/errors';
import { testAuthEnabled } from '@/lib/auth/policy';
import { json } from '@/lib/http';
import { largeLibraryRows, scaleLibraryRows, SYNTH_MASTER_FILE_ID } from '@/fixtures/synthetic';
import { contentPatch } from '@/integrations/supabase/content-repository';
import { isAppError } from '@/domain/errors';

export const dynamic = 'force-dynamic';

/**
 * E2E-only control surface for deterministic journeys (T1). Exists only when
 * CS_DATA_MODE=fake and CS_TEST_MODE=e2e outside production; everywhere else it
 * is a 404. It can reset the synthetic fakes, inject a provider failure, or make
 * an "external" edit to simulate James changing the Sheet or Drive directly, or make
 * the fake AI fail or return malformed output, or drive the fake Typefully
 * (fault injection, an edit made in Typefully, extra candidate drafts).
 */
const metric = z.number().int().min(0).max(1_000_000_000).optional();
const typefullyAction = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('fail'),
    code: z.enum(ERROR_CODES),
    op: z.enum(['getDraft', 'listDrafts', 'findByIdempotencyKey', 'createDraft', 'updateDraft', 'getPublication']).optional(),
  }),
  z.object({ type: z.literal('timeout_after_create') }),
  z.object({ type: z.literal('edit'), draftId: z.string().max(64), text: z.string().max(5000) }),
  z.object({ type: z.literal('add'), platform: z.enum(PLATFORMS), text: z.string().max(5000), scheduleAt: z.string().max(40) }),
  z.object({
    type: z.literal('set_metrics'),
    draftId: z.string().max(64),
    metrics: z.object({ views: metric, likes: metric, reposts: metric, replies: metric, bookmarks: metric, newFollowers: metric }).nullable(),
  }),
  z.object({ type: z.literal('list') }),
]);

const bodySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('store_stats') }),
  z.object({ kind: z.literal('clock'), today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }),
  z.object({ kind: z.literal('db_fail_next'), op: z.enum(['read', 'write']), code: z.enum(ERROR_CODES), times: z.number().int().min(1).max(10).optional() }),
  z.object({ kind: z.literal('db_external_edit'), collection: z.enum(['library', 'queue', 'schedule']), id: z.string().max(64), patch: z.record(z.string(), z.string().max(50_000)) }),
  z.object({ kind: z.literal('reset') }),
  z.object({ kind: z.literal('seed_library_pages'), total: z.number().int().min(100).max(2000).optional() }),
  /** CS-099: a library at the owner's size (16 sources, themes, LinkedIn/X pairs, mixed states) on top of the normal fixtures. */
  z.object({ kind: z.literal('seed_scale_library'), total: z.number().int().min(100).max(2000).optional() }),
  z.object({
    kind: z.literal('fail'),
    provider: z.enum(['sheet', 'drive']),
    op: z.enum(['read', 'write', 'meta']),
    code: z.enum(ERROR_CODES),
    tab: z.string().max(40).optional(),
    times: z.number().int().min(1).max(10).optional(),
  }),
  z.object({
    kind: z.literal('sheet_edit'),
    libraryId: z.string().max(64),
    header: z.string().max(60),
    value: z.string().max(5000),
  }),
  z.object({ kind: z.literal('drive_replace'), fileId: z.string().max(200), find: z.string().max(2000), replace: z.string().max(2000) }),
  z.object({ kind: z.literal('ai_fail'), code: z.enum(ERROR_CODES).optional(), malformed: z.number().int().min(1).max(10).optional() }),
  z.object({ kind: z.literal('schedule_edit'), contentId: z.string().max(64), header: z.string().max(60), value: z.string().max(5000) }),
  z.object({ kind: z.literal('typefully'), action: typefullyAction }),
]);

export async function POST(request: Request) {
  if (!testAuthEnabled()) return new Response('Not found', { status: 404 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ ok: false }, { status: 400 });
  const body = parsed.data;
  if (body.kind === 'reset') {
    process.env.CS_FAKE_TODAY = '2026-09-30';
    process.env.CS_FAKE_TIME = '00:00';
    resetServices();
    getServices();
    return json({ ok: true });
  }
  const fakes = getServices().fakes;
  if (!fakes) return new Response('Not found', { status: 404 });
  if (body.kind === 'store_stats') return json({ sheetReads: fakes.sheet.reads, sheetWrites: fakes.sheet.writes.length });
  if (body.kind === 'clock') {
    process.env.CS_FAKE_TODAY = body.today;
    process.env.CS_FAKE_TIME = body.time;
    return json({ ok: true });
  }
  if (body.kind === 'db_fail_next') {
    fakes.db.failNext({ op: body.op, code: body.code, times: body.times });
    return json({ ok: true });
  }
  if (body.kind === 'db_external_edit') {
    const headers = body.collection === 'schedule' ? SCHEDULE_HEADERS : LIBRARY_HEADERS;
    if (Object.keys(body.patch).some(field => !Object.hasOwn(headers, field) || ['libraryId', 'contentId', 'posted'].includes(field))) return json({ ok: false }, { status: 400 });
    try { fakes.db.externalEdit(body.collection, body.id, contentPatch(body.patch)); }
    catch (error) { return json({ ok: false }, { status: isAppError(error) && error.code === 'NOT_FOUND' ? 404 : 400 }); }
    return json({ ok: true });
  }
  if (body.kind === 'seed_library_pages' || body.kind === 'seed_scale_library') {
    const scale = body.kind === 'seed_scale_library';
    const generate = scale ? scaleLibraryRows : largeLibraryRows;
    const grid = fakes.sheet.rawTab(SHEET_TABS.library.name);
    const rows = generate(body.total === undefined ? (scale ? 600 : 45) : Math.max(0, body.total - (grid.length - 1))).slice(1);
    // Exercise the database authority with the same large inventory as legacy
    // journeys. Never seed a different number of rows while labelling it DB QA.
    if (process.env.CS_CONTENT_STORE === 'db') {
      const snapshot = fakes.db.snapshot();
      const header = generate(0)[0]!;
      const found = discoverHeaders(LIBRARY_HEADERS, header.values);
      if (!found.ok) throw new Error('Invalid synthetic headers');
      const firstRow = snapshot.posts.filter(p => p.collection === 'library').length + 2;
      rows.forEach((raw, i) => {
        const record = toLibraryRecord(found.index, raw, firstRow + i);
        snapshot.posts.push({ ...contentPatch(record.cells), collection: 'library', row_version: 1,
          source_sheet_row: record.row, sheet_revision: record.revision, passthrough: {},
          source_markdown_url: record.links.sourceMarkdown ?? '', source_master_file_url: record.links.sourceMasterFile ?? '',
          image_file_url: record.links.imageFile ?? '', library_id: scale ? String(record.cells.libraryId) : `SYN-B${String(i + 1).padStart(4, '0')}` } as ContentPostRow);
      });
      fakes.db.replaceSnapshot(snapshot);
    }
    for (const row of rows) grid.push(row.values.map((value, index) => {
      const formula = row.formulas?.[index];
      return { value: String(value ?? ''), ...(typeof formula === 'string' && formula.startsWith('=') ? { formula } : {}) };
    }));
    // Scale posts have no Markdown master: the list never reads it, and the panel shows its normal unavailable state.
    const sections = scale ? '' : rows.map((row, index) => `\n## SYN-B${String(index + 1).padStart(4, '0')} · bulk-${index + 1}\n\nSynthetic hook ${index + 1}\n\nSynthetic body ${index + 1}.\n`).join('');
    fakes.drive.externalEdit(SYNTH_MASTER_FILE_ID, fakes.drive.textOf(SYNTH_MASTER_FILE_ID) + sections);
    return json({ ok: true });
  }
  if (body.kind === 'fail') {
    if (body.provider === 'sheet' && body.op !== 'meta') fakes.sheet.failNext({ op: body.op, code: body.code, ...(body.tab ? { tab: body.tab } : {}), times: body.times ?? 1 });
    if (body.provider === 'drive') fakes.drive.failNext({ op: body.op, code: body.code, times: body.times ?? 1 });
    return json({ ok: true });
  }
  if (body.kind === 'ai_fail') {
    if (!fakes.ai) return new Response('Not found', { status: 404 });
    if (body.code) fakes.ai.failNext(body.code);
    if (body.malformed) fakes.ai.malformedNext(body.malformed);
    return json({ ok: true });
  }
  if (body.kind === 'typefully') {
    const tf = fakes.typefully;
    if (!tf) return new Response('Not found', { status: 404 });
    const a = body.action;
    if (a.type === 'fail') tf.failNext(a.code, a.op);
    if (a.type === 'timeout_after_create') tf.timeoutAfterCreateNext();
    if (a.type === 'edit') tf.editExternally(a.draftId, a.text);
    if (a.type === 'set_metrics') tf.setMetrics(a.draftId, a.metrics ? (Object.fromEntries(Object.entries(a.metrics).filter(([, v]) => v !== undefined)) as Record<string, number>) : undefined);
    if (a.type === 'add') {
      const d = await tf.createDraft({ platform: a.platform, text: a.text, idempotencyKey: 'e2e-seed', scheduleAt: a.scheduleAt, timing: 'plan' });
      return json({ ok: true, draftId: d.id });
    }
    if (a.type === 'list') {
      return json({ ok: true, drafts: tf.all().map((d) => ({ id: d.id, platform: d.platform, text: d.text, status: d.status, scheduledAt: d.scheduledAt ?? null })) });
    }
    return json({ ok: true });
  }
  if (body.kind === 'schedule_edit') {
    const grid = fakes.sheet.rawTab(SHEET_TABS.schedule.name);
    const headerRow = grid.findIndex((r) => r.some((c) => c.value === SCHEDULE_HEADERS.contentId));
    const header = grid[headerRow]?.map((c) => c.value) ?? [];
    const idCol = header.indexOf(SCHEDULE_HEADERS.contentId);
    const col = header.indexOf(body.header);
    const row = grid.findIndex((r, i) => i > headerRow && r[idCol]?.value === body.contentId);
    if (headerRow < 0 || col < 0 || row < 0) return json({ ok: false }, { status: 404 });
    fakes.sheet.externalEdit(SHEET_TABS.schedule.name, row + 1, col, body.value);
    return json({ ok: true });
  }
  if (body.kind === 'sheet_edit') {
    const grid = fakes.sheet.rawTab(SHEET_TABS.library.name);
    const header = grid[0]?.map((c) => c.value) ?? [];
    const idCol = header.indexOf(LIBRARY_HEADERS.libraryId);
    const col = header.indexOf(body.header);
    const row = grid.findIndex((r) => r[idCol]?.value === body.libraryId);
    if (col < 0 || row < 1) return json({ ok: false }, { status: 404 });
    fakes.sheet.externalEdit(SHEET_TABS.library.name, row + 1, col, body.value);
    return json({ ok: true });
  }
  const text = fakes.drive.textOf(body.fileId);
  fakes.drive.externalEdit(body.fileId, text.replace(body.find, body.replace));
  return json({ ok: true });
}
