import type { Reminder } from '@kairos/shared';

export function shouldApplyRemindersLoad(state: {
  sessionActive: boolean;
  loadId: number;
  latestLoadId: number;
  startedVersion: number;
  currentVersion: number;
  reorderInFlight: number;
}): boolean {
  return (
    state.sessionActive &&
    state.loadId === state.latestLoadId &&
    state.startedVersion === state.currentVersion &&
    state.reorderInFlight === 0
  );
}

/**
 * Reverts only the `position` values captured before a failed reorder so any
 * concurrent local changes (added/deleted reminders or updated text/done/feed
 * fields) are preserved. If a newer server snapshot superseded the reorder
 * generation, keep the newer server state untouched.
 */
export function rollbackReorderPositions(
  current: Reminder[],
  previousSnapshot: Reminder[],
  moveVersion: number,
  latestServerVersion: number
): Reminder[] {
  if (latestServerVersion > moveVersion) {
    return current;
  }
  const previousPositionById = new Map(
    previousSnapshot.map((item) => [item.id, item.position])
  );
  return current.map((item) => {
    if (!previousPositionById.has(item.id)) return item;
    return { ...item, position: previousPositionById.get(item.id) };
  });
}

/**
 * Applies the saved reorder response. When no other mutations happened during
 * the PUT, replaces with the authoritative server list; otherwise merges only
 * positions onto the latest state so concurrent edits/additions are kept.
 */
export function applyReorderSuccess(
  current: Reminder[],
  saved: Reminder[],
  moveVersion: number,
  currentVersion: number
): Reminder[] {
  if (saved.length === 0) return current;
  if (currentVersion === moveVersion) return saved;
  const savedPositionById = new Map(saved.map((item) => [item.id, item.position]));
  return current.map((item) => {
    if (!savedPositionById.has(item.id)) return item;
    return { ...item, position: savedPositionById.get(item.id) };
  });
}
