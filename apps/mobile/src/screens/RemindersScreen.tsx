import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { scheduleLocalNotifications } from '../lib/notifications';
import { colors } from '../theme';
import type { FeedResponse, Reminder } from '../types';

export function RemindersScreen() {
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [feed, setFeed] = useState<FeedResponse | null>(null);
  const [newText, setNewText] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const [remList, feedData] = await Promise.all([
        api.getReminders(),
        api.getFeed().catch(() => null),
      ]);
      setReminders(remList);
      setFeed(feedData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al cargar recordatorios');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleQuickAdd() {
    if (!newText.trim()) return;
    const text = newText.trim();
    setNewText('');
    try {
      const created = await api.createReminder({
        text,
        show_in_feed: true,
        priority: 3,
      });
      setReminders((prev) => [created, ...prev]);
      api.getFeed().then(setFeed).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear el recordatorio');
    }
  }

  async function handleToggleDone(item: Reminder) {
    const nextDone = !item.done;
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

  async function handleScheduleLocal() {
    setScheduling(true);
    try {
      const subs = await api.getSubscriptions();
      const result = await scheduleLocalNotifications(subs, reminders);
      if (!result.permissionGranted) {
        Alert.alert(
          'Permisos necesarios',
          'Activa las notificaciones para Kairos en Ajustes de iOS.'
        );
      } else {
        Alert.alert(
          'Avisos locales programados',
          `Se han programado ${result.scheduledCount} notificaciones locales en este iPhone (0 €, sin APNs).`
        );
      }
    } catch (err) {
      Alert.alert(
        'Error',
        err instanceof Error ? err.message : 'No se pudieron programar los avisos.'
      );
    } finally {
      setScheduling(false);
    }
  }

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => loadData(true)}
          tintColor={colors.accent}
        />
      }
    >
      <Text style={styles.screenTitle}>Recordatorios</Text>

      <View style={styles.feedPill}>
        <Ionicons name="radio-outline" size={16} color={colors.accent} />
        <Text style={styles.feedPillText} numberOfLines={2}>
          {feed?.text || 'Sin texto activo en el feed único'}
        </Text>
      </View>

      <TouchableOpacity
        style={styles.notifyBtn}
        onPress={handleScheduleLocal}
        disabled={scheduling}
        activeOpacity={0.85}
      >
        {scheduling ? (
          <ActivityIndicator color={colors.text} size="small" />
        ) : (
          <Ionicons name="notifications-outline" size={18} color={colors.text} />
        )}
        <Text style={styles.notifyBtnText}>Programar avisos locales</Text>
      </TouchableOpacity>

      <View style={styles.quickAddRow}>
        <TextInput
          style={styles.quickInput}
          value={newText}
          onChangeText={setNewText}
          placeholder="Añadir recordatorio rápido..."
          placeholderTextColor={colors.textDim}
          onSubmitEditing={handleQuickAdd}
          returnKeyType="done"
        />
        <TouchableOpacity style={styles.quickAddBtn} onPress={handleQuickAdd}>
          <Ionicons name="add" size={22} color={colors.text} />
        </TouchableOpacity>
      </View>

      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      {loading && reminders.length === 0 ? (
        <View style={styles.centerBox}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : reminders.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyText}>No tienes recordatorios pendientes.</Text>
        </View>
      ) : (
        reminders.map((item) => (
          <TouchableOpacity
            key={item.id}
            style={[styles.remCard, item.done && styles.remCardDone]}
            onPress={() => handleToggleDone(item)}
            activeOpacity={0.75}
          >
            <Ionicons
              name={item.done ? 'checkmark-circle' : 'ellipse-outline'}
              size={22}
              color={item.done ? colors.success : colors.textMuted}
            />
            <View style={styles.remBody}>
              <Text style={[styles.remText, item.done && styles.remTextDone]}>
                {item.text}
              </Text>
              {item.due_at ? (
                <Text style={styles.remDue}>{item.due_at.slice(0, 10)}</Text>
              ) : null}
            </View>
            {item.show_in_feed ? (
              <View style={styles.feedBadge}>
                <Text style={styles.feedBadgeText}>Feed</Text>
              </View>
            ) : null}
          </TouchableOpacity>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    padding: 16,
    paddingBottom: 32,
  },
  screenTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 14,
  },
  feedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 12,
  },
  feedPillText: {
    color: colors.text,
    fontSize: 13,
    flex: 1,
    lineHeight: 18,
  },
  notifyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingVertical: 12,
    marginBottom: 14,
  },
  notifyBtnText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  quickAddRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
  },
  quickInput: {
    flex: 1,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: colors.text,
    fontSize: 15,
  },
  quickAddBtn: {
    width: 48,
    borderRadius: 12,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  remCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
  },
  remCardDone: {
    opacity: 0.55,
  },
  remBody: {
    flex: 1,
  },
  remText: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '500',
  },
  remTextDone: {
    textDecorationLine: 'line-through',
    color: colors.textMuted,
  },
  remDue: {
    color: colors.textDim,
    fontSize: 12,
    marginTop: 3,
  },
  feedBadge: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: colors.border,
  },
  feedBadgeText: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  centerBox: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
    alignItems: 'center',
  },
  emptyText: {
    color: colors.textMuted,
    fontSize: 14,
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
    marginBottom: 12,
  },
});
