import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  AiStatusResponse,
  ControlAuditEntry,
  ControlStatusResponse,
  ExpenseListResponse,
  FeedResponse,
  QuickNote,
  Reminder,
  Subscription,
  SubscriptionCalendarResponse,
  SubscriptionSummaryResponse,
  UserPreferences,
} from '../types';

const PREFIX = 'kairos_cache_v1:';

interface CacheEnvelope<T> {
  data: T;
  savedAt: string;
}

async function readCache<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(`${PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEnvelope<T>;
    return parsed?.data ?? null;
  } catch {
    return null;
  }
}

async function writeCache<T>(key: string, data: T): Promise<void> {
  try {
    const envelope: CacheEnvelope<T> = {
      data,
      savedAt: new Date().toISOString(),
    };
    await AsyncStorage.setItem(`${PREFIX}${key}`, JSON.stringify(envelope));
  } catch {
    // ignore storage quota / serialization errors
  }
}

export const cache = {
  getSubscriptions: () => readCache<Subscription[]>('subscriptions'),
  setSubscriptions: (data: Subscription[]) => writeCache('subscriptions', data),

  getCalendar: (month: string) =>
    readCache<SubscriptionCalendarResponse>(`calendar:${month}`),
  setCalendar: (month: string, data: SubscriptionCalendarResponse) =>
    writeCache(`calendar:${month}`, data),

  getReminders: () => readCache<Reminder[]>('reminders'),
  setReminders: (data: Reminder[]) => writeCache('reminders', data),

  getFeed: () => readCache<FeedResponse>('feed'),
  setFeed: (data: FeedResponse) => writeCache('feed', data),

  getNote: () => readCache<QuickNote>('quick_note'),
  setNote: (data: QuickNote) => writeCache('quick_note', data),

  getControlStatus: () => readCache<ControlStatusResponse>('control_status'),
  setControlStatus: (data: ControlStatusResponse) =>
    writeCache('control_status', data),

  getControlAudit: () => readCache<ControlAuditEntry[]>('control_audit'),
  setControlAudit: (data: ControlAuditEntry[]) =>
    writeCache('control_audit', data),

  getPreferences: () => readCache<UserPreferences>('preferences'),
  setPreferences: (data: UserPreferences) => writeCache('preferences', data),

  getExpenses: (month: string) =>
    readCache<ExpenseListResponse>(`expenses:${month}`),
  setExpenses: (month: string, data: ExpenseListResponse) =>
    writeCache(`expenses:${month}`, data),

  getSummary: (month: string) =>
    readCache<SubscriptionSummaryResponse>(`summary:${month}`),
  setSummary: (month: string, data: SubscriptionSummaryResponse) =>
    writeCache(`summary:${month}`, data),

  getAiStatus: () => readCache<AiStatusResponse>('ai_status'),
  setAiStatus: (data: AiStatusResponse) => writeCache('ai_status', data),

  async clearAll(): Promise<void> {
    try {
      const keys = await AsyncStorage.getAllKeys();
      const kairosKeys = keys.filter((k) => k.startsWith(PREFIX));
      if (kairosKeys.length > 0) {
        await AsyncStorage.multiRemove(kairosKeys);
      }
    } catch {
      // ignore storage errors on clear
    }
  },
};
