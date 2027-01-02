import * as Notifications from 'expo-notifications';
import type { Reminder, Subscription } from '../types';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function ensureNotificationPermissions(): Promise<boolean> {
  const existing = await Notifications.getPermissionsAsync();
  if (existing.granted) return true;
  const requested = await Notifications.requestPermissionsAsync();
  return requested.granted;
}

let sessionEpoch = 0;
let syncSeq = 0;
let lastCommittedSeq = 0;
let scheduleChain: Promise<void> = Promise.resolve();

export function getNotificationEpoch(): number {
  return sessionEpoch;
}

/**
 * Reserves a monotonically increasing sequence number before a sync's GET
 * requests start. Unlike cancelScheduledNotifications(), this does NOT abort
 * an already-running schedule phase — if the newer GET fails, the previous
 * healthy notifications remain intact.
 */
export function beginNotificationSync(): number {
  syncSeq += 1;
  return syncSeq;
}

export async function cancelScheduledNotifications(): Promise<void> {
  sessionEpoch += 1;
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {
    // ignore notification cleanup errors during logout/server change
  }
}

function computeTriggerDate(dateStr: string, daysBefore: number): Date | null {
  const parts = dateStr.slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return null;
  const [year, month, day] = parts;
  const trigger = new Date(year, month - 1, day - Math.max(0, daysBefore), 9, 0, 0);
  if (trigger.getTime() <= Date.now()) {
    return null;
  }
  return trigger;
}

export interface ScheduleResult {
  permissionGranted: boolean;
  scheduledCount: number;
  cancelled?: boolean;
}

async function cancelOwnNotifications(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await Promise.all(
    ids.map((id) =>
      Notifications.cancelScheduledNotificationAsync(id).catch(() => {
        // Best-effort cleanup of notifications created by this aborted run only.
      })
    )
  );
}

export async function scheduleLocalNotifications(
  subscriptions: Subscription[],
  reminders: Reminder[] = [],
  expectedSeq?: number,
  isSessionValid?: () => boolean,
  expectedSessionEpoch?: number
): Promise<ScheduleResult> {
  const capturedSessionEpoch = expectedSessionEpoch ?? sessionEpoch;
  const reqSeq = expectedSeq ?? ++syncSeq;

  const isSessionStillValid = (): boolean =>
    sessionEpoch === capturedSessionEpoch &&
    (isSessionValid === undefined || isSessionValid());

  if (!isSessionStillValid() || reqSeq < lastCommittedSeq) {
    return { permissionGranted: false, scheduledCount: 0, cancelled: true };
  }

  let resolveResult!: (value: ScheduleResult) => void;
  let rejectResult!: (reason?: unknown) => void;
  const resultPromise = new Promise<ScheduleResult>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });

  const run = async (): Promise<void> => {
    if (!isSessionStillValid() || reqSeq < lastCommittedSeq) {
      resolveResult({ permissionGranted: false, scheduledCount: 0, cancelled: true });
      return;
    }

    const granted = await ensureNotificationPermissions();
    if (!isSessionStillValid() || reqSeq < lastCommittedSeq) {
      resolveResult({ permissionGranted: false, scheduledCount: 0, cancelled: true });
      return;
    }
    if (!granted) {
      resolveResult({ permissionGranted: false, scheduledCount: 0 });
      return;
    }

    // Mark this ready snapshot as the latest committed order so older GETs
    // resolving later are skipped without aborting this run when a newer GET
    // has merely started.
    lastCommittedSeq = reqSeq;

    await Notifications.cancelAllScheduledNotificationsAsync();
    if (!isSessionStillValid()) {
      resolveResult({ permissionGranted: true, scheduledCount: 0, cancelled: true });
      return;
    }

    let scheduledCount = 0;
    const ownNotificationIds: string[] = [];

    for (const sub of subscriptions) {
      if (!isSessionStillValid()) {
        await cancelOwnNotifications(ownNotificationIds);
        resolveResult({ permissionGranted: true, scheduledCount: 0, cancelled: true });
        return;
      }
      if (sub.status !== 'active' && sub.status !== 'trial') continue;
      const triggerDate = computeTriggerDate(sub.next_charge_date, sub.remind_days_before);
      if (!triggerDate) continue;

      const daysLabel =
        sub.remind_days_before === 0
          ? 'hoy'
          : sub.remind_days_before === 1
            ? 'mañana'
            : `en ${sub.remind_days_before} días`;

      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: `Cobro próximo: ${sub.name}`,
          body: `${sub.amount_eur.toFixed(2)} € (${daysLabel} · ${sub.next_charge_date})`,
          sound: true,
          data: { kind: 'subscription', id: sub.id },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: triggerDate,
        },
      });
      if (typeof id === 'string' && id.length > 0) {
        ownNotificationIds.push(id);
      }
      if (!isSessionStillValid()) {
        await cancelOwnNotifications(ownNotificationIds);
        resolveResult({ permissionGranted: true, scheduledCount: 0, cancelled: true });
        return;
      }
      scheduledCount += 1;
    }

    for (const rem of reminders) {
      if (!isSessionStillValid()) {
        await cancelOwnNotifications(ownNotificationIds);
        resolveResult({ permissionGranted: true, scheduledCount: 0, cancelled: true });
        return;
      }
      if (rem.done || !rem.due_at) continue;
      const dueDate = new Date(rem.due_at);
      if (Number.isNaN(dueDate.getTime()) || dueDate.getTime() <= Date.now()) continue;

      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: 'Recordatorio Avalon',
          body: rem.text,
          sound: true,
          data: { kind: 'reminder', id: rem.id },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: dueDate,
        },
      });
      if (typeof id === 'string' && id.length > 0) {
        ownNotificationIds.push(id);
      }
      if (!isSessionStillValid()) {
        await cancelOwnNotifications(ownNotificationIds);
        resolveResult({ permissionGranted: true, scheduledCount: 0, cancelled: true });
        return;
      }
      scheduledCount += 1;
    }

    resolveResult({ permissionGranted: true, scheduledCount });
  };

  scheduleChain = scheduleChain.then(run).catch((err) => {
    rejectResult(err);
  });

  return resultPromise;
}
