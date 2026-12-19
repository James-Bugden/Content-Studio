import { z } from 'zod';

/**
 * CS-103: add posts by pasting or uploading notes.
 *
 * Shared by the browser (limits, wording) and the server (validation). The source
 * text is sent to the model once and is never stored: only the proposed posts the
 * owner confirms are written.
 */
export const ADD_POSTS_MAX_CHARS = 30_000;
export const ADD_POSTS_MIN_CHARS = 200;
export const ADD_POSTS_MAX_POSTS = 40;
export const ADD_POSTS_MAX_COPY_CHARS = 3_000;
export const ADD_POSTS_MAX_HOOK_CHARS = 200;
export const ADD_POSTS_MAX_FILE_BYTES = 200_000;

export const ADD_PLATFORMS = ['LinkedIn', 'X'] as const;
export type AddPlatform = (typeof ADD_PLATFORMS)[number];

const noControl = (value: string) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);

export const sourceNameSchema = z.string().trim().min(1).max(120).refine(noControl, 'invalid characters');
export const platformListSchema = z.array(z.enum(ADD_PLATFORMS)).min(1).max(2).refine(list => new Set(list).size === list.length, 'duplicate platform');

/** Case and spacing do not make a new source: "  my notes" and "My Notes" are one. */
export function sourceMatchKey(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
}

export const splitRequestSchema = z.object({
  source: sourceNameSchema,
  text: z.string(),
  platforms: platformListSchema,
}).strict();
export type SplitRequest = z.infer<typeof splitRequestSchema>;

/** Why a pasted text is refused before any model call. */
export type TextProblem = 'too_short' | 'too_long';
export function textProblem(text: string): TextProblem | null {
  const length = text.trim().length;
  if (length < ADD_POSTS_MIN_CHARS) return 'too_short';
  if (text.length > ADD_POSTS_MAX_CHARS) return 'too_long';
  return null;
}

export const proposedPostSchema = z.object({
  platform: z.enum(ADD_PLATFORMS),
  theme: z.string().trim().min(1).max(80),
  pairKey: z.string().trim().min(1).max(60).regex(/^[a-z0-9][a-z0-9-]*$/, 'lowercase words joined by hyphens'),
  hook: z.string().trim().min(1).max(ADD_POSTS_MAX_HOOK_CHARS),
  copy: z.string().trim().min(1).max(ADD_POSTS_MAX_COPY_CHARS),
}).strict();
export type ProposedPost = z.infer<typeof proposedPostSchema>;

export const splitOutputSchema = z.object({
  posts: z.array(proposedPostSchema).max(ADD_POSTS_MAX_POSTS),
}).strict();
export type SplitOutput = z.infer<typeof splitOutputSchema>;

/** What the preview shows for one proposed post. `clientId` only identifies the row in the list. */
export type PreviewPost = ProposedPost & { clientId: string; duplicateOf: string | null };

export const confirmRequestSchema = z.object({
  operationId: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/, 'operation id must be 8-80 url-safe characters'),
  source: sourceNameSchema,
  posts: z.array(proposedPostSchema).min(1).max(ADD_POSTS_MAX_POSTS),
}).strict();
export type ConfirmRequest = z.infer<typeof confirmRequestSchema>;

/** The banned words and punctuation from the house style, checked on every proposed post. */
export const BANNED_WORDS = ['leverage', 'synergy', 'game-changer', 'delve'] as const;
