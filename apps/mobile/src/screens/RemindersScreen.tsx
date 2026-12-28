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
  quickAddSignal?: number;
  topInset?: number;
  bottomInset?: number;
}

type ReminderFilter = 'pending' | 'all' | 'done';
type PriorityChoice = 'high' | 'medium' | 'low';
type QuickDateChoice = 'today' | 'tomorrow' | 'none';

function formatYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDaysYMD(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return formatYMD(d);
}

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
  quickAddSignal = 0,
  topInset = 0,
  bottomInset = 96,
}: RemindersScreenProps) {
  const { theme } = useTheme();
  const currentMonth = useMemo(() => formatYMD(new Date()).slice(0, 7), []);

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

  // Section 3: Filter & Composer state
  const [filter, setFilter] = useState<ReminderFilter>('pending');
  const [newText, setNewText] = useState('');
  const [newPriority, setNewPriority] = useState<PriorityChoice>('medium');
  const [newDateChoice, setNewDateChoice] = useState<QuickDateChoice>('today');
  const [adding, setAdding] = useState(false);

  // Notifications & loading state
  const [scheduledCount, setScheduledCount] = useState<number | null>(null);
  const [syncingNotifs, setSyncingNotifs] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const lastQuickAddRef = useRef(quickAddSignal);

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
    const dueAt =
      newDateChoice === 'today'
        ? addDaysYMD(0)
        : newDateChoice === 'tomorrow'
          ? addDaysYMD(1)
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
      setReminders((prev) => [created, ...prev]);
      setNewText('');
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
    setReminders((prev) =>
      prev.map((r) => (r.id === item.id ? { ...r, done: nextDone } : r))
    );
    try {
      await api.updateReminder(item.id, { done: nextDone });
      api.getFeed().then(setFeed).catch(() => {});
    } catch {
      setReminders((prev) =>
        prev.map((r) => (r.id === item.id ? { ...r, done: item.done } : r))
      );
    }
  }

  async function handleDelete(id: number) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    const backup = reminders;
    setReminders((prev) => prev.filter((r) => r.id !== id));
    try {
      await api.deleteReminder(id);
      api.getFeed().then(setFeed).catch(() => {});
    } catch {
      setReminders(backup);
    }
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
    const list = reminders.filter((r) => {
      if (filter === 'pending') return !r.done;
      if (filter === 'done') return r.done;
      return true;
    });
    return [...list].sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (b.priority !== a.priority) return b.priority - a.priority;
      return (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999');
    });
  }, [reminders, filter]);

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
      {/* Header */}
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
            onPress={handleSyncNotifications}
            disabled={syncingNotifs}
            style={({ pressed }) => [
              styles.notifPill,
              {
                backgroundColor: theme.accentSoft,
                borderColor: theme.accentBorder,
                opacity: syncingNotifs ? 0.6 : pressed ? 0.8 : 1,
              },
            ]}
          >
            <Ionicons
              name="notifications-outline"
              size={13}
              color={theme.accent}
            />
            <Text style={[styles.notifPillText, { color: theme.accent }]}>
              {scheduledCount !== null
                ? `iOS · ${scheduledCount}`
                : 'Programar iOS'}
            </Text>
          </Pressable>
        </View>
      </View>

      {syncMessage ? (
        <Text style={[styles.syncMessage, { color: theme.textSecondary }]}>
          {syncMessage}
        </Text>
      ) : null}

      {/* ==================== SECTION 1: NOTA FIJADA · MADO & ARCH ==================== */}
      <Animated.View
        entering={FadeInDown.delay(0).springify().damping(18).stiffness(160)}
        style={styles.sectionBlock}
      >
        <View style={styles.sectionHeaderRow}>
          <Text
            style={[styles.groupTitle, { color: theme.textTertiary, flex: 1, flexShrink: 1, marginRight: 8 }]}
            numberOfLines={1}
          >
            NOTA · MADO & ARCH
          </Text>
          <View style={[styles.sectionActions, { flexShrink: 0 }]}>
            <Pressable
              onPress={handleCopyFeedUrl}
              hitSlop={6}
              style={({ pressed }) => [
                styles.miniActionPill,
                {
                  backgroundColor: theme.glassFillSubtle,
                  borderColor: theme.glassBorder,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <Ionicons
                name={copiedFeed ? 'checkmark' : 'link-outline'}
                size={12}
                color={copiedFeed ? theme.gruvGreen : theme.textSecondary}
              />
              <Text
                style={[
                  styles.miniActionText,
                  {
                    color: copiedFeed ? theme.gruvGreen : theme.textSecondary,
                  },
                ]}
              >
                {copiedFeed ? 'Copiado' : 'URL'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setEditingNote((v) => !v);
                setNoteFeedback(null);
              }}
              hitSlop={6}
              style={({ pressed }) => [
                styles.miniActionPill,
                editingNote
                  ? {
                      backgroundColor: theme.accent,
                      borderColor: theme.accent,
                    }
                  : {
                      backgroundColor: theme.glassFillSubtle,
                      borderColor: theme.glassBorder,
                    },
                pressed && { opacity: 0.78 },
              ]}
            >
              <Ionicons
                name={editingNote ? 'close' : 'create-outline'}
                size={12}
                color={editingNote ? theme.accentText : theme.accent}
              />
              <Text
                style={[
                  styles.miniActionText,
                  { color: editingNote ? theme.accentText : theme.accent },
                ]}
              >
                {editingNote ? 'Cerrar' : 'Editar'}
              </Text>
            </Pressable>
          </View>
        </View>

        <GlassCard radius={20} contentStyle={styles.feedCard}>
          <View style={styles.feedHeader}>
            <View style={styles.feedLiveLeft}>
              <PulsingSyncDot color={theme.gruvGreen} />
              <Text style={[styles.feedStatusLabel, { color: theme.gruvGreen }]}>
                /api/feed/text · sincronizado
              </Text>
            </View>
            {noteFeedback ? (
              <Text style={[styles.noteFeedback, { color: theme.accent }]}>
                {noteFeedback}
              </Text>
            ) : savedNotePinned && savedNoteText.trim() ? (
              <View
                style={[
                  styles.pinTag,
                  { backgroundColor: theme.accentSoft },
                ]}
              >
                <Ionicons name="pin" size={10} color={theme.accent} />
                <Text style={[styles.pinTagText, { color: theme.accent }]}>
                  Fijada
                </Text>
              </View>
            ) : null}
          </View>

          <Text
            style={[
              styles.feedText,
              {
                color: savedNoteText.trim()
                  ? theme.text
                  : theme.textTertiary,
              },
            ]}
            numberOfLines={editingNote ? 2 : 4}
          >
            {savedNoteText.trim() ||
              'Sin nota fijada. Toca Editar para escribir una nota rápida.'}
          </Text>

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
                placeholder="Escribe tu nota fijada para Mado y Arch..."
                placeholderTextColor={theme.textTertiary}
                multiline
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
                    Fijar en feed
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
        <Text style={[styles.groupTitle, { color: theme.textTertiary }]}>
          RECORDATORIOS
        </Text>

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

            <View style={styles.chipGroup}>
              {(
                [
                  { key: 'today', label: 'Hoy' },
                  { key: 'tomorrow', label: 'Mañana' },
                  { key: 'none', label: 'Sin fecha' },
                ] as const
              ).map((d) => {
                const active = newDateChoice === d.key;
                return (
                  <Pressable
                    key={d.key}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setNewDateChoice(d.key);
                    }}
                    style={[
                      styles.metaChip,
                      {
                        backgroundColor: active
                          ? theme.accentSoft
                          : theme.glassFillSubtle,
                        borderColor: active
                          ? theme.accentBorder
                          : theme.glassBorderSubtle,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.metaChipText,
                        { color: active ? theme.accent : theme.textSecondary },
                      ]}
                    >
                      {d.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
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
                return (
                  <Animated.View
                    key={item.id}
                    layout={LinearTransition.springify()
                      .damping(18)
                      .stiffness(180)}
                    style={[
                      styles.row,
                      idx < filteredReminders.length - 1 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.separator,
                      },
                    ]}
                  >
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
                          item.done ? 'checkmark-circle' : 'ellipse-outline'
                        }
                        size={24}
                        color={item.done ? theme.gruvGreen : pColor}
                      />
                    </Pressable>
                    <View style={styles.rowBody}>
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
                    <Pressable
                      onPress={() => handleDelete(item.id)}
                      hitSlop={8}
                      style={({ pressed }) => [
                        styles.deleteBtn,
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
});
