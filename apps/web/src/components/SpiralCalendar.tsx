import { useMemo } from 'react';
import { Edit3, Plus } from 'lucide-react';
import type { CalendarDayBucket, SubscriptionCalendarResponse } from '@kairos/shared';
import {
  cycleLabel,
  formatCurrency,
  formatEur,
  getTodayYmd,
  pickSubColor,
  statusLabel,
} from '../lib/format';
import { useTheme } from '../lib/theme';

interface SpiralCalendarProps {
  calendar: SubscriptionCalendarResponse;
  selectedDay: number;
  onSelectDay: (day: number) => void;
  onEditSubscription: (subId: number) => void;
  onAddForDate: (dateYmd: string) => void;
}

interface SpiralPoint {
  day: number;
  x: number;
  y: number;
  bucket: CalendarDayBucket;
}

const CENTER = 300;
const MIN_RADIUS = 72;
const MAX_RADIUS = 252;
const TURNS = 2.25;

export function SpiralCalendar({
  calendar,
  selectedDay,
  onSelectDay,
  onEditSubscription,
  onAddForDate,
}: SpiralCalendarProps) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const todayYmd = getTodayYmd();

  const { points, pathD } = useMemo(() => {
    const total = Math.max(1, calendar.days_in_month);
    const byDay = new Map<number, CalendarDayBucket>();
    for (const b of calendar.days) {
      byDay.set(b.day, b);
    }

    const pts: SpiralPoint[] = [];
    for (let day = 1; day <= total; day++) {
      const t = total === 1 ? 0 : (day - 1) / (total - 1);
      const angle = -Math.PI / 2 + t * TURNS * Math.PI * 2;
      const radius = MIN_RADIUS + t * (MAX_RADIUS - MIN_RADIUS);
      const x = CENTER + Math.cos(angle) * radius;
      const y = CENTER + Math.sin(angle) * radius;

      const fallbackDate = `${calendar.month}-${String(day).padStart(2, '0')}`;
      const bucket: CalendarDayBucket = byDay.get(day) ?? {
        day,
        date: fallbackDate,
        total_eur: 0,
        items: [],
      };
      pts.push({ day, x, y, bucket });
    }

    const samples = 180;
    const cmds: string[] = [];
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const angle = -Math.PI / 2 + t * TURNS * Math.PI * 2;
      const radius = MIN_RADIUS + t * (MAX_RADIUS - MIN_RADIUS);
      const x = CENTER + Math.cos(angle) * radius;
      const y = CENTER + Math.sin(angle) * radius;
      cmds.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }

    return { points: pts, pathD: cmds.join(' ') };
  }, [calendar]);

  const selectedPoint = points.find((p) => p.day === selectedDay) ?? points[0];
  const selectedBucket = selectedPoint?.bucket;

  const ringStroke = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.1)';
  const nodeFillEmpty = isDark ? 'rgba(12, 21, 42, 0.85)' : 'rgba(255, 255, 255, 0.82)';
  const nodeFillActive = isDark ? 'rgba(18, 32, 62, 0.96)' : 'rgba(255, 255, 255, 0.96)';
  const nodeStrokeEmpty = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.14)';

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* SVG Archimedean Spiral */}
      <div className="glass-card relative flex flex-col items-center justify-center p-4 sm:p-6 lg:col-span-7">
        <div className="w-full max-w-[540px]">
          <svg
            viewBox="0 0 600 600"
            className="h-auto w-full select-none overflow-visible"
            role="img"
            aria-label={`Calendario en espiral de ${calendar.month}`}
          >
            <defs>
              <linearGradient id="spiralTrack" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#007AFF" stopOpacity="0.65" />
                <stop offset="50%" stopColor="#38bdf8" stopOpacity="0.5" />
                <stop offset="100%" stopColor="#10b981" stopOpacity="0.6" />
              </linearGradient>
              <radialGradient id="centerGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#007AFF" stopOpacity={isDark ? 0.22 : 0.14} />
                <stop offset="100%" stopColor="#007AFF" stopOpacity="0" />
              </radialGradient>
            </defs>

            {/* Subtle concentric rings */}
            <circle cx={CENTER} cy={CENTER} r={260} fill="none" stroke={ringStroke} strokeWidth="1" strokeDasharray="3 6" />
            <circle cx={CENTER} cy={CENTER} r={170} fill="none" stroke={ringStroke} strokeWidth="1" strokeDasharray="3 6" />
            <circle cx={CENTER} cy={CENTER} r={96} fill="url(#centerGlow)" />

            {/* Spiral track */}
            <path d={pathD} fill="none" stroke="url(#spiralTrack)" strokeWidth="2.5" strokeLinecap="round" />

            {/* Center summary */}
            <g textAnchor="middle">
              <text
                x={CENTER}
                y={CENTER - 8}
                fill={isDark ? '#a2b4d0' : '#425470'}
                className="text-[11px] font-medium"
              >
                Cashflow
              </text>
              <text
                x={CENTER}
                y={CENTER + 16}
                fill={isDark ? '#f5f8ff' : '#0b1426'}
                className="text-[19px] font-semibold tabular-nums"
              >
                {formatEur(calendar.cashflow_eur)}
              </text>
            </g>

            {/* Day nodes */}
            {points.map(({ day, x, y, bucket }) => {
              const isToday = bucket.date === todayYmd;
              const isSelected = day === selectedDay;
              const count = bucket.items.length;
              const hasSubs = count > 0;
              const primaryColor = hasSubs ? pickSubColor(bucket.items[0].color, bucket.items[0].id) : nodeStrokeEmpty;

              const dayTextColor = isSelected
                ? '#007AFF'
                : isToday
                  ? '#10b981'
                  : hasSubs
                    ? isDark
                      ? '#f5f8ff'
                      : '#0b1426'
                    : isDark
                      ? '#8ba1c4'
                      : '#5b6f8e';

              return (
                <g
                  key={day}
                  transform={`translate(${x.toFixed(1)}, ${y.toFixed(1)})`}
                  onClick={() => onSelectDay(day)}
                  className="cursor-pointer"
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectDay(day);
                    }
                  }}
                >
                  {/* Selection halo */}
                  {isSelected && (
                    <circle r={23} fill="none" stroke="#007AFF" strokeWidth="2.2" strokeOpacity="0.85" />
                  )}

                  {/* Today ring */}
                  {isToday && (
                    <circle r={20} fill="none" stroke="#10b981" strokeWidth="2" strokeDasharray="4 2" />
                  )}

                  {/* Node circle */}
                  <circle
                    r={16}
                    fill={isSelected || hasSubs ? nodeFillActive : nodeFillEmpty}
                    stroke={isSelected ? '#007AFF' : primaryColor}
                    strokeWidth={hasSubs || isSelected ? 2 : 1.25}
                  />

                  {/* Day number */}
                  <text
                    y={hasSubs ? 1 : 4}
                    textAnchor="middle"
                    fill={dayTextColor}
                    className="text-[11px] font-semibold tabular-nums"
                  >
                    {day}
                  </text>

                  {/* Colored subscription dots inside bottom of node */}
                  {hasSubs && (
                    <g transform="translate(0, 9)">
                      {bucket.items.slice(0, 3).map((item, idx) => {
                        const shown = Math.min(bucket.items.length, 3);
                        const offset = (idx - (shown - 1) / 2) * 6;
                        return (
                          <circle
                            key={item.id}
                            cx={offset}
                            cy={0}
                            r={2.3}
                            fill={pickSubColor(item.color, item.id)}
                          />
                        );
                      })}
                    </g>
                  )}

                  {/* Count pill when multiple subscriptions fall on the same day */}
                  {count > 1 && (
                    <g transform="translate(13, -13)">
                      <rect
                        x={-9}
                        y={-7}
                        width={18}
                        height={14}
                        rx={7}
                        fill="#007AFF"
                        stroke={isDark ? '#060c1a' : '#ffffff'}
                        strokeWidth="1.5"
                      />
                      <text y={3} textAnchor="middle" fill="#ffffff" className="text-[9px] font-bold tabular-nums">
                        {count}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        {/* Legend */}
        <div className="mt-2 flex flex-wrap items-center justify-center gap-4 text-xs text-[var(--text-secondary)]">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full border border-emerald-500 bg-emerald-500/20" />
            Hoy
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#007AFF]" />
            Seleccionado
          </span>
          <span className="flex items-center gap-1.5">
            <span className="rounded-full bg-[#007AFF] px-1.5 text-[10px] font-bold text-white">2</span>
            Varios cobros
          </span>
        </div>
      </div>

      {/* Selected Day Detail Drawer / Panel */}
      <div className="glass-card flex flex-col justify-between p-5 sm:p-6 lg:col-span-5">
        <div>
          <div className="flex items-start justify-between gap-3 border-b border-[var(--divider)] pb-4">
            <div>
              <h3 className="text-xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                Día {selectedBucket?.day ?? selectedDay}
                {selectedBucket?.date === todayYmd && (
                  <span className="ml-2 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    Hoy
                  </span>
                )}
              </h3>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)] tabular-nums">
                {selectedBucket?.date}
              </p>
            </div>
            <div className="text-right">
              <div className="text-xs text-[var(--text-secondary)]">Total del día</div>
              <div className="text-lg font-semibold text-[#007AFF] tabular-nums">
                {formatEur(selectedBucket?.total_eur ?? 0)}
              </div>
            </div>
          </div>

          <div className="mt-4 space-y-2.5">
            {selectedBucket && selectedBucket.items.length > 0 ? (
              selectedBucket.items.map((item) => {
                const color = pickSubColor(item.color, item.id);
                return (
                  <div
                    key={item.id}
                    className="glass-inset flex items-center justify-between gap-3 p-3.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-bold text-white shadow-sm"
                        style={{ backgroundColor: color }}
                      >
                        {item.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-semibold text-[var(--text-primary)]">
                            {item.name}
                          </span>
                          {item.status === 'trial' && (
                            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                              {statusLabel(item.status)}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[var(--text-secondary)]">
                          {cycleLabel(item.billing_cycle)}
                          {item.currency !== 'EUR' && ` · ${formatCurrency(item.amount_original, item.currency)}`}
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
                );
              })
            ) : (
              <div className="glass-inset flex flex-col items-center justify-center py-10 text-center">
                <p className="text-sm font-medium text-[var(--text-primary)]">Sin cobros este día</p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  Toca otro día en la espiral o añade una suscripción.
                </p>
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onAddForDate(selectedBucket?.date ?? getTodayYmd())}
          className="btn-secondary mt-5 w-full"
        >
          <Plus className="h-4 w-4" />
          Añadir cobro para este día
        </button>
      </div>
    </div>
  );
}
