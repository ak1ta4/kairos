import { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Edit3,
  List,
  Orbit,
  Plus,
  Upload,
} from 'lucide-react';
import type {
  Subscription,
  SubscriptionCalendarResponse,
  SubscriptionSummaryResponse,
} from '@kairos/shared';
import { api, ApiError } from '../lib/api';
import {
  cycleLabel,
  formatCurrency,
  formatEur,
  formatMonthLabel,
  formatShortDate,
  getCurrentMonthYm,
  pickSubColor,
  shiftMonthYm,
  statusLabel,
} from '../lib/format';
import { SpiralCalendar } from './SpiralCalendar';
import { SubscriptionModal } from './SubscriptionModal';
import { ImportModal } from './ImportModal';

interface DashboardViewProps {
  refreshTick?: number;
  createTrigger?: number;
}

export function DashboardView({ refreshTick = 0, createTrigger = 0 }: DashboardViewProps) {
  const [month, setMonth] = useState(getCurrentMonthYm);
  const [viewMode, setViewMode] = useState<'spiral' | 'list'>('spiral');
  const [selectedDay, setSelectedDay] = useState<number>(() => new Date().getDate());

  const [calendar, setCalendar] = useState<SubscriptionCalendarResponse | null>(null);
  const [summary, setSummary] = useState<SubscriptionSummaryResponse | null>(null);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingSub, setEditingSub] = useState<Subscription | null>(null);
  const [defaultModalDate, setDefaultModalDate] = useState<string | undefined>(undefined);
  const [importOpen, setImportOpen] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cal, sum, subs] = await Promise.all([
        api.getCalendar(month),
        api.getSummary(),
        api.listSubscriptions(),
      ]);
      setCalendar(cal);
      setSummary(sum);
      setSubscriptions(subs);
      setSelectedDay((prev) => Math.min(Math.max(1, prev), cal.days_in_month));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudieron cargar las suscripciones.');
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTick]);

  useEffect(() => {
    if (createTrigger > 0) {
      openCreate();
    }
  }, [createTrigger]);

  function openCreate(dateYmd?: string) {
    setEditingSub(null);
    setDefaultModalDate(dateYmd);
    setModalOpen(true);
  }

  function openEditById(subId: number) {
    const found = subscriptions.find((s) => s.id === subId) ?? null;
    setEditingSub(found);
    setDefaultModalDate(undefined);
    setModalOpen(true);
  }

  const cashflowEur = calendar?.cashflow_eur ?? summary?.cashflow_month_eur ?? 0;
  const monthlyEquivEur = summary?.monthly_equivalent_eur ?? calendar?.monthly_equivalent_eur ?? 0;
  const yearlyProjectedEur = summary?.yearly_projected_eur ?? monthlyEquivEur * 12;
  const activeCount = summary?.active_count ?? calendar?.active_count ?? 0;
  const upcomingCount = summary?.upcoming_7d.length ?? 0;
  const upcomingTotal = summary?.upcoming_7d.reduce((acc, s) => acc + s.amount_eur, 0) ?? 0;

  return (
    <div className="space-y-6">
      {/* Refined Balance Overview Card (zero eyebrow slop) */}
      <section className="glass-panel p-5 sm:p-6">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="text-sm font-medium text-[var(--text-secondary)]">
              Cashflow · {formatMonthLabel(month)}
            </div>
            <div className="mt-1.5 text-4xl font-semibold tracking-[-0.03em] text-[var(--text-primary)] tabular-nums sm:text-5xl">
              {formatEur(cashflowEur)}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4 border-t border-[var(--divider)] pt-4 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
            <div>
              <div className="text-xs text-[var(--text-secondary)]">Equiv. mensual</div>
              <div className="mt-1 text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                {formatEur(monthlyEquivEur)}
              </div>
              <div className="text-xs text-[var(--text-tertiary)] tabular-nums">
                {formatEur(yearlyProjectedEur)}/año
              </div>
            </div>

            <div>
              <div className="text-xs text-[var(--text-secondary)]">Activas</div>
              <div className="mt-1 text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                {activeCount}
              </div>
              <div className="text-xs text-[var(--text-tertiary)]">
                {summary?.trial_count ? `${summary.trial_count} trial` : 'Sin trials'}
              </div>
            </div>

            <div>
              <div className="text-xs text-[var(--text-secondary)]">Próx. 7 días</div>
              <div className="mt-1 text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                {upcomingCount}
              </div>
              <div className="text-xs text-[var(--text-tertiary)] tabular-nums">
                {upcomingCount > 0 ? formatEur(upcomingTotal) : 'Sin cobros'}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Controls Bar: Month Switcher + Glass Segmented Control + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="glass-pill flex items-center gap-1 p-1">
          <button
            type="button"
            onClick={() => setMonth((m) => shiftMonthYm(m, -1))}
            className="pressable rounded-full p-2 text-[var(--text-secondary)] transition-colors hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
            aria-label="Mes anterior"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[138px] text-center text-sm font-semibold text-[var(--text-primary)]">
            {formatMonthLabel(month)}
          </span>
          <button
            type="button"
            onClick={() => setMonth((m) => shiftMonthYm(m, 1))}
            className="pressable rounded-full p-2 text-[var(--text-secondary)] transition-colors hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
            aria-label="Mes siguiente"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Glass Segmented Control */}
          <div className="glass-pill flex items-center p-1" role="tablist" aria-label="Modo de vista">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'spiral'}
              onClick={() => setViewMode('spiral')}
              className={`pressable flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                viewMode === 'spiral'
                  ? 'bg-[#007AFF] text-white shadow-[0_4px_12px_-2px_rgba(0,122,255,0.55)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Orbit className="h-3.5 w-3.5" />
              Espiral
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'list'}
              onClick={() => setViewMode('list')}
              className={`pressable flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                viewMode === 'list'
                  ? 'bg-[#007AFF] text-white shadow-[0_4px_12px_-2px_rgba(0,122,255,0.55)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              Lista
            </button>
          </div>

          <button type="button" onClick={() => setImportOpen(true)} className="btn-secondary">
            <Upload className="h-4 w-4" />
            Importar
          </button>
          <button type="button" onClick={() => openCreate()} className="btn-primary">
            <Plus className="h-4 w-4" />
            Nueva
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-500/35 bg-rose-500/12 px-4 py-3 text-sm text-rose-600 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Main Content */}
      {loading && !calendar ? (
        <div className="glass-card flex h-72 items-center justify-center text-sm text-[var(--text-secondary)]">
          Cargando calendario en espiral…
        </div>
      ) : viewMode === 'spiral' && calendar ? (
        <SpiralCalendar
          calendar={calendar}
          selectedDay={selectedDay}
          onSelectDay={setSelectedDay}
          onEditSubscription={openEditById}
          onAddForDate={(dateYmd) => openCreate(dateYmd)}
        />
      ) : (
        /* Clean 2-column Liquid Glass subscription cards in Lista mode */
        subscriptions.length === 0 ? (
          <div className="glass-card flex flex-col items-center justify-center px-6 py-12 text-center">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              Todavía no tienes suscripciones registradas
            </p>
            <button type="button" onClick={() => openCreate()} className="btn-primary mt-4">
              <Plus className="h-4 w-4" />
              Añadir primera suscripción
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {subscriptions.map((sub) => {
              const color = pickSubColor(sub.color, sub.id);
              return (
                <div
                  key={sub.id}
                  className="glass-card flex items-center justify-between gap-4 p-4 sm:p-5"
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-sm font-bold text-white shadow-sm"
                      style={{ backgroundColor: color }}
                    >
                      {sub.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-semibold text-[var(--text-primary)]">
                          {sub.name}
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            sub.status === 'active'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : sub.status === 'trial'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-slate-500/15 text-[var(--text-secondary)]'
                          }`}
                        >
                          {statusLabel(sub.status)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[var(--text-secondary)]">
                        <span>{cycleLabel(sub.billing_cycle)}</span>
                        <span className="tabular-nums">{formatShortDate(sub.next_charge_date)}</span>
                        {sub.category && <span className="text-[var(--text-tertiary)]">{sub.category}</span>}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2.5">
                    <div className="text-right">
                      <div className="font-semibold text-[var(--text-primary)] tabular-nums">
                        {formatEur(sub.amount_eur)}
                      </div>
                      {sub.currency !== 'EUR' && (
                        <div className="text-xs text-[var(--text-tertiary)] tabular-nums">
                          {formatCurrency(sub.amount_original, sub.currency)}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => openEditById(sub.id)}
                      className="pressable rounded-full p-2 text-[var(--text-secondary)] transition-colors hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                      title="Editar suscripción"
                      aria-label={`Editar ${sub.name}`}
                    >
                      <Edit3 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {modalOpen && (
        <SubscriptionModal
          subscription={editingSub}
          defaultDate={defaultModalDate}
          onClose={() => setModalOpen(false)}
          onSaved={() => {
            setModalOpen(false);
            void loadData();
          }}
        />
      )}

      {importOpen && (
        <ImportModal
          onClose={() => setImportOpen(false)}
          onImported={() => {
            setImportOpen(false);
            void loadData();
          }}
        />
      )}
    </div>
  );
}
