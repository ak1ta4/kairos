import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  AiStatusResponse,
  ControlAuditEntry,
  ControlStatusResponse,
  DeviceSummary,
  ExpenseListResponse,
  FeedResponse,
  Reminder,
  Subscription,
  SubscriptionCalendarResponse,
  SubscriptionSummaryResponse,
  UserPreferences,
} from '../types';

// Sensitive application data stays in memory for the lifetime of the process.
// Only legacy persisted versions are referenced here so they can be purged.
const LEGACY_PERSISTED_CACHE_PREFIX = 'kairos_cache_v1:';
const LEGACY_PERSISTED_DEVICES_KEY = 'kairos:devices:v1';

const memoryCache = new Map<string, unknown>();
let sessionEpoch = 0;

async function purgeLegacyPersistedCache(): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const legacyKeys = keys.filter(
      (key) =>
        key.startsWith(LEGACY_PERSISTED_CACHE_PREFIX) ||
        key === LEGACY_PERSISTED_DEVICES_KEY
    );
    if (legacyKeys.length > 0) {
      await AsyncStorage.multiRemove(legacyKeys);
    }
  } catch {
    // Retry later on clearAll if storage is temporarily unavailable.
  }
}

void purgeLegacyPersistedCache();

function readMemory<T>(key: string): T | null {
  const value = memoryCache.get(key);
  return value === undefined ? null : (value as T);
}

function writeMemory<T>(key: string, data: T, expectedEpoch?: number): boolean {
  if (expectedEpoch !== undefined && expectedEpoch !== sessionEpoch) {
    return false;
  }
  memoryCache.set(key, data);
  return true;
}

export const cache = {
  getEpoch: () => sessionEpoch,

  getSubscriptions: async () => readMemory<Subscription[]>('subscriptions'),
  setSubscriptions: async (data: Subscription[], expectedEpoch?: number) => {
    writeMemory('subscriptions', data, expectedEpoch);
  },

  getCalendar: async (month: string) =>
    readMemory<SubscriptionCalendarResponse>(`calendar:${month}`),
  setCalendar: async (
    month: string,
    data: SubscriptionCalendarResponse,
    expectedEpoch?: number
  ) => {
    writeMemory(`calendar:${month}`, data, expectedEpoch);
  },

  getReminders: async () => readMemory<Reminder[]>('reminders'),
  setReminders: async (data: Reminder[], expectedEpoch?: number) => {
    writeMemory('reminders', data, expectedEpoch);
  },

  getFeed: async () => readMemory<FeedResponse>('feed'),
  setFeed: async (data: FeedResponse) => {
    writeMemory('feed', data);
  },

  getControlStatus: async () =>
    readMemory<ControlStatusResponse>('control_status'),
  setControlStatus: async (data: ControlStatusResponse) => {
    writeMemory('control_status', data);
  },

  getControlAudit: async () =>
    readMemory<ControlAuditEntry[]>('control_audit'),
  setControlAudit: async (data: ControlAuditEntry[]) => {
    writeMemory('control_audit', data);
  },

  getPreferences: async () => readMemory<UserPreferences>('preferences'),
  setPreferences: async (data: UserPreferences) => {
    writeMemory('preferences', data);
  },

  getExpenses: async (month: string) =>
    readMemory<ExpenseListResponse>(`expenses:${month}`),
  setExpenses: async (
    month: string,
    data: ExpenseListResponse,
    expectedEpoch?: number
  ) => {
    writeMemory(`expenses:${month}`, data, expectedEpoch);
  },

  getSummary: async (month: string) =>
    readMemory<SubscriptionSummaryResponse>(`summary:${month}`),
  setSummary: async (
    month: string,
    data: SubscriptionSummaryResponse,
    expectedEpoch?: number
  ) => {
    writeMemory(`summary:${month}`, data, expectedEpoch);
  },

  getAiStatus: async () => readMemory<AiStatusResponse>('ai_status'),
  setAiStatus: async (data: AiStatusResponse) => {
    writeMemory('ai_status', data);
  },

  getDevices: async () => readMemory<DeviceSummary[]>('devices'),
  setDevices: async (data: DeviceSummary[]) => {
    writeMemory('devices', data);
  },

  async clearAll(): Promise<void> {
    sessionEpoch += 1;
    memoryCache.clear();
    await purgeLegacyPersistedCache();
  },
};
