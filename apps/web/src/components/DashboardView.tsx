import { useCallback, useEffect, useState } from 'react';
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Edit3,
  Layers,
  List,
  Orbit,
  Plus,
  RefreshCw,
  TrendingUp,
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

export function DashboardView() {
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
  }, [loadData]);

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

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Suscripciones</h1>
          <p className="mt-0.5 text-sm text-slate-400">
            Calendario en espiral, cashflow mensual en EUR y próximos cobros.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button type="button" onClick={() => setImportOpen(true)} className="btn-secondary">
            <Upload className="h-4 w-4" />
            Importar
          </button>
          <button type="button" onClick={() => openCreate()} className="btn-primary">
            <Plus className="h-4 w-4" />
            Nueva suscripción
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="glass-card p-5">
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-400">
            <span>Cashflow este mes</span>
            <CreditCard className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {formatEur(calendar?.cashflow_eur ?? summary?.cashflow_month_eur ?? 0)}
          </div>
          <div className="mt-1 text-xs text-slate-500">{formatMonthLabel(month)}</div>
        </div>

        <div className="glass-card p-5">
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-400">
            <span>Media mensual equiv.</span>
            <TrendingUp className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {formatEur(summary?.monthly_equivalent_eur ?? calendar?.monthly_equivalent_eur ?? 0)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Proyección anual: {formatEur(summary?.yearly_projected_eur ?? 0)}
          </div>
        </div>

        <div className="glass-card p-5">
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-400">
            <span>Suscripciones activas</span>
            <Layers className="h-4 w-4 text-violet-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {summary?.active_count ?? calendar?.active_count ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary?.trial_count ? `${summary.trial_count} en periodo trial` : 'Sin trials activos'}
          </div>
        </div>

        <div className="glass-card p-5">
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-400">
            <span>Próximos 7 días</span>
            <CalendarClock className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {summary?.upcoming_7d.length ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary && summary.upcoming_7d.length > 0
              ? formatEur(summary.upcoming_7d.reduce((acc, s) => acc + s.amount_eur, 0))
              : 'Sin cobros inminentes'}
          </div>
        </div>
      </div>

      {/* Month switcher & view toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/70 p-1">
          <button
            type="button"
            onClick={() => setMonth((m) => shiftMonthYm(m, -1))}
            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            aria-label="Mes anterior"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[140px] text-center text-sm font-semibold text-white">
            {formatMonthLabel(month)}
          </span>
          <button
            type="button"
            onClick={() => setMonth((m) => shiftMonthYm(m, 1))}
            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            aria-label="Mes siguiente"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5 text-slate-400 transition hover:text-white"
            title="Recargar"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <div className="flex rounded-xl border border-slate-800 bg-slate-900/70 p-1">
            <button
              type="button"
              onClick={() => setViewMode('spiral')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                viewMode === 'spiral'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Orbit className="h-3.5 w-3.5" />
              Espiral
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                viewMode === 'list'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              Lista
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
          {error}
        </div>
      )}

      {/* Main Content */}
      {loading && !calendar ? (
        <div className="glass-card flex h-72 items-center justify-center text-sm text-slate-400">
          Cargando calendario en espiral...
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
        <div className="glass-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-950/50 text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-5 py-3.5">Servicio</th>
                  <th className="px-4 py-3.5">Ciclo</th>
                  <th className="px-4 py-3.5">Próximo cobro</th>
                  <th className="px-4 py-3.5">Estado</th>
                  <th className="px-4 py-3.5 text-right">Importe EUR</th>
                  <th className="px-5 py-3.5 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {subscriptions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-slate-400">
                      Todavía no tienes suscripciones registradas.
                    </td>
                  </tr>
                ) : (
                  subscriptions.map((sub) => (
                    <tr key={sub.id} className="transition hover:bg-slate-800/30">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <span
                            className="h-3 w-3 shrink-0 rounded-full"
                            style={{ backgroundColor: pickSubColor(sub.color, sub.id) }}
                          />
                          <div>
                            <div className="font-semibold text-white">{sub.name}</div>
                            {sub.category && (
                              <div className="text-xs text-slate-500">{sub.category}</div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-slate-300">{cycleLabel(sub.billing_cycle)}</td>
                      <td className="px-4 py-3.5 font-mono text-xs text-slate-300">
                        {formatShortDate(sub.next_charge_date)}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${
                            sub.status === 'active'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : sub.status === 'trial'
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-slate-700/60 text-slate-300'
                          }`}
                        >
                          {statusLabel(sub.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="font-semibold text-white">{formatEur(sub.amount_eur)}</div>
                        {sub.currency !== 'EUR' && (
                          <div className="text-xs text-slate-500">
                            {formatCurrency(sub.amount_original, sub.currency)}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => openEditById(sub.id)}
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
                          title="Editar"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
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
