import {
  DraggableReminder,
  ReminderDropIndicator,
  useReminderDrag,
} from '../components/DraggableReminder';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { Ionicons } from '@expo/vector-icons';
import {
  api,
  getSessionEpoch,
  getSessionSnapshot,
  getStoredServerUrl,
} from '../lib/api';
import { cache } from '../lib/cache';
import { copyText } from '../lib/clipboard';
import {
  beginNotificationSync,
  getNotificationEpoch,
  scheduleLocalNotifications,
} from '../lib/notifications';
import {
  isSameMobileSession,
  rollbackReorderPositions,
  shouldApplyRemindersLoad,
  type MobileSessionGuard,
} from '../lib/reminderSync';
import {
  dueDateToLocalYMD,
  filterReminders,
  formatLocalYMD,
  formatMonthTitle,
  formatShortLocalYMD,
  getCalendarMonthCells,
  moveVisibleReminder,
  defaultReminderDate,
  orderReminders,
  parseLocalYMD,
  shiftMonth,
  todayLocalYMD,
  type ReminderSortMode,
} from '../lib/reminderOrder';
import { loadReminderSortMode, saveReminderSortMode } from '../lib/reminderSortMode';
import { useTheme } from '../theme';
import { GlassButton, GlassCard, GlassSegmentedControl } from '../components/Glass';
import { BrandIcon } from '../components/BrandIcon';
import type { Reminder, Subscription } from '../types';

interface RemindersScreenProps {
  userId: number;
  onChanged: () => void;
  quickAddSignal?: number;
  topInset?: number;
  bottomInset?: number;
}

type ReminderFilter = 'pending' | 'all' | 'done';
type PriorityChoice = 'high' | 'medium' | 'low';

const WEEKDAY_LABELS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'] as const;

function daysUntil(ymd: string): number {
  const [y, m, d] = ymd.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return 999;
  const now = new Date();
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const targetUtc = Date.UTC(y, m - 1, d);
  return Math.round((targetUtc - todayUtc) / 86_400_000);
}

function daysBadgeText(days: number): string {
  if (days <= 0) return 'Hoy';
  if (days === 1) return 'Mañana';
  return `en ${days}d`;
}

function formatEurEs(value: number): string {
  const fixed = Math.abs(value).toFixed(2).replace('.', ',');
  const [intPart, decPart] = fixed.split(',');
  const withDots = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${value < 0 ? '-' : ''}${withDots},${decPart} €`;
}

function priorityChoiceToNum(choice: PriorityChoice): number {
  if (choice === 'high') return 5;
  if (choice === 'low') return 1;
  return 3;
}

function priorityLabel(p: number): { label: string; level: PriorityChoice } {
  if (p >= 4) return { label: 'Alta', level: 'high' };
  if (p <= 2) return { label: 'Baja', level: 'low' };
  return { label: 'Media', level: 'medium' };
}

function DateField({
  value,
  open,
  onToggle,
  onChange,
  hideCalendar = false,
}: {
  value: string | null;
  open: boolean;
  onToggle: () => void;
  onChange: (ymd: string | null) => void;
  hideCalendar?: boolean;
}) {
  const { theme } = useTheme();
  const label = value ? formatShortLocalYMD(value, todayLocalYMD()) : 'Fecha';

  return (
    <View style={styles.dateField}>
      <View style={styles.dateRow}>
        <View style={styles.dateTriggerWrap}>
          <Pressable
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              onToggle();
            }}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            accessibilityLabel={value ? `Cambiar fecha, ${label}` : 'Elegir fecha'}
            style={({ pressed }) => [
              styles.dateTrigger,
              {
                backgroundColor: value ? theme.accentSoft : theme.glassFillSubtle,
                borderColor: value ? theme.accentBorder : theme.glassBorderSubtle,
                opacity: pressed ? 0.72 : 1,
              },
            ]}
          >
            <Ionicons
              name="calendar-outline"
              size={13}
              color={value ? theme.accent : theme.textSecondary}
            />
            <Text
              style={[
                styles.dateTriggerText,
                { color: value ? theme.accent : theme.textSecondary },
              ]}
            >
              {label}
            </Text>
          </Pressable>
        </View>
        {value ? (
          <Pressable
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              onChange(null);
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Quitar fecha"
            style={({ pressed }) => [styles.dateClear, { opacity: pressed ? 0.55 : 1 }]}
          >
            <Ionicons name="close" size={14} color={theme.textTertiary} />
          </Pressable>
        ) : null}
      </View>
      {open && !hideCalendar ? <MiniCalendar value={value} onChange={onChange} /> : null}
    </View>
  );
}

function MiniCalendar({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (ymd: string) => void;
}) {
  const { theme } = useTheme();
  const initial = parseLocalYMD(value) ?? new Date();
  const [visibleYear, setVisibleYear] = useState(initial.getFullYear());
  const [visibleMonth, setVisibleMonth] = useState(initial.getMonth());
  const today = todayLocalYMD();

  useEffect(() => {
    if (!value) return;
    const selected = parseLocalYMD(value);
    if (!selected) return;
    setVisibleYear(selected.getFullYear());
    setVisibleMonth(selected.getMonth());
  }, [value]);

  const cells = useMemo(
    () => getCalendarMonthCells(visibleYear, visibleMonth),
    [visibleYear, visibleMonth]
  );

  const goMonth = (delta: number) => {
    const next = shiftMonth(visibleYear, visibleMonth, delta);
    Haptics.selectionAsync().catch(() => {});
    setVisibleYear(next.year);
    setVisibleMonth(next.monthIndex);
  };

  return (
    <View
      style={[
        styles.calendarBox,
        {
          backgroundColor: theme.inputFill,
          borderColor: theme.glassBorderSubtle,
        },
      ]}
    >
      <View style={styles.calendarHeader}>
        <Pressable
          onPress={() => goMonth(-1)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Mes anterior"
          style={({ pressed }) => [styles.calendarNav, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="chevron-back" size={16} color={theme.text} />
        </Pressable>
        <Text style={[styles.calendarTitle, { color: theme.text }]}>
          {formatMonthTitle(visibleYear, visibleMonth)}
        </Text>
        <Pressable
          onPress={() => goMonth(1)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Mes siguiente"
          style={({ pressed }) => [styles.calendarNav, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="chevron-forward" size={16} color={theme.text} />
        </Pressable>
      </View>
      <View style={styles.calendarWeekRow}>
        {WEEKDAY_LABELS.map((label) => (
          <Text
            key={label}
            style={[styles.calendarWeekday, { color: theme.textTertiary }]}
          >
            {label}
          </Text>
        ))}
      </View>
      <View style={styles.calendarGrid}>
        {cells.map((cell, index) => {
          if (!cell) {
            return <View key={`empty-${index}`} style={styles.calendarCell} />;
          }
          const selected = value === cell.ymd;
          const isToday = today === cell.ymd;
          return (
            <Pressable
              key={cell.ymd}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                onChange(cell.ymd);
              }}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`${cell.day} de ${formatMonthTitle(
                visibleYear,
                visibleMonth
              )}`}
              style={({ pressed }) => [
                styles.calendarCell,
                selected && {
                  backgroundColor: theme.accent,
                  borderColor: theme.accent,
                },
                !selected &&
                  isToday && {
                    borderColor: theme.accentBorder,
                  },
                pressed && { opacity: 0.7 },
              ]}
            >
              <Text
                style={[
                  styles.calendarDay,
                  {
                    color: selected
                      ? theme.accentText
                      : isToday
                        ? theme.accent
                        : theme.text,
                  },
                ]}
              >
                {cell.day}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function RemindersScreen({
  userId,
  onChanged,
  quickAddSignal = 0,
  topInset = 0,
  bottomInset = 96,
}: RemindersScreenProps) {
  const { theme } = useTheme();
  const currentMonth = useMemo(() => formatLocalYMD(new Date()).slice(0, 7), []);
  const today = todayLocalYMD();

  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [upcomingSubs, setUpcomingSubs] = useState<Subscription[]>([]);
  const [serverUrl, setServerUrl] = useState('');

  const [copiedFeed, setCopiedFeed] = useState(false);

  // Filter, sorting & composer state
  const [filter, setFilter] = useState<ReminderFilter>('pending');
  const [sortMode, setSortMode] = useState<ReminderSortMode>('manual');
  const [orderFeedback, setOrderFeedback] = useState<string | null>(null);
  const [newText, setNewText] = useState('');
  const [newPriority, setNewPriority] = useState<PriorityChoice>('medium');
  const [newDate, setNewDate] = useState(defaultReminderDate);
  const [newDateOpen, setNewDateOpen] = useState(false);
  const [adding, setAdding] = useState(false);

  // Inline reminder editor state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editText, setEditText] = useState('');
  const [editDate, setEditDate] = useState<string | null>(null);
  const [editPickerOpen, setEditPickerOpen] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Notifications & loading state
  const [scheduledCount, setScheduledCount] = useState<number | null>(null);
  const [syncingNotifs, setSyncingNotifs] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollHeightRef = useRef(0);
  const remindersSectionYRef = useRef(0);
  const listCardYRef = useRef(0);
  const rowLayoutsRef = useRef<Record<number, { y: number; height: number }>>({});
  const keyboardHeightRef = useRef(0);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const lastQuickAddRef = useRef(quickAddSignal);
  const remindersRef = useRef<Reminder[]>([]);
  const mountedRef = useRef(true);
  const userIdRef = useRef(userId);
  const dataVersionRef = useRef(0);
  const serverLoadVersionRef = useRef(0);
  const loadRequestRef = useRef(0);
  const pendingReordersRef = useRef(0);
  const pendingRefreshRef = useRef(false);
  const sortModeTouchedRef = useRef(false);
  const reorderRequestRef = useRef(0);
  const reorderChainRef = useRef<Promise<void>>(Promise.resolve());
  const reorderBackupRef = useRef<Reminder[] | null>(null);

  const captureSessionGuard = useCallback(
    (): MobileSessionGuard => ({
      userId: userIdRef.current,
      apiEpoch: getSessionEpoch(),
      cacheEpoch: cache.getEpoch(),
    }),
    []
  );

  const isSessionValid = useCallback(
    (guard: MobileSessionGuard): boolean =>
      isSameMobileSession(guard, captureSessionGuard(), true),
    [captureSessionGuard]
  );

  const isSessionCurrent = useCallback(
    (guard: MobileSessionGuard): boolean =>
      mountedRef.current && isSessionValid(guard),
    [isSessionValid]
  );

  useEffect(() => {
    if (userIdRef.current !== userId) {
      userIdRef.current = userId;
      dataVersionRef.current += 1;
      serverLoadVersionRef.current = 0;
      loadRequestRef.current += 1;
      pendingReordersRef.current = 0;
      pendingRefreshRef.current = false;
      reorderRequestRef.current += 1;
      reorderBackupRef.current = null;
      remindersRef.current = [];
      setReminders([]);
      setUpcomingSubs([]);
      setOrderFeedback(null);
      setEditingId(null);
    }
  }, [userId]);

  useEffect(() => {
    remindersRef.current = reminders;
  }, [reminders]);

  useEffect(() => {
    mountedRef.current = true;
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      const h = e.endCoordinates?.height ?? 0;
      keyboardHeightRef.current = h;
      setKeyboardHeight(h);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      keyboardHeightRef.current = 0;
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!serverUrl) return;
    let active = true;
    void loadReminderSortMode(serverUrl, userId).then((stored) => {
      if (active && stored && !sortModeTouchedRef.current) setSortMode(stored);
    });
    return () => {
      active = false;
    };
  }, [serverUrl, userId]);

  useEffect(() => {
    getStoredServerUrl()
      .then(setServerUrl)
      .catch(() => {});
    Notifications.getAllScheduledNotificationsAsync()
      .then((list) => setScheduledCount(list.length))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (quickAddSignal > lastQuickAddRef.current) {
      lastQuickAddRef.current = quickAddSignal;
      inputRef.current?.focus();
    }
  }, [quickAddSignal]);

  const deriveUpcoming7d = useCallback((subs: Subscription[]): Subscription[] => {
    return subs
      .filter((s) => {
        if (s.status !== 'active' && s.status !== 'trial') return false;
        const diff = daysUntil(s.next_charge_date);
        return diff >= 0 && diff <= 7;
      })
      .sort((a, b) => a.next_charge_date.localeCompare(b.next_charge_date));
  }, []);

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (pendingReordersRef.current > 0) {
        pendingRefreshRef.current = true;
        if (isRefresh) setRefreshing(false);
        return;
      }
      const loadSession = captureSessionGuard();
      const loadId = ++loadRequestRef.current;
      const startedVersion = dataVersionRef.current;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);

      if (!isRefresh) {
        const [cachedRem, cachedSummary, cachedSubs] = await Promise.all([
          cache.getReminders(),
          cache.getSummary(currentMonth),
          cache.getSubscriptions(),
        ]);
        const sessionActive = isSessionCurrent(loadSession);
        if (!sessionActive) return;
        if (
          cachedRem &&
          shouldApplyRemindersLoad({
            sessionActive,
            loadId,
            latestLoadId: loadRequestRef.current,
            startedVersion,
            currentVersion: dataVersionRef.current,
            pendingReorders: pendingReordersRef.current,
          })
        ) {
          remindersRef.current = cachedRem;
          setReminders(cachedRem);
          setLoading(false);
        }
        if (loadId === loadRequestRef.current) {
          if (cachedSummary?.upcoming_7d) {
            setUpcomingSubs(cachedSummary.upcoming_7d);
          } else if (cachedSubs) {
            setUpcomingSubs(deriveUpcoming7d(cachedSubs));
          }
        }
      }

      try {
        const [remList, summaryData, subsData] = await Promise.all([
          api.getReminders(),
          api.getSummary(currentMonth).catch(() => null),
          api.getSubscriptions().catch(() => null),
        ]);
        const sessionActive = isSessionCurrent(loadSession);
        if (!sessionActive) return;
        if (
          shouldApplyRemindersLoad({
            sessionActive,
            loadId,
            latestLoadId: loadRequestRef.current,
            startedVersion,
            currentVersion: dataVersionRef.current,
            pendingReorders: pendingReordersRef.current,
          })
        ) {
          const nextVersion = ++dataVersionRef.current;
          serverLoadVersionRef.current = nextVersion;
          remindersRef.current = remList;
          setReminders(remList);
          cache.setReminders(remList, loadSession.cacheEpoch).catch(() => {});
        } else if (
          loadId === loadRequestRef.current &&
          pendingReordersRef.current > 0
        ) {
          pendingRefreshRef.current = true;
        }
        if (loadId === loadRequestRef.current) {
          if (summaryData) {
            setUpcomingSubs(summaryData.upcoming_7d ?? []);
            cache
              .setSummary(currentMonth, summaryData, loadSession.cacheEpoch)
              .catch(() => {});
          } else if (subsData) {
            setUpcomingSubs(deriveUpcoming7d(subsData));
          }
          if (subsData) {
            cache
              .setSubscriptions(subsData, loadSession.cacheEpoch)
              .catch(() => {});
          }
          setOffline(false);
        }
      } catch {
        if (isSessionCurrent(loadSession) && loadId === loadRequestRef.current) {
          setOffline(true);
        }
      } finally {
        if (isSessionCurrent(loadSession) && loadId === loadRequestRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [captureSessionGuard, currentMonth, deriveUpcoming7d, isSessionCurrent]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleCopyFeedUrl() {
    const base = serverUrl || (await getStoredServerUrl().catch(() => ''));
    const url = `${base}/api/feed/text`;
    Haptics.selectionAsync().catch(() => {});
    const res = await copyText(url).catch(() => 'shared');
    if (res === 'copied') {
      setCopiedFeed(true);
      setTimeout(() => setCopiedFeed(false), 1800);
    }
  }

  async function handleAdd() {
    if (!newText.trim() || adding) return;
    const session = captureSessionGuard();
    setAdding(true);
    try {
      const created = await api.createReminder({
        text: newText.trim(),
        due_at: newDate ?? null,
        show_in_feed: true,
        priority: priorityChoiceToNum(newPriority),
      });
      if (!isSessionCurrent(session)) return;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      const next = [...remindersRef.current, created];
      dataVersionRef.current += 1;
      remindersRef.current = next;
      setReminders(next);
      cache.setReminders(next, session.cacheEpoch).catch(() => {});
      setNewText('');
      setNewDate(defaultReminderDate());
      setNewDateOpen(false);
      onChanged();
    } catch {
      if (isSessionCurrent(session)) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      }
    } finally {
      if (isSessionCurrent(session)) setAdding(false);
    }
  }

  async function toggleDone(item: Reminder) {
    const session = captureSessionGuard();
    const nextDone = !item.done;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    const next = remindersRef.current.map((r) =>
      r.id === item.id ? { ...r, done: nextDone } : r
    );
    dataVersionRef.current += 1;
    remindersRef.current = next;
    setReminders(next);
    cache.setReminders(next, session.cacheEpoch).catch(() => {});
    try {
      await api.updateReminder(item.id, { done: nextDone });
      if (isSessionCurrent(session)) onChanged();
    } catch {
      if (!isSessionCurrent(session)) return;
      const restored = remindersRef.current.map((r) =>
        r.id === item.id ? { ...r, done: item.done } : r
      );
      dataVersionRef.current += 1;
      remindersRef.current = restored;
      setReminders(restored);
      cache.setReminders(restored, session.cacheEpoch).catch(() => {});
    }
  }

  async function handleDelete(id: number) {
    const session = captureSessionGuard();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    const backup = remindersRef.current;
    const next = backup.filter((r) => r.id !== id);
    dataVersionRef.current += 1;
    remindersRef.current = next;
    if (editingId === id) {
      setEditingId(null);
      setEditText('');
      setEditDate(null);
      setEditPickerOpen(false);
      setEditError(null);
    }
    setReminders(next);
    cache.setReminders(next, session.cacheEpoch).catch(() => {});
    try {
      await api.deleteReminder(id);
      if (isSessionCurrent(session)) onChanged();
    } catch {
      if (!isSessionCurrent(session)) return;
      dataVersionRef.current += 1;
      remindersRef.current = backup;
      setReminders(backup);
      cache.setReminders(backup, session.cacheEpoch).catch(() => {});
    }
  }

  function startEdit(item: Reminder) {
    Haptics.selectionAsync().catch(() => {});
    setEditingId(item.id);
    setEditText(item.text);
    setEditDate(dueDateToLocalYMD(item.due_at));
    setEditPickerOpen(false);
    setEditError(null);
  }

  function cancelEdit() {
    if (savingEdit) return;
    setEditingId(null);
    setEditText('');
    setEditDate(null);
    setEditPickerOpen(false);
    setEditError(null);
  }

  async function handleSaveEdit(item: Reminder) {
    const trimmed = editText.trim();
    if (!trimmed || savingEdit) return;
    const session = captureSessionGuard();
    setSavingEdit(true);
    setEditError(null);
    try {
      const updated = await api.updateReminder(item.id, {
        text: trimmed,
        ...(editDate === dueDateToLocalYMD(item.due_at) ? {} : { due_at: editDate }),
      });
      if (!isSessionCurrent(session)) return;
      const next = remindersRef.current.map((r) =>
        r.id === item.id ? { ...r, ...updated } : r
      );
      dataVersionRef.current += 1;
      remindersRef.current = next;
      setReminders(next);
      cache.setReminders(next, session.cacheEpoch).catch(() => {});
      setEditingId(null);
      setEditText('');
      setEditDate(null);
      setEditPickerOpen(false);
      setEditError(null);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onChanged();
    } catch {
      if (isSessionCurrent(session)) {
        setEditError('No se pudo guardar. Inténtalo de nuevo.');
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      }
    } finally {
      if (isSessionCurrent(session)) setSavingEdit(false);
    }
  }

  async function handleSortModeChange(next: ReminderSortMode) {
    sortModeTouchedRef.current = true;
    setSortMode(next);
    setOrderFeedback(null);
    const url = serverUrl || (await getStoredServerUrl().catch(() => ''));
    const saved = url && (await saveReminderSortMode(url, userId, next));
    if (!saved && mountedRef.current) {
      setOrderFeedback('El modo no se pudo guardar en este dispositivo.');
    }
  }

  function handleMove(id: number, destination: number) {
    if (sortMode !== 'manual' || editingId !== null) return;
    const current = remindersRef.current;
    const ordered = orderReminders(current, 'manual');
    const visible = filterReminders(ordered, filter);
    const plan = moveVisibleReminder(
      current,
      visible,
      visible.findIndex((r) => r.id === id),
      destination
    );
    if (!plan) return;
    const moveGuard = captureSessionGuard();
    const moveSession = getSessionSnapshot();
    Haptics.selectionAsync().catch(() => {});
    setOrderFeedback(null);
    const moveVersion = ++dataVersionRef.current;
    remindersRef.current = plan.reminders;
    setReminders(plan.reminders);
    cache.setReminders(plan.reminders, moveGuard.cacheEpoch).catch(() => {});
    if (!reorderBackupRef.current) reorderBackupRef.current = current;
    const requestId = ++reorderRequestRef.current;
    pendingReordersRef.current += 1;
    reorderChainRef.current = reorderChainRef.current
      .then(async () => {
        try {
          if (!isSessionCurrent(moveGuard) || requestId !== reorderRequestRef.current) {
            return;
          }
          try {
            await api.reorderReminders(plan.ids, moveSession);
            if (!isSessionCurrent(moveGuard)) return;
            dataVersionRef.current += 1;
            if (requestId !== reorderRequestRef.current) {
              reorderBackupRef.current = plan.reminders;
            } else {
              onChanged();
              reorderBackupRef.current = null;
              setOrderFeedback(null);
            }
          } catch {
            if (!isSessionCurrent(moveGuard) || requestId !== reorderRequestRef.current) {
              return;
            }
            const previousSnapshot = reorderBackupRef.current ?? current;
            reorderBackupRef.current = null;
            dataVersionRef.current += 1;
            const restored = rollbackReorderPositions(
              remindersRef.current,
              previousSnapshot,
              moveVersion,
              serverLoadVersionRef.current
            );
            remindersRef.current = restored;
            setReminders(restored);
            setOrderFeedback('No se pudo guardar el orden. Se restauró el anterior.');
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
              () => {}
            );
            cache.setReminders(restored, moveGuard.cacheEpoch).catch(() => {});
          }
        } finally {
          if (isSessionCurrent(moveGuard)) {
            pendingReordersRef.current = Math.max(0, pendingReordersRef.current - 1);
            if (pendingReordersRef.current === 0 && pendingRefreshRef.current) {
              pendingRefreshRef.current = false;
              void loadData(true);
            }
          }
        }
      })
      .catch(() => {});
  }

  async function handleSyncNotifications() {
    if (syncingNotifs) return;
    const session = captureSessionGuard();
    const notifSessionEpoch = getNotificationEpoch();
    const notifSeq = beginNotificationSync();
    setSyncingNotifs(true);
    setSyncMessage(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      const subs = await api.getSubscriptions();
      if (!isSessionValid(session)) return;
      const res = await scheduleLocalNotifications(
        subs,
        remindersRef.current,
        notifSeq,
        () => isSessionValid(session),
        notifSessionEpoch
      );
      if (!isSessionCurrent(session) || res.cancelled) return;
      if (!res.permissionGranted) {
        setSyncMessage('Permiso de notificaciones denegado en iOS.');
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(
          () => {}
        );
      } else {
        setScheduledCount(res.scheduledCount);
        setSyncMessage(`${res.scheduledCount} avisos programados en iOS.`);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
          () => {}
        );
      }
    } catch {
      if (isSessionCurrent(session)) {
        setSyncMessage('No se pudieron sincronizar los avisos.');
      }
    } finally {
      if (isSessionCurrent(session)) {
        setSyncingNotifs(false);
      }
    }
  }

  const pendingCount = useMemo(
    () => reminders.filter((r) => !r.done).length,
    [reminders]
  );
  const doneCount = useMemo(() => reminders.filter((r) => r.done).length, [reminders]);

  const filteredReminders = useMemo(() => {
    return filterReminders(orderReminders(reminders, sortMode), filter);
  }, [reminders, filter, sortMode]);

  const drag = useReminderDrag(filteredReminders);
  const priorityColorFor = (level: PriorityChoice) => {
    if (level === 'high') return theme.gruvRed;
    if (level === 'medium') return theme.accent;
    return theme.gruvAqua;
  };

  const scrollRowIntoView = useCallback((id: number) => {
    const row = rowLayoutsRef.current[id];
    if (!row) return;
    const visible = scrollHeightRef.current;
    const rowTop = remindersSectionYRef.current + listCardYRef.current + 4 + row.y;
    const rowBottom = rowTop + Math.max(row.height, 190);
    const targetY =
      visible > 0
        ? Math.max(0, rowBottom - visible + 28)
        : Math.max(0, rowTop - 80);
    scrollRef.current?.scrollTo({ y: targetY, animated: true });
  }, []);

  useEffect(() => {
    if (editingId === null || keyboardHeight <= 0) return;
    const timer = setTimeout(() => scrollRowIntoView(editingId), 120);
    return () => clearTimeout(timer);
  }, [editingId, keyboardHeight, scrollRowIntoView]);

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={0}
    >
      <ScrollView
        ref={scrollRef}
        onLayout={(e) => {
          scrollHeightRef.current = e.nativeEvent.layout.height;
        }}
        scrollEnabled={!drag.isDragging}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: topInset,
            paddingBottom: keyboardHeight > 0 ? 32 : bottomInset + 24,
          },
        ]}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        onScrollBeginDrag={() => Keyboard.dismiss()}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadData(true)}
            tintColor={theme.accent}
            progressViewOffset={topInset}
          />
        }
      >
        {/* Clean Apple-Style Header */}
        <View style={styles.titleRow}>
          <Text style={[styles.largeTitle, { color: theme.text }]}>Avisos</Text>
          <View style={styles.headerRightGroup}>
            {offline && (
              <View
                style={[
                  styles.offlineBadge,
                  {
                    backgroundColor: theme.glassFillSubtle,
                    borderColor: theme.glassBorder,
                  },
                ]}
              >
                <Ionicons name="cloud-offline-outline" size={12} color={theme.warning} />
                <Text style={[styles.offlineBadgeText, { color: theme.textSecondary }]}>
                  Offline
                </Text>
              </View>
            )}
            <Pressable
              onPress={handleCopyFeedUrl}
              accessibilityLabel="Copiar URL de feed"
              style={({ pressed }) => [
                styles.headerIconCircle,
                {
                  backgroundColor: theme.glassFillSubtle,
                  borderColor: theme.glassBorder,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <Ionicons
                name={copiedFeed ? 'checkmark' : 'link-outline'}
                size={16}
                color={copiedFeed ? theme.gruvGreen : theme.textSecondary}
              />
            </Pressable>
            <Pressable
              onPress={handleSyncNotifications}
              disabled={syncingNotifs}
              accessibilityLabel="Sincronizar avisos iOS"
              style={({ pressed }) => [
                styles.headerIconCircle,
                {
                  backgroundColor: theme.glassFillSubtle,
                  borderColor: theme.glassBorder,
                  opacity: syncingNotifs ? 0.5 : pressed ? 0.72 : 1,
                },
              ]}
            >
              <Ionicons
                name="notifications-outline"
                size={16}
                color={theme.textSecondary}
              />
            </Pressable>
          </View>
        </View>

        {syncMessage ? (
          <Text style={[styles.syncMessage, { color: theme.textSecondary }]}>
            {syncMessage}
          </Text>
        ) : null}

        {/* ==================== SECTION 1: PRÓXIMOS COBROS (7 DÍAS — only if present) ==================== */}
        {upcomingSubs.length > 0 && (
          <Animated.View
            entering={FadeInDown.delay(45).springify().damping(18).stiffness(160)}
            style={styles.sectionBlock}
          >
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.groupTitle, { color: theme.textTertiary }]}>
                PRÓXIMOS COBROS (7 DÍAS)
              </Text>
              <Text style={[styles.sectionCountMeta, { color: theme.textSecondary }]}>
                {upcomingSubs.length} {upcomingSubs.length === 1 ? 'cobro' : 'cobros'}
              </Text>
            </View>

            <GlassCard radius={20} contentStyle={styles.groupedCard}>
              {upcomingSubs.map((sub, idx) => {
                const days = daysUntil(sub.next_charge_date);
                const urgent = days <= 2;
                return (
                  <View
                    key={sub.id}
                    style={[
                      styles.upcomingSubRow,
                      idx > 0 && {
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: theme.separator,
                      },
                    ]}
                  >
                    <BrandIcon
                      name={sub.name}
                      domain={sub.domain}
                      color={sub.color}
                      size={32}
                      borderRadius={9}
                    />
                    <View style={styles.upcomingSubInfo}>
                      <Text
                        style={[styles.upcomingSubName, { color: theme.text }]}
                        numberOfLines={1}
                      >
                        {sub.name}
                      </Text>
                      <Text
                        style={[styles.upcomingSubDate, { color: theme.textTertiary }]}
                      >
                        {sub.next_charge_date}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.daysPill,
                        {
                          backgroundColor: urgent
                            ? theme.accentSoft
                            : theme.glassFillSubtle,
                          borderColor: urgent ? theme.accentBorder : theme.glassBorder,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.daysPillText,
                          { color: urgent ? theme.accent : theme.textSecondary },
                        ]}
                      >
                        {daysBadgeText(days)}
                      </Text>
                    </View>
                    <Text style={[styles.upcomingSubAmount, { color: theme.text }]}>
                      {formatEurEs(sub.amount_eur)}
                    </Text>
                  </View>
                );
              })}
            </GlassCard>
          </Animated.View>
        )}

        {/* ==================== SECTION 3: RECORDATORIOS ==================== */}
        <Animated.View
          onLayout={(e) => {
            remindersSectionYRef.current = e.nativeEvent.layout.y;
          }}
          entering={FadeInDown.delay(90).springify().damping(18).stiffness(160)}
          style={styles.sectionBlock}
        >
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.groupTitle, { color: theme.textTertiary }]}>
              RECORDATORIOS
            </Text>
          </View>

          {/* Segmented Filter Pills */}
          <GlassSegmentedControl<ReminderFilter>
            value={filter}
            onChange={setFilter}
            options={[
              { key: 'pending', label: `Activos (${pendingCount})` },
              { key: 'all', label: `Todos (${reminders.length})` },
              { key: 'done', label: `Hechos (${doneCount})` },
            ]}
          />

          {/* Manual / automatic priority order */}
          <View style={styles.orderBlock}>
            <GlassSegmentedControl<ReminderSortMode>
              value={sortMode}
              onChange={handleSortModeChange}
              options={[
                { key: 'manual', label: 'Manual' },
                { key: 'priority', label: 'Prioridad' },
              ]}
            />
            {sortMode === 'priority' ? (
              <Text style={[styles.orderHint, { color: theme.textTertiary }]}>
                Orden automático por prioridad. Tu orden manual se conserva.
              </Text>
            ) : (
              <Text style={[styles.orderHint, { color: theme.textTertiary }]}>
                Toca el texto para editar · mantén pulsado para mover.
              </Text>
            )}
            {orderFeedback ? (
              <Text style={[styles.orderHint, { color: theme.warning }]}>
                {orderFeedback}
              </Text>
            ) : null}
          </View>

          {/* Upgraded Composer Card */}
          <GlassCard radius={20} contentStyle={styles.composerCard}>
            <View style={styles.addRow}>
              <TextInput
                ref={inputRef}
                value={newText}
                onChangeText={setNewText}
                placeholder="Nuevo recordatorio..."
                placeholderTextColor={theme.textTertiary}
                onSubmitEditing={handleAdd}
                returnKeyType="done"
                style={[styles.addInput, { color: theme.text }]}
              />
              <Pressable
                onPress={handleAdd}
                disabled={adding || !newText.trim()}
                style={({ pressed }) => [
                  styles.addBtn,
                  {
                    backgroundColor: theme.accent,
                    opacity: !newText.trim() || adding ? 0.4 : pressed ? 0.85 : 1,
                    transform: [{ scale: pressed ? 0.94 : 1 }],
                  },
                ]}
                accessibilityLabel="Añadir recordatorio"
              >
                <Ionicons name="add" size={22} color={theme.accentText} />
              </Pressable>
            </View>

            {/* Prioridad y fecha */}
            <View style={[styles.composerMetaWrap, { borderTopColor: theme.separator }]}>
              <View style={styles.composerMetaRow}>
                <View style={styles.chipGroup}>
                  {(
                    [
                      { key: 'high', label: 'Alta', color: theme.gruvRed },
                      { key: 'medium', label: 'Media', color: theme.accent },
                      { key: 'low', label: 'Baja', color: theme.gruvAqua },
                    ] as const
                  ).map((p) => {
                    const active = newPriority === p.key;
                    return (
                      <Pressable
                        key={p.key}
                        onPress={() => {
                          Haptics.selectionAsync().catch(() => {});
                          setNewPriority(p.key);
                        }}
                        style={[
                          styles.metaChip,
                          {
                            backgroundColor: active
                              ? `${p.color}26`
                              : theme.glassFillSubtle,
                            borderColor: active ? p.color : theme.glassBorderSubtle,
                          },
                        ]}
                      >
                        <View style={[styles.priorityDot, { backgroundColor: p.color }]} />
                        <Text
                          style={[
                            styles.metaChipText,
                            { color: active ? p.color : theme.textSecondary },
                          ]}
                        >
                          {p.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <DateField
                  value={newDate}
                  open={newDateOpen}
                  hideCalendar
                  onToggle={() => setNewDateOpen((v) => !v)}
                  onChange={(ymd) => {
                    setNewDate(ymd);
                    setNewDateOpen(false);
                  }}
                />
              </View>

              {newDateOpen ? (
                <MiniCalendar
                  value={newDate}
                  onChange={(ymd) => {
                    setNewDate(ymd);
                    setNewDateOpen(false);
                  }}
                />
              ) : null}
            </View>
          </GlassCard>

          {/* Grouped Inset Reminders List */}
          {loading ? (
            <View style={styles.centerPad}>
              <ActivityIndicator color={theme.accent} size="large" />
            </View>
          ) : (
            <View
              onLayout={(e) => {
                listCardYRef.current = e.nativeEvent.layout.y;
              }}
            >
            <GlassCard
              radius={20}
              contentStyle={styles.listCard}
              allowOverflow={drag.isDragging}
            >
              {filteredReminders.length === 0 ? (
                <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                  {filter === 'pending'
                    ? 'Todo al día. No tienes recordatorios pendientes.'
                    : filter === 'done'
                      ? 'Todavía no has completado recordatorios.'
                      : 'No tienes recordatorios creados.'}
                </Text>
              ) : (
                filteredReminders.map((item, idx) => {
                  const pMeta = priorityLabel(item.priority);
                  const pColor = priorityColorFor(pMeta.level);
                  const isEditing = editingId === item.id;
                  const dueYMD = dueDateToLocalYMD(item.due_at);
                  const canMoveUp =
                    idx > 0 && filteredReminders[idx - 1]?.done === item.done;
                  const canMoveDown =
                    idx < filteredReminders.length - 1 &&
                    filteredReminders[idx + 1]?.done === item.done;
                  return (
                    <DraggableReminder
                      key={item.id}
                      drag={drag}
                      id={item.id}
                      index={idx}
                      dragEnabled={sortMode === 'manual' && editingId === null}
                      onDrop={handleMove}
                      onPressBody={!isEditing ? () => startEdit(item) : undefined}
                      onRowLayout={(layout) => {
                        rowLayoutsRef.current[item.id] = layout;
                      }}
                      leading={
                        !isEditing ? (
                          <Pressable
                            onPress={() => toggleDone(item)}
                            hitSlop={8}
                            style={[styles.checkWrap, styles.leadingCheck]}
                            accessibilityLabel={
                              item.done
                                ? `Marcar "${item.text}" como pendiente`
                                : `Completar "${item.text}"`
                            }
                          >
                            <Ionicons
                              name={
                                item.done ? 'checkmark-circle' : 'ellipse-outline'
                              }
                              size={24}
                              color={item.done ? theme.gruvGreen : pColor}
                            />
                          </Pressable>
                        ) : undefined
                      }
                    >
                      <View
                        style={[
                          styles.row,
                          isEditing && styles.rowEditing,
                          idx < filteredReminders.length - 1 && {
                            borderBottomWidth: StyleSheet.hairlineWidth,
                            borderBottomColor: theme.separator,
                          },
                        ]}
                      >
                        {isEditing ? (
                          <View style={styles.editPanel}>
                            <View style={styles.editHeader}>
                              <Text
                                style={[styles.editTitle, { color: theme.textSecondary }]}
                              >
                                EDITAR RECORDATORIO
                              </Text>
                            </View>
                            <TextInput
                              value={editText}
                              onChangeText={(t) => {
                                setEditText(t);
                                if (editError) setEditError(null);
                              }}
                              placeholder="Texto del recordatorio"
                              placeholderTextColor={theme.textTertiary}
                              onFocus={() => {
                                setTimeout(() => scrollRowIntoView(item.id), 160);
                              }}
                              autoFocus
                              returnKeyType="done"
                              onSubmitEditing={() => handleSaveEdit(item)}
                              style={[
                                styles.editInput,
                                {
                                  color: theme.text,
                                  backgroundColor: theme.inputFill,
                                  borderColor: theme.glassBorderSubtle,
                                },
                              ]}
                            />
                            <View style={styles.editDateSection}>
                              <DateField
                                value={editDate}
                                open={editPickerOpen}
                                onToggle={() => setEditPickerOpen((v) => !v)}
                                onChange={(ymd) => {
                                  setEditDate(ymd);
                                  setEditPickerOpen(false);
                                  if (editError) setEditError(null);
                                }}
                              />
                            </View>
                            {editError ? (
                              <Text style={[styles.editError, { color: theme.danger }]}>
                                {editError}
                              </Text>
                            ) : null}
                            <View style={styles.editActions}>
                              <Pressable
                                onPress={() => handleDelete(item.id)}
                                disabled={savingEdit}
                                hitSlop={6}
                                accessibilityRole="button"
                                accessibilityLabel={`Eliminar "${item.text}"`}
                                style={({ pressed }) => [
                                  styles.editDeleteBtn,
                                  {
                                    backgroundColor: theme.dangerSoft,
                                    borderColor: theme.danger,
                                    opacity: savingEdit ? 0.45 : pressed ? 0.72 : 1,
                                  },
                                ]}
                              >
                                <Ionicons
                                  name="trash-outline"
                                  size={16}
                                  color={theme.danger}
                                />
                                <Text
                                  style={[styles.editDeleteText, { color: theme.danger }]}
                                >
                                  Eliminar
                                </Text>
                              </Pressable>
                              <GlassButton
                                label="Cancelar"
                                compact
                                disabled={savingEdit}
                                style={styles.editActionBtn}
                                onPress={cancelEdit}
                              />
                              <GlassButton
                                label={savingEdit ? 'Guardando...' : 'Guardar'}
                                icon="checkmark"
                                variant="primary"
                                compact
                                disabled={savingEdit || !editText.trim()}
                                style={styles.editActionBtn}
                                onPress={() => handleSaveEdit(item)}
                              />
                            </View>
                          </View>
                        ) : (
                          <View
                            style={styles.rowBody}
                            accessible
                            accessibilityRole="button"
                            accessibilityLabel={item.text}
                            accessibilityHint="Toca para editar o eliminar. En modo Manual, mantén pulsado para mover."
                            accessibilityActions={[
                              ...(sortMode === 'manual' && canMoveUp
                                ? [{ name: 'increment', label: 'Subir' }]
                                : []),
                              ...(sortMode === 'manual' && canMoveDown
                                ? [{ name: 'decrement', label: 'Bajar' }]
                                : []),
                            ]}
                            onAccessibilityAction={({ nativeEvent }) => {
                              if (
                                sortMode === 'manual' &&
                                nativeEvent.actionName === 'increment' &&
                                canMoveUp
                              )
                                handleMove(item.id, idx - 1);
                              if (
                                sortMode === 'manual' &&
                                nativeEvent.actionName === 'decrement' &&
                                canMoveDown
                              )
                                handleMove(item.id, idx + 1);
                            }}
                          >
                            <Text
                              style={[
                                styles.rowText,
                                {
                                  color: item.done ? theme.textTertiary : theme.text,
                                  textDecorationLine: item.done
                                    ? 'line-through'
                                    : 'none',
                                },
                              ]}
                            >
                              {item.text}
                            </Text>
                            <View style={styles.rowMetaLine}>
                              <View
                                style={[
                                  styles.rowPriorityBadge,
                                  { backgroundColor: `${pColor}22` },
                                ]}
                              >
                                <Text
                                  style={[styles.rowPriorityText, { color: pColor }]}
                                >
                                  {pMeta.label}
                                </Text>
                              </View>
                              {dueYMD ? (
                                <Text
                                  style={[
                                    styles.rowMeta,
                                    { color: theme.textSecondary },
                                  ]}
                                >
                                  {formatShortLocalYMD(dueYMD, today)}
                                </Text>
                              ) : null}
                            </View>
                          </View>
                        )}
                      </View>
                    </DraggableReminder>
                  );
                })
              )}
              {filteredReminders.length > 0 ? (
                <ReminderDropIndicator drag={drag} />
              ) : null}
            </GlassCard>
            </View>
          )}

          {/* Sleek iOS Notifications Sync Pill */}
          <GlassButton
            label={
              syncingNotifs
                ? 'Programando avisos...'
                : scheduledCount !== null
                  ? `Programar avisos iOS (${scheduledCount} activos)`
                  : 'Programar avisos iOS'
            }
            icon="notifications-outline"
            onPress={handleSyncNotifications}
            disabled={syncingNotifs}
          />
        </Animated.View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
    gap: 16,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  largeTitle: {
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -1,
  },
  offlineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  offlineBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  notifPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  notifPillText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  syncMessage: {
    fontSize: 12,
    textAlign: 'center',
    marginTop: -8,
  },
  sectionBlock: {
    gap: 8,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 2,
  },
  groupTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  sectionCountMeta: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  sectionActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  miniActionText: {
    fontSize: 11,
    fontWeight: '700',
  },
  orderBlock: {
    gap: 4,
  },
  orderHint: {
    fontSize: 11,
    lineHeight: 15,
    paddingHorizontal: 4,
  },
  // Section 2: Próximos cobros (7 días)
  groupedCard: {
    padding: 0,
  },
  compactEmptyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  compactEmptyText: {
    fontSize: 13,
    flex: 1,
  },
  upcomingSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  upcomingSubInfo: {
    flex: 1,
    gap: 1,
  },
  upcomingSubName: {
    fontSize: 14,
    fontWeight: '600',
  },
  upcomingSubDate: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  daysPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  daysPillText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  upcomingSubAmount: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  // Section 3: Recordatorios Composer + List
  composerCard: {
    padding: 0,
  },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 8,
    paddingLeft: 14,
    gap: 10,
  },
  addInput: {
    flex: 1,
    minHeight: 40,
    fontSize: 16,
  },
  addBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  composerMetaWrap: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  composerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  chipGroup: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  priorityDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  metaChipText: {
    fontSize: 11,
    fontWeight: '700',
  },
  dateField: {
    gap: 8,
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  dateTriggerWrap: {
    position: 'relative',
    alignSelf: 'flex-start',
  },
  dateTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  dateTriggerText: {
    fontSize: 11,
    fontWeight: '700',
  },
  dateClear: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calendarBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 8,
    gap: 6,
  },
  calendarHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  calendarNav: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calendarTitle: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: -0.1,
    textTransform: 'capitalize',
  },
  calendarWeekRow: {
    flexDirection: 'row',
  },
  calendarWeekday: {
    width: '14.2857%',
    textAlign: 'center',
    fontSize: 10,
    fontWeight: '700',
    paddingVertical: 2,
  },
  calendarGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  calendarCell: {
    width: '14.2857%',
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  calendarDay: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  listCard: {
    paddingVertical: 4,
    paddingHorizontal: 14,
  },
  emptyText: {
    fontSize: 14,
    textAlign: 'center',
    paddingVertical: 20,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    gap: 11,
  },
  rowEditing: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 10,
    paddingVertical: 14,
  },
  editPanel: {
    gap: 10,
  },
  editHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  editTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  editInput: {
    minHeight: 40,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 16,
    lineHeight: 21,
  },
  editDateSection: {
    gap: 8,
  },
  editError: {
    fontSize: 12,
    fontWeight: '600',
  },
  editActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  editDeleteBtn: {
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  editDeleteText: {
    fontSize: 13,
    fontWeight: '600',
  },
  editActionBtn: {
    flex: 1,
  },
  leadingCheck: {
    marginRight: 10,
  },
  reorderGrip: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconAction: {
    padding: 6,
  },
  checkWrap: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: {
    flex: 1,
    gap: 4,
  },
  rowText: {
    fontSize: 15,
    fontWeight: '500',
  },
  rowMetaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rowPriorityBadge: {
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: 6,
  },
  rowPriorityText: {
    fontSize: 10,
    fontWeight: '700',
  },
  rowMeta: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  deleteBtn: {
    padding: 6,
  },
  centerPad: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  headerIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
