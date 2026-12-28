import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Svg, { Circle, G, Path, Text as SvgText } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { colors } from '../theme';
import type {
  BillingCycle,
  CalendarDayBucket,
  SubscriptionCalendarResponse,
} from '../types';

function formatMonthKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function shiftMonth(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return formatMonthKey(d);
}

function monthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
}

interface SpiralCalendarProps {
  calendar: SubscriptionCalendarResponse;
  selectedDay: number | null;
  onSelectDay: (day: number) => void;
}

function SpiralCalendar({ calendar, selectedDay, onSelectDay }: SpiralCalendarProps) {
  const size = 300;
  const cx = size / 2;
  const cy = size / 2;
  const daysCount = Math.max(28, calendar.days_in_month);

  const dayMap = useMemo(() => {
    const map = new Map<number, CalendarDayBucket>();
    for (const bucket of calendar.days) {
      map.set(bucket.day, bucket);
    }
    return map;
  }, [calendar.days]);

  const points = useMemo(() => {
    const list: Array<{
      day: number;
      x: number;
      y: number;
      bucket?: CalendarDayBucket;
    }> = [];
    const turns = 1.65;
    const minR = 46;
    const maxR = 128;

    for (let day = 1; day <= daysCount; day += 1) {
      const t = (day - 1) / Math.max(1, daysCount - 1);
      const angle = -Math.PI / 2 + t * turns * Math.PI * 2;
      const r = minR + t * (maxR - minR);
      list.push({
        day,
        x: cx + r * Math.cos(angle),
        y: cy + r * Math.sin(angle),
        bucket: dayMap.get(day),
      });
    }
    return list;
  }, [daysCount, dayMap, cx, cy]);

  const spiralPath = useMemo(() => {
    if (points.length === 0) return '';
    return points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');
  }, [points]);

  return (
    <View style={styles.spiralWrap}>
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <Path
          d={spiralPath}
          fill="none"
          stroke={colors.border}
          strokeWidth={2}
          strokeDasharray="4 4"
        />
        <Circle
          cx={cx}
          cy={cy}
          r={34}
          fill={colors.surfaceAlt}
          stroke={colors.border}
          strokeWidth={1}
        />
        <SvgText
          x={cx}
          y={cy - 4}
          fill={colors.text}
          fontSize="14"
          fontWeight="700"
          textAnchor="middle"
        >
          {calendar.cashflow_eur.toFixed(0)} €
        </SvgText>
        <SvgText
          x={cx}
          y={cy + 13}
          fill={colors.textMuted}
          fontSize="9"
          textAnchor="middle"
        >
          {calendar.active_count} activas
        </SvgText>

        {points.map((pt) => {
          const hasItems = Boolean(pt.bucket && pt.bucket.items.length > 0);
          const isSelected = selectedDay === pt.day;
          const dotColor = hasItems
            ? pt.bucket?.items[0]?.color || colors.accent
            : colors.surfaceAlt;
          const radius = isSelected ? 13 : hasItems ? 11 : 8;

          return (
            <G key={pt.day} onPress={() => onSelectDay(pt.day)}>
              <Circle
                cx={pt.x}
                cy={pt.y}
                r={radius}
                fill={dotColor}
                stroke={isSelected ? colors.text : hasItems ? colors.bg : colors.border}
                strokeWidth={isSelected ? 2 : 1}
              />
              <SvgText
                x={pt.x}
                y={pt.y + 3.5}
                fill={hasItems ? colors.text : colors.textDim}
                fontSize={hasItems ? '9.5' : '8'}
                fontWeight={hasItems ? '700' : '500'}
                textAnchor="middle"
              >
                {pt.day}
              </SvgText>
            </G>
          );
        })}
      </Svg>
    </View>
  );
}

export function SubscriptionsScreen() {
  const [month, setMonth] = useState(() => formatMonthKey(new Date()));
  const [calendar, setCalendar] = useState<SubscriptionCalendarResponse | null>(null);
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Add subscription modal
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('EUR');
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [billingDay, setBillingDay] = useState('1');
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const data = await api.getCalendar(month);
        setCalendar(data);
        setSelectedDay(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo cargar el calendario');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [month]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  const upcomingBuckets = useMemo(() => {
    if (!calendar) return [];
    const withItems = calendar.days.filter((d) => d.items.length > 0);
    if (selectedDay !== null) {
      return withItems.filter((d) => d.day === selectedDay);
    }
    return withItems;
  }, [calendar, selectedDay]);

  async function handleCreateSubscription() {
    const parsedAmount = Number(amount.replace(',', '.'));
    const parsedDay = Math.min(31, Math.max(1, Number(billingDay) || 1));
    if (!name.trim() || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      return;
    }

    const nextDate = `${month}-${String(parsedDay).padStart(2, '0')}`;
    setSaving(true);
    try {
      await api.createSubscription({
        name: name.trim(),
        amount_original: parsedAmount,
        currency: currency.trim().toUpperCase() || 'EUR',
        billing_cycle: cycle,
        billing_day: parsedDay,
        next_charge_date: nextDate,
        remind_days_before: 2,
      });
      setModalOpen(false);
      setName('');
      setAmount('');
      await loadData(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al crear suscripción');
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadData(true)}
            tintColor={colors.accent}
          />
        }
      >
        <View style={styles.headerRow}>
          <Text style={styles.screenTitle}>Suscripciones</Text>
          <TouchableOpacity
            style={styles.addBtn}
            onPress={() => setModalOpen(true)}
            activeOpacity={0.8}
          >
            <Ionicons name="add" size={18} color={colors.text} />
            <Text style={styles.addBtnText}>Añadir</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.monthSwitcher}>
          <TouchableOpacity
            style={styles.monthNavBtn}
            onPress={() => setMonth((m) => shiftMonth(m, -1))}
          >
            <Ionicons name="chevron-back" size={20} color={colors.text} />
          </TouchableOpacity>
          <Text style={styles.monthText}>{monthLabel(month)}</Text>
          <TouchableOpacity
            style={styles.monthNavBtn}
            onPress={() => setMonth((m) => shiftMonth(m, 1))}
          >
            <Ionicons name="chevron-forward" size={20} color={colors.text} />
          </TouchableOpacity>
        </View>

        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        {loading && !calendar ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={colors.accent} size="large" />
          </View>
        ) : calendar ? (
          <>
            <View style={styles.kpiRow}>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>Cashflow del mes</Text>
                <Text style={styles.kpiValue}>
                  {calendar.cashflow_eur.toFixed(2)} €
                </Text>
              </View>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>Equivalente mensual</Text>
                <Text style={styles.kpiValue}>
                  {calendar.monthly_equivalent_eur.toFixed(2)} €
                </Text>
              </View>
            </View>

            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardTitle}>Calendario en espiral</Text>
                {selectedDay !== null ? (
                  <TouchableOpacity onPress={() => setSelectedDay(null)}>
                    <Text style={styles.clearFilter}>Ver todo el mes</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              <SpiralCalendar
                calendar={calendar}
                selectedDay={selectedDay}
                onSelectDay={(d) => setSelectedDay((prev) => (prev === d ? null : d))}
              />
            </View>

            <Text style={styles.sectionTitle}>
              {selectedDay !== null
                ? `Cobros del día ${selectedDay}`
                : 'Próximos cobros del mes'}
            </Text>

            {upcomingBuckets.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyText}>No hay cobros para mostrar.</Text>
              </View>
            ) : (
              upcomingBuckets.map((bucket) => (
                <View key={bucket.date} style={styles.bucketCard}>
                  <View style={styles.bucketHeader}>
                    <Text style={styles.bucketDate}>
                      Día {bucket.day} · {bucket.date}
                    </Text>
                    <Text style={styles.bucketTotal}>
                      {bucket.total_eur.toFixed(2)} €
                    </Text>
                  </View>
                  {bucket.items.map((item) => (
                    <View key={item.id} style={styles.subRow}>
                      <View
                        style={[
                          styles.subDot,
                          { backgroundColor: item.color || colors.accent },
                        ]}
                      />
                      <View style={styles.subInfo}>
                        <Text style={styles.subName}>{item.name}</Text>
                        <Text style={styles.subMeta}>
                          {item.billing_cycle} · {item.status}
                        </Text>
                      </View>
                      <Text style={styles.subAmount}>
                        {item.amount_eur.toFixed(2)} €
                      </Text>
                    </View>
                  ))}
                </View>
              ))
            )}
          </>
        ) : null}
      </ScrollView>

      <Modal
        visible={modalOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Nueva suscripción</Text>
              <TouchableOpacity onPress={() => setModalOpen(false)}>
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </TouchableOpacity>
            </View>

            <Text style={styles.label}>Nombre</Text>
            <TextInput
              style={styles.input}
              value={name}
              onChangeText={setName}
              placeholder="Spotify, Netflix, iCloud..."
              placeholderTextColor={colors.textDim}
            />

            <View style={styles.rowInputs}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Importe</Text>
                <TextInput
                  style={styles.input}
                  value={amount}
                  onChangeText={setAmount}
                  placeholder="9.99"
                  placeholderTextColor={colors.textDim}
                  keyboardType="decimal-pad"
                />
              </View>
              <View style={{ width: 90 }}>
                <Text style={styles.label}>Divisa</Text>
                <TextInput
                  style={styles.input}
                  value={currency}
                  onChangeText={setCurrency}
                  placeholder="EUR"
                  placeholderTextColor={colors.textDim}
                  autoCapitalize="characters"
                  maxLength={3}
                />
              </View>
            </View>

            <Text style={styles.label}>Día de cobro (1-31)</Text>
            <TextInput
              style={styles.input}
              value={billingDay}
              onChangeText={setBillingDay}
              keyboardType="number-pad"
              maxLength={2}
            />

            <Text style={styles.label}>Ciclo</Text>
            <View style={styles.cycleRow}>
              {(['monthly', 'yearly', 'weekly'] as BillingCycle[]).map((c) => (
                <TouchableOpacity
                  key={c}
                  style={[styles.cycleChip, cycle === c && styles.cycleChipActive]}
                  onPress={() => setCycle(c)}
                >
                  <Text
                    style={[
                      styles.cycleChipText,
                      cycle === c && styles.cycleChipTextActive,
                    ]}
                  >
                    {c === 'monthly' ? 'Mensual' : c === 'yearly' ? 'Anual' : 'Semanal'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TouchableOpacity
              style={[styles.saveBtn, saving && { opacity: 0.6 }]}
              onPress={handleCreateSubscription}
              disabled={saving}
            >
              {saving ? (
                <ActivityIndicator color={colors.text} />
              ) : (
                <Text style={styles.saveBtnText}>Guardar suscripción</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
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
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  screenTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: colors.text,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.accent,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  addBtnText: {
    color: colors.text,
    fontWeight: '600',
    fontSize: 14,
  },
  monthSwitcher: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 8,
    marginBottom: 14,
  },
  monthNavBtn: {
    padding: 6,
  },
  monthText: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
    textTransform: 'capitalize',
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  kpiCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
  },
  kpiLabel: {
    color: colors.textMuted,
    fontSize: 12,
    marginBottom: 6,
  },
  kpiValue: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    marginBottom: 18,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  cardTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  clearFilter: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  spiralWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 10,
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 18,
    alignItems: 'center',
  },
  emptyText: {
    color: colors.textMuted,
    fontSize: 14,
  },
  bucketCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    marginBottom: 10,
  },
  bucketHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 10,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  bucketDate: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  bucketTotal: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
  },
  subDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginRight: 10,
  },
  subInfo: {
    flex: 1,
  },
  subName: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  subMeta: {
    color: colors.textDim,
    fontSize: 12,
    textTransform: 'capitalize',
  },
  subAmount: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  centerBox: {
    paddingVertical: 60,
    alignItems: 'center',
  },
  errorText: {
    color: colors.danger,
    marginBottom: 12,
    fontSize: 13,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 20,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
  },
  label: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 10,
    marginBottom: 6,
  },
  input: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: colors.text,
    fontSize: 15,
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 10,
  },
  cycleRow: {
    flexDirection: 'row',
    gap: 8,
  },
  cycleChip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  cycleChipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  cycleChipText: {
    color: colors.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
  cycleChipTextActive: {
    color: colors.text,
  },
  saveBtn: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 18,
    marginBottom: 8,
  },
  saveBtnText: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
});
