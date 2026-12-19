import 'server-only';
import { AppError } from '@/domain/errors';
import type { Actor } from '@/domain/mutation';
import { addDays } from '@/domain/schedule';
import { MAX_RANGE_DAYS, generateSlots, existingSlotIds, isRealIsoDate, planDefault, type SlotPlan } from '@/domain/slot-pattern';
import type { ContentRepository } from './ports';
import { taipeiNow, today } from './schedule';

/**
 * Future schedule slots (CS-102). The plan is always computed on the server from
 * the current Schedule; a request carries only the range and an idempotency key.
 */
export type SlotClock = { today: string; now: string };

export function slotClock(instant: Date = new Date()): SlotClock {
  return { today: today(instant), now: taipeiNow(instant) };
}

/** The default plan from the rows already read for the board. */
export function slotPlanFrom(contentIds: readonly string[], clock: SlotClock = slotClock()): SlotPlan {
  return planDefault(contentIds, clock);
}

export type CreateSlotsInput = { operationId: string; from: string; to: string };
export type CreateSlotsResult = { ok: true; created: number; from: string; to: string; replayed: boolean } | { ok: false; code: AppError['code'] };

export async function createSlots(repo: ContentRepository, actor: Actor, input: CreateSlotsInput, clock: SlotClock = slotClock()): Promise<CreateSlotsResult> {
  if (actor.role !== 'owner') return { ok: false, code: 'FORBIDDEN' };
  const { from, to } = input;
  if (!isRealIsoDate(from) || !isRealIsoDate(to) || from > to || to > addDays(clock.today, MAX_RANGE_DAYS)) return { ok: false, code: 'VALIDATION_FAILED' };
  if (!repo.createScheduleSlots) return { ok: false, code: 'FORBIDDEN' };
  let rows;
  try {
    const schedule = await repo.listSchedule();
    rows = generateSlots({ from, to }, existingSlotIds(schedule.map((r) => r.value.contentId)), clock);
  } catch (error) {
    return { ok: false, code: error instanceof AppError ? error.code : 'PROVIDER_UNAVAILABLE' };
  }
  // The range recorded is the requested one even when the rows are fewer: a repeat
  // of the same key replays this result, and a different range with the same key conflicts.
  const result = await repo.createScheduleSlots({ operationId: input.operationId, actor, from, to, rows });
  if (!result.ok) return { ok: false, code: result.code };
  return { ok: true, created: result.value.created, from, to, replayed: result.replayed };
}
