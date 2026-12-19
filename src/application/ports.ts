import 'server-only';
import type { z } from 'zod';
import type { Capability } from '@/domain/capability';
import type { ErrorCode } from '@/domain/errors';
import type { LibraryPatch, SchedulePatch } from '@/domain/mapping';
import type { Actor, MutationEnvelope, MutationResult } from '@/domain/mutation';
import type { LibraryRecord, QueueSummaryRow, ScheduleRecord, WorkflowSettings } from '@/domain/records';
import type { SchemaProblem } from '@/domain/sheet-schema';
import type { Platform, TypefullyStatus } from '@/domain/enums';

/**
 * Integration ports (MASTER-SPEC section 3). UI and services depend on these
 * interfaces only, so fakes, the Google adapters and a later Supabase repository
 * (CS-020) are interchangeable without touching the UI.
 */

export type SchemaStatus = {
  ok: boolean;
  tabs: { tab: string; ok: boolean; problems: SchemaProblem[]; passthrough: string[] }[];
};

export type QueueIdeaCreate = {
  operationId: string;
  actor: Actor;
  libraryId: string;
  sourcePlatform: Platform;
  currentHook: string;
  draftContent: string;
};

/** CS-103: new Library posts, ids already allocated by the caller. `cells` holds only fields a new post may set. */
export type LibraryPostsCreate = {
  operationId: string;
  actor: Actor;
  source: string;
  /** SHA-256 (hex) of the confirmed content. Stable across retries, so a replay finds its batch. */
  contentHash: string;
  rows: { id: string; cells: LibraryPatch }[];
};
export type SlotCreateRequest = { operationId: string; actor: Actor; from: string; to: string; rows: import('@/domain/slot-pattern').NewSlotRow[] };

export interface ContentRepository {
  /** CS-103: all rows or none, one idempotency key. Absent on the legacy Sheet repositories. */
  createLibraryPosts?(m: LibraryPostsCreate): Promise<MutationResult<{ ids: string[] }>>;
  postProperties?(id: string): Promise<import('@/domain/post-versions').PostProperties>;
  updatePostProperties?(m: MutationEnvelope<{ libraryId: string }, import('@/domain/post-versions').PostPropertiesPatch>): Promise<MutationResult<import('@/domain/post-versions').PostProperties>>;
  capability(): Capability;
  draftBodyAuthority?(): 'db';
  /** Write authority can differ from the read provider during Phase C. */
  mutationProvider?(): 'sheet' | 'db';
  authorityLibrary?(id: string): Promise<LibraryRecord>;
  pendingRefresh?(kind: 'library' | 'queue' | 'schedule', id: string): boolean;
  refreshPending?(): Promise<{ kind: 'library' | 'queue' | 'schedule'; id: string; operationId?: string; source: 'save' | 'import'; refusal?: 'refused_numeric' | 'refused_size' }[]>;
  schema(): Promise<SchemaStatus>;
  listLibrary(): Promise<LibraryRecord[]>;
  /** Recent cached rows for an explicitly labelled read-only list after a transient failure. */
  lastGoodLibrary?(error: unknown): { rows: LibraryRecord[]; readAt: number } | null;
  /** Cache-only witnesses for disposable navigation counts; never starts a read. */
  navigationSnapshots?(): { sources: readonly number[]; expiresAt: number } | null;
  /** Authority verification can bypass disposable Sheet display caches. */
  getLibrary(libraryId: string, fresh?: boolean): Promise<LibraryRecord>;
  /** Content Queue: same headers/shape as Content Library, a second writable tab of idea-stage rows. */
  listQueue(): Promise<LibraryRecord[]>;
  getQueue(libraryId: string, fresh?: boolean): Promise<LibraryRecord>;
  updateQueue(m: MutationEnvelope<{ libraryId: string }, LibraryPatch>): Promise<MutationResult<LibraryRecord>>;
  /** Appends one idea to the existing Content Queue schema. Never adds or renames a Sheet column. */
  createQueueIdea(m: QueueIdeaCreate): Promise<MutationResult<LibraryRecord>>;
  /** CS-102. Creates empty future slots in one transaction. Database store only. */
  createScheduleSlots?(m: SlotCreateRequest): Promise<MutationResult<{ created: number; from: string; to: string }>>;
  /** Reads the derived Ready Queue tab. Never written. */
  listReadyQueue(): Promise<LibraryRecord[]>;
  listSchedule(): Promise<ScheduleRecord[]>;
  getSchedule(contentId: string, fresh?: boolean): Promise<ScheduleRecord>;
  queueSummary(): Promise<QueueSummaryRow[]>;
  workflowSettings(): Promise<WorkflowSettings>;
  updateLibrary(m: MutationEnvelope<{ libraryId: string }, LibraryPatch>): Promise<MutationResult<LibraryRecord>>;
  updateSchedule(m: MutationEnvelope<{ contentId: string }, SchedulePatch>): Promise<MutationResult<ScheduleRecord>>;
}

export type DriveFileMeta = {
  id: string;
  mimeType: string;
  modifiedTime: string;
  /** Provider revision identifier (Drive headRevisionId or version). */
  revision: string;
  size: number;
  trashed: boolean;
};

export interface DriveGateway {
  capability(): Capability;
  getMeta(fileId: string): Promise<DriveFileMeta>;
  readText(fileId: string): Promise<{ text: string; meta: DriveFileMeta }>;
  /**
   * Replace a text file's content only if its revision still equals `expectedRevision`.
   * Drive has no server-side conditional update, so implementations re-check
   * metadata immediately before writing; the residual race window is documented.
   */
  writeText(fileId: string, text: string, expectedRevision: string): Promise<DriveFileMeta>;
  readBytes(fileId: string, maxBytes: number): Promise<{ bytes: Uint8Array; meta: DriveFileMeta }>;
  /**
   * Upload a new asset file (CS-012). Always a new file, never an overwrite, so an
   * approved revision's file is never replaced in place. Write-disabled or no asset
   * folder is CONFIG_MISSING.
   */
  createFile(input: DriveCreateInput): Promise<DriveFileMeta & { webLink: string }>;
  /**
   * Look before create: the live, non-trashed file with this exact name in the asset
   * folder, or null. A retry after a lost response reuses it instead of uploading a
   * second copy. Optional so older fakes keep working; callers fall back to create.
   */
  findFileByName?(name: string, folderId?: string): Promise<(DriveFileMeta & { webLink: string }) | null>;
}

export type DriveCreateInput = {
  /** Plain file name, `[A-Za-z0-9._-]`, at most 200 characters. */
  name: string;
  mimeType: 'image/svg+xml' | 'image/png';
  bytes: Uint8Array;
  folderId?: string;
};

export const DRIVE_CREATE_MAX_BYTES = 5 * 1024 * 1024;
export const DRIVE_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

// ------------------------------------------------------------------ AI (CS-009)

export type AiTaskName = 'image_check' | 'ascii_sketch' | 'image_render' | 'image_need' | 'bank_image_tags' | 'english_qa' | 'hooks' | 'zh_tw' | 'zh_qa' | 'add_posts';

/**
 * One structured AI task. The gateway sends `system` plus `render(input)`, asks for
 * JSON matching `schema`, then runs `normalise` and `validate`. Any problem gets at
 * most one repair request; a second failure is VALIDATION_FAILED (AI-01).
 */
export type AiTask<T, I = unknown> = {
  name: AiTaskName;
  promptVersion: string;
  system: string;
  render(input: I): string;
  schema: z.ZodType<T>;
  /** Deterministic, content-preserving clean-up before validation (e.g. relocating a mis-counted range). */
  normalise?(value: T, input: I): T;
  /** Semantic problems, by path only (e.g. out-of-range, duplicate). Empty means valid. */
  validate?(value: T, input: I): string[];
  maxOutputTokens: number;
  /** Per-call time limit for long, non-streamed outputs. Default: the adapter's own limit. */
  timeoutMs?: number;
};

export type AiMeta = {
  provider: 'fake' | 'anthropic';
  model: string;
  promptVersion: string;
  durationMs: number;
  inputTokens?: number;
  outputTokens?: number;
  repaired: boolean;
  /** Set when the caller's signal aborted the run. */
  cancelled?: boolean;
  /** Set when the model declined the request (stop reason refusal). */
  refused?: boolean;
};

export type AiResult<T> = { ok: true; value: T; meta: AiMeta } | { ok: false; code: ErrorCode; meta: AiMeta };

export interface AiGateway {
  capability(): Capability;
  run<T, I>(task: AiTask<T, I>, input: I, opts?: { signal?: AbortSignal }): Promise<AiResult<T>>;
}

// ------------------------------------------------------------ Typefully (CS-015/016)

/**
 * One Typefully draft as the app sees it (docs/implementation/typefully-api.md).
 * A Typefully draft can enable several platforms; Content Studio creates one
 * draft per Schedule row and platform, and `platforms` exposes any other enabled
 * platform so a combined draft is never silently treated as single (PUB-01).
 */
export type TypefullyPlatformView = { text: string; url?: string; publishedAt?: string };

export type TypefullyDraft = {
  id: string;
  /** The only enabled platform, or the first of X, LinkedIn, Threads when several are enabled. */
  platform: Platform;
  /** Every enabled platform among X, LinkedIn and Threads. */
  platforms: Platform[];
  /** Exact text for `platform`. Multi-post threads are joined with a blank-line-pair separator. */
  text: string;
  status: TypefullyStatus;
  scheduledAt?: string;
  updatedAt: string;
  publishedAt?: string;
  url?: string;
  /** Per enabled platform, for combined drafts. */
  perPlatform: Partial<Record<Platform, TypefullyPlatformView>>;
  /** Idempotency marker recovered from the draft notes, when present. */
  idempotencyKey?: string;
};

export type TypefullyMetricKey = 'views' | 'likes' | 'reposts' | 'replies' | 'bookmarks' | 'newFollowers';

export type TypefullyPublication = {
  status: TypefullyStatus;
  publishedAt?: string;
  url?: string;
  finalText?: string;
  /** Only provider-supported metrics; an absent key means unavailable, not zero (PUB-02). */
  metrics?: Partial<Record<TypefullyMetricKey, number>>;
};

export type TypefullyCreateInput = {
  platform: Platform;
  text: string;
  /** ISO 8601 with `+08:00`. */
  scheduleAt?: string;
  /** `plan` stores a dated but inert draft; `publish` schedules it to publish. Default `plan`. */
  timing?: 'plan' | 'publish';
  /** Derived from the operation id and Content ID, never from content text. */
  idempotencyKey: string;
};

export interface TypefullyGateway {
  capability(): Capability;
  getDraft(id: string): Promise<TypefullyDraft>;
  /** Drafts enabling `platform` with a scheduled or planned time in `[from, to]`. */
  listDrafts(q: { platform: Platform; from: string; to: string }): Promise<TypefullyDraft[]>;
  /** Recent draft carrying this idempotency marker, or null. Lookup only: the API has no idempotency key. */
  findByIdempotencyKey(key: string): Promise<TypefullyDraft | null>;
  createDraft(input: TypefullyCreateInput): Promise<TypefullyDraft>;
  /** Refuses with CONFLICT when the draft's `updatedAt` is no longer `expectedUpdatedAt`. */
  updateDraft(id: string, patch: { text: string; expectedUpdatedAt: string }): Promise<TypefullyDraft>;
  /** Status, URL, exact final text and supported metrics for `platform` (default: the draft's platform). */
  getPublication(id: string, platform?: Platform): Promise<TypefullyPublication>;
}
