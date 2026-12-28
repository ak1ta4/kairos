import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CalendarDays,
  Coffee,
  Edit3,
  List,
  Plus,
  Receipt,
  ShoppingBag,
  Trash2,
  Upload,
  Utensils,
  Car,
  X,
  Zap,
} from 'lucide-react';
import type {
  QuickExpense,
  Subscription,
  SubscriptionCalendarResponse,
  SubscriptionSummaryResponse,
} from '@kairos/shared';
import { api, ApiError } from '../lib/api';
import {
  cycleLabel,
  formatCurrency,
  formatDayMonthShort,
  formatEur,
  formatMonthNameLower,
  formatShortDate,
  getCurrentMonthYm,
  getTodayYmd,
  shiftMonthYm,
  statusLabel,
} from '../lib/format';
import { BrandIcon } from './BrandIcon';
import { SpiralCalendar } from './SpiralCalendar';
import { SubscriptionModal } from './SubscriptionModal';
import { ImportModal } from './ImportModal';

interface DashboardViewProps {
  refreshTick?: number;
  createTrigger?: number;
}

const EXPENSE_CATEGORIES = [
  'Supermercado',
  'Café',
  'Comida',
  'Transporte',
  'Compras',
  'Ocio',
  'Salud',
  'Otros',
];

export function DashboardView({ refreshTick = 0, createTrigger = 0 }: DashboardViewProps) {
  const [month, setMonth] = useState(getCurrentMonthYm);
  const [viewMode, setViewMode] = useState<'calendar' | 'list'>('calendar');
  const [selectedDay, setSelectedDay] = useState<number>(() => new Date().getDate());

  const [calendar, setCalendar] = useState<SubscriptionCalendarResponse | null>(null);
  const [summary, setSummary] = useState<SubscriptionSummaryResponse | null>(null);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [expenses, setExpenses] = useState<QuickExpense[]>([]);
  const [expensesTotalEur, setExpensesTotalEur] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Quick Expense inline bar state
  const [quickText, setQuickText] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickSuccess, setQuickSuccess] = useState<string | null>(null);

  // Quick Expense structured modal state
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [expMerchant, setExpMerchant] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expCategory, setExpCategory] = useState('Supermercado');
  const [expDate, setExpDate] = useState(getTodayYmd);
  const [expSaving, setExpSaving] = useState(false);
  const [expError, setExpError] = useState<string | null>(null);

  // Subscription & Import modals
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSub, setEditingSub] = useState<Subscription | null>(null);
  const [defaultModalDate, setDefaultModalDate] = useState<string | undefined>(undefined);
  const [importOpen, setImportOpen] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cal, sum, subs, expRes] = await Promise.all([
        api.getCalendar(month),
        api.getSummary(),
        api.listSubscriptions(),
        api.listExpenses(month).catch(() => ({ month, total_eur: 0, expenses: [] as QuickExpense[] })),
      ]);
      setCalendar(cal);
      setSummary(sum);
      setSubscriptions(subs);
      setExpenses(expRes.expenses);
      setExpensesTotalEur(expRes.total_eur);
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

  function openExpenseModal(opts?: { category?: string; merchant?: string; amount?: string; date?: string }) {
    setExpMerchant(opts?.merchant ?? '');
    setExpAmount(opts?.amount ?? '');
    setExpCategory(opts?.category ?? 'Supermercado');
    setExpDate(opts?.date ?? getTodayYmd());
    setExpError(null);
    setExpenseModalOpen(true);
  }

  async function handleQuickTextSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = quickText.trim();
    if (!trimmed || quickBusy) return;
    setQuickBusy(true);
    setError(null);
    setQuickSuccess(null);
    try {
      const created = await api.createQuickExpense({ text: trimmed, source: 'manual' });
      setQuickText('');
      setQuickSuccess(`Guardado: ${created.merchant} · ${formatEur(created.amount_eur)}`);
      setTimeout(() => setQuickSuccess(null), 3000);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo registrar el gasto rápido.');
    } finally {
      setQuickBusy(false);
    }
  }

  async function handleInstantCoffee() {
    if (quickBusy) return;
    setQuickBusy(true);
    setError(null);
    setQuickSuccess(null);
    try {
      const created = await api.createQuickExpense({
        merchant: 'Café',
        amount: 2,
        currency: 'EUR',
        category: 'Café',
        expense_date: getTodayYmd(),
        source: 'manual',
      });
      setQuickSuccess(`Guardado: ${created.merchant} · ${formatEur(created.amount_eur)}`);
      setTimeout(() => setQuickSuccess(null), 3000);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo registrar el café.');
    } finally {
      setQuickBusy(false);
    }
  }

  async function handleStructuredExpenseSubmit(e: FormEvent) {
    e.preventDefault();
    setExpError(null);
    const num = Number(expAmount.replace(',', '.'));
    if (!expMerchant.trim()) {
      setExpError('Introduce el comercio o concepto.');
      return;
    }
    if (!Number.isFinite(num) || num <= 0) {
      setExpError('Introduce un importe válido mayor que 0.');
      return;
    }
    setExpSaving(true);
    try {
      const created = await api.createQuickExpense({
        merchant: expMerchant.trim(),
        amount: num,
        currency: 'EUR',
        category: expCategory,
        expense_date: expDate,
        source: 'manual',
      });
      setExpenseModalOpen(false);
      setQuickSuccess(`Guardado: ${created.merchant} · ${formatEur(created.amount_eur)}`);
      setTimeout(() => setQuickSuccess(null), 3000);
      await loadData();
    } catch (err) {
      setExpError(err instanceof ApiError ? err.message : 'No se pudo guardar el gasto.');
    } finally {
      setExpSaving(false);
    }
  }

  async function handleDeleteExpense(id: number) {
    try {
      await api.deleteExpense(id);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo eliminar el gasto.');
    }
  }

  const expensesByDate = useMemo(() => {
    const map: Record<string, QuickExpense[]> = {};
    for (const exp of expenses) {
      const key = exp.expense_date.slice(0, 10);
      if (!map[key]) map[key] = [];
      map[key].push(exp);
    }
    return map;
  }, [expenses]);

  const currentMonthYm = getCurrentMonthYm();
  const todayYmd = getTodayYmd();
  const isCurrentMonth = month === currentMonthYm;

  const { heroTotalEur, heroSubtitle } = useMemo(() => {
    if (isCurrentMonth) {
      const remaining = calendar
        ? calendar.days
            .filter((d) => d.date >= todayYmd)
            .reduce((acc, d) => acc + d.total_eur, 0)
        : (summary?.cashflow_month_eur ?? 0);
      return {
        heroTotalEur: remaining,
        heroSubtitle: 'Restante en suscripciones este mes',
      };
    }
    return {
      heroTotalEur: calendar?.cashflow_eur ?? 0,
      heroSubtitle: `Suscripciones en ${formatMonthNameLower(month)}`,
    };
  }, [calendar, isCurrentMonth, month, summary, todayYmd]);

  const monthlyEquivEur = summary?.monthly_equivalent_eur ?? calendar?.monthly_equivalent_eur ?? 0;
  const activeCount = summary?.active_count ?? calendar?.active_count ?? 0;

  return (
    <div className="space-y-6">
      {/* Top Total Block */}
      <section className="glass-panel p-5 sm:p-6">
        <div className="flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-end">
          <div>
            <div className="text-4xl font-bold tracking-[-0.03em] text-[var(--text-primary)] tabular-nums sm:text-5xl">
              {formatEur(heroTotalEur)}
            </div>
            <div className="mt-1 text-sm font-medium text-[var(--text-secondary)]">
              {heroSubtitle}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 border-t border-[var(--divider)] pt-3.5 sm:border-l sm:border-t-0 sm:pl-6 sm:pt-0">
            <div>
              <div className="text-xs text-[var(--text-secondary)]">Media mensual</div>
              <div className="mt-0.5 text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                {formatEur(monthlyEquivEur)}
              </div>
            </div>
            <div>
              <div className="text-xs text-[var(--text-secondary)]">Gastos rápidos</div>
              <div className="mt-0.5 text-lg font-semibold text-[var(--accent)] tabular-nums">
                {formatEur(expensesTotalEur)}
              </div>
            </div>
            <div>
              <div className="text-xs text-[var(--text-secondary)]">Activas</div>
              <div className="mt-0.5 text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                {activeCount}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Quick Expense Bar (Natural Text + 1-Tap Chips) */}
      <section className="glass-card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-[var(--accent)]" />
            <h2 className="text-sm font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
              Gasto rápido
            </h2>
            <span className="hidden text-xs text-[var(--text-tertiary)] sm:inline">
              · Escribe &quot;Mercadona 23,40&quot; o toca un acceso
            </span>
          </div>

          {quickSuccess && (
            <span className="rounded-full bg-[#B8BB26]/15 px-2.5 py-0.5 text-xs font-medium text-[var(--gruv-green)]">
              {quickSuccess}
            </span>
          )}
        </div>

        <form onSubmit={handleQuickTextSubmit} className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
            placeholder='Ej. "Mercadona 23,40" o "Uber 11.20 transporte"…'
            disabled={quickBusy}
            className="input-field flex-1"
          />
          <button
            type="submit"
            disabled={quickBusy || !quickText.trim()}
            className="btn-primary shrink-0"
          >
            <Receipt className="h-4 w-4" />
            {quickBusy ? 'Guardando…' : 'Apuntar'}
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={quickBusy}
            onClick={() => void handleInstantCoffee()}
            className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)] transition-colors hover:opacity-90 disabled:opacity-50"
          >
            <Coffee className="h-3.5 w-3.5" />
            Café 2€
          </button>
          <button
            type="button"
            onClick={() => openExpenseModal({ category: 'Supermercado', merchant: 'Mercadona' })}
            className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--glass-border)] bg-[var(--glass-bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)]"
          >
            <ShoppingBag className="h-3.5 w-3.5 text-[var(--accent)]" />
            Supermercado
          </button>
          <button
            type="button"
            onClick={() => openExpenseModal({ category: 'Comida' })}
            className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--glass-border)] bg-[var(--glass-bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)]"
          >
            <Utensils className="h-3.5 w-3.5 text-[var(--accent)]" />
            Comida
          </button>
          <button
            type="button"
            onClick={() => openExpenseModal({ category: 'Transporte' })}
            className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--glass-border)] bg-[var(--glass-bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)]"
          >
            <Car className="h-3.5 w-3.5 text-[var(--accent)]" />
            Transporte
          </button>
          <button
            type="button"
            onClick={() => openExpenseModal()}
            className="pressable ml-auto inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--accent)]"
          >
            <Plus className="h-3.5 w-3.5" />
            Con fecha / categoría
          </button>
        </div>
      </section>

      {/* Controls Bar: Glass Segmented Control + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="glass-pill flex items-center p-1" role="tablist" aria-label="Modo de vista">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'calendar'}
            onClick={() => setViewMode('calendar')}
            className={`pressable flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              viewMode === 'calendar'
                ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-[0_4px_12px_-2px_rgba(254,128,25,0.45)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <CalendarDays className="h-3.5 w-3.5" />
            Calendario
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'list'}
            onClick={() => setViewMode('list')}
            className={`pressable flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              viewMode === 'list'
                ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-[0_4px_12px_-2px_rgba(254,128,25,0.45)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <List className="h-3.5 w-3.5" />
            Lista
          </button>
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

      {error && (
        <div className="rounded-2xl border border-[#FB4934]/35 bg-[#FB4934]/12 px-4 py-3 text-sm text-[var(--gruv-red)]">
          {error}
        </div>
      )}

      {/* Main Content */}
      {loading && !calendar ? (
        <div className="glass-card flex h-72 items-center justify-center text-sm text-[var(--text-secondary)]">
          Cargando calendario…
        </div>
      ) : viewMode === 'calendar' && calendar ? (
        <SpiralCalendar
          calendar={calendar}
          selectedDay={selectedDay}
          expensesByDate={expensesByDate}
          onSelectDay={setSelectedDay}
          onChangeMonth={(delta) => setMonth((m) => shiftMonthYm(m, delta))}
          onEditSubscription={openEditById}
          onAddForDate={(dateYmd) => openCreate(dateYmd)}
          onAddExpenseForDate={(dateYmd) => openExpenseModal({ date: dateYmd })}
          onDeleteExpense={(id) => void handleDeleteExpense(id)}
        />
      ) : subscriptions.length === 0 ? (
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
          {subscriptions.map((sub) => (
            <div
              key={sub.id}
              className="glass-card flex items-center justify-between gap-4 p-4 sm:p-5"
            >
              <div className="flex min-w-0 items-center gap-3.5">
                <BrandIcon
                  name={sub.name}
                  id={sub.id}
                  domain={sub.domain}
                  color={sub.color}
                  size="lg"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-semibold text-[var(--text-primary)]">
                      {sub.name}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        sub.status === 'active'
                          ? 'bg-[#B8BB26]/15 text-[var(--gruv-green)]'
                          : sub.status === 'trial'
                            ? 'bg-[#FABD2F]/15 text-[var(--gruv-yellow)]'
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
          ))}
        </div>
      )}

      {/* Gastos rápidos del mes */}
      <section className="glass-card p-5 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--divider)] pb-3.5">
          <div className="flex items-center gap-2.5">
            <Receipt className="h-4 w-4 text-[var(--accent)]" />
            <h3 className="text-base font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
              Gastos rápidos del mes
            </h3>
            <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 font-mono text-xs font-semibold text-[var(--accent)] tabular-nums">
              {formatEur(expensesTotalEur)}
            </span>
          </div>
          <span className="text-xs text-[var(--text-tertiary)] tabular-nums">
            {expenses.length} {expenses.length === 1 ? 'movimiento' : 'movimientos'} en {formatMonthNameLower(month)}
          </span>
        </div>

        {expenses.length === 0 ? (
          <div className="glass-inset py-7 text-center text-sm text-[var(--text-secondary)]">
            Sin gastos rápidos registrados en {formatMonthNameLower(month)}.
          </div>
        ) : (
          <div className="divide-y divide-[var(--divider)]">
            {expenses.map((exp) => (
              <div
                key={exp.id}
                className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <BrandIcon name={exp.merchant} id={exp.id} size="md" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {exp.merchant}
                      </span>
                      <span className="rounded-full border border-[var(--glass-border)] bg-[var(--glass-bg-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                        {exp.category}
                      </span>
                      {exp.source === 'apple_pay' && (
                        <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                          Apple Pay
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--text-tertiary)] tabular-nums">
                      {formatDayMonthShort(exp.expense_date)}
                      {exp.notes ? ` · ${exp.notes}` : ''}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-sm font-bold text-[var(--text-primary)] tabular-nums">
                    {formatEur(exp.amount_eur)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleDeleteExpense(exp.id)}
                    className="pressable rounded-full p-1.5 text-[var(--text-tertiary)] transition-colors hover:bg-[#FB4934]/15 hover:text-[var(--gruv-red)]"
                    title="Eliminar gasto"
                    aria-label={`Eliminar ${exp.merchant}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Quick Expense Modal */}
      {expenseModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={() => setExpenseModalOpen(false)}
        >
          <div
            className="glass-panel w-full max-w-md p-5 sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--divider)] pb-3.5">
              <div className="flex items-center gap-2">
                <Receipt className="h-4 w-4 text-[var(--accent)]" />
                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                  Registrar gasto rápido
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setExpenseModalOpen(false)}
                className="pressable rounded-full p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleStructuredExpenseSubmit} className="mt-4 space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Comercio / concepto *
                </label>
                <input
                  type="text"
                  required
                  value={expMerchant}
                  onChange={(e) => setExpMerchant(e.target.value)}
                  placeholder="Mercadona, Café, Uber…"
                  className="input-field"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Importe (€) *
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0.01"
                    required
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    placeholder="12.50"
                    className="input-field tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Fecha
                  </label>
                  <input
                    type="date"
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                    className="input-field tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  Categoría
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {EXPENSE_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setExpCategory(cat)}
                      className={`pressable rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                        expCategory === cat
                          ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                          : 'border border-[var(--glass-border)] bg-[var(--glass-bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {expError && (
                <div className="rounded-xl border border-[#FB4934]/35 bg-[#FB4934]/12 px-3 py-2 text-xs text-[var(--gruv-red)]">
                  {expError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-[var(--divider)] pt-3.5">
                <button
                  type="button"
                  onClick={() => setExpenseModalOpen(false)}
                  className="btn-secondary"
                >
                  Cancelar
                </button>
                <button type="submit" disabled={expSaving} className="btn-primary">
                  {expSaving ? 'Guardando…' : 'Guardar gasto'}
                </button>
              </div>
            </form>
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
