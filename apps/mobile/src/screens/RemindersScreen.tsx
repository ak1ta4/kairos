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
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  Easing,
  FadeInDown,
  LinearTransition,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { Ionicons } from '@expo/vector-icons';
import { api, getStoredServerUrl } from '../lib/api';
import { cache } from '../lib/cache';
import { copyText } from '../lib/clipboard';
import { scheduleLocalNotifications } from '../lib/notifications';
import {
  dueDateToLocalYMD,
  filterReminders,
  formatLocalYMD,
  formatMonthTitle,
  formatShortLocalYMD,
  getCalendarMonthCells,
  moveReminderInOrder,
  orderReminders,
  parseLocalYMD,
  shiftLocalYMD,
  shiftMonth,
  todayLocalYMD,
  type ReminderSortMode,
} from '../lib/reminderOrder';
import {
  loadReminderSortMode,
  saveReminderSortMode,
} from '../lib/reminderSortMode';
import { useTheme } from '../theme';
import {
  GlassButton,
  GlassCard,
  GlassSegmentedControl,
} from '../components/Glass';
import { BrandIcon } from '../components/BrandIcon';
import type {
  FeedResponse,
  QuickNote,
  Reminder,
  Subscription,
} from '../types';

interface RemindersScreenProps {
  userId: number;
  onChanged: () => void;
  quickAddSignal?: number;
  topInset?: number;
  bottomInset?: number;
}

type ReminderFilter = 'pending' | 'all' | 'done';
type PriorityChoice = 'high' | 'medium' | 'low';
type QuickDateChoice = 'today' | 'tomorrow' | 'custom' | 'none';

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

function DateChoiceChips({
  active,
  customLabel,
  onSelect,
}: {
  active: QuickDateChoice;
  customLabel: string;
  onSelect: (choice: QuickDateChoice) => void;
}) {
  const { theme } = useTheme();
  const options: Array<{ key: QuickDateChoice; label: string }> = [
    { key: 'today', label: 'Hoy' },
    { key: 'tomorrow', label: 'Mañana' },
    { key: 'custom', label: customLabel },
    { key: 'none', label: 'Sin fecha' },
  ];

  return (
    <View style={styles.chipGroup}>
      {options.map((option) => {
        const selected = active === option.key;
        return (
          <Pressable
            key={option.key}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              onSelect(option.key);
            }}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={`Fecha ${option.label}`}
            style={({ pressed }) => [
              styles.metaChip,
              {
                backgroundColor: selected
                  ? theme.accentSoft
                  : theme.glassFillSubtle,
                borderColor: selected
                  ? theme.accentBorder
                  : theme.glassBorderSubtle,
                opacity: pressed ? 0.72 : 1,
              },
            ]}
          >
            {option.key === 'custom' && (
              <Ionicons
                name="calendar-outline"
                size={12}
                color={selected ? theme.accent : theme.textTertiary}
              />
            )}
            <Text
              style={[
                styles.metaChipText,
                { color: selected ? theme.accent : theme.textSecondary },
              ]}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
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
          style={({ pressed }) => [
            styles.calendarNav,
            { opacity: pressed ? 0.6 : 1 },
          ]}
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
          style={({ pressed }) => [
            styles.calendarNav,
            { opacity: pressed ? 0.6 : 1 },
          ]}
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
            return (
              <View
                key={`empty-${index}`}
                style={styles.calendarCell}
              />
            );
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
      {value ? (
        <Text style={[styles.calendarSelected, { color: theme.textSecondary }]}>
          Fecha local seleccionada: {formatShortLocalYMD(value, today)}
        </Text>
      ) : null}
    </View>
  );
}

function PulsingSyncDot({ color }: { color: string }) {
  const pulse = useSharedValue(1);

  useEffect(() => {
    pulse.value = withRepeat(
      withSequence(
        withTiming(0.35, { duration: 950, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: 950, easing: Easing.inOut(Easing.ease) })
      ),
      -1,
      false
    );
  }, [pulse]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: pulse.value,
    transform: [{ scale: 0.85 + pulse.value * 0.25 }],
  }));

  return (
    <Animated.View
      style={[styles.liveDot, { backgroundColor: color }, animStyle]}
    />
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
  const [feed, setFeed] = useState<FeedResponse | null>(null);
  const [serverUrl, setServerUrl] = useState('');

  // Section 1: Nota Fijada state
  const [noteText, setNoteText] = useState('');
  const [savedNoteText, setSavedNoteText] = useState('');
  const [notePinned, setNotePinned] = useState(true);
  const [savedNotePinned, setSavedNotePinned] = useState(true);
  const [editingNote, setEditingNote] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteFeedback, setNoteFeedback] = useState<string | null>(null);
  const [copiedFeed, setCopiedFeed] = useState(false);

  // Section 3: Filter, sorting & Composer state
  const [filter, setFilter] = useState<ReminderFilter>('pending');
  const [sortMode, setSortMode] = useState<ReminderSortMode>('manual');
  const [reordering, setReordering] = useState(false);
  const [orderFeedback, setOrderFeedback] = useState<string | null>(null);
  const [newText, setNewText] = useState('');
  const [newPriority, setNewPriority] = useState<PriorityChoice>('medium');
  const [newDateChoice, setNewDateChoice] = useState<QuickDateChoice>('today');
  const [newCustomDate, setNewCustomDate] = useState<string | null>(null);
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
  const lastQuickAddRef = useRef(quickAddSignal);
  const remindersRef = useRef<Reminder[]>([]);
  const mountedRef = useRef(true);
  const sortModeTouchedRef = useRef(false);
  const reorderRequestRef = useRef(0);
  const reorderChainRef = useRef<Promise<void>>(Promise.resolve());
  const reorderBackupRef = useRef<Reminder[] | null>(null);

  useEffect(() => {
    remindersRef.current = reminders;
  }, [reminders]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!serverUrl) return;
    let active = true;
    void loadReminderSortMode(serverUrl, userId).then(stored => {
      if (active && stored && !sortModeTouchedRef.current) setSortMode(stored);
    });
    return () => { active = false; };
  }, [serverUrl, userId]);

  useEffect(() => {
    getStoredServerUrl().then(setServerUrl).catch(() => {});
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
      if (isRefresh) setRefreshing(true);
      else setLoading(true);

      if (!isRefresh) {
        const [cachedRem, cachedFeed, cachedNote, cachedSummary, cachedSubs] =
          await Promise.all([
            cache.getReminders(),
            cache.getFeed(),
            cache.getNote(),
            cache.getSummary(currentMonth),
            cache.getSubscriptions(),
          ]);
        if (cachedRem) {
          setReminders(cachedRem);
          setLoading(false);
        }
        if (cachedFeed) setFeed(cachedFeed);
        if (cachedNote) {
          setNoteText(cachedNote.text ?? '');
          setSavedNoteText(cachedNote.text ?? '');
          const pin = cachedNote.pinned ?? true;
          setNotePinned(pin);
          setSavedNotePinned(pin);
        }
        if (cachedSummary?.upcoming_7d) {
          setUpcomingSubs(cachedSummary.upcoming_7d);
        } else if (cachedSubs) {
          setUpcomingSubs(deriveUpcoming7d(cachedSubs));
        }
      }

      try {
        const [remList, feedData, noteData, summaryData, subsData] =
          await Promise.all([
            api.getReminders(),
            api.getFeed().catch(() => null),
            api.getNote().catch(() => null),
            api.getSummary(currentMonth).catch(() => null),
            api.getSubscriptions().catch(() => null),
          ]);
        setReminders(remList);
        if (feedData) {
          setFeed(feedData);
          cache.setFeed(feedData).catch(() => {});
        }
        if (noteData) {
          setNoteText(noteData.text ?? '');
          setSavedNoteText(noteData.text ?? '');
          const pin = noteData.pinned ?? true;
          setNotePinned(pin);
          setSavedNotePinned(pin);
          cache.setNote(noteData).catch(() => {});
        }
        if (summaryData) {
          setUpcomingSubs(summaryData.upcoming_7d ?? []);
          cache.setSummary(currentMonth, summaryData).catch(() => {});
        } else if (subsData) {
          setUpcomingSubs(deriveUpcoming7d(subsData));
        }
        if (subsData) {
          cache.setSubscriptions(subsData).catch(() => {});
        }
        setOffline(false);
        cache.setReminders(remList).catch(() => {});
      } catch {
        setOffline(true);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [currentMonth, deriveUpcoming7d]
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

  async function handleSaveNote() {
    if (noteSaving) return;
    setNoteSaving(true);
    setNoteFeedback(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      const saved: QuickNote = await api.saveNote(noteText, notePinned);
      const next = saved.text ?? noteText;
      const nextPin = saved.pinned ?? notePinned;
      setNoteText(next);
      setSavedNoteText(next);
      setNotePinned(nextPin);
      setSavedNotePinned(nextPin);
      cache.setNote(saved).catch(() => {});
      setNoteFeedback('Guardada');
      setEditingNote(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {}
      );
      api
        .getFeed()
        .then((f) => {
          setFeed(f);
          cache.setFeed(f).catch(() => {});
        })
        .catch(() => {});
    } catch {
      setNoteFeedback('Sin conexión');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {}
      );
    } finally {
      setNoteSaving(false);
    }
  }

  async function handleAdd() {
    if (!newText.trim() || adding) return;
    setAdding(true);
    const baseToday = todayLocalYMD();
    const dueAt =
      newDateChoice === 'today'
        ? baseToday
        : newDateChoice === 'tomorrow'
          ? shiftLocalYMD(baseToday, 1)
          : newDateChoice === 'custom'
            ? newCustomDate ?? baseToday
            : null;

    try {
      const created = await api.createReminder({
        text: newText.trim(),
        due_at: dueAt,
        show_in_feed: true,
        priority: priorityChoiceToNum(newPriority),
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {}
      );
      const next = [...remindersRef.current, created];
      remindersRef.current = next;
      setReminders(next);
      cache.setReminders(next).catch(() => {});
      setNewText('');
      onChanged();
      api.getFeed().then(setFeed).catch(() => {});
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {}
      );
    } finally {
      setAdding(false);
    }
  }

  async function toggleDone(item: Reminder) {
    const nextDone = !item.done;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
      () => {}
    );
    const next = remindersRef.current.map((r) =>
      r.id === item.id ? { ...r, done: nextDone } : r
    );
    remindersRef.current = next;
    setReminders(next);
    cache.setReminders(next).catch(() => {});
    try {
      await api.updateReminder(item.id, { done: nextDone });
      onChanged();
      api.getFeed().then(setFeed).catch(() => {});
    } catch {
      const restored = remindersRef.current.map((r) =>
        r.id === item.id ? { ...r, done: item.done } : r
      );
      remindersRef.current = restored;
      setReminders(restored);
      cache.setReminders(restored).catch(() => {});
    }
  }

  async function handleDelete(id: number) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    const backup = remindersRef.current;
    const next = backup.filter((r) => r.id !== id);
    remindersRef.current = next;
    if (editingId === id) {
      setEditingId(null);
      setEditText('');
      setEditDate(null);
      setEditPickerOpen(false);
      setEditError(null);
    }
    setReminders(next);
    cache.setReminders(next).catch(() => {});
    try {
      await api.deleteReminder(id);
      onChanged();
      api.getFeed().then(setFeed).catch(() => {});
    } catch {
      remindersRef.current = backup;
      setReminders(backup);
      cache.setReminders(backup).catch(() => {});
    }
  }

  function startEdit(item: Reminder) {
    Haptics.selectionAsync().catch(() => {});
    setReordering(false);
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
    setSavingEdit(true);
    setEditError(null);
    try {
      const updated = await api.updateReminder(item.id, {
        text: trimmed,
        ...(editDate === dueDateToLocalYMD(item.due_at) ? {} : { due_at: editDate }),
      });
      const next = remindersRef.current.map((r) =>
        r.id === item.id ? { ...r, ...updated } : r
      );
      remindersRef.current = next;
      setReminders(next);
      cache.setReminders(next).catch(() => {});
      setEditingId(null);
      setEditText('');
      setEditDate(null);
      setEditPickerOpen(false);
      setEditError(null);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {}
      );
      onChanged();
      api.getFeed().then(setFeed).catch(() => {});
    } catch {
      setEditError('No se pudo guardar. Inténtalo de nuevo.');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {}
      );
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleSortModeChange(next: ReminderSortMode) {
    sortModeTouchedRef.current = true;
    setSortMode(next);
    setOrderFeedback(null);
    if (next !== 'manual') setReordering(false);
    const url = serverUrl || await getStoredServerUrl().catch(() => '');
    const saved = url && await saveReminderSortMode(url, userId, next);
    if (!saved && mountedRef.current) {
      setOrderFeedback('El modo no se pudo guardar en este dispositivo.');
    }
  }

  function toggleReordering() {
    if (sortMode !== 'manual') return;
    setReordering((prev) => {
      const next = !prev;
      if (next) cancelEdit();
      return next;
    });
  }

  function handleMove(id: number, direction: -1 | 1) {
    if (sortMode !== 'manual' || editingId !== null) return;
    const current = remindersRef.current;
    const ordered = orderReminders(current, 'manual');
    const visible = filterReminders(ordered, filter);
    const plan = moveReminderInOrder(current, visible, id, direction);
    if (!plan) return;
    Haptics.selectionAsync().catch(() => {});
    setOrderFeedback(null);
    remindersRef.current = plan.reminders;
    setReminders(plan.reminders);
    cache.setReminders(plan.reminders).catch(() => {});
    if (!reorderBackupRef.current) reorderBackupRef.current = current;
    const requestId = ++reorderRequestRef.current;
    reorderChainRef.current = reorderChainRef.current
      .then(async () => {
        if (requestId !== reorderRequestRef.current) return;
        try {
          await api.reorderReminders(plan.ids);
          if (requestId === reorderRequestRef.current) {
            onChanged();
            reorderBackupRef.current = null;
            if (mountedRef.current) setOrderFeedback(null);
          }
        } catch {
          if (requestId !== reorderRequestRef.current) return;
          const restore = reorderBackupRef.current ?? current;
          reorderBackupRef.current = null;
          remindersRef.current = restore;
          if (mountedRef.current) {
            setReminders(restore);
            setOrderFeedback(
              'No se pudo guardar el orden. Se restauró el anterior.'
            );
            Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Error
            ).catch(() => {});
          }
          cache.setReminders(restore).catch(() => {});
        }
      })
      .catch(() => {});
  }

  async function handleSyncNotifications() {
    if (syncingNotifs) return;
    setSyncingNotifs(true);
    setSyncMessage(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      const subs = await api.getSubscriptions();
      const res = await scheduleLocalNotifications(subs, reminders);
      if (!res.permissionGranted) {
        setSyncMessage('Permiso de notificaciones denegado en iOS.');
        Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Warning
        ).catch(() => {});
      } else {
        setScheduledCount(res.scheduledCount);
        setSyncMessage(`${res.scheduledCount} avisos programados en iOS.`);
        Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success
        ).catch(() => {});
      }
    } catch {
      setSyncMessage('No se pudieron sincronizar los avisos.');
    } finally {
      setSyncingNotifs(false);
    }
  }

  const pendingCount = useMemo(
    () => reminders.filter((r) => !r.done).length,
    [reminders]
  );
  const doneCount = useMemo(
    () => reminders.filter((r) => r.done).length,
    [reminders]
  );

  const filteredReminders = useMemo(() => {
    return orderReminders(
      filterReminders(reminders, filter),
      sortMode
    );
  }, [reminders, filter, sortMode]);

  const noteDirty =
    noteText !== savedNoteText || notePinned !== savedNotePinned;

  const priorityColorFor = (level: PriorityChoice) => {
    if (level === 'high') return theme.gruvRed;
    if (level === 'medium') return theme.accent;
    return theme.gruvAqua;
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: topInset, paddingBottom: bottomInset + 24 },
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
              <Ionicons
                name="cloud-offline-outline"
                size={12}
                color={theme.warning}
              />
              <Text
                style={[styles.offlineBadgeText, { color: theme.textSecondary }]}
              >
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

      {/* ==================== SECTION 1: NOTA RÁPIDA (Tap to edit, zero noise) ==================== */}
      <Animated.View
        entering={FadeInDown.delay(0).springify().damping(18).stiffness(160)}
        style={styles.sectionBlock}
      >
        <GlassCard radius={20} contentStyle={styles.feedCard}>
          <Pressable
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setEditingNote((v) => !v);
              setNoteFeedback(null);
            }}
            style={styles.cleanNoteHeader}
          >
            <View style={{ flex: 1, gap: 4 }}>
              <View style={styles.feedLiveLeft}>
                <Ionicons name="document-text-outline" size={14} color={theme.accent} />
                <Text style={[styles.cleanNoteTitle, { color: theme.textSecondary }]}>
                  Nota rápida
                </Text>
                {noteFeedback ? (
                  <Text style={[styles.noteFeedback, { color: theme.gruvGreen }]}>
                    · {noteFeedback}
                  </Text>
                ) : null}
              </View>
              {!editingNote && (
                <Text
                  style={[
                    styles.feedText,
                    {
                      color: savedNoteText.trim()
                        ? theme.text
                        : theme.textTertiary,
                    },
                  ]}
                  numberOfLines={3}
                >
                  {savedNoteText.trim() || 'Toca para escribir una nota rápida...'}
                </Text>
              )}
            </View>
            <Ionicons
              name={editingNote ? 'chevron-up' : 'create-outline'}
              size={17}
              color={theme.textTertiary}
            />
          </Pressable>

          {editingNote && (
            <View
              style={[
                styles.noteEditorBox,
                { borderTopColor: theme.separator },
              ]}
            >
              <TextInput
                value={noteText}
                onChangeText={(t) => {
                  setNoteText(t);
                  if (noteFeedback) setNoteFeedback(null);
                }}
                placeholder="Escribe tu nota rápida (sincronizada con Mado y Arch)..."
                placeholderTextColor={theme.textTertiary}
                multiline
                autoFocus
                textAlignVertical="top"
                style={[
                  styles.noteInput,
                  {
                    color: theme.text,
                    backgroundColor: theme.inputFill,
                    borderColor: theme.glassBorderSubtle,
                  },
                ]}
              />
              <View style={styles.noteControlsRow}>
                <View style={styles.pinSwitchRow}>
                  <Switch
                    value={notePinned}
                    onValueChange={(v) => {
                      Haptics.selectionAsync().catch(() => {});
                      setNotePinned(v);
                    }}
                    trackColor={{
                      false: theme.glassFillSubtle,
                      true: theme.accent,
                    }}
                    thumbColor="#FFFFFF"
                  />
                  <Text
                    style={[styles.pinSwitchLabel, { color: theme.textSecondary }]}
                  >
                    Mostrar en escritorio
                  </Text>
                </View>
                <GlassButton
                  label={noteSaving ? 'Guardando...' : 'Guardar'}
                  icon="checkmark"
                  variant="primary"
                  compact
                  disabled={noteSaving || !noteDirty}
                  onPress={handleSaveNote}
                />
              </View>
            </View>
          )}
        </GlassCard>
      </Animated.View>

      {/* ==================== SECTION 2: PRÓXIMOS COBROS (7 DÍAS — only if present) ==================== */}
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
            {upcomingSubs.length}{' '}
            {upcomingSubs.length === 1 ? 'cobro' : 'cobros'}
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
                      style={[
                        styles.upcomingSubDate,
                        { color: theme.textTertiary },
                      ]}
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
                        borderColor: urgent
                          ? theme.accentBorder
                          : theme.glassBorder,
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
                  <Text
                    style={[styles.upcomingSubAmount, { color: theme.text }]}
                  >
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
        entering={FadeInDown.delay(90).springify().damping(18).stiffness(160)}
        style={styles.sectionBlock}
      >
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.groupTitle, { color: theme.textTertiary }]}>
            RECORDATORIOS
          </Text>
          {sortMode === 'manual' && (
            <Pressable
              onPress={toggleReordering}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={
                reordering
                  ? 'Terminar de reordenar recordatorios'
                  : 'Reordenar recordatorios'
              }
              style={({ pressed }) => [
                styles.miniActionPill,
                {
                  backgroundColor: reordering
                    ? theme.accent
                    : theme.glassFillSubtle,
                  borderColor: reordering ? theme.accent : theme.glassBorder,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <Ionicons
                name={reordering ? 'checkmark' : 'swap-vertical'}
                size={12}
                color={reordering ? theme.accentText : theme.textSecondary}
              />
              <Text
                style={[
                  styles.miniActionText,
                  { color: reordering ? theme.accentText : theme.textSecondary },
                ]}
              >
                {reordering ? 'Listo' : 'Reordenar'}
              </Text>
            </Pressable>
          )}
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
          ) : reordering ? (
            <Text style={[styles.orderHint, { color: theme.textSecondary }]}>
              Usa las flechas para mover recordatorios.
            </Text>
          ) : null}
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

          {/* Priority + Quick Date Chips */}
          <View
            style={[
              styles.composerMetaWrap,
              { borderTopColor: theme.separator },
            ]}
          >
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
                    <View
                      style={[styles.priorityDot, { backgroundColor: p.color }]}
                    />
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

            <DateChoiceChips
              active={newDateChoice}
              customLabel={
                newCustomDate
                  ? formatShortLocalYMD(newCustomDate, today)
                  : 'Fecha'
              }
              onSelect={(choice) => {
                if (choice === 'custom') {
                  setNewDateChoice('custom');
                  setNewCustomDate((prev) => prev ?? todayLocalYMD());
                } else {
                  setNewDateChoice(choice);
                }
              }}
            />
            {newDateChoice === 'custom' && (
              <MiniCalendar
                value={newCustomDate ?? today}
                onChange={(ymd) => setNewCustomDate(ymd)}
              />
            )}
          </View>
        </GlassCard>

        {/* Grouped Inset Reminders List */}
        {loading ? (
          <View style={styles.centerPad}>
            <ActivityIndicator color={theme.accent} size="large" />
          </View>
        ) : (
          <GlassCard radius={20} contentStyle={styles.listCard}>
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
                const tomorrow = shiftLocalYMD(today, 1);
                const editQuickActive: QuickDateChoice = editPickerOpen
                  ? 'custom'
                  : editDate === null
                    ? 'none'
                    : editDate === today
                      ? 'today'
                      : editDate === tomorrow
                        ? 'tomorrow'
                        : 'custom';
                const canMoveUp =
                  idx > 0 && filteredReminders[idx - 1]?.done === item.done;
                const canMoveDown =
                  idx < filteredReminders.length - 1 &&
                  filteredReminders[idx + 1]?.done === item.done;
                return (
                  <Animated.View
                    key={item.id}
                    layout={LinearTransition.springify()
                      .damping(18)
                      .stiffness(180)}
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
                            style={[
                              styles.editTitle,
                              { color: theme.textSecondary },
                            ]}
                          >
                            EDITAR RECORDATORIO
                          </Text>
                          {item.due_at ? (
                            <Text
                              style={[
                                styles.rowMeta,
                                { color: theme.textTertiary },
                              ]}
                            >
                              {item.due_at.slice(0, 10)}
                            </Text>
                          ) : null}
                        </View>
                        <TextInput
                          value={editText}
                          onChangeText={(t) => {
                            setEditText(t);
                            if (editError) setEditError(null);
                          }}
                          placeholder="Texto del recordatorio"
                          placeholderTextColor={theme.textTertiary}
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
                          <Text
                            style={[
                              styles.editSectionLabel,
                              { color: theme.textTertiary },
                            ]}
                          >
                            FECHA LOCAL
                          </Text>
                          <DateChoiceChips
                            active={editQuickActive}
                            customLabel={
                              editDate
                                ? formatShortLocalYMD(editDate, today)
                                : 'Fecha'
                            }
                            onSelect={(choice) => {
                              if (choice === 'today') {
                                setEditDate(today);
                                setEditPickerOpen(false);
                              } else if (choice === 'tomorrow') {
                                setEditDate(tomorrow);
                                setEditPickerOpen(false);
                              } else if (choice === 'none') {
                                setEditDate(null);
                                setEditPickerOpen(false);
                              } else {
                                setEditPickerOpen(true);
                                if (!editDate) setEditDate(today);
                              }
                              if (editError) setEditError(null);
                            }}
                          />
                          {editPickerOpen && (
                            <MiniCalendar
                              value={editDate ?? today}
                              onChange={(ymd) => {
                                setEditDate(ymd);
                                if (editError) setEditError(null);
                              }}
                            />
                          )}
                        </View>
                        {editError ? (
                          <Text style={[styles.editError, { color: theme.danger }]}>
                            {editError}
                          </Text>
                        ) : null}
                        <View style={styles.editActions}>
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
                      <>
                        {reordering ? (
                          <View style={styles.reorderGrip}>
                            <Ionicons
                              name="reorder-three-outline"
                              size={20}
                              color={theme.textTertiary}
                            />
                          </View>
                        ) : (
                          <Pressable
                            onPress={() => toggleDone(item)}
                            hitSlop={8}
                            style={styles.checkWrap}
                            accessibilityLabel={
                              item.done
                                ? `Marcar "${item.text}" como pendiente`
                                : `Completar "${item.text}"`
                            }
                          >
                            <Ionicons
                              name={
                                item.done
                                  ? 'checkmark-circle'
                                  : 'ellipse-outline'
                              }
                              size={24}
                              color={item.done ? theme.gruvGreen : pColor}
                            />
                          </Pressable>
                        )}
                        <View style={styles.rowBody}>
                          <Text
                            style={[
                              styles.rowText,
                              {
                                color: item.done
                                  ? theme.textTertiary
                                  : theme.text,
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
                                style={[
                                  styles.rowPriorityText,
                                  { color: pColor },
                                ]}
                              >
                                {pMeta.label}
                              </Text>
                            </View>
                            {item.due_at ? (
                              <Text
                                style={[
                                  styles.rowMeta,
                                  { color: theme.textSecondary },
                                ]}
                              >
                                {item.due_at.slice(0, 10)}
                              </Text>
                            ) : null}
                          </View>
                        </View>
                        {reordering ? (
                          <View style={styles.moveControls}>
                            <Pressable
                              onPress={() => handleMove(item.id, -1)}
                              disabled={!canMoveUp}
                              hitSlop={6}
                              accessibilityRole="button"
                              accessibilityLabel={`Subir "${item.text}"`}
                              accessibilityState={{ disabled: !canMoveUp }}
                              style={({ pressed }) => [
                                styles.moveBtn,
                                {
                                  backgroundColor: theme.glassFillSubtle,
                                  borderColor: theme.glassBorder,
                                  opacity: !canMoveUp
                                    ? 0.3
                                    : pressed
                                      ? 0.7
                                      : 1,
                                },
                              ]}
                            >
                              <Ionicons
                                name="chevron-up"
                                size={16}
                                color={theme.text}
                              />
                            </Pressable>
                            <Pressable
                              onPress={() => handleMove(item.id, 1)}
                              disabled={!canMoveDown}
                              hitSlop={6}
                              accessibilityRole="button"
                              accessibilityLabel={`Bajar "${item.text}"`}
                              accessibilityState={{ disabled: !canMoveDown }}
                              style={({ pressed }) => [
                                styles.moveBtn,
                                {
                                  backgroundColor: theme.glassFillSubtle,
                                  borderColor: theme.glassBorder,
                                  opacity: !canMoveDown
                                    ? 0.3
                                    : pressed
                                      ? 0.7
                                      : 1,
                                },
                              ]}
                            >
                              <Ionicons
                                name="chevron-down"
                                size={16}
                                color={theme.text}
                              />
                            </Pressable>
                          </View>
                        ) : (
                          <View style={styles.rowActions}>
                            <Pressable
                              onPress={() => startEdit(item)}
                              hitSlop={8}
                              style={({ pressed }) => [
                                styles.iconAction,
                                pressed && { opacity: 0.6 },
                              ]}
                              accessibilityLabel={`Editar "${item.text}"`}
                            >
                              <Ionicons
                                name="create-outline"
                                size={18}
                                color={theme.textTertiary}
                              />
                            </Pressable>
                            <Pressable
                              onPress={() => handleDelete(item.id)}
                              hitSlop={8}
                              style={({ pressed }) => [
                                styles.iconAction,
                                pressed && { opacity: 0.6 },
                              ]}
                              accessibilityLabel={`Eliminar "${item.text}"`}
                            >
                              <Ionicons
                                name="trash-outline"
                                size={18}
                                color={theme.textTertiary}
                              />
                            </Pressable>
                          </View>
                        )}
                      </>
                    )}
                  </Animated.View>
                );
              })
            )}
          </GlassCard>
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
    letterSpacing: -0.7,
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
  // Section 1: Nota Fijada
  feedCard: {
    padding: 14,
    gap: 8,
  },
  feedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  feedLiveLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  feedStatusLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  pinTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  pinTagText: {
    fontSize: 10,
    fontWeight: '700',
  },
  noteFeedback: {
    fontSize: 11,
    fontWeight: '700',
  },
  feedText: {
    fontSize: 14,
    lineHeight: 20,
  },
  noteEditorBox: {
    marginTop: 4,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  noteInput: {
    minHeight: 72,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    lineHeight: 20,
  },
  noteControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  pinSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pinSwitchLabel: {
    fontSize: 13,
    fontWeight: '600',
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
    gap: 8,
  },
  chipGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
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
  calendarSelected: {
    fontSize: 11,
    textAlign: 'center',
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
  editSectionLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  editError: {
    fontSize: 12,
    fontWeight: '600',
  },
  editActions: {
    flexDirection: 'row',
    gap: 8,
  },
  editActionBtn: {
    flex: 1,
  },
  reorderGrip: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moveControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  moveBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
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
  cleanNoteHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  cleanNoteTitle: {
    fontSize: 12,
    fontWeight: '600',
  },
});
