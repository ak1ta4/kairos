export interface MobileSessionGuard {
  userId: number;
  apiEpoch: number;
  cacheEpoch: number;
}

export function isSameMobileSession(
  expected: MobileSessionGuard,
  current: MobileSessionGuard,
  mounted: boolean
): boolean {
  return (
    mounted &&
    expected.userId === current.userId &&
    expected.apiEpoch === current.apiEpoch &&
    expected.cacheEpoch === current.cacheEpoch
  );
}

/**
 * Only apply a fetched reminders snapshot if it belongs to the active session,
 * no newer load has superseded it, no local mutation/reorder happened after it
 * started, and no reorder request is currently in flight or queued.
 */
export function shouldApplyRemindersLoad(state: {
  sessionActive: boolean;
  loadId: number;
  latestLoadId: number;
  startedVersion: number;
  currentVersion: number;
  pendingReorders: number;
}): boolean {
  return (
    state.sessionActive &&
    state.loadId === state.latestLoadId &&
    state.startedVersion === state.currentVersion &&
    state.pendingReorders === 0
  );
}
