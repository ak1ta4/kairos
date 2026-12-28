import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { scheduleLocalNotifications } from '../lib/notifications';
import { useTheme } from '../theme';
import { GlassButton, GlassCard } from '../components/Glass';
import type { FeedResponse, Reminder } from '../types';

interface RemindersScreenProps {
  quickAddSignal?: number;
  bottomInset?: number;
}

export function RemindersScreen({
  quickAddSignal = 0,
  bottomInset = 96,
}: RemindersScreenProps) {
  const { theme } = useTheme();
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [feed, setFeed] = useState<FeedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [newText, setNewText] = useState('');
  const [adding, setAdding] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const lastQuickAddRef = useRef(quickAddSignal);

  useEffect(() => {
    if (quickAddSignal > lastQuickAddRef.current) {
      lastQuickAddRef.current = quickAddSignal;
      inputRef.current?.focus();
    }
  }, [quickAddSignal]);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const [remList, feedData] = await Promise.all([
        api.getReminders(),
        api.getFeed().catch(() => null),
      ]);
      setReminders(remList);
      setFeed(feedData);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleAdd() {
    if (!newText.trim() || adding) return;
    setAdding(true);
    try {
      const created = await api.createReminder({
        text: newText.trim(),
        show_in_feed: true,
        priority: 3,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setReminders((prev) => [created, ...prev]);
      setNewText('');
      api.getFeed().then(setFeed).catch(() => {});
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    } finally {
      setAdding(false);
    }
  }

  async function toggleDone(item: Reminder) {
    const nextDone = !item.done;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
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
    } catch {
      setReminders(backup);
    }
  }

  async function handleSyncNotifications() {
    setSyncMessage(null);
    try {
      const subs = await api.getSubscriptions();
      const res = await scheduleLocalNotifications(subs, reminders);
      if (!res.permissionGranted) {
        setSyncMessage('Permiso de notificaciones denegado en iOS.');
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      } else {
        setSyncMessage(`${res.scheduledCount} avisos sincronizados en iOS.`);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    } catch {
      setSyncMessage('No se pudieron sincronizar los avisos.');
    }
  }

  return (
    <ScrollView
      contentContainerStyle={[
        styles.scrollContent,
        { paddingBottom: bottomInset + 20 },
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => loadData(true)}
          tintColor={theme.accent}
        />
      }
    >
      <Text style={[styles.largeTitle, { color: theme.text }]}>Avisos</Text>

      {/* Live Mado Feed Pill */}
      <GlassCard radius={22} contentStyle={styles.feedCard}>
        <View style={styles.feedHeader}>
          <View style={[styles.liveDot, { backgroundColor: theme.success }]} />
          <Text style={[styles.feedTitle, { color: theme.textSecondary }]}>
            Mado Feed
          </Text>
        </View>
        <Text
          style={[styles.feedText, { color: theme.text }]}
          numberOfLines={2}
        >
          {feed?.text?.trim() || 'Sin elementos activos en el feed.'}
        </Text>
      </GlassCard>

      {/* Quick-add Bar */}
      <GlassCard radius={22} contentStyle={styles.addRow}>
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
        >
          <Ionicons name="add" size={22} color="#FFFFFF" />
        </Pressable>
      </GlassCard>

      {/* Grouped Inset Reminders List */}
      {loading ? (
        <View style={styles.centerPad}>
          <ActivityIndicator color={theme.accent} size="large" />
        </View>
      ) : (
        <GlassCard radius={24} contentStyle={styles.listCard}>
          {reminders.length === 0 ? (
            <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
              No tienes avisos pendientes.
            </Text>
          ) : (
            reminders.map((item, idx) => (
              <View
                key={item.id}
                style={[
                  styles.row,
                  idx < reminders.length - 1 && {
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: theme.separator,
                  },
                ]}
              >
                <Pressable
                  onPress={() => toggleDone(item)}
                  hitSlop={8}
                  style={styles.checkWrap}
                >
                  <Ionicons
                    name={item.done ? 'checkmark-circle' : 'ellipse-outline'}
                    size={24}
                    color={item.done ? theme.success : theme.textSecondary}
                  />
                </Pressable>
                <View style={styles.rowBody}>
                  <Text
                    style={[
                      styles.rowText,
                      {
                        color: item.done ? theme.textTertiary : theme.text,
                        textDecorationLine: item.done ? 'line-through' : 'none',
                      },
                    ]}
                  >
                    {item.text}
                  </Text>
                  {item.due_at ? (
                    <Text
                      style={[styles.rowMeta, { color: theme.textSecondary }]}
                    >
                      {item.due_at.slice(0, 10)}
                    </Text>
                  ) : null}
                </View>
                <Pressable
                  onPress={() => handleDelete(item.id)}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.deleteBtn,
                    pressed && { opacity: 0.6 },
                  ]}
                >
                  <Ionicons
                    name="trash-outline"
                    size={18}
                    color={theme.textTertiary}
                  />
                </Pressable>
              </View>
            ))
          )}
        </GlassCard>
      )}

      <GlassButton
        label="Sincronizar avisos iOS"
        icon="notifications-outline"
        onPress={handleSyncNotifications}
      />

      {syncMessage ? (
        <Text style={[styles.syncMessage, { color: theme.textSecondary }]}>
          {syncMessage}
        </Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
    gap: 14,
  },
  largeTitle: {
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -0.7,
    marginBottom: 2,
  },
  feedCard: {
    padding: 14,
    gap: 6,
  },
  feedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  feedTitle: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  feedText: {
    fontSize: 14,
    lineHeight: 20,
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
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listCard: {
    paddingVertical: 4,
    paddingHorizontal: 14,
  },
  emptyText: {
    fontSize: 15,
    textAlign: 'center',
    paddingVertical: 20,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    gap: 12,
  },
  checkWrap: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: {
    flex: 1,
    gap: 2,
  },
  rowText: {
    fontSize: 16,
    fontWeight: '500',
  },
  rowMeta: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  deleteBtn: {
    padding: 6,
  },
  centerPad: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  syncMessage: {
    fontSize: 13,
    textAlign: 'center',
  },
});
