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

let scheduleEpoch = 0;

export function getNotificationEpoch(): number {
  return scheduleEpoch;
}

/**
 * Starts a new notification sync turn across all screens. Any earlier sync
 * still fetching or mid-scheduling sees an epoch mismatch and aborts without
 * cancelling the newer sync's notifications.
 */
export function beginNotificationSync(): number {
  scheduleEpoch += 1;
  return scheduleEpoch;
}

export async function cancelScheduledNotifications(): Promise<void> {
  scheduleEpoch += 1;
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
  expectedEpoch?: number,
  isSessionValid?: () => boolean
): Promise<ScheduleResult> {
  const startEpoch = scheduleEpoch;
  const isStillValid = (): boolean =>
    scheduleEpoch === startEpoch &&
    (expectedEpoch === undefined || scheduleEpoch === expectedEpoch) &&
    (isSessionValid === undefined || isSessionValid());

  if (!isStillValid()) {
    return { permissionGranted: false, scheduledCount: 0, cancelled: true };
  }

  const granted = await ensureNotificationPermissions();
  if (!isStillValid()) {
    return { permissionGranted: false, scheduledCount: 0, cancelled: true };
  }
  if (!granted) {
    return { permissionGranted: false, scheduledCount: 0 };
  }

  await Notifications.cancelAllScheduledNotificationsAsync();
  if (!isStillValid()) {
    return { permissionGranted: true, scheduledCount: 0, cancelled: true };
  }

  let scheduledCount = 0;
  const ownNotificationIds: string[] = [];

  for (const sub of subscriptions) {
    if (!isStillValid()) {
      await cancelOwnNotifications(ownNotificationIds);
      return { permissionGranted: true, scheduledCount: 0, cancelled: true };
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
    if (!isStillValid()) {
      await cancelOwnNotifications(ownNotificationIds);
      return { permissionGranted: true, scheduledCount: 0, cancelled: true };
    }
    scheduledCount += 1;
  }

  for (const rem of reminders) {
    if (!isStillValid()) {
      await cancelOwnNotifications(ownNotificationIds);
      return { permissionGranted: true, scheduledCount: 0, cancelled: true };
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
    if (!isStillValid()) {
      await cancelOwnNotifications(ownNotificationIds);
      return { permissionGranted: true, scheduledCount: 0, cancelled: true };
    }
    scheduledCount += 1;
  }

  return { permissionGranted: true, scheduledCount };
}
