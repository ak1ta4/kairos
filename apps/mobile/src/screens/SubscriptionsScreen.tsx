import Motion, { FadeInDown, LinearTransition } from 'react-native-reanimated';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Keyboard,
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
import { api, getSessionEpoch } from '../lib/api';
import { cache } from '../lib/cache';
import {
  isSameMobileSession,
  type MobileSessionGuard,
} from '../lib/reminderSync';
import { useTheme } from '../theme';
import {
  GlassButton,
  GlassCard,
  GlassSegmentedControl,
  GlassSheetModal,
} from '../components/Glass';
import { BrandIcon, resolveBrandMeta } from '../components/BrandIcon';
import type {
  BillingCycle,
  CalendarDayBucket,
  QuickExpense,
  Subscription,
  SubscriptionCalendarResponse,
} from '../types';

interface SubscriptionsScreenProps {
  userId?: number;
  quickAddSignal?: number;
  topInset?: number;
  bottomInset?: number;
}

type AddModalTab = 'expense' | 'subscription';

const DAY_WHEEL_ITEM_W = 46;
const DAYS_1_TO_31 = Array.from({ length: 31 }, (_, i) => i + 1);

function DayWheelPicker({
  value,
  maxDay = 31,
  onChange,
}: {
  value: number;
  maxDay?: number;
  onChange: (day: number) => void;
}) {
  const { theme } = useTheme();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const clamped = Math.min(maxDay, Math.max(1, value || 1));
  const days = useMemo(() => DAYS_1_TO_31.slice(0, maxDay), [maxDay]);

  useEffect(() => {
    const x = (clamped - 1) * DAY_WHEEL_ITEM_W;
    const timer = setTimeout(() => {
      scrollRef.current?.scrollTo({ x, animated: false });
    }, 30);
    return () => clearTimeout(timer);
  }, [clamped]);

  const handleSelect = (day: number) => {
    Keyboard.dismiss();
    Haptics.selectionAsync().catch(() => {});
    onChange(day);
    scrollRef.current?.scrollTo({
      x: (day - 1) * DAY_WHEEL_ITEM_W,
      animated: true,
    });
  };

  return (
    <View
      style={[
        styles.dayWheelWrap,
        {
          backgroundColor: theme.inputFill,
          borderColor: theme.glassBorderSubtle,
        },
      ]}
    >
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={DAY_WHEEL_ITEM_W}
        decelerationRate="fast"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.dayWheelContent}
        onMomentumScrollEnd={(e) => {
          const idx = Math.round(
            e.nativeEvent.contentOffset.x / DAY_WHEEL_ITEM_W
          );
          const nextDay = Math.min(maxDay, Math.max(1, idx + 1));
          if (nextDay !== clamped) {
            Haptics.selectionAsync().catch(() => {});
            onChange(nextDay);
          }
        }}
      >
        {days.map((d) => {
          const active = d === clamped;
          return (
            <Pressable
              key={d}
              onPress={() => handleSelect(d)}
              style={[
                styles.dayWheelItem,
                active && {
                  backgroundColor: theme.accent,
                },
              ]}
            >
              <Text
                style={[
                  styles.dayWheelText,
                  {
                    color: active ? theme.accentText : theme.textSecondary,
                    fontWeight: active ? '700' : '500',
                  },
                ]}
              >
                {d}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

interface SubscriptionPreset {
  name: string;
  domain: string;
  color: string;
  price: string;
  category: string;
}

const SUBSCRIPTION_PRESETS: SubscriptionPreset[] = [
  { name: 'Netflix', domain: 'netflix.com', color: '#E50914', price: '12,99', category: 'Media' },
  { name: 'Spotify', domain: 'spotify.com', color: '#1DB954', price: '10,99', category: 'Música' },
  { name: 'iCloud+', domain: 'icloud.com', color: '#0A84FF', price: '2,99', category: 'Cloud' },
  { name: 'YouTube', domain: 'youtube.com', color: '#FF0000', price: '13,99', category: 'Media' },
  { name: 'ChatGPT', domain: 'openai.com', color: '#10A37F', price: '22,00', category: 'IA' },
  { name: 'Claude', domain: 'claude.ai', color: '#D97757', price: '20,00', category: 'IA' },
  { name: 'Amazon Prime', domain: 'primevideo.com', color: '#00A8E1', price: '4,99', category: 'Media' },
  { name: 'Disney+', domain: 'disneyplus.com', color: '#113CCF', price: '8,99', category: 'Media' },
  { name: 'Gym', domain: '', color: '#FE8019', price: '29,99', category: 'Salud' },
];

interface ExpenseQuickChip {
  label: string;
  category: string;
  icon: keyof typeof Ionicons.glyphMap;
  presetMerchant?: string;
  presetAmount?: string;
}

const EXPENSE_QUICK_CHIPS: ExpenseQuickChip[] = [
  {
    label: 'Café 2€',
    category: 'Café',
    icon: 'cafe-outline',
    presetMerchant: 'Café',
    presetAmount: '2,00',
  },
  { label: 'Supermercado', category: 'Supermercado', icon: 'cart-outline' },
  { label: 'Comida', category: 'Comida', icon: 'restaurant-outline' },
  { label: 'Transporte', category: 'Transporte', icon: 'train-outline' },
  { label: 'Ocio', category: 'Ocio', icon: 'ticket-outline' },
  { label: 'Compras', category: 'Compras', icon: 'bag-handle-outline' },
];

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

function formatYMD(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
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

function shortDateStrEs(ymd: string): string {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3) return ymd;
  const [, m, d] = parts;
  return `${d} ${MONTHS_ES_SHORT[(m || 1) - 1] ?? ''}`;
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
  userId = 0,
  quickAddSignal = 0,
  topInset = 0,
  bottomInset = 96,
}: SubscriptionsScreenProps) {
  const mountedRef = useRef(true);
  const userIdRef = useRef(userId);
  const loadRequestRef = useRef(0);

  const captureSessionGuard = useCallback(
    (): MobileSessionGuard => ({
      userId: userIdRef.current,
      apiEpoch: getSessionEpoch(),
      cacheEpoch: cache.getEpoch(),
    }),
    []
  );

  const isSessionCurrent = useCallback(
    (guard: MobileSessionGuard): boolean =>
      isSameMobileSession(guard, captureSessionGuard(), mountedRef.current),
    [captureSessionGuard]
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (userIdRef.current !== userId) {
      userIdRef.current = userId;
      loadRequestRef.current += 1;
      setCalendar(null);
      setSubscriptions([]);
      setExpenses([]);
      setExpensesTotal(0);
      setError(null);
    }
  }, [userId]);
  const { theme } = useTheme();
  const today = useMemo(() => new Date(), []);
  const currentMonthStr = useMemo(() => formatMonth(today), [today]);

  const [month, setMonth] = useState(() => currentMonthStr);
  const [calendar, setCalendar] = useState<SubscriptionCalendarResponse | null>(null);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [expenses, setExpenses] = useState<QuickExpense[]>([]);
  const [expensesTotal, setExpensesTotal] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedDay, setSelectedDay] = useState<CalendarDayBucket | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [modalTab, setModalTab] = useState<AddModalTab>('expense');
  const [editingSubId, setEditingSubId] = useState<number | null>(null);

  // Create / Edit Subscription form state
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [billingDay, setBillingDay] = useState(String(today.getDate()));
  const [category, setCategory] = useState('');
  const [domain, setDomain] = useState('');
  const [brandColor, setBrandColor] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Quick Expense form state
  const [quickText, setQuickText] = useState('');
  const [expMerchant, setExpMerchant] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expCategory, setExpCategory] = useState('Otros');
  const [expDate, setExpDate] = useState(() => formatYMD(today));
  const [expError, setExpError] = useState<string | null>(null);

  // Quick 200ms page-flip animation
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

  const openQuickAddModal = useCallback(
    (initialTab: AddModalTab = 'expense', prefillDay?: number) => {
      const { year, monthIndex } = parseYM(month);
      const maxDay = new Date(year, monthIndex + 1, 0).getDate();
      const targetDay = Math.min(prefillDay ?? today.getDate(), maxDay);
      const ymd = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(
        targetDay
      ).padStart(2, '0')}`;

      setEditingSubId(null);
      setModalTab(initialTab);
      // Reset subscription fields
      setName('');
      setAmount('');
      setCycle('monthly');
      setBillingDay(String(prefillDay ?? today.getDate()));
      setCategory('');
      setDomain('');
      setBrandColor(undefined);
      // Reset quick expense fields
      setQuickText('');
      setExpMerchant('');
      setExpAmount('');
      setExpCategory('Otros');
      setExpDate(prefillDay ? ymd : formatYMD(today));
      setExpError(null);
      setFormOpen(true);
    },
    [month, today]
  );

  const openEditModal = useCallback(
    (itemId: number) => {
      const full = subscriptions.find((s) => s.id === itemId);
      if (full) {
        setEditingSubId(full.id);
        setModalTab('subscription');
        setName(full.name);
        setAmount(String(full.amount_original).replace('.', ','));
        setCycle(full.billing_cycle);
        setBillingDay(String(full.billing_day));
        setCategory(full.category ?? '');
        setDomain(full.domain ?? '');
        setBrandColor(full.color ?? undefined);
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
      openQuickAddModal('expense');
    }
  }, [quickAddSignal, openQuickAddModal]);

  const loadData = useCallback(
    async (targetMonth: string, isRefresh = false) => {
      const loadSession = captureSessionGuard();
      const loadId = ++loadRequestRef.current;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      let hasCached = false;
      if (!isRefresh) {
        const [cachedCal, cachedSubs, cachedExps] = await Promise.all([
          cache.getCalendar(targetMonth),
          cache.getSubscriptions(),
          cache.getExpenses(targetMonth),
        ]);
        if (!isSessionCurrent(loadSession) || loadId !== loadRequestRef.current) {
          return;
        }
        if (cachedCal) {
          setCalendar(cachedCal);
          hasCached = true;
        }
        if (cachedSubs) {
          setSubscriptions(cachedSubs);
          hasCached = true;
        }
        if (cachedExps) {
          setExpenses(cachedExps.expenses);
          setExpensesTotal(cachedExps.total_eur);
        }
        if (hasCached) setLoading(false);
      }
      try {
        const [cal, subs, expRes] = await Promise.all([
          api.getCalendar(targetMonth),
          api.getSubscriptions(),
          api.listExpenses(targetMonth).catch(() => null),
        ]);
        if (!isSessionCurrent(loadSession) || loadId !== loadRequestRef.current) {
          return;
        }
        setCalendar(cal);
        setSubscriptions(subs);
        if (expRes) {
          setExpenses(expRes.expenses);
          setExpensesTotal(expRes.total_eur);
          cache.setExpenses(targetMonth, expRes, loadSession.cacheEpoch).catch(() => {});
        }
        setOffline(false);
        cache.setCalendar(targetMonth, cal, loadSession.cacheEpoch).catch(() => {});
        cache.setSubscriptions(subs, loadSession.cacheEpoch).catch(() => {});
      } catch (err) {
        if (isSessionCurrent(loadSession) && loadId === loadRequestRef.current) {
          setOffline(true);
          if (!hasCached) {
            setError(
              err instanceof Error ? err.message : 'Error al cargar suscripciones'
            );
          }
        }
      } finally {
        if (isSessionCurrent(loadSession) && loadId === loadRequestRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [captureSessionGuard, isSessionCurrent]
  );

  useEffect(() => {
    loadData(month);
  }, [month, loadData]);

  const isCurrentMonth = month === currentMonthStr;
  const todayDayNum = today.getDate();

  // Map quick expenses by day number within the currently selected month
  const expensesByDay = useMemo(() => {
    const map = new Map<number, QuickExpense[]>();
    for (const exp of expenses) {
      if (!exp.expense_date.startsWith(month)) continue;
      const dayNum = Number(exp.expense_date.slice(8, 10));
      if (!dayNum || Number.isNaN(dayNum)) continue;
      const arr = map.get(dayNum) ?? [];
      arr.push(exp);
      map.set(dayNum, arr);
    }
    return map;
  }, [expenses, month]);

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

  const selectedDayExpenses = useMemo(
    () => (selectedDay ? expensesByDay.get(selectedDay.day) ?? [] : []),
    [selectedDay, expensesByDay]
  );

  const selectedDayTotalEur = useMemo(() => {
    if (!selectedDay) return 0;
    const expSum = selectedDayExpenses.reduce((acc, e) => acc + e.amount_eur, 0);
    return selectedDay.total_eur + expSum;
  }, [selectedDay, selectedDayExpenses]);

  const applyPreset = (preset: SubscriptionPreset) => {
    Haptics.selectionAsync().catch(() => {});
    setName(preset.name);
    setDomain(preset.domain);
    setBrandColor(preset.color);
    setAmount(preset.price);
    setCategory(preset.category);
  };

  const applyExpenseChip = (chip: ExpenseQuickChip) => {
    Haptics.selectionAsync().catch(() => {});
    setExpCategory(chip.category);
    setExpError(null);
    if (chip.presetMerchant && chip.presetAmount) {
      setExpMerchant(chip.presetMerchant);
      setExpAmount(chip.presetAmount);
      setQuickText(`${chip.presetMerchant} ${chip.presetAmount}`);
    }
  };

  async function handleSaveQuickText() {
    const trimmed = quickText.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    setExpError(null);
    try {
      await api.createQuickExpense({
        text: trimmed,
        category: expCategory !== 'Otros' ? expCategory : undefined,
        expense_date: expDate,
        source: 'manual',
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setFormOpen(false);
      await loadData(month, true);
    } catch (err) {
      setExpError(
        err instanceof Error
          ? err.message
          : 'No se pudo reconocer el importe. Ejemplo: "Mercadona 23,40".'
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveStructuredExpense() {
    if (saving) return;
    setExpError(null);

    // If user typed in natural text box and left structured empty, submit natural text!
    if (!expMerchant.trim() && !expAmount.trim() && quickText.trim()) {
      await handleSaveQuickText();
      return;
    }

    const parsedAmount = Number(expAmount.replace(',', '.').replace(/[^\d.]/g, ''));
    if (!expMerchant.trim() || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      setExpError('Indica un comercio y un importe válido (ej. 14,50).');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      return;
    }

    setSaving(true);
    try {
      await api.createQuickExpense({
        merchant: expMerchant.trim(),
        amount: parsedAmount,
        currency: 'EUR',
        category: expCategory || 'Otros',
        expense_date: expDate,
        source: 'manual',
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setFormOpen(false);
      await loadData(month, true);
    } catch (err) {
      setExpError(
        err instanceof Error ? err.message : 'Error al guardar el gasto rápido.'
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveSubscription() {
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

      const resolved = resolveBrandMeta(name.trim(), domain.trim() || null, brandColor);

      const payload = {
        name: name.trim(),
        amount_original: parsedAmount,
        currency: 'EUR',
        billing_cycle: cycle,
        billing_day: parsedDay,
        next_charge_date: nextDate,
        category: category.trim() || undefined,
        domain: domain.trim() || resolved.domain || undefined,
        color: brandColor || resolved.color || undefined,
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

  function confirmDeleteSubscription(subId: number, subName: string) {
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

  function confirmDeleteExpense(exp: QuickExpense) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    Alert.alert(
      'Eliminar gasto rápido',
      `¿Eliminar "${exp.merchant}" (${formatEurEs(exp.amount_eur)})?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Eliminar',
          style: 'destructive',
          onPress: async () => {
            const backup = expenses;
            const next = expenses.filter((e) => e.id !== exp.id);
            setExpenses(next);
            setExpensesTotal(next.reduce((sum, e) => sum + e.amount_eur, 0));
            try {
              await api.deleteExpense(exp.id);
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
                () => {}
              );
              cache
                .setExpenses(month, {
                  month,
                  total_eur: next.reduce((sum, e) => sum + e.amount_eur, 0),
                  expenses: next,
                })
                .catch(() => {});
            } catch {
              setExpenses(backup);
              setExpensesTotal(backup.reduce((sum, e) => sum + e.amount_eur, 0));
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
                () => {}
              );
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
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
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
        <Motion.View
          entering={FadeInDown.delay(0).springify().damping(18).stiffness(160)}
          style={styles.topTotalBlock}
        >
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
          <View style={styles.heroPillsRow}>
            {showAvgPill ? (
              <View
                style={[
                  styles.avgPill,
                  {
                    backgroundColor: theme.isDark
                      ? 'rgba(255, 255, 255, 0.08)'
                      : 'rgba(255, 255, 255, 0.72)',
                    borderColor: theme.glassBorderSubtle,
                  },
                ]}
              >
                <Text style={[styles.avgPillText, { color: theme.textSecondary }]}>
                  Media: {formatEurEs(monthlyAvg)}/mes
                </Text>
              </View>
            ) : null}
            {expensesTotal > 0 ? (
              <View
                style={[
                  styles.avgPill,
                  {
                    backgroundColor: theme.accentSoft,
                    borderColor: theme.accentBorder,
                  },
                ]}
              >
                <Text style={[styles.avgPillText, { color: theme.accent }]}>
                  Gastos: {formatEurEs(expensesTotal)}
                </Text>
              </View>
            ) : null}
          </View>
        </Motion.View>

        {error ? (
          <GlassCard radius={20}>
            <Text style={[styles.errorText, { color: theme.danger }]}>
              {error}
            </Text>
          </GlassCard>
        ) : null}

        {/* 2. Spiral-Bound Desk Calendar Card */}
        <Motion.View
          entering={FadeInDown.delay(45).springify().damping(18).stiffness(160)}
          style={styles.deskCalendarOuter}
        >
          <SpiralBindingHeader isDark={theme.isDark} />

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

            {/* Weekday headers */}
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
                      const dayExps = expensesByDay.get(bucket.day) ?? [];
                      const hasExpenses = dayExps.length > 0;

                      return (
                        <Pressable
                          key={`day-${bucket.day}`}
                          onPress={() => {
                            Haptics.selectionAsync().catch(() => {});
                            if (count > 0 || hasExpenses) {
                              setSelectedDay(bucket);
                            } else {
                              openQuickAddModal('expense', bucket.day);
                            }
                          }}
                          style={({ pressed }) => [
                            styles.calCell,
                            pressed && { opacity: 0.65, transform: [{ scale: 0.94 }] },
                          ]}
                        >
                          {count === 0 ? (
                            <View style={styles.emptyDayInner}>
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
                              {hasExpenses && (
                                <View
                                  style={[
                                    styles.expenseDot,
                                    { backgroundColor: theme.accent },
                                  ]}
                                />
                              )}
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
                              {hasExpenses && (
                                <View
                                  style={[
                                    styles.expenseCornerDot,
                                    {
                                      backgroundColor: theme.accent,
                                      borderColor: cardSurfaceBg,
                                    },
                                  ]}
                                />
                              )}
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
                              <View style={styles.multiDayFooter}>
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
                                {hasExpenses && (
                                  <View
                                    style={[
                                      styles.expenseDotInline,
                                      { backgroundColor: theme.accent },
                                    ]}
                                  />
                                )}
                              </View>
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

          {/* Stacked Paper Pad Effect */}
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
        </Motion.View>

        {/* 3. "Próximos" Section */}
        <Motion.View
          entering={FadeInDown.delay(90).springify().damping(18).stiffness(160)}
          layout={LinearTransition.duration(180)}
          style={styles.upcomingSection}
        >
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>
              Próximos
            </Text>
            <Pressable
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                openQuickAddModal('subscription');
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
              <Ionicons name="add" size={15} color={theme.accent} />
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
                  backgroundColor: theme.glassFill,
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
        </Motion.View>

        {/* 4. "Gastos rápidos" Section */}
        <Motion.View
          entering={FadeInDown.delay(135).springify().damping(18).stiffness(160)}
          layout={LinearTransition.duration(180)}
          style={styles.upcomingSection}
        >
          <View style={styles.sectionHeaderRow}>
            <View style={[styles.expenseHeaderLeft, { flex: 1, flexShrink: 1, marginRight: 8 }]}>
              <Text
                style={[styles.sectionTitle, { color: theme.text, flexShrink: 1 }]}
                numberOfLines={1}
              >
                Gastos rápidos
              </Text>
              <View
                style={[
                  styles.expenseTotalBadge,
                  {
                    backgroundColor: theme.accentSoft,
                    borderColor: theme.accentBorder,
                  },
                ]}
              >
                <Text
                  style={[styles.expenseTotalText, { color: theme.accent }]}
                >
                  {formatEurEs(expensesTotal)}
                </Text>
              </View>
            </View>
            <Pressable
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                openQuickAddModal('expense');
              }}
              hitSlop={8}
              style={({ pressed }) => [
                styles.addChip,
                {
                  flexShrink: 0,
                  backgroundColor: theme.accent,
                  borderColor: theme.accent,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <Ionicons name="flash" size={13} color={theme.accentText} />
              <Text style={[styles.addChipText, { color: theme.accentText }]}>
                Gasto
              </Text>
            </Pressable>
          </View>

          {expenses.length === 0 ? (
            <Pressable
              onPress={() => openQuickAddModal('expense')}
              style={({ pressed }) => [
                styles.emptyUpcomingPill,
                {
                  backgroundColor: theme.glassFill,
                  borderColor: cardBorderColor,
                  opacity: pressed ? 0.78 : 1,
                },
              ]}
            >
              <Text
                style={[styles.emptyUpcomingText, { color: theme.textSecondary }]}
              >
                Sin gastos rápidos en {monthOnlyEs(month)} · Toca para añadir
              </Text>
            </Pressable>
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
              {expenses.slice(0, 15).map((exp, idx, list) => {
                const isLast = idx === list.length - 1;
                return (
                  <View
                    key={exp.id}
                    style={[
                      styles.upcomingRow,
                      !isLast && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.separator,
                      },
                    ]}
                  >
                    <BrandIcon
                      name={exp.merchant || exp.category}
                      size={36}
                      borderRadius={10}
                    />
                    <View style={styles.upcomingInfo}>
                      <View style={styles.expenseNameRow}>
                        <Text
                          style={[styles.upcomingName, { color: cardTextPrimary }]}
                          numberOfLines={1}
                        >
                          {exp.merchant}
                        </Text>
                        {exp.source === 'apple_pay' && (
                          <View
                            style={[
                              styles.sourceTag,
                              { backgroundColor: theme.glassFillSubtle },
                            ]}
                          >
                            <Text
                              style={[
                                styles.sourceTagText,
                                { color: theme.textSecondary },
                              ]}
                            >
                              Pay
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text
                        style={[styles.upcomingDate, { color: cardTextMuted }]}
                        numberOfLines={1}
                      >
                        {exp.category} · {shortDateStrEs(exp.expense_date)}
                      </Text>
                    </View>
                    <Text
                      style={[styles.upcomingAmount, { color: cardTextPrimary }]}
                    >
                      {formatEurEs(exp.amount_eur)}
                    </Text>
                    <Pressable
                      onPress={() => confirmDeleteExpense(exp)}
                      hitSlop={8}
                      style={({ pressed }) => [
                        styles.deleteIconBtn,
                        pressed && { opacity: 0.6 },
                      ]}
                      accessibilityLabel={`Eliminar gasto ${exp.merchant}`}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={17}
                        color={theme.textTertiary}
                      />
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )}
        </Motion.View>
      </ScrollView>

      {/* Day Breakdown Sheet (Subscriptions + Quick Expenses) */}
      <GlassSheetModal
        visible={selectedDay !== null}
        onClose={() => setSelectedDay(null)}
        title={
          selectedDay ? `${selectedDay.day} de ${monthOnlyEs(month)}` : ''
        }
        subtitle={
          selectedDay ? `Total ${formatEurEs(selectedDayTotalEur)}` : undefined
        }
      >
        {selectedDay && selectedDay.items.length > 0 && (
          <View style={styles.sheetGroup}>
            <Text style={[styles.sheetGroupLabel, { color: theme.textTertiary }]}>
              SUSCRIPCIONES
            </Text>
            {selectedDay.items.map((item) => (
              <View
                key={`sub-${item.id}`}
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
                  onPress={() => confirmDeleteSubscription(item.id, item.name)}
                  hitSlop={8}
                  style={styles.sheetActionBtn}
                  accessibilityLabel={`Eliminar ${item.name}`}
                >
                  <Ionicons name="trash-outline" size={18} color={theme.danger} />
                </Pressable>
              </View>
            ))}
          </View>
        )}

        {selectedDayExpenses.length > 0 && (
          <View style={styles.sheetGroup}>
            <Text style={[styles.sheetGroupLabel, { color: theme.accent }]}>
              GASTOS RÁPIDOS
            </Text>
            {selectedDayExpenses.map((exp) => (
              <View
                key={`exp-${exp.id}`}
                style={[
                  styles.dayItemRow,
                  { borderBottomColor: theme.separator },
                ]}
              >
                <BrandIcon
                  name={exp.merchant || exp.category}
                  size={36}
                  borderRadius={10}
                />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.dayItemName, { color: theme.text }]}>
                    {exp.merchant}
                  </Text>
                  <Text style={[styles.dayItemMeta, { color: theme.textSecondary }]}>
                    {exp.category}
                  </Text>
                </View>
                <Text style={[styles.dayItemAmount, { color: theme.text }]}>
                  {formatEurEs(exp.amount_eur)}
                </Text>
                <Pressable
                  onPress={() => confirmDeleteExpense(exp)}
                  hitSlop={8}
                  style={styles.sheetActionBtn}
                  accessibilityLabel={`Eliminar ${exp.merchant}`}
                >
                  <Ionicons name="trash-outline" size={18} color={theme.danger} />
                </Pressable>
              </View>
            ))}
          </View>
        )}

        {selectedDay ? (
          <View style={styles.daySheetButtons}>
            <GlassButton
              label="Gasto rápido"
              variant="primary"
              icon="flash"
              compact
              style={{ flex: 1 }}
              onPress={() => {
                const day = selectedDay.day;
                setSelectedDay(null);
                openQuickAddModal('expense', day);
              }}
            />
            <GlassButton
              label="Suscripción"
              variant="glass"
              icon="add"
              compact
              style={{ flex: 1 }}
              onPress={() => {
                const day = selectedDay.day;
                setSelectedDay(null);
                openQuickAddModal('subscription', day);
              }}
            />
          </View>
        ) : null}
      </GlassSheetModal>

      {/* Unified Quick-Add / Edit Sheet */}
      <GlassSheetModal
        visible={formOpen}
        onClose={() => {
          setFormOpen(false);
          setEditingSubId(null);
        }}
        title={
          editingSubId !== null
            ? 'Editar suscripción'
            : modalTab === 'expense'
              ? 'Gasto rápido'
              : 'Nueva suscripción'
        }
        subtitle={
          editingSubId !== null
            ? 'Actualiza los datos de este cobro recurrente'
            : modalTab === 'expense'
              ? 'Escribe "Mercadona 23,40" o usa un acceso rápido'
              : 'Elige un preset o personaliza tu cobro recurrente'
        }
      >
        {editingSubId === null && (
          <GlassSegmentedControl<AddModalTab>
            value={modalTab}
            onChange={(t) => {
              setModalTab(t);
              setExpError(null);
            }}
            options={[
              { key: 'expense', label: 'Gasto rápido' },
              { key: 'subscription', label: 'Suscripción' },
            ]}
          />
        )}

        {modalTab === 'expense' && editingSubId === null ? (
          <>
            {/* Natural text 1-tap box */}
            <View style={styles.formField}>
              <Text style={[styles.formLabel, { color: theme.textSecondary }]}>
                Entrada instantánea
              </Text>
              <View style={styles.quickTextRow}>
                <TextInput
                  value={quickText}
                  onChangeText={(t) => {
                    setQuickText(t);
                    if (expError) setExpError(null);
                  }}
                  placeholder='Ej. "Mercadona 23,40" o "Café 2,10"'
                  placeholderTextColor={theme.textTertiary}
                  returnKeyType="done"
                  onSubmitEditing={handleSaveQuickText}
                  style={[
                    styles.formInput,
                    styles.quickTextInput,
                    {
                      color: theme.text,
                      backgroundColor: theme.inputFill,
                      borderColor: theme.accentBorder,
                    },
                  ]}
                />
                <Pressable
                  onPress={handleSaveQuickText}
                  disabled={saving || !quickText.trim()}
                  style={({ pressed }) => [
                    styles.quickSaveBtn,
                    {
                      backgroundColor: theme.accent,
                      opacity: !quickText.trim() || saving ? 0.4 : pressed ? 0.8 : 1,
                      transform: [{ scale: pressed ? 0.95 : 1 }],
                    },
                  ]}
                  accessibilityLabel="Guardar gasto instantáneo"
                >
                  <Ionicons name="checkmark" size={20} color={theme.accentText} />
                </Pressable>
              </View>
            </View>

            {/* 1-tap Category / Preset Quick Chips */}
            <View style={styles.formField}>
              <Text style={[styles.formLabel, { color: theme.textSecondary }]}>
                Accesos y categorías
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.presetStrip}
              >
                {EXPENSE_QUICK_CHIPS.map((chip) => {
                  const selected = expCategory === chip.category;
                  return (
                    <Pressable
                      key={chip.label}
                      onPress={() => applyExpenseChip(chip)}
                      style={({ pressed }) => [
                        styles.expChip,
                        {
                          backgroundColor: selected
                            ? theme.accentSoft
                            : theme.glassFillSubtle,
                          borderColor: selected
                            ? theme.accent
                            : theme.glassBorder,
                          opacity: pressed ? 0.78 : 1,
                          transform: [{ scale: pressed ? 0.96 : 1 }],
                        },
                      ]}
                    >
                      <Ionicons
                        name={chip.icon}
                        size={14}
                        color={selected ? theme.accent : theme.textSecondary}
                      />
                      <Text
                        style={[
                          styles.expChipText,
                          {
                            color: selected ? theme.accent : theme.text,
                          },
                        ]}
                      >
                        {chip.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            {/* Structured Merchant + Amount */}
            <View style={styles.formRow}>
              <View style={[styles.formField, { flex: 1.4 }]}>
                <Text style={[styles.formLabel, { color: theme.textSecondary }]}>
                  Comercio
                </Text>
                <TextInput
                  value={expMerchant}
                  onChangeText={(t) => {
                    setExpMerchant(t);
                    if (expError) setExpError(null);
                  }}
                  placeholder="Mercadona, Café..."
                  placeholderTextColor={theme.textTertiary}
                  returnKeyType="done"
                  onSubmitEditing={() => Keyboard.dismiss()}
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
                  Importe (€)
                </Text>
                <TextInput
                  value={expAmount}
                  onChangeText={(t) => {
                    setExpAmount(t);
                    if (expError) setExpError(null);
                  }}
                  placeholder="14,50"
                  placeholderTextColor={theme.textTertiary}
                  keyboardType="decimal-pad"
                  returnKeyType="done"
                  onSubmitEditing={handleSaveStructuredExpense}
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

            {/* Day Wheel for Quick Expense */}
            <View style={styles.formField}>
              <Text style={[styles.formLabel, { color: theme.textSecondary }]}>
                Día del gasto · {Number(expDate.slice(8, 10)) || 1} de {monthOnlyEs(expDate.slice(0, 7) || month)}
              </Text>
              <DayWheelPicker
                value={Number(expDate.slice(8, 10)) || 1}
                maxDay={calendar?.days_in_month ?? 31}
                onChange={(d) => {
                  const ym = expDate.slice(0, 7) || month;
                  setExpDate(`${ym}-${String(d).padStart(2, '0')}`);
                }}
              />
            </View>

            {expError ? (
              <Text style={[styles.inlineErrorText, { color: theme.danger }]}>
                {expError}
              </Text>
            ) : null}

            <GlassButton
              label={saving ? 'Guardando...' : 'Registrar gasto'}
              variant="primary"
              icon="flash"
              disabled={saving}
              onPress={handleSaveStructuredExpense}
            />
          </>
        ) : (
          <>
            {/* Live BrandIcon Preview + 1-Tap Popular Presets */}
            <View
              style={[
                styles.brandPreviewBar,
                {
                  backgroundColor: theme.glassFillSubtle,
                  borderColor: theme.glassBorder,
                },
              ]}
            >
              <BrandIcon
                name={name || 'Avalon'}
                domain={domain || null}
                color={brandColor || null}
                size={40}
                borderRadius={11}
              />
              <View style={{ flex: 1 }}>
                <Text
                  style={[styles.brandPreviewName, { color: theme.text }]}
                  numberOfLines={1}
                >
                  {name.trim() || 'Vista previa del servicio'}
                </Text>
                <Text
                  style={[styles.brandPreviewMeta, { color: theme.textSecondary }]}
                  numberOfLines={1}
                >
                  {amount.trim()
                    ? `${amount.trim()} € · ${cycleLabelEs(cycle)}`
                    : 'Elige un servicio popular abajo o escribe'}
                </Text>
              </View>
            </View>

            {editingSubId === null && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.presetStrip}
              >
                {SUBSCRIPTION_PRESETS.map((preset) => {
                  const active =
                    name.trim().toLowerCase() === preset.name.toLowerCase();
                  return (
                    <Pressable
                      key={preset.name}
                      onPress={() => applyPreset(preset)}
                      style={({ pressed }) => [
                        styles.presetPill,
                        {
                          backgroundColor: active
                            ? theme.accentSoft
                            : theme.glassFillSubtle,
                          borderColor: active
                            ? theme.accent
                            : theme.glassBorder,
                          opacity: pressed ? 0.78 : 1,
                          transform: [{ scale: pressed ? 0.96 : 1 }],
                        },
                      ]}
                    >
                      <BrandIcon
                        name={preset.name}
                        domain={preset.domain}
                        color={preset.color}
                        size={22}
                        borderRadius={6}
                      />
                      <Text
                        style={[
                          styles.presetPillText,
                          { color: active ? theme.accent : theme.text },
                        ]}
                      >
                        {preset.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}

            <View style={styles.formField}>
              <Text style={[styles.formLabel, { color: theme.textSecondary }]}>
                Nombre
              </Text>
              <TextInput
                value={name}
                onChangeText={(val) => {
                  setName(val);
                  setBrandColor(undefined);
                }}
                placeholder="Netflix, Spotify, iCloud+..."
                placeholderTextColor={theme.textTertiary}
                returnKeyType="done"
                onSubmitEditing={() => Keyboard.dismiss()}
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

            <View style={styles.formField}>
              <Text style={[styles.formLabel, { color: theme.textSecondary }]}>
                Importe (€)
              </Text>
              <TextInput
                value={amount}
                onChangeText={setAmount}
                placeholder="9,99"
                placeholderTextColor={theme.textTertiary}
                keyboardType="decimal-pad"
                returnKeyType="done"
                onSubmitEditing={() => Keyboard.dismiss()}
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

            <View style={styles.formField}>
              <Text style={[styles.formLabel, { color: theme.textSecondary }]}>
                Día de cobro · día {Math.min(31, Math.max(1, Number(billingDay) || 1))}
              </Text>
              <DayWheelPicker
                value={Number(billingDay) || 1}
                maxDay={31}
                onChange={(d) => setBillingDay(String(d))}
              />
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
                  Dominio (opcional)
                </Text>
                <TextInput
                  value={domain}
                  onChangeText={setDomain}
                  placeholder="netflix.com"
                  placeholderTextColor={theme.textTertiary}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="done"
                  onSubmitEditing={() => Keyboard.dismiss()}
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
                  returnKeyType="done"
                  onSubmitEditing={handleSaveSubscription}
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
              onPress={handleSaveSubscription}
            />

            {editingSubId !== null ? (
              <GlassButton
                label={deleting ? 'Eliminando...' : 'Eliminar suscripción'}
                variant="danger"
                icon="trash-outline"
                disabled={saving || deleting}
                onPress={() =>
                  confirmDeleteSubscription(editingSubId, name || 'esta suscripción')
                }
              />
            ) : null}
          </>
        )}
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
  heroPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 6,
  },
  avgPill: {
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
  emptyDayInner: {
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
  expenseDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    marginTop: 1,
  },
  expenseCornerDot: {
    position: 'absolute',
    left: -2,
    top: -2,
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
  },
  expenseDotInline: {
    width: 4,
    height: 4,
    borderRadius: 2,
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
  multiDayFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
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
  // 3. Próximos & Quick Expenses Sections
  upcomingSection: {
    gap: 10,
    marginTop: 2,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    gap: 8,
  },
  expenseHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  expenseTotalBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  expenseTotalText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  addChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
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
    textAlign: 'center',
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
  expenseNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sourceTag: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
  },
  sourceTagText: {
    fontSize: 10,
    fontWeight: '700',
  },
  upcomingName: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  upcomingDate: {
    fontSize: 13,
    fontWeight: '500',
  },
  upcomingAmount: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  deleteIconBtn: {
    padding: 4,
  },
  errorText: {
    fontSize: 14,
    fontWeight: '500',
  },
  // Sheets & Forms
  sheetGroup: {
    gap: 4,
  },
  sheetGroupLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 2,
  },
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
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  sheetActionBtn: {
    padding: 4,
  },
  daySheetButtons: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  quickTextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  quickTextInput: {
    flex: 1,
  },
  quickSaveBtn: {
    width: 46,
    height: 46,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetStrip: {
    gap: 8,
    paddingVertical: 2,
  },
  expChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  expChipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  brandPreviewBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
  },
  brandPreviewName: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  brandPreviewMeta: {
    fontSize: 12,
    marginTop: 2,
  },
  presetPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingLeft: 7,
    paddingRight: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  presetPillText: {
    fontSize: 13,
    fontWeight: '600',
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
  inlineErrorText: {
    fontSize: 13,
    fontWeight: '500',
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
  dayWheelWrap: {
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 6,
    overflow: 'hidden',
  },
  dayWheelContent: {
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  dayWheelItem: {
    width: DAY_WHEEL_ITEM_W - 6,
    height: 38,
    marginHorizontal: 3,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayWheelText: {
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  dayIconsBelowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    gap: 2,
  },
  dayNumWrapLarge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayNumTextLarge: {
    fontSize: 16,
    fontVariant: ['tabular-nums'],
  },
  subCornerBadge: {
    position: 'absolute',
    right: 2,
    bottom: 2,
    borderRadius: 6,
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  extraCountPill: {
    position: 'absolute',
    left: 2,
    top: 2,
    minWidth: 16,
    height: 15,
    paddingHorizontal: 3,
    borderRadius: 8,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  extraCountText: {
    fontSize: 9,
    fontWeight: '800',
  },
});
