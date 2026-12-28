import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import Svg, { Circle, Defs, G, Line, RadialGradient, Stop, Text as SvgText } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { useTheme } from '../theme';
import {
  GlassButton,
  GlassCard,
  GlassIconButton,
  GlassSegmentedControl,
  GlassSheetModal,
} from '../components/Glass';
import type {
  BillingCycle,
  CalendarDayBucket,
  Subscription,
  SubscriptionCalendarResponse,
} from '../types';

interface SubscriptionsScreenProps {
  quickAddSignal?: number;
  bottomInset?: number;
}

type ViewMode = 'spiral' | 'list';

function formatMonth(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, (m || 1) - 1, 1);
  const name = d.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, (m || 1) - 1 + delta, 1);
  return formatMonth(d);
}

export function SubscriptionsScreen({
  quickAddSignal = 0,
  bottomInset = 96,
}: SubscriptionsScreenProps) {
  const { theme } = useTheme();
  const [mode, setMode] = useState<ViewMode>('spiral');
  const [month, setMonth] = useState(() => formatMonth(new Date()));
  const [calendar, setCalendar] = useState<SubscriptionCalendarResponse | null>(null);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedDay, setSelectedDay] = useState<CalendarDayBucket | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  // Create form state
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [billingDay, setBillingDay] = useState(String(new Date().getDate()));
  const [category, setCategory] = useState('');
  const [saving, setSaving] = useState(false);

  const lastQuickAddRef = useRef(quickAddSignal);
  useEffect(() => {
    if (quickAddSignal > lastQuickAddRef.current) {
      lastQuickAddRef.current = quickAddSignal;
      setCreateOpen(true);
    }
  }, [quickAddSignal]);

  const loadData = useCallback(async (targetMonth: string, isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const [cal, subs] = await Promise.all([
        api.getCalendar(targetMonth),
        api.getSubscriptions(),
      ]);
      setCalendar(cal);
      setSubscriptions(subs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al cargar suscripciones');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData(month);
  }, [month, loadData]);

  const spiralNodes = useMemo(() => {
    const daysInMonth = calendar?.days_in_month ?? 30;
    const bucketMap = new Map<number, CalendarDayBucket>();
    for (const b of calendar?.days ?? []) {
      bucketMap.set(b.day, b);
    }
    const cx = 160;
    const cy = 160;
    const nodes: Array<{
      day: number;
      x: number;
      y: number;
      bucket: CalendarDayBucket;
    }> = [];

    for (let d = 1; d <= daysInMonth; d++) {
      const t = (d - 1) / Math.max(1, daysInMonth - 1);
      const angle = -Math.PI / 2 + t * Math.PI * 3.6;
      const radius = 34 + t * 106;
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      const dateStr = `${month}-${String(d).padStart(2, '0')}`;
      nodes.push({
        day: d,
        x,
        y,
        bucket: bucketMap.get(d) ?? { day: d, date: dateStr, total_eur: 0, items: [] },
      });
    }
    return nodes;
  }, [calendar, month]);

  async function handleCreate() {
    const parsedAmount = Number(amount.replace(',', '.'));
    const parsedDay = Math.min(31, Math.max(1, Number(billingDay) || 1));
    if (!name.trim() || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      return;
    }
    setSaving(true);
    try {
      const today = new Date();
      const nextDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(
        2,
        '0'
      )}-${String(parsedDay).padStart(2, '0')}`;
      await api.createSubscription({
        name: name.trim(),
        amount_original: parsedAmount,
        currency: 'EUR',
        billing_cycle: cycle,
        billing_day: parsedDay,
        next_charge_date: nextDate,
        category: category.trim() || undefined,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setName('');
      setAmount('');
      setCategory('');
      setCreateOpen(false);
      await loadData(month, true);
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.flex}>
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: bottomInset + 20 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadData(month, true)}
            tintColor={theme.accent}
          />
        }
      >
        <Text style={[styles.largeTitle, { color: theme.text }]}>
          Suscripciones
        </Text>

        <GlassSegmentedControl
          value={mode}
          onChange={setMode}
          options={[
            { key: 'spiral', label: 'Espiral' },
            { key: 'list', label: 'Lista' },
          ]}
        />

        {/* Refined Balance Card */}
        <GlassCard radius={26} contentStyle={styles.balanceBody}>
          <View style={styles.monthRow}>
            <GlassIconButton
              icon="chevron-back"
              size={36}
              iconSize={18}
              onPress={() => setMonth((m) => shiftMonth(m, -1))}
              accessibilityLabel="Mes anterior"
            />
            <Text style={[styles.monthText, { color: theme.text }]}>
              {monthLabel(month)}
            </Text>
            <GlassIconButton
              icon="chevron-forward"
              size={36}
              iconSize={18}
              onPress={() => setMonth((m) => shiftMonth(m, 1))}
              accessibilityLabel="Mes siguiente"
            />
          </View>

          <Text style={[styles.heroAmount, { color: theme.text }]}>
            €{(calendar?.cashflow_eur ?? 0).toFixed(2)}
          </Text>

          <View style={styles.metricsRow}>
            <View style={styles.metricCol}>
              <Text style={[styles.metricValue, { color: theme.text }]}>
                €{(calendar?.monthly_equivalent_eur ?? 0).toFixed(2)}
              </Text>
              <Text style={[styles.metricLabel, { color: theme.textSecondary }]}>
                Prorrateo / mes
              </Text>
            </View>
            <View
              style={[styles.metricDivider, { backgroundColor: theme.separator }]}
            />
            <View style={styles.metricCol}>
              <Text style={[styles.metricValue, { color: theme.text }]}>
                {calendar?.active_count ?? subscriptions.length}
              </Text>
              <Text style={[styles.metricLabel, { color: theme.textSecondary }]}>
                Activas
              </Text>
            </View>
          </View>
        </GlassCard>

        {error ? (
          <GlassCard radius={20}>
            <Text style={[styles.errorText, { color: theme.danger }]}>
              {error}
            </Text>
          </GlassCard>
        ) : null}

        {loading && !calendar ? (
          <View style={styles.centerPad}>
            <ActivityIndicator color={theme.accent} size="large" />
          </View>
        ) : mode === 'spiral' ? (
          <GlassCard radius={28} contentStyle={styles.spiralCard}>
            <Svg width="100%" height={320} viewBox="0 0 320 320">
              <Defs>
                <RadialGradient id="spiralGlow" cx="50%" cy="50%" r="50%">
                  <Stop offset="0%" stopColor={theme.accent} stopOpacity="0.28" />
                  <Stop offset="100%" stopColor={theme.accent} stopOpacity="0" />
                </RadialGradient>
              </Defs>
              <Circle cx={160} cy={160} r={146} fill="url(#spiralGlow)" />
              {/* Connecting spiral segments */}
              {spiralNodes.map((node, idx) => {
                if (idx === 0) return null;
                const prev = spiralNodes[idx - 1];
                return (
                  <Line
                    key={`line-${node.day}`}
                    x1={prev.x}
                    y1={prev.y}
                    x2={node.x}
                    y2={node.y}
                    stroke={theme.glassBorder}
                    strokeWidth={1.25}
                  />
                );
              })}
              {/* Day nodes */}
              {spiralNodes.map((node) => {
                const hasItems = node.bucket.items.length > 0;
                const r = hasItems ? 14 : 9;
                const fill = hasItems
                  ? node.bucket.items[0]?.color || theme.accent
                  : theme.glassFillStrong;
                return (
                  <G
                    key={`day-${node.day}`}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setSelectedDay(node.bucket);
                    }}
                  >
                    <Circle
                      cx={node.x}
                      cy={node.y}
                      r={r}
                      fill={fill}
                      stroke={hasItems ? '#FFFFFF' : theme.glassBorder}
                      strokeWidth={hasItems ? 1.6 : 1}
                    />
                    <SvgText
                      x={node.x}
                      y={node.y + 3.5}
                      fontSize={hasItems ? 10 : 8.5}
                      fontWeight={hasItems ? '700' : '600'}
                      fill={hasItems ? '#FFFFFF' : theme.textSecondary}
                      textAnchor="middle"
                    >
                      {node.day}
                    </SvgText>
                  </G>
                );
              })}
            </Svg>
            <Text style={[styles.spiralHint, { color: theme.textSecondary }]}>
              Toca cualquier día para ver el desglose de cobros
            </Text>
          </GlassCard>
        ) : (
          <View style={styles.grid}>
            {subscriptions.map((sub) => (
              <View key={sub.id} style={styles.gridCol}>
                <GlassCard radius={22} contentStyle={styles.subCard}>
                  <View style={styles.subTopRow}>
                    <View
                      style={[
                        styles.subDot,
                        { backgroundColor: sub.color || theme.accent },
                      ]}
                    />
                    <Text
                      style={[styles.subDay, { color: theme.textSecondary }]}
                    >
                      Día {sub.billing_day}
                    </Text>
                  </View>
                  <Text
                    style={[styles.subName, { color: theme.text }]}
                    numberOfLines={1}
                  >
                    {sub.name}
                  </Text>
                  <Text style={[styles.subAmount, { color: theme.text }]}>
                    €{sub.amount_eur.toFixed(2)}
                  </Text>
                  <Text
                    style={[styles.subCycle, { color: theme.textSecondary }]}
                    numberOfLines={1}
                  >
                    {sub.billing_cycle}
                    {sub.category ? ` · ${sub.category}` : ''}
                  </Text>
                </GlassCard>
              </View>
            ))}
          </View>
        )}
      </ScrollView>

      {/* Day Breakdown Sheet */}
      <GlassSheetModal
        visible={selectedDay !== null}
        onClose={() => setSelectedDay(null)}
        title={selectedDay ? `Día ${selectedDay.day}` : ''}
        subtitle={
          selectedDay
            ? `${selectedDay.date} · Total €${selectedDay.total_eur.toFixed(2)}`
            : undefined
        }
      >
        {selectedDay && selectedDay.items.length === 0 ? (
          <Text style={[styles.emptySheet, { color: theme.textSecondary }]}>
            Sin cobros programados para este día.
          </Text>
        ) : (
          selectedDay?.items.map((item) => (
            <View
              key={item.id}
              style={[
                styles.dayItemRow,
                { borderBottomColor: theme.separator },
              ]}
            >
              <View
                style={[
                  styles.subDot,
                  { backgroundColor: item.color || theme.accent },
                ]}
              />
              <View style={{ flex: 1 }}>
                <Text style={[styles.dayItemName, { color: theme.text }]}>
                  {item.name}
                </Text>
                <Text style={[styles.dayItemMeta, { color: theme.textSecondary }]}>
                  {item.billing_cycle} · {item.status}
                </Text>
              </View>
              <Text style={[styles.dayItemAmount, { color: theme.text }]}>
                €{item.amount_eur.toFixed(2)}
              </Text>
            </View>
          ))
        )}
      </GlassSheetModal>

      {/* Create Subscription Sheet */}
      <GlassSheetModal
        visible={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Nueva suscripción"
        subtitle="Añade un cobro recurrente a tu espiral"
      >
        <View style={styles.formField}>
          <Text style={[styles.formLabel, { color: theme.textSecondary }]}>
            Nombre
          </Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="iCloud+, Spotify, Hetzner..."
            placeholderTextColor={theme.textTertiary}
            style={[
              styles.formInput,
              {
                color: theme.text,
                backgroundColor: theme.inputFill,
                borderColor: theme.glassBorderSubtle,
              },
            ]}
          />
        </View>

        <View style={styles.formRow}>
          <View style={[styles.formField, { flex: 1 }]}>
            <Text style={[styles.formLabel, { color: theme.textSecondary }]}>
              Importe (€)
            </Text>
            <TextInput
              value={amount}
              onChangeText={setAmount}
              placeholder="9.99"
              placeholderTextColor={theme.textTertiary}
              keyboardType="decimal-pad"
              style={[
                styles.formInput,
                {
                  color: theme.text,
                  backgroundColor: theme.inputFill,
                  borderColor: theme.glassBorderSubtle,
                },
              ]}
            />
          </View>
          <View style={[styles.formField, { width: 104 }]}>
            <Text style={[styles.formLabel, { color: theme.textSecondary }]}>
              Día
            </Text>
            <TextInput
              value={billingDay}
              onChangeText={setBillingDay}
              placeholder="15"
              placeholderTextColor={theme.textTertiary}
              keyboardType="number-pad"
              maxLength={2}
              style={[
                styles.formInput,
                {
                  color: theme.text,
                  backgroundColor: theme.inputFill,
                  borderColor: theme.glassBorderSubtle,
                },
              ]}
            />
          </View>
        </View>

        <GlassSegmentedControl
          value={cycle}
          onChange={setCycle}
          options={[
            { key: 'monthly', label: 'Mensual' },
            { key: 'yearly', label: 'Anual' },
            { key: 'weekly', label: 'Semanal' },
          ]}
        />

        <View style={styles.formField}>
          <Text style={[styles.formLabel, { color: theme.textSecondary }]}>
            Categoría (opcional)
          </Text>
          <TextInput
            value={category}
            onChangeText={setCategory}
            placeholder="Cloud, Media, IA..."
            placeholderTextColor={theme.textTertiary}
            style={[
              styles.formInput,
              {
                color: theme.text,
                backgroundColor: theme.inputFill,
                borderColor: theme.glassBorderSubtle,
              },
            ]}
          />
        </View>

        <GlassButton
          label={saving ? 'Guardando...' : 'Guardar suscripción'}
          variant="primary"
          icon="checkmark"
          disabled={saving}
          onPress={handleCreate}
        />
      </GlassSheetModal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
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
  balanceBody: {
    padding: 18,
    gap: 14,
  },
  monthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  monthText: {
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  heroAmount: {
    fontSize: 42,
    fontWeight: '700',
    letterSpacing: -1.2,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingTop: 4,
  },
  metricCol: {
    alignItems: 'center',
    gap: 2,
    flex: 1,
  },
  metricValue: {
    fontSize: 17,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  metricLabel: {
    fontSize: 12,
  },
  metricDivider: {
    width: 1,
    height: 28,
  },
  spiralCard: {
    padding: 12,
    alignItems: 'center',
  },
  spiralHint: {
    fontSize: 12,
    marginTop: 4,
    marginBottom: 4,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -6,
  },
  gridCol: {
    width: '50%',
    padding: 6,
  },
  subCard: {
    padding: 14,
    gap: 6,
  },
  subTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  subDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  subDay: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  subName: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  subAmount: {
    fontSize: 20,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  subCycle: {
    fontSize: 12,
  },
  centerPad: {
    paddingVertical: 48,
    alignItems: 'center',
  },
  errorText: {
    fontSize: 14,
    fontWeight: '500',
  },
  emptySheet: {
    fontSize: 15,
    paddingVertical: 12,
  },
  dayItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  dayItemName: {
    fontSize: 16,
    fontWeight: '600',
  },
  dayItemMeta: {
    fontSize: 13,
    marginTop: 2,
  },
  dayItemAmount: {
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  formField: {
    gap: 6,
  },
  formRow: {
    flexDirection: 'row',
    gap: 10,
  },
  formLabel: {
    fontSize: 13,
    fontWeight: '600',
    marginLeft: 4,
  },
  formInput: {
    minHeight: 46,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 16,
  },
});
