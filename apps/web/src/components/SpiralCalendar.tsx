import { useMemo } from 'react';
import { ChevronLeft, ChevronRight, Edit3, Plus, Receipt, Trash2 } from 'lucide-react';
import type { CalendarDayBucket, QuickExpense, SubscriptionCalendarResponse } from '@kairos/shared';
import {
  cycleLabel,
  formatCurrency,
  formatDayMonthShort,
  formatEur,
  formatMonthNameLower,
  formatMonthYearLower,
  getCurrentMonthYm,
  getTodayYmd,
  statusLabel,
} from '../lib/format';
import { useTheme } from '../lib/theme';
import { BrandIcon } from './BrandIcon';

interface SpiralCalendarProps {
  calendar: SubscriptionCalendarResponse;
  selectedDay: number;
  expensesByDate?: Record<string, QuickExpense[]>;
  onSelectDay: (day: number) => void;
  onChangeMonth: (delta: number) => void;
  onEditSubscription: (subId: number) => void;
  onAddForDate: (dateYmd: string) => void;
  onAddExpenseForDate?: (dateYmd: string) => void;
  onDeleteExpense?: (expenseId: number) => void;
}

const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
const RING_COUNT = 10;

function SpiralRings({ isDark }: { isDark: boolean }) {
  return (
    <div
      className="pointer-events-none relative z-20 -mb-5 flex items-end justify-between px-6 sm:px-9"
      aria-hidden="true"
    >
      {Array.from({ length: RING_COUNT }).map((_, i) => (
        <svg
          key={i}
          width="22"
          height="38"
          viewBox="0 0 22 38"
          className="h-[34px] w-[20px] shrink-0 overflow-visible sm:h-[38px] sm:w-[22px]"
        >
          <defs>
            <linearGradient id={`ringMetal-${i}`} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor={isDark ? '#64748b' : '#94a3b8'} />
              <stop offset="32%" stopColor={isDark ? '#f1f5f9' : '#ffffff'} />
              <stop offset="60%" stopColor={isDark ? '#94a3b8' : '#cbd5e1'} />
              <stop offset="100%" stopColor={isDark ? '#475569' : '#64748b'} />
            </linearGradient>
            <filter id={`ringShadow-${i}`} x="-40%" y="-20%" width="180%" height="160%">
              <feDropShadow dx="0" dy="2" stdDeviation="1.5" floodColor="#000000" floodOpacity={isDark ? '0.55' : '0.22'} />
            </filter>
          </defs>
          {/* Circular punch hole on the calendar page */}
          <circle
            cx="11"
            cy="28"
            r="5.2"
            fill={isDark ? '#141418' : '#cbd5e1'}
            stroke={isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.16)'}
            strokeWidth="1"
          />
          <circle cx="11" cy="28" r="3.8" fill={isDark ? '#0B0B0E' : '#94a3b8'} opacity="0.65" />
          {/* Metallic silver binding ring */}
          <rect
            x="7.2"
            y="2"
            width="7.6"
            height="27"
            rx="3.8"
            fill={`url(#ringMetal-${i})`}
            stroke={isDark ? 'rgba(255,255,255,0.28)' : 'rgba(15,23,42,0.18)'}
            strokeWidth="0.7"
            filter={`url(#ringShadow-${i})`}
          />
          {/* Specular highlight */}
          <rect
            x="9.1"
            y="4.5"
            width="1.8"
            height="21"
            rx="0.9"
            fill="#ffffff"
            opacity={isDark ? '0.65' : '0.85'}
          />
        </svg>
      ))}
    </div>
  );
}

export function SpiralCalendar({
  calendar,
  selectedDay,
  expensesByDate = {},
  onSelectDay,
  onChangeMonth,
  onEditSubscription,
  onAddForDate,
  onAddExpenseForDate,
  onDeleteExpense,
}: SpiralCalendarProps) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const todayYmd = getTodayYmd();
  const currentMonthYm = getCurrentMonthYm();

  const { leadingBlanks, dayBuckets, upcomingItems } = useMemo(() => {
    const [year, monthNum] = calendar.month.split('-').map(Number);
    const firstDow = new Date(year, monthNum - 1, 1).getDay(); // 0=Sun..6=Sat
    const blanks = (firstDow + 6) % 7; // Monday-first offset

    const byDay = new Map<number, CalendarDayBucket>();
    for (const b of calendar.days) {
      byDay.set(b.day, b);
    }

    const buckets: CalendarDayBucket[] = [];
    for (let d = 1; d <= calendar.days_in_month; d++) {
      const dateStr = `${calendar.month}-${String(d).padStart(2, '0')}`;
      buckets.push(
        byDay.get(d) ?? {
          day: d,
          date: dateStr,
          total_eur: 0,
          items: [],
        }
      );
    }

    const upcoming: Array<{
      id: number;
      name: string;
      domain: string | null;
      date: string;
      amount_eur: number;
      color: string | null;
      status: CalendarDayBucket['items'][number]['status'];
    }> = [];

    for (const b of buckets) {
      const include =
        calendar.month === currentMonthYm
          ? b.date >= todayYmd
          : calendar.month > currentMonthYm;
      if (!include) continue;
      for (const item of b.items) {
        upcoming.push({
          id: item.id,
          name: item.name,
          domain: item.domain,
          date: b.date,
          amount_eur: item.amount_eur,
          color: item.color,
          status: item.status,
        });
      }
    }

    return {
      leadingBlanks: blanks,
      dayBuckets: buckets,
      upcomingItems: upcoming,
    };
  }, [calendar, currentMonthYm, todayYmd]);

  const selectedBucket = dayBuckets.find((b) => b.day === selectedDay) ?? dayBuckets[0];
  const selectedExpenses = selectedBucket ? (expensesByDate[selectedBucket.date] ?? []) : [];
  const selectedExpensesTotal = selectedExpenses.reduce((acc, e) => acc + e.amount_eur, 0);
  const selectedDayTotalEur = (selectedBucket?.total_eur ?? 0) + selectedExpensesTotal;
  const monthLower = formatMonthNameLower(calendar.month);

  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
      {/* Left Column: Spiral-Bound Desk Calendar Card + Próximos */}
      <div className="space-y-6 lg:col-span-7">
        {/* Spiral-Bound Desk Calendar */}
        <div className="relative pt-2">
          <SpiralRings isDark={isDark} />

          {/* Main Calendar Page */}
          <div className="glass-panel relative z-10 overflow-hidden px-4 pb-5 pt-8 sm:px-6 sm:pb-6 sm:pt-9">
            {/* Month Header inside card */}
            <div className="mb-5 flex items-center justify-between gap-3">
              <h2 className="text-xl font-bold tracking-[-0.02em] text-[var(--text-primary)] sm:text-2xl">
                {formatMonthYearLower(calendar.month)}
              </h2>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onChangeMonth(-1)}
                  className="pressable flex h-8 w-8 items-center justify-center rounded-full border border-[var(--glass-border-subtle)] bg-[var(--glass-bg-subtle)] text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--text-primary)]"
                  aria-label="Mes anterior"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onChangeMonth(1)}
                  className="pressable flex h-8 w-8 items-center justify-center rounded-full border border-[var(--glass-border-subtle)] bg-[var(--glass-bg-subtle)] text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--text-primary)]"
                  aria-label="Mes siguiente"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Weekday Header (Monday-first) */}
            <div className="mb-2 grid grid-cols-7 gap-1 text-center">
              {WEEKDAYS.map((wd) => (
                <div
                  key={wd}
                  className="py-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]"
                >
                  {wd}
                </div>
              ))}
            </div>

            {/* Calendar Grid with smooth page transition */}
            <div key={calendar.month} className="calendar-page-enter grid grid-cols-7 gap-1 sm:gap-1.5">
              {Array.from({ length: leadingBlanks }).map((_, idx) => (
                <div key={`blank-${idx}`} className="h-12 sm:h-14" aria-hidden="true" />
              ))}

              {dayBuckets.map((bucket) => {
                const isToday = bucket.date === todayYmd;
                const isSelected = bucket.day === selectedDay;
                const count = bucket.items.length;
                const hasSubs = count > 0;
                const dayExpenses = expensesByDate[bucket.date] ?? [];
                const hasExpenses = dayExpenses.length > 0;

                return (
                  <button
                    key={bucket.day}
                    type="button"
                    onClick={() => onSelectDay(bucket.day)}
                    aria-label={`Día ${bucket.day}${hasSubs ? `, ${count} suscripciones` : ''}${hasExpenses ? `, ${dayExpenses.length} gastos rápidos` : ''}`}
                    aria-pressed={isSelected}
                    className={`pressable relative flex h-12 flex-col items-center justify-center rounded-2xl transition-colors sm:h-14 ${
                      isSelected
                        ? 'bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]'
                        : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    {hasSubs ? (
                      <div className="relative flex items-center justify-center">
                        {count === 1 ? (
                          <BrandIcon
                            name={bucket.items[0].name}
                            id={bucket.items[0].id}
                            domain={bucket.items[0].domain}
                            color={bucket.items[0].color}
                            size="md"
                          />
                        ) : (
                          <div className="flex items-center justify-center">
                            {bucket.items.slice(0, 3).map((item, idx) => (
                              <BrandIcon
                                key={item.id}
                                name={item.name}
                                id={item.id}
                                domain={item.domain}
                                color={item.color}
                                size="sm"
                                className={
                                  idx > 0
                                    ? '-ml-2.5 ring-2 ring-white dark:ring-[#1E1E24]'
                                    : 'ring-2 ring-white dark:ring-[#1E1E24]'
                                }
                              />
                            ))}
                          </div>
                        )}
                        {/* Tiny day number badge at bottom-right */}
                        <span
                          className={`absolute -bottom-1.5 -right-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none tabular-nums shadow-sm ${
                            isToday
                              ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                              : 'bg-white text-[#111114] ring-1 ring-black/10 dark:bg-[#2A2A32] dark:text-[#ECECEE] dark:ring-white/15'
                          }`}
                        >
                          {bucket.day}
                        </span>
                      </div>
                    ) : (
                      <span
                        className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold tabular-nums transition-colors ${
                          isToday
                            ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-sm'
                            : isSelected
                              ? 'text-[var(--accent)]'
                              : 'text-[var(--text-primary)]'
                        }`}
                      >
                        {bucket.day}
                      </span>
                    )}

                    {/* Subtle Gruvbox orange dot for days with quick expenses */}
                    {hasExpenses && (
                      <span
                        className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[var(--accent)] shadow-[0_0_6px_rgba(254,128,25,0.7)]"
                        title={`${dayExpenses.length} gasto${dayExpenses.length > 1 ? 's' : ''} rápido${dayExpenses.length > 1 ? 's' : ''}`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Stacked Page Depth at Bottom Edge (2 offset layers) */}
          <div
            aria-hidden="true"
            className="relative z-[5] mx-3.5 -mt-1.5 h-3 rounded-b-[18px] border border-t-0 border-[var(--glass-border)] bg-[var(--glass-bg)] shadow-sm"
          />
          <div
            aria-hidden="true"
            className="relative z-0 mx-7 -mt-1.5 h-2.5 rounded-b-[14px] border border-t-0 border-[var(--glass-border)] bg-[var(--glass-bg-subtle)] opacity-85"
          />
        </div>

        {/* Próximos Section */}
        <section className="glass-card p-5 sm:p-6">
          <div className="mb-3.5 flex items-center justify-between">
            <h3 className="text-base font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
              Próximos cobros
            </h3>
            {upcomingItems.length > 0 && (
              <span className="text-xs font-medium text-[var(--text-tertiary)] tabular-nums">
                {upcomingItems.length} {upcomingItems.length === 1 ? 'cargo' : 'cargos'}
              </span>
            )}
          </div>

          {upcomingItems.length === 0 ? (
            <div className="glass-inset py-7 text-center text-sm text-[var(--text-secondary)]">
              Sin más cargos en {monthLower}
            </div>
          ) : (
            <div className="divide-y divide-[var(--divider)]">
              {upcomingItems.map((item) => (
                <button
                  key={`${item.id}-${item.date}`}
                  type="button"
                  onClick={() => onEditSubscription(item.id)}
                  className="flex w-full items-center justify-between gap-3 py-3 text-left transition-colors first:pt-1 last:pb-1 hover:opacity-85"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <BrandIcon
                      name={item.name}
                      id={item.id}
                      domain={item.domain}
                      color={item.color}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {item.name}
                      </div>
                      <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                        {formatDayMonthShort(item.date)}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 text-sm font-bold text-[var(--text-primary)] tabular-nums">
                    {formatEur(item.amount_eur)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Right Column: Selected Day Detail Panel */}
      <div className="glass-card flex flex-col justify-between p-5 sm:p-6 lg:sticky lg:top-6 lg:col-span-5">
        <div>
          <div className="flex items-start justify-between gap-3 border-b border-[var(--divider)] pb-4">
            <div>
              <h3 className="text-xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                Día {selectedBucket?.day ?? selectedDay}
                {selectedBucket?.date === todayYmd && (
                  <span className="ml-2 rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-ink)]">
                    Hoy
                  </span>
                )}
              </h3>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)] tabular-nums">
                {formatDayMonthShort(selectedBucket?.date)} · {selectedBucket?.date}
              </p>
            </div>
            <div className="text-right">
              <div className="text-xs text-[var(--text-secondary)]">Total del día</div>
              <div className="text-lg font-semibold text-[var(--accent)] tabular-nums">
                {formatEur(selectedDayTotalEur)}
              </div>
            </div>
          </div>

          <div className="mt-4 space-y-2.5">
            {selectedBucket && selectedBucket.items.length > 0 && (
              <>
                {selectedBucket.items.map((item) => (
                  <div
                    key={`sub-${item.id}`}
                    className="glass-inset flex items-center justify-between gap-3 p-3.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <BrandIcon
                        name={item.name}
                        id={item.id}
                        domain={item.domain}
                        color={item.color}
                        size="md"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-semibold text-[var(--text-primary)]">
                            {item.name}
                          </span>
                          {item.status === 'trial' && (
                            <span className="rounded-full bg-[#FABD2F]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--gruv-yellow)]">
                              {statusLabel(item.status)}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[var(--text-secondary)]">
                          {cycleLabel(item.billing_cycle)}
                          {item.currency !== 'EUR' &&
                            ` · ${formatCurrency(item.amount_original, item.currency)}`}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                        {formatEur(item.amount_eur)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onEditSubscription(item.id)}
                        className="pressable rounded-full p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                        title="Editar suscripción"
                        aria-label={`Editar ${item.name}`}
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </>
            )}

            {selectedExpenses.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                  <Receipt className="h-3.5 w-3.5" />
                  Gastos rápidos ({selectedExpenses.length})
                </div>
                {selectedExpenses.map((exp) => (
                  <div
                    key={`exp-${exp.id}`}
                    className="glass-inset flex items-center justify-between gap-3 border-[var(--accent-border)] p-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <BrandIcon name={exp.merchant} id={exp.id} size="sm" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                          {exp.merchant}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                          <span>{exp.category}</span>
                          {exp.source === 'apple_pay' && (
                            <span className="rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                              Apple Pay
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                        {formatEur(exp.amount_eur)}
                      </span>
                      {onDeleteExpense && (
                        <button
                          type="button"
                          onClick={() => onDeleteExpense(exp.id)}
                          className="pressable rounded-full p-1.5 text-[var(--text-tertiary)] transition-colors hover:bg-[#FB4934]/15 hover:text-[var(--gruv-red)]"
                          title="Eliminar gasto"
                          aria-label={`Eliminar gasto ${exp.merchant}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {(!selectedBucket || selectedBucket.items.length === 0) && selectedExpenses.length === 0 && (
              <div className="glass-inset flex flex-col items-center justify-center py-10 text-center">
                <p className="text-sm font-medium text-[var(--text-primary)]">Sin cobros ni gastos este día</p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  Selecciona otro día en el calendario o registra un movimiento.
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={() => onAddForDate(selectedBucket?.date ?? getTodayYmd())}
            className="btn-secondary flex-1 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            Suscripción
          </button>
          {onAddExpenseForDate && (
            <button
              type="button"
              onClick={() => onAddExpenseForDate(selectedBucket?.date ?? getTodayYmd())}
              className="btn-primary flex-1 text-xs"
            >
              <Receipt className="h-3.5 w-3.5" />
              Gasto rápido
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
