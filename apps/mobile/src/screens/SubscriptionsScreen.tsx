import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import Svg, { Circle, Defs, G, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { cache } from '../lib/cache';
import { useTheme } from '../theme';
import {
  GlassButton,
  GlassCard,
  GlassSegmentedControl,
  GlassSheetModal,
} from '../components/Glass';
import { BrandIcon } from '../components/BrandIcon';
import type {
  BillingCycle,
  CalendarDayBucket,
  Subscription,
  SubscriptionCalendarResponse,
} from '../types';

interface SubscriptionsScreenProps {
  quickAddSignal?: number;
  topInset?: number;
  bottomInset?: number;
}

const WEEKDAYS_ES = ['L', 'M', 'X', 'J', 'V', 'S', 'D'] as const;

const MONTHS_ES_LONG = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
] as const;

const MONTHS_ES_SHORT = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
] as const;

function formatMonth(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function parseYM(ym: string): { year: number; monthIndex: number } {
  const [y, m] = ym.split('-').map(Number);
  return { year: y || new Date().getFullYear(), monthIndex: (m || 1) - 1 };
}

function monthTitleEs(ym: string): string {
  const { year, monthIndex } = parseYM(ym);
  return `${MONTHS_ES_LONG[monthIndex] ?? 'enero'} ${year}`;
}

function monthOnlyEs(ym: string): string {
  const { monthIndex } = parseYM(ym);
  return MONTHS_ES_LONG[monthIndex] ?? 'este mes';
}

function shortDayMonthEs(ym: string, day: number): string {
  const { monthIndex } = parseYM(ym);
  return `${day} ${MONTHS_ES_SHORT[monthIndex] ?? ''}`;
}

function shiftMonth(ym: string, delta: number): string {
  const { year, monthIndex } = parseYM(ym);
  return formatMonth(new Date(year, monthIndex + delta, 1));
}

function formatEurEs(value: number): string {
  const fixed = Math.abs(value).toFixed(2).replace('.', ',');
  const [intPart, decPart] = fixed.split(',');
  const withDots = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${value < 0 ? '-' : ''}${withDots},${decPart} €`;
}

function cycleLabelEs(cycle: BillingCycle): string {
  switch (cycle) {
    case 'monthly':
      return 'Mensual';
    case 'yearly':
      return 'Anual';
    case 'weekly':
      return 'Semanal';
    case 'custom':
      return 'Personalizado';
  }
}

/** 9 metallic silver spiral binding rings + dark circular punch holes along the top edge */
function SpiralBindingHeader({ isDark }: { isDark: boolean }) {
  const ringCount = 9;
  const viewWidth = 340;
  const viewHeight = 36;
  const startX = 28;
  const endX = viewWidth - 28;
  const step = (endX - startX) / (ringCount - 1);

  return (
    <View style={styles.spiralRingsWrap} pointerEvents="none">
      <Svg width="100%" height={viewHeight} viewBox={`0 0 ${viewWidth} ${viewHeight}`}>
        <Defs>
          <LinearGradient id="ringMetal" x1="0%" y1="0%" x2="100%" y2="0%">
            <Stop offset="0%" stopColor="#94A3B8" />
            <Stop offset="25%" stopColor="#F8FAFC" />
            <Stop offset="55%" stopColor="#CBD5E1" />
            <Stop offset="80%" stopColor="#64748B" />
            <Stop offset="100%" stopColor="#94A3B8" />
          </LinearGradient>
          <LinearGradient id="ringShadow" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor="#E2E8F0" stopOpacity="0.95" />
            <Stop offset="50%" stopColor="#FFFFFF" stopOpacity="1" />
            <Stop offset="100%" stopColor="#64748B" stopOpacity="0.9" />
          </LinearGradient>
        </Defs>
        {Array.from({ length: ringCount }).map((_, idx) => {
          const cx = startX + idx * step;
          return (
            <G key={idx}>
              {/* Punch hole on the card */}
              <Circle
                cx={cx}
                cy={27}
                r={5.2}
                fill={isDark ? '#070D1D' : '#1E293B'}
                opacity={isDark ? 0.92 : 0.85}
              />
              <Circle
                cx={cx}
                cy={27}
                r={5.2}
                fill="none"
                stroke={isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.18)'}
                strokeWidth={0.8}
              />
              {/* Metallic silver loop */}
              <Rect
                x={cx - 3.6}
                y={2}
                width={7.2}
                height={26}
                rx={3.6}
                fill="url(#ringMetal)"
                stroke={isDark ? 'rgba(255,255,255,0.35)' : 'rgba(71,85,105,0.42)'}
                strokeWidth={0.7}
              />
              {/* Specular highlight line on loop */}
              <Rect
                x={cx - 1.4}
                y={4.5}
                width={1.8}
                height={19}
                rx={0.9}
                fill="url(#ringShadow)"
                opacity={0.78}
              />
            </G>
          );
        })}
      </Svg>
    </View>
  );
}

export function SubscriptionsScreen({
  quickAddSignal = 0,
  topInset = 0,
  bottomInset = 96,
}: SubscriptionsScreenProps) {
  const { theme } = useTheme();
  const today = useMemo(() => new Date(), []);
  const currentMonthStr = useMemo(() => formatMonth(today), [today]);

  const [month, setMonth] = useState(() => currentMonthStr);
  const [calendar, setCalendar] = useState<SubscriptionCalendarResponse | null>(null);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedDay, setSelectedDay] = useState<CalendarDayBucket | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingSubId, setEditingSubId] = useState<number | null>(null);

  // Create / Edit form state
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [billingDay, setBillingDay] = useState(String(today.getDate()));
  const [category, setCategory] = useState('');
  const [domain, setDomain] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Quick 180ms page-flip animation
  const pageAnim = useRef(new Animated.Value(1)).current;
  const pageSlide = useRef(new Animated.Value(0)).current;

  const triggerMonthChange = useCallback(
    (delta: number) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      pageAnim.setValue(0.35);
      pageSlide.setValue(delta > 0 ? 14 : -14);
      setMonth((m) => shiftMonth(m, delta));
      Animated.parallel([
        Animated.timing(pageAnim, {
          toValue: 1,
          duration: 200,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(pageSlide, {
          toValue: 0,
          duration: 200,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start();
    },
    [pageAnim, pageSlide]
  );

  const openCreateModal = useCallback(
    (prefillDay?: number) => {
      setEditingSubId(null);
      setName('');
      setAmount('');
      setCycle('monthly');
      setBillingDay(String(prefillDay ?? today.getDate()));
      setCategory('');
      setDomain('');
      setFormOpen(true);
    },
    [today]
  );

  const openEditModal = useCallback(
    (itemId: number) => {
      const full = subscriptions.find((s) => s.id === itemId);
      if (full) {
        setEditingSubId(full.id);
        setName(full.name);
        setAmount(String(full.amount_original).replace('.', ','));
        setCycle(full.billing_cycle);
        setBillingDay(String(full.billing_day));
        setCategory(full.category ?? '');
        setDomain(full.domain ?? '');
        setSelectedDay(null);
        setFormOpen(true);
      }
    },
    [subscriptions]
  );

  const lastQuickAddRef = useRef(quickAddSignal);
  useEffect(() => {
    if (quickAddSignal > lastQuickAddRef.current) {
      lastQuickAddRef.current = quickAddSignal;
      openCreateModal();
    }
  }, [quickAddSignal, openCreateModal]);

  const loadData = useCallback(async (targetMonth: string, isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    let hasCached = false;
    if (!isRefresh) {
      const [cachedCal, cachedSubs] = await Promise.all([
        cache.getCalendar(targetMonth),
        cache.getSubscriptions(),
      ]);
      if (cachedCal) {
        setCalendar(cachedCal);
        hasCached = true;
      }
      if (cachedSubs) {
        setSubscriptions(cachedSubs);
        hasCached = true;
      }
      if (hasCached) setLoading(false);
    }
    try {
      const [cal, subs] = await Promise.all([
        api.getCalendar(targetMonth),
        api.getSubscriptions(),
      ]);
      setCalendar(cal);
      setSubscriptions(subs);
      setOffline(false);
      cache.setCalendar(targetMonth, cal).catch(() => {});
      cache.setSubscriptions(subs).catch(() => {});
    } catch (err) {
      setOffline(true);
      if (!hasCached) {
        setError(err instanceof Error ? err.message : 'Error al cargar suscripciones');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData(month);
  }, [month, loadData]);

  const isCurrentMonth = month === currentMonthStr;
  const todayDayNum = today.getDate();

  // Build Monday-first 7-column calendar rows
  const calendarRows = useMemo(() => {
    const { year, monthIndex } = parseYM(month);
    const daysInMonth =
      calendar?.days_in_month ?? new Date(year, monthIndex + 1, 0).getDate();
    const firstWeekdayMondayZero = (new Date(year, monthIndex, 1).getDay() + 6) % 7;

    const bucketMap = new Map<number, CalendarDayBucket>();
    for (const b of calendar?.days ?? []) {
      bucketMap.set(b.day, b);
    }

    const cells: Array<CalendarDayBucket | null> = [];
    for (let i = 0; i < firstWeekdayMondayZero; i++) {
      cells.push(null);
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${month}-${String(d).padStart(2, '0')}`;
      cells.push(
        bucketMap.get(d) ?? { day: d, date: dateStr, total_eur: 0, items: [] }
      );
    }
    while (cells.length % 7 !== 0) {
      cells.push(null);
    }

    const rows: Array<Array<CalendarDayBucket | null>> = [];
    for (let i = 0; i < cells.length; i += 7) {
      rows.push(cells.slice(i, i + 7));
    }
    return rows;
  }, [calendar, month]);

  // Upcoming charges for the selected month
  const upcomingItems = useMemo(() => {
    const buckets = calendar?.days ?? [];
    const list: Array<{
      day: number;
      date: string;
      item: CalendarDayBucket['items'][number];
    }> = [];
    for (const b of buckets) {
      if (isCurrentMonth && b.day < todayDayNum) continue;
      for (const item of b.items) {
        list.push({ day: b.day, date: b.date, item });
      }
    }
    list.sort((a, b) => a.day - b.day || a.item.name.localeCompare(b.item.name));
    return list;
  }, [calendar, isCurrentMonth, todayDayNum]);

  const heroAmount = useMemo(() => {
    if (isCurrentMonth) {
      return upcomingItems.reduce((acc, entry) => acc + entry.item.amount_eur, 0);
    }
    return calendar?.cashflow_eur ?? 0;
  }, [isCurrentMonth, upcomingItems, calendar]);

  const monthlyAvg = calendar?.monthly_equivalent_eur ?? 0;
  const showAvgPill =
    monthlyAvg > 0 && Math.abs(monthlyAvg - heroAmount) > 0.01;

  async function handleSave() {
    const parsedAmount = Number(amount.replace(',', '.'));
    const parsedDay = Math.min(31, Math.max(1, Number(billingDay) || 1));
    if (!name.trim() || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      return;
    }
    setSaving(true);
    try {
      const { year, monthIndex } = parseYM(month);
      const maxDay = new Date(year, monthIndex + 1, 0).getDate();
      const clampedDay = Math.min(parsedDay, maxDay);
      const nextDate = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(
        clampedDay
      ).padStart(2, '0')}`;

      const payload = {
        name: name.trim(),
        amount_original: parsedAmount,
        currency: 'EUR',
        billing_cycle: cycle,
        billing_day: parsedDay,
        next_charge_date: nextDate,
        category: category.trim() || undefined,
        domain: domain.trim() || undefined,
      };

      if (editingSubId !== null) {
        await api.updateSubscription(editingSubId, payload);
      } else {
        await api.createSubscription(payload);
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setFormOpen(false);
      setEditingSubId(null);
      await loadData(month, true);
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    } finally {
      setSaving(false);
    }
  }

  function confirmDelete(subId: number, subName: string) {
    Alert.alert(
      'Eliminar suscripción',
      `¿Seguro que quieres eliminar "${subName}"?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Eliminar',
          style: 'destructive',
          onPress: async () => {
            setDeleting(true);
            try {
              await api.deleteSubscription(subId);
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
                () => {}
              );
              setFormOpen(false);
              setSelectedDay(null);
              setEditingSubId(null);
              await loadData(month, true);
            } catch {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
                () => {}
              );
            } finally {
              setDeleting(false);
            }
          },
        },
      ]
    );
  }

  const cardSurfaceBg = theme.isDark ? '#131317' : '#FFFFFF';
  const cardBorderColor = theme.isDark
    ? 'rgba(255, 255, 255, 0.10)'
    : 'rgba(0, 0, 0, 0.08)';
  const cardTextPrimary = theme.text;
  const cardTextMuted = theme.textTertiary;
  const todayCircleBg = theme.accent;
  const todayCircleText = theme.accentText;

  return (
    <View style={styles.flex}>
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: topInset, paddingBottom: bottomInset + 24 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadData(month, true)}
            tintColor={theme.accent}
            progressViewOffset={topInset}
          />
        }
      >
        {/* 1. Top Total Block */}
        <View style={styles.topTotalBlock}>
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
              <Text style={[styles.offlineBadgeText, { color: theme.textSecondary }]}>
                Offline · caché local
              </Text>
            </View>
          )}
          <Text style={[styles.heroAmount, { color: theme.text }]}>
            {formatEurEs(heroAmount)}
          </Text>
          <Text style={[styles.heroSubtitle, { color: theme.textSecondary }]}>
            {isCurrentMonth
              ? 'Restante este mes'
              : `A pagar en ${monthOnlyEs(month)}`}
          </Text>
          {showAvgPill ? (
            <View
              style={[
                styles.avgPill,
                {
                  backgroundColor: theme.isDark
                    ? 'rgba(255, 255, 255, 0.08)'
                    : 'rgba(255, 255, 255, 0.62)',
                  borderColor: theme.glassBorderSubtle,
                },
              ]}
            >
              <Text style={[styles.avgPillText, { color: theme.textSecondary }]}>
                Media: {formatEurEs(monthlyAvg)}/mes
              </Text>
            </View>
          ) : null}
        </View>

        {error ? (
          <GlassCard radius={20}>
            <Text style={[styles.errorText, { color: theme.danger }]}>
              {error}
            </Text>
          </GlassCard>
        ) : null}

        {/* 2. Spiral-Bound Desk Calendar Card */}
        <View style={styles.deskCalendarOuter}>
          {/* 9 Metallic Silver Spiral Rings along top edge */}
          <SpiralBindingHeader isDark={theme.isDark} />

          {/* Main Calendar Card */}
          <View
            style={[
              styles.calendarCard,
              {
                backgroundColor: cardSurfaceBg,
                borderColor: cardBorderColor,
                shadowColor: theme.isDark ? '#00040D' : '#0F172A',
              },
            ]}
          >
            {theme.isDark ? (
              <BlurView
                tint="systemChromeMaterialDark"
                intensity={42}
                style={StyleSheet.absoluteFill}
              />
            ) : null}

            {/* Month header row */}
            <View style={styles.calHeaderRow}>
              <Text style={[styles.calMonthTitle, { color: cardTextPrimary }]}>
                {monthTitleEs(month)}
              </Text>
              <View style={styles.calNavGroup}>
                <Pressable
                  onPress={() => triggerMonthChange(-1)}
                  accessibilityLabel="Mes anterior"
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.calNavBtn,
                    {
                      backgroundColor: theme.isDark
                        ? 'rgba(255,255,255,0.08)'
                        : 'rgba(15,23,42,0.05)',
                      opacity: pressed ? 0.6 : 1,
                    },
                  ]}
                >
                  <Ionicons
                    name="chevron-back"
                    size={17}
                    color={cardTextPrimary}
                  />
                </Pressable>
                <Pressable
                  onPress={() => triggerMonthChange(1)}
                  accessibilityLabel="Mes siguiente"
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.calNavBtn,
                    {
                      backgroundColor: theme.isDark
                        ? 'rgba(255,255,255,0.08)'
                        : 'rgba(15,23,42,0.05)',
                      opacity: pressed ? 0.6 : 1,
                    },
                  ]}
                >
                  <Ionicons
                    name="chevron-forward"
                    size={17}
                    color={cardTextPrimary}
                  />
                </Pressable>
              </View>
            </View>

            {/* Weekday headers (Monday-first Spanish) */}
            <View style={styles.weekdayRow}>
              {WEEKDAYS_ES.map((wd) => (
                <Text
                  key={wd}
                  style={[styles.weekdayText, { color: cardTextMuted }]}
                >
                  {wd}
                </Text>
              ))}
            </View>

            {/* 7-column Calendar Grid */}
            {loading && !calendar ? (
              <View style={styles.calLoading}>
                <ActivityIndicator color={theme.accent} />
              </View>
            ) : (
              <Animated.View
                style={[
                  styles.calGrid,
                  {
                    opacity: pageAnim,
                    transform: [{ translateX: pageSlide }],
                  },
                ]}
              >
                {calendarRows.map((row, rIdx) => (
                  <View key={`row-${rIdx}`} style={styles.calRow}>
                    {row.map((bucket, cIdx) => {
                      if (!bucket) {
                        return (
                          <View
                            key={`empty-${rIdx}-${cIdx}`}
                            style={styles.calCell}
                          />
                        );
                      }

                      const isToday =
                        isCurrentMonth && bucket.day === todayDayNum;
                      const count = bucket.items.length;

                      return (
                        <Pressable
                          key={`day-${bucket.day}`}
                          onPress={() => {
                            Haptics.selectionAsync().catch(() => {});
                            if (count > 0) {
                              setSelectedDay(bucket);
                            } else {
                              openCreateModal(bucket.day);
                            }
                          }}
                          style={({ pressed }) => [
                            styles.calCell,
                            pressed && { opacity: 0.65, transform: [{ scale: 0.94 }] },
                          ]}
                        >
                          {count === 0 ? (
                            <View
                              style={[
                                styles.dayNumWrap,
                                isToday && {
                                  backgroundColor: todayCircleBg,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.dayNumText,
                                  {
                                    color: isToday
                                      ? todayCircleText
                                      : cardTextPrimary,
                                    fontWeight: isToday ? '700' : '500',
                                  },
                                ]}
                              >
                                {bucket.day}
                              </Text>
                            </View>
                          ) : count === 1 ? (
                            <View style={styles.singleSubCell}>
                              <BrandIcon
                                name={bucket.items[0].name}
                                domain={bucket.items[0].domain}
                                color={bucket.items[0].color}
                                size={32}
                                borderRadius={9}
                                style={
                                  isToday
                                    ? {
                                        borderWidth: 2,
                                        borderColor: todayCircleBg,
                                      }
                                    : undefined
                                }
                              />
                              <View
                                style={[
                                  styles.dayBadgePill,
                                  {
                                    backgroundColor: isToday
                                      ? todayCircleBg
                                      : theme.isDark
                                        ? '#0F172A'
                                        : '#F1F5F9',
                                    borderColor: cardSurfaceBg,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.dayBadgeText,
                                    {
                                      color: isToday
                                        ? todayCircleText
                                        : cardTextPrimary,
                                    },
                                  ]}
                                >
                                  {bucket.day}
                                </Text>
                              </View>
                            </View>
                          ) : (
                            <View style={styles.multiSubCell}>
                              <View style={styles.multiIconsRow}>
                                <BrandIcon
                                  name={bucket.items[0].name}
                                  domain={bucket.items[0].domain}
                                  color={bucket.items[0].color}
                                  size={22}
                                  borderRadius={6}
                                />
                                <BrandIcon
                                  name={bucket.items[1].name}
                                  domain={bucket.items[1].domain}
                                  color={bucket.items[1].color}
                                  size={22}
                                  borderRadius={6}
                                  style={[
                                    styles.secondOverlapIcon,
                                    { borderColor: cardSurfaceBg },
                                  ]}
                                />
                              </View>
                              <Text
                                style={[
                                  styles.multiDayNum,
                                  {
                                    color: isToday
                                      ? theme.accent
                                      : cardTextMuted,
                                    fontWeight: isToday ? '700' : '600',
                                  },
                                ]}
                              >
                                {bucket.day}
                              </Text>
                            </View>
                          )}
                        </Pressable>
                      );
                    })}
                  </View>
                ))}
              </Animated.View>
            )}
          </View>

          {/* Stacked Paper Pad Effect (2 subtle offset layers underneath) */}
          <View
            style={[
              styles.stackLayer1,
              {
                backgroundColor: theme.isDark ? '#101014' : '#F8F8FA',
                borderColor: cardBorderColor,
              },
            ]}
          />
          <View
            style={[
              styles.stackLayer2,
              {
                backgroundColor: theme.isDark ? '#0C0C0F' : '#F1F1F4',
                borderColor: cardBorderColor,
              },
            ]}
          />
        </View>

        {/* 3. "Próximos" Section */}
        <View style={styles.upcomingSection}>
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>
              Próximos
            </Text>
            <Pressable
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                openCreateModal();
              }}
              hitSlop={8}
              style={({ pressed }) => [
                styles.addChip,
                {
                  backgroundColor: theme.isDark
                    ? 'rgba(255,255,255,0.10)'
                    : 'rgba(255,255,255,0.72)',
                  borderColor: theme.glassBorderSubtle,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Ionicons name="add" size={15} color={theme.text} />
              <Text style={[styles.addChipText, { color: theme.text }]}>
                Añadir
              </Text>
            </Pressable>
          </View>

          {upcomingItems.length === 0 ? (
            <View
              style={[
                styles.emptyUpcomingPill,
                {
                  backgroundColor: theme.isDark
                    ? 'rgba(28, 34, 52, 0.62)'
                    : 'rgba(255, 255, 255, 0.78)',
                  borderColor: cardBorderColor,
                },
              ]}
            >
              <Text
                style={[styles.emptyUpcomingText, { color: theme.textSecondary }]}
              >
                Sin más cargos en {monthOnlyEs(month)}
              </Text>
            </View>
          ) : (
            <View
              style={[
                styles.upcomingCard,
                {
                  backgroundColor: cardSurfaceBg,
                  borderColor: cardBorderColor,
                  shadowColor: theme.isDark ? '#00040D' : '#0F172A',
                },
              ]}
            >
              {upcomingItems.map((entry, idx) => {
                const isLast = idx === upcomingItems.length - 1;
                return (
                  <Pressable
                    key={`${entry.date}-${entry.item.id}-${idx}`}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      openEditModal(entry.item.id);
                    }}
                    style={({ pressed }) => [
                      styles.upcomingRow,
                      !isLast && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.separator,
                      },
                      pressed && {
                        backgroundColor: theme.isDark
                          ? 'rgba(255,255,255,0.05)'
                          : 'rgba(15,23,42,0.03)',
                      },
                    ]}
                  >
                    <BrandIcon
                      name={entry.item.name}
                      domain={entry.item.domain}
                      color={entry.item.color}
                      size={36}
                      borderRadius={10}
                    />
                    <View style={styles.upcomingInfo}>
                      <Text
                        style={[styles.upcomingName, { color: cardTextPrimary }]}
                        numberOfLines={1}
                      >
                        {entry.item.name}
                      </Text>
                      <Text
                        style={[styles.upcomingDate, { color: cardTextMuted }]}
                      >
                        {shortDayMonthEs(month, entry.day)}
                      </Text>
                    </View>
                    <Text
                      style={[styles.upcomingAmount, { color: cardTextPrimary }]}
                    >
                      {formatEurEs(entry.item.amount_eur)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>

      {/* Day Breakdown Sheet */}
      <GlassSheetModal
        visible={selectedDay !== null}
        onClose={() => setSelectedDay(null)}
        title={
          selectedDay
            ? `${selectedDay.day} de ${monthOnlyEs(month)}`
            : ''
        }
        subtitle={
          selectedDay
            ? `Total ${formatEurEs(selectedDay.total_eur)}`
            : undefined
        }
      >
        {selectedDay?.items.map((item) => (
          <View
            key={item.id}
            style={[
              styles.dayItemRow,
              { borderBottomColor: theme.separator },
            ]}
          >
            <BrandIcon
              name={item.name}
              domain={item.domain}
              color={item.color}
              size={36}
              borderRadius={10}
            />
            <Pressable
              style={{ flex: 1 }}
              onPress={() => openEditModal(item.id)}
            >
              <Text style={[styles.dayItemName, { color: theme.text }]}>
                {item.name}
              </Text>
              <Text style={[styles.dayItemMeta, { color: theme.textSecondary }]}>
                {cycleLabelEs(item.billing_cycle)}
              </Text>
            </Pressable>
            <Text style={[styles.dayItemAmount, { color: theme.text }]}>
              {formatEurEs(item.amount_eur)}
            </Text>
            <Pressable
              onPress={() => openEditModal(item.id)}
              hitSlop={8}
              style={styles.sheetActionBtn}
              accessibilityLabel={`Editar ${item.name}`}
            >
              <Ionicons name="pencil-outline" size={18} color={theme.textSecondary} />
            </Pressable>
            <Pressable
              onPress={() => confirmDelete(item.id, item.name)}
              hitSlop={8}
              style={styles.sheetActionBtn}
              accessibilityLabel={`Eliminar ${item.name}`}
            >
              <Ionicons name="trash-outline" size={18} color={theme.danger} />
            </Pressable>
          </View>
        ))}

        {selectedDay ? (
          <View style={{ marginTop: 8 }}>
            <GlassButton
              label={`Añadir otro cargo el día ${selectedDay.day}`}
              variant="glass"
              icon="add"
              onPress={() => {
                const day = selectedDay.day;
                setSelectedDay(null);
                openCreateModal(day);
              }}
            />
          </View>
        ) : null}
      </GlassSheetModal>

      {/* Create / Edit Subscription Sheet */}
      <GlassSheetModal
        visible={formOpen}
        onClose={() => {
          setFormOpen(false);
          setEditingSubId(null);
        }}
        title={
          editingSubId !== null ? 'Editar suscripción' : 'Nueva suscripción'
        }
        subtitle={
          editingSubId !== null
            ? 'Actualiza los datos de este cobro recurrente'
            : 'Añade un cobro recurrente a tu calendario'
        }
      >
        <View style={styles.formField}>
          <Text style={[styles.formLabel, { color: theme.textSecondary }]}>
            Nombre
          </Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Netflix, Spotify, iCloud+..."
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
              placeholder="9,99"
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
          <View style={[styles.formField, { width: 96 }]}>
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

        <View style={styles.formRow}>
          <View style={[styles.formField, { flex: 1 }]}>
            <Text style={[styles.formLabel, { color: theme.textSecondary }]}>
              Dominio (icono)
            </Text>
            <TextInput
              value={domain}
              onChangeText={setDomain}
              placeholder="netflix.com"
              placeholderTextColor={theme.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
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
          <View style={[styles.formField, { flex: 1 }]}>
            <Text style={[styles.formLabel, { color: theme.textSecondary }]}>
              Categoría
            </Text>
            <TextInput
              value={category}
              onChangeText={setCategory}
              placeholder="Media, Cloud..."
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
        </View>

        <GlassButton
          label={
            saving
              ? 'Guardando...'
              : editingSubId !== null
                ? 'Guardar cambios'
                : 'Guardar suscripción'
          }
          variant="primary"
          icon="checkmark"
          disabled={saving || deleting}
          onPress={handleSave}
        />

        {editingSubId !== null ? (
          <GlassButton
            label={deleting ? 'Eliminando...' : 'Eliminar suscripción'}
            variant="danger"
            icon="trash-outline"
            disabled={saving || deleting}
            onPress={() => confirmDelete(editingSubId, name || 'esta suscripción')}
          />
        ) : null}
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
    paddingTop: 6,
    gap: 18,
  },
  // 1. Top Total Block
  topTotalBlock: {
    alignItems: 'center',
    paddingTop: 6,
    paddingBottom: 2,
    gap: 4,
  },
  heroAmount: {
    fontSize: 44,
    fontWeight: '700',
    letterSpacing: -1.5,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  heroSubtitle: {
    fontSize: 15,
    fontWeight: '500',
    letterSpacing: -0.2,
  },
  avgPill: {
    marginTop: 6,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  avgPillText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  // 2. Spiral-Bound Calendar Card
  deskCalendarOuter: {
    marginTop: 4,
  },
  spiralRingsWrap: {
    height: 36,
    marginBottom: -22,
    zIndex: 10,
    paddingHorizontal: 10,
  },
  calendarCard: {
    borderRadius: 24,
    borderWidth: 1,
    paddingTop: 32,
    paddingHorizontal: 16,
    paddingBottom: 18,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.14,
    shadowRadius: 24,
    elevation: 8,
    zIndex: 3,
  },
  calHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    paddingHorizontal: 4,
  },
  calMonthTitle: {
    fontSize: 19,
    fontWeight: '700',
    letterSpacing: -0.4,
    textTransform: 'capitalize',
  },
  calNavGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  calNavBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekdayRow: {
    flexDirection: 'row',
    marginBottom: 10,
  },
  weekdayText: {
    flex: 1,
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  calLoading: {
    height: 220,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calGrid: {
    gap: 6,
  },
  calRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  calCell: {
    flex: 1,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayNumWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayNumText: {
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  singleSubCell: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayBadgePill: {
    position: 'absolute',
    right: -3,
    bottom: -3,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
  },
  dayBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  multiSubCell: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  multiIconsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  secondOverlapIcon: {
    marginLeft: -8,
    borderWidth: 1.5,
  },
  multiDayNum: {
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  // Stacked paper pad edges
  stackLayer1: {
    height: 12,
    marginTop: -6,
    marginHorizontal: 12,
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 20,
    borderWidth: 1,
    borderTopWidth: 0,
    zIndex: 2,
  },
  stackLayer2: {
    height: 10,
    marginTop: -5,
    marginHorizontal: 24,
    borderBottomLeftRadius: 18,
    borderBottomRightRadius: 18,
    borderWidth: 1,
    borderTopWidth: 0,
    zIndex: 1,
  },
  // 3. Próximos Section
  upcomingSection: {
    gap: 10,
    marginTop: 2,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  addChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  addChipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  emptyUpcomingPill: {
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 16,
    paddingHorizontal: 18,
    alignItems: 'center',
  },
  emptyUpcomingText: {
    fontSize: 14,
    fontWeight: '500',
  },
  upcomingCard: {
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 4,
  },
  upcomingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  upcomingInfo: {
    flex: 1,
    gap: 2,
  },
  upcomingName: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  upcomingDate: {
    fontSize: 13,
    fontWeight: '500',
  },
  upcomingAmount: {
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  errorText: {
    fontSize: 14,
    fontWeight: '500',
  },
  // Sheets & Forms
  dayItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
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
  sheetActionBtn: {
    padding: 4,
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
  offlineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    marginBottom: 6,
  },
  offlineBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
});
