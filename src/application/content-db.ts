import 'server-only';
import type { LibraryField, ScheduleField } from '@/domain/sheet-schema';

export type ContentCollection = 'library' | 'queue';
type Snake<S extends string> = S extends `${infer A}${infer B}`
  ? `${A extends Lowercase<A> ? A : `_${Lowercase<A>}`}${Snake<B>}` : S;
type NumericField = 'hookScore' | 'contentAngle' | 'views' | 'likes' | 'reposts' | 'replies' | 'bookmarks' | 'newFollowers';
type NullableTextField = 'parentContentId' | 'finalSyncedAt' | 'publishedAt' | 'analyticsSyncedAt';
// SQL numeric drivers may return text; validateContentRow normalizes Hook Score.
type Columns<F extends string> = { [K in F as Snake<K>]: K extends 'posted' | 'queueForSchedule' ? boolean
  : K extends 'hookScore' ? number | string | null
    : K extends NumericField ? number | null : K extends NullableTextField ? string | null : string };
export type ContentRowMeta = {
  row_version: number | string;
  source_sheet_row: number | null;
  sheet_revision: string | null;
  passthrough: Record<string, unknown>;
};
export type ContentPostRow = Columns<LibraryField> & ContentRowMeta & {
  image_sketch?: string;
  image_sketch_options?: unknown;
  platform_versions?: import('@/domain/post-versions').PostVersion[];
  deleted_at?: string | null;
  collection: ContentCollection;
  source_markdown_url: string;
  source_master_file_url: string;
  image_file_url: string;
};
export type ContentScheduleRow = Columns<ScheduleField> & ContentRowMeta & {
  final_synced_hash: string;
  source_link_url: string;
  image_file_url: string;
};
export type ContentSummaryRow = {
  content_source: string;
  master_link: string;
  count: number;
  counts: Record<string, number | null>;
};
export type ContentSettingRow = { setting: string; value: string; notes: string; source_sheet_row: number | null; row_version?: number | string };

export type ContentTarget = ContentCollection | 'schedule';
export type ContentWrite = {
  operationId: string; patchHash: string; actorHash: string; kind: ContentTarget; id: string;
  expectedVersion: string | null; data: Record<string, unknown>;
};
export type ContentWriteResult = {
  ok: boolean; code: 'CONFLICT' | 'STALE_READ' | 'NOT_FOUND' | null;
  steps: { state: 'applied' | 'already_applied' | 'stale' | 'not_found' | 'conflict'; reason?: string }[];
  revision: number | string | null; replayed?: boolean;
  /** Batch inserts only: the Library IDs the batch created (the original ones on a replay). */
  ids?: string[];
};
/** CS-103: one atomic insert of new Library posts. `batchHash` covers the content, never the IDs, so a replay finds its batch. */
export type ContentBatchWrite = {
  operationId: string; batchHash: string; actorHash: string; source: string;
  rows: { id: string; data: Record<string, unknown> }[];
};

/** One request to create empty schedule slots (CS-102). Rows are the fixed slot shape only. */
export type SlotCreate = {
  operationId: string; patchHash: string; actorHash: string; from: string; to: string;
  rows: import('@/domain/slot-pattern').NewSlotRow[];
};
export type SlotCreateResult = { ok: true; created: number; replayed: boolean } | { ok: false; code: 'CONFLICT' };

export interface ContentDb {
  readonly mode: 'fake' | 'live';
  schemaVersion(): Promise<unknown>;
  /** Visible only after the atomic import commits; null before the first import. */
  latestImportId(): Promise<string | null>;
  listPosts(collection: ContentCollection | 'ready'): Promise<ContentPostRow[]>;
  getPost(collection: ContentCollection, id: string): Promise<ContentPostRow | null>;
  listSchedule(): Promise<ContentScheduleRow[]>;
  getSchedule(id: string): Promise<ContentScheduleRow | null>;
  queueSummary(): Promise<ContentSummaryRow[]>;
  workflowSettings(): Promise<ContentSettingRow[]>;
  writeThrough(write: ContentWrite): Promise<ContentWriteResult>;
  applyPatch(write: ContentWrite): Promise<ContentWriteResult>;
  insertQueueIdea(write: ContentWrite): Promise<ContentWriteResult>;
  /** CS-103: all rows or none, one idempotency key, audited with count and source only. */
  insertLibraryPosts(batch: ContentBatchWrite): Promise<ContentWriteResult>;
  /** One transaction: creates the missing slots, skips existing Content IDs, one audit entry. */
  createScheduleSlots(write: SlotCreate): Promise<SlotCreateResult>;
  /** Exact successful revision, recovered from before-images on durable replay. */
  mutationRow(kind: ContentTarget, id: string, version: string): Promise<ContentPostRow | ContentScheduleRow>;
}
