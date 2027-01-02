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

/**
 * Reverts only the order/position values captured before a failed reorder so
 * any concurrent additions, deletions, or field edits are preserved. If a
 * newer server GET snapshot superseded the reorder generation, keep the newer
 * server state untouched.
 */
export function rollbackReorderPositions<
  T extends { id: number; position?: number | null }
>(
  current: T[],
  previousSnapshot: T[],
  moveVersion?: number,
  latestServerLoadVersion?: number
): T[] {
  if (
    moveVersion !== undefined &&
    latestServerLoadVersion !== undefined &&
    latestServerLoadVersion > moveVersion
  ) {
    return current;
  }
  const previousMetaById = new Map(
    previousSnapshot.map((item, index) => [
      item.id,
      {
        order: index,
        position:
          typeof item.position === 'number' && Number.isFinite(item.position)
            ? item.position
            : index,
      },
    ])
  );
  const mapped = current.map((item, index) => {
    const prev = previousMetaById.get(item.id);
    if (!prev) {
      return { item, order: Number.MAX_SAFE_INTEGER, currentIndex: index };
    }
    return {
      item: { ...item, position: prev.position },
      order: prev.order,
      currentIndex: index,
    };
  });
  mapped.sort((a, b) => a.order - b.order || a.currentIndex - b.currentIndex);
  return mapped.map((entry) => entry.item);
}

/**
 * Captures session and notification epochs before fetching subscriptions and
 * reminders, then validates session identity (independent of component mount
 * state) before and after scheduling so navigating away keeps syncing the same
 * account while logout or A->B switches abort immediately.
 */
export async function syncLocalNotificationsForSession<TSub, TRem>(params: {
  fetchSubscriptions: () => Promise<TSub[]>;
  fetchReminders: () => Promise<TRem[]>;
  captureSession: () => MobileSessionGuard;
  isSessionValid: (guard: MobileSessionGuard) => boolean;
  beginSyncSeq: () => number;
  getNotificationEpoch: () => number;
  schedule: (
    subscriptions: TSub[],
    reminders: TRem[],
    expectedSeq: number,
    isSessionValid: () => boolean,
    expectedSessionEpoch: number
  ) => Promise<{
    permissionGranted: boolean;
    scheduledCount: number;
    cancelled?: boolean;
  }>;
}): Promise<
  | { status: 'cancelled' }
  | { status: 'denied' }
  | { status: 'scheduled'; scheduledCount: number }
> {
  const session = params.captureSession();
  const notifSessionEpoch = params.getNotificationEpoch();
  const reqSeq = params.beginSyncSeq();
  const [subscriptions, reminders] = await Promise.all([
    params.fetchSubscriptions(),
    params.fetchReminders(),
  ]);
  if (!params.isSessionValid(session)) {
    return { status: 'cancelled' };
  }
  const result = await params.schedule(
    subscriptions,
    reminders,
    reqSeq,
    () => params.isSessionValid(session),
    notifSessionEpoch
  );
  if (!params.isSessionValid(session) || result.cancelled) {
    return { status: 'cancelled' };
  }
  if (!result.permissionGranted) {
    return { status: 'denied' };
  }
  return { status: 'scheduled', scheduledCount: result.scheduledCount };
}
