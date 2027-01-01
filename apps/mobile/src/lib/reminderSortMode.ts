import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  isReminderSortMode,
  reminderSortModeStorageKey,
  type ReminderSortMode,
} from './reminderOrder';

// Non-sensitive UI preference, scoped by server origin and user id so two
// accounts or servers on the same device never share their ordering mode.
export async function loadReminderSortMode(
  serverUrl: string,
  userId: number
): Promise<ReminderSortMode | null> {
  try {
    const raw = await AsyncStorage.getItem(
      reminderSortModeStorageKey(serverUrl, userId)
    );
    return isReminderSortMode(raw) ? raw : null;
  } catch {
    return null;
  }
}

export async function saveReminderSortMode(
  serverUrl: string,
  userId: number,
  mode: ReminderSortMode
): Promise<boolean> {
  try {
    await AsyncStorage.setItem(
      reminderSortModeStorageKey(serverUrl, userId),
      mode
    );
    return true;
  } catch {
    return false;
  }
}
