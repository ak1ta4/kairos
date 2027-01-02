import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  GripVertical,
  Bell,
  Copy,
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { Reminder, Subscription } from '@kairos/shared';
import { api, ApiError } from '../lib/api';
import { formatDayMonthShort, formatEur, getTodayYmd } from '../lib/format';
import {
  applyReorderSuccess,
  rollbackReorderPositions,
  shouldApplyRemindersLoad,
} from '../lib/reminderSync';
import { BrandIcon } from './BrandIcon';

type ReminderSortMode = 'manual' | 'priority';

interface RemindersViewProps {
  userId: number;
  refreshTick?: number;
}

function daysUntilLabel(dateYmd: string): string {
  const today = new Date(`${getTodayYmd()}T00:00:00`);
  const target = new Date(`${dateYmd.slice(0, 10)}T00:00:00`);
  const diff = Math.round((target.getTime() - today.getTime()) / 86_400_000);
  if (diff <= 0) return 'Hoy';
  if (diff === 1) return 'Mañana';
  return `en ${diff}d`;
}

const SORT_MODE_STORAGE_PREFIX = 'kairos_reminders_sort_mode_v1';

function getStoredSortMode(userId: number | null): ReminderSortMode | null {
  if (userId == null) return null;
  try {
    const value = window.localStorage.getItem(`${SORT_MODE_STORAGE_PREFIX}:${userId}`);
    return value === 'manual' || value === 'priority' ? value : null;
  } catch {
    return null;
  }
}

function storeSortMode(userId: number | null, mode: ReminderSortMode): void {
  if (userId == null) return;
  try {
    window.localStorage.setItem(`${SORT_MODE_STORAGE_PREFIX}:${userId}`, mode);
  } catch {
    // localStorage unavailable (private mode / quota)
  }
}

function normalizeDueDateInput(value: string | null | undefined): string {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? getTodayYmd(date) : '';
}

function DateField({
  value,
  onChange,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
}) {
  return (
    <div className="inline-flex items-center gap-1">
      <label className="relative inline-flex items-center gap-1.5 rounded-full border border-[var(--glass-border)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] focus-within:ring-2 focus-within:ring-[var(--accent)]">
        <CalendarDays className="h-4 w-4" />
        {value ? formatDayMonthShort(value) : 'Fecha'}
        <input
          type="date"
          aria-label={ariaLabel}
          value={value}
          onClick={(event) => {
            try {
              event.currentTarget.showPicker?.();
            } catch {
              /* Native tap handling. */
            }
          }}
          onChange={(event) => onChange(event.target.value)}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </label>
      {value && (
        <button
          type="button"
          aria-label="Quitar fecha"
          onClick={() => onChange('')}
          className="pressable grid h-8 w-8 place-items-center rounded-full text-[var(--text-secondary)]"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

function compareDueDates(a: Reminder, b: Reminder): number {
  return (normalizeDueDateInput(a.due_at) || '9999-12-31').localeCompare(
    normalizeDueDateInput(b.due_at) || '9999-12-31'
  );
}

function reminderPosition(r: Reminder): number {
  return typeof r.position === 'number' && Number.isFinite(r.position)
    ? r.position
    : Number.MAX_SAFE_INTEGER;
}

function compareManual(a: Reminder, b: Reminder): number {
  if (a.done !== b.done) return a.done ? 1 : -1;
  const positionDiff = reminderPosition(a) - reminderPosition(b);
  if (positionDiff !== 0) return positionDiff;
  if (a.priority !== b.priority) return b.priority - a.priority;
  const dueDiff = compareDueDates(a, b);
  if (dueDiff !== 0) return dueDiff;
  return b.id - a.id;
}

function compareByPriority(a: Reminder, b: Reminder): number {
  if (a.done !== b.done) return a.done ? 1 : -1;
  if (a.priority !== b.priority) return b.priority - a.priority;
  const dueDiff = compareDueDates(a, b);
  if (dueDiff !== 0) return dueDiff;
  const positionDiff = reminderPosition(a) - reminderPosition(b);
  if (positionDiff !== 0) return positionDiff;
  return b.id - a.id;
}

export function RemindersView({ userId, refreshTick = 0 }: RemindersViewProps) {
  const [feedText, setFeedText] = useState('');
  const [copied, setCopied] = useState(false);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [upcomingSubs, setUpcomingSubs] = useState<Subscription[]>([]);
  const [filter, setFilter] = useState<'pending' | 'done' | 'all'>('pending');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<ReminderSortMode>(
    () => getStoredSortMode(userId) ?? 'manual'
  );
  const [reorderBusy, setReorderBusy] = useState(false);

  const pointer = useRef<{ id: number; y: number; destination: number } | null>(null);
  const [drag, setDrag] = useState<{ id: number; over: number; down: boolean } | null>(
    null
  );
  const mountedRef = useRef(true);
  const userIdRef = useRef(userId);
  const sessionGenRef = useRef(0);
  const dataVersionRef = useRef(0);
  const serverVersionRef = useRef(0);
  const loadRequestRef = useRef(0);
  const reorderInFlightRef = useRef(0);
  const pendingRefreshRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionGenRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (userIdRef.current !== userId) {
      userIdRef.current = userId;
      sessionGenRef.current += 1;
      dataVersionRef.current += 1;
      serverVersionRef.current = 0;
      reorderInFlightRef.current = 0;
      pendingRefreshRef.current = false;
      setReminders([]);
      setUpcomingSubs([]);
      setFeedText('');
      setError(null);
      setReorderBusy(false);
      setEditingId(null);
    }
  }, [userId]);

  // Inline edit state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editText, setEditText] = useState('');
  const [editDueAt, setEditDueAt] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  // Quick add state
  const [text, setText] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [priority, setPriority] = useState<number>(3);
  const [showInFeed, setShowInFeed] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    if (reorderInFlightRef.current > 0) {
      pendingRefreshRef.current = true;
      return;
    }
    const loadSessionGen = sessionGenRef.current;
    const loadId = ++loadRequestRef.current;
    const startedVersion = dataVersionRef.current;
    setLoading(true);
    setError(null);
    try {
      const [remList, summaryRes, feed] = await Promise.all([
        api.listReminders(),
        api.getSummary().catch(() => null),
        api.getFeed().catch(() => null),
      ]);
      const sessionActive =
        mountedRef.current && sessionGenRef.current === loadSessionGen;
      if (!sessionActive) return;
      if (loadId === loadRequestRef.current) {
        setFeedText(feed?.text ?? '');
        if (summaryRes && Array.isArray(summaryRes.upcoming_7d)) {
          setUpcomingSubs(summaryRes.upcoming_7d);
        }
      }
      if (
        shouldApplyRemindersLoad({
          sessionActive,
          loadId,
          latestLoadId: loadRequestRef.current,
          startedVersion,
          currentVersion: dataVersionRef.current,
          reorderInFlight: reorderInFlightRef.current,
        })
      ) {
        const nextVersion = ++dataVersionRef.current;
        serverVersionRef.current = nextVersion;
        setReminders(remList);
      } else if (
        loadId === loadRequestRef.current &&
        reorderInFlightRef.current > 0
      ) {
        pendingRefreshRef.current = true;
      }
    } catch (err) {
      if (
        mountedRef.current &&
        sessionGenRef.current === loadSessionGen &&
        loadId === loadRequestRef.current
      ) {
        setError(err instanceof ApiError ? err.message : 'Error al cargar recordatorios.');
      }
    } finally {
      if (
        mountedRef.current &&
        sessionGenRef.current === loadSessionGen &&
        loadId === loadRequestRef.current
      ) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshTick]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.createReminder({
        text: text.trim(),
        due_at: normalizeDueDateInput(dueAt) || null,
        priority,
        show_in_feed: showInFeed,
      });
      setText('');
      setDueAt('');
      setPriority(3);
      setShowInFeed(true);
      await loadAll();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'No se pudo crear el recordatorio.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handleSortModeChange(mode: ReminderSortMode) {
    setSortMode(mode);
    storeSortMode(userId, mode);
  }

  async function handleMoveReminder(r: Reminder, direction: number) {
    if (
      sortMode !== 'manual' ||
      reorderBusy ||
      reorderInFlightRef.current > 0 ||
      editingId !== null ||
      !direction
    )
      return;
    const groupIds = (r.done ? doneIds : pendingIds).slice();
    const currentIndex = groupIds.indexOf(r.id);
    const nextIndex = currentIndex + direction;
    if (currentIndex < 0 || nextIndex < 0 || nextIndex >= groupIds.length) return;

    const [moved] = groupIds.splice(currentIndex, 1);
    groupIds.splice(nextIndex, 0, moved);
    const nextPendingIds = r.done ? pendingIds : groupIds;
    const nextDoneIds = r.done ? groupIds : doneIds;
    const orderedIds = [...nextPendingIds, ...nextDoneIds];

    const moveSessionGen = sessionGenRef.current;
    const previous = reminders;
    const moveVersion = ++dataVersionRef.current;
    const positionById = new Map(orderedIds.map((id, index) => [id, index]));
    setReminders((prev) =>
      prev.map((item) =>
        positionById.has(item.id)
          ? { ...item, position: positionById.get(item.id) }
          : item
      )
    );
    reorderInFlightRef.current += 1;
    setReorderBusy(true);
    setError(null);
    try {
      const saved = await api.reorderReminders(orderedIds);
      if (!mountedRef.current || sessionGenRef.current !== moveSessionGen) return;
      const versionBeforeApply = dataVersionRef.current;
      if (saved.length > 0) {
        const nextVersion = ++dataVersionRef.current;
        serverVersionRef.current = nextVersion;
        setReminders((prev) =>
          applyReorderSuccess(prev, saved, moveVersion, versionBeforeApply)
        );
      } else {
        dataVersionRef.current += 1;
      }
    } catch (err) {
      if (!mountedRef.current || sessionGenRef.current !== moveSessionGen) return;
      dataVersionRef.current += 1;
      setReminders((prev) =>
        rollbackReorderPositions(prev, previous, moveVersion, serverVersionRef.current)
      );
      setError(
        err instanceof ApiError ? err.message : 'No se pudo guardar el orden manual.'
      );
    } finally {
      if (mountedRef.current && sessionGenRef.current === moveSessionGen) {
        reorderInFlightRef.current = Math.max(0, reorderInFlightRef.current - 1);
        setReorderBusy(false);
        if (reorderInFlightRef.current === 0 && pendingRefreshRef.current) {
          pendingRefreshRef.current = false;
          void loadAll();
        }
      }
    }
  }

  function startEdit(r: Reminder) {
    setEditingId(r.id);
    setEditText(r.text);
    setEditDueAt(normalizeDueDateInput(r.due_at));
    setError(null);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditText('');
    setEditDueAt('');
  }

  async function handleSaveEdit(e: FormEvent, id: number) {
    e.preventDefault();
    const trimmed = editText.trim();
    if (!trimmed || editSaving) return;
    const editSessionGen = sessionGenRef.current;
    setEditSaving(true);
    setError(null);
    try {
      const current = reminders.find((item) => item.id === id);
      const nextDueDate = normalizeDueDateInput(editDueAt);
      const dueChanged =
        !current || nextDueDate !== normalizeDueDateInput(current.due_at);
      const payload: { text: string; due_at?: string | null } = { text: trimmed };
      if (dueChanged) {
        payload.due_at = nextDueDate || null;
      }
      const updated = await api.updateReminder(id, payload);
      if (!mountedRef.current || sessionGenRef.current !== editSessionGen) return;
      dataVersionRef.current += 1;
      setReminders((prev) => prev.map((item) => (item.id === id ? updated : item)));
      cancelEdit();
      api
        .getFeed()
        .then((feed) => {
          if (mountedRef.current && sessionGenRef.current === editSessionGen) {
            setFeedText(feed.text);
          }
        })
        .catch(() => {});
    } catch (err) {
      if (mountedRef.current && sessionGenRef.current === editSessionGen) {
        setError(
          err instanceof ApiError ? err.message : 'No se pudo actualizar el recordatorio.'
        );
      }
    } finally {
      if (mountedRef.current && sessionGenRef.current === editSessionGen) {
        setEditSaving(false);
      }
    }
  }

  async function toggleDone(r: Reminder) {
    try {
      await api.updateReminder(r.id, { done: !r.done });
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo actualizar.');
    }
  }

  async function toggleFeed(r: Reminder) {
    try {
      await api.updateReminder(r.id, { show_in_feed: !r.show_in_feed });
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo actualizar.');
    }
  }

  async function handleDelete(id: number) {
    try {
      await api.deleteReminder(id);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo eliminar.');
    }
  }

  async function copyFeedUrl() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/api/feed/text?format=text`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('No se pudo copiar el enlace del feed.');
    }
  }

  const manualSorted = useMemo(() => [...reminders].sort(compareManual), [reminders]);
  const pendingIds = useMemo(
    () => manualSorted.filter((r) => !r.done).map((r) => r.id),
    [manualSorted]
  );
  const doneIds = useMemo(
    () => manualSorted.filter((r) => r.done).map((r) => r.id),
    [manualSorted]
  );
  const sortedReminders = useMemo(
    () =>
      sortMode === 'priority' ? [...reminders].sort(compareByPriority) : manualSorted,
    [reminders, sortMode, manualSorted]
  );
  const filtered = sortedReminders.filter((r) => {
    if (filter === 'pending') return !r.done;
    if (filter === 'done') return r.done;
    return true;
  });

  function priorityBadge(p: number): { label: string; cls: string } {
    if (p >= 4) {
      return {
        label: p >= 5 ? 'Urgente' : 'Alta',
        cls: 'bg-[#FB4934]/15 text-[var(--gruv-red)]',
      };
    }
    if (p === 3) {
      return {
        label: 'Media',
        cls: 'bg-[var(--accent-soft)] text-[var(--accent)]',
      };
    }
    return {
      label: 'Baja',
      cls: 'bg-black/5 text-[var(--text-secondary)] dark:bg-white/10',
    };
  }

  return (
    <div className="space-y-7">
      {error && (
        <div className="rounded-2xl border border-[#FB4934]/35 bg-[#FB4934]/12 px-4 py-3 text-sm text-[var(--gruv-red)]">
          {error}
        </div>
      )}

        {/* Live Mado Notch Feed Preview Pill */}
        <div className="glass-pill flex max-w-full items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-[var(--gruv-green)] shadow-[0_0_8px_rgba(184,187,38,0.7)]" />
            <span className="truncate font-mono text-xs text-[var(--text-primary)] sm:text-sm">
              {feedText || (loading ? 'Cargando feed Mado Notch…' : 'Feed no disponible')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void copyFeedUrl()}
            className="pressable inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--glass-border)] bg-[var(--glass-bg-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--text-primary)]"
            title="Copiar URL del feed"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-[var(--gruv-green)]" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">{copied ? 'Copiado' : 'Feed URL'}</span>
          </button>
        </div>

      {/* BLOCK 1 — PRÓXIMOS COBROS (7 DÍAS) */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2.5">
            <span className="font-mono text-xs font-medium tracking-wider text-[var(--accent)]">01</span>
            <span className="text-xs text-[var(--text-tertiary)]">—</span>
            <h2 className="text-sm font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
              Próximos cobros (7 días)
            </h2>
          </div>
          <span className="font-mono text-[11px] text-[var(--text-tertiary)] tabular-nums">
            {upcomingSubs.length} {upcomingSubs.length === 1 ? 'renovación' : 'renovaciones'}
          </span>
        </div>

        <div className="glass-card overflow-hidden">
          {upcomingSubs.length === 0 ? (
            <div className="flex items-center gap-3 px-5 py-4 text-xs text-[var(--text-secondary)]">
              <CalendarClock className="h-4 w-4 shrink-0 text-[var(--gruv-green)]" />
              Sin cobros de suscripciones previstos en los próximos 7 días.
            </div>
          ) : (
            <div className="divide-y divide-[var(--divider)]">
              {upcomingSubs.map((sub) => {
                const when = daysUntilLabel(sub.next_charge_date);
                const urgent = when === 'Hoy' || when === 'Mañana';
                return (
                  <div
                    key={sub.id}
                    className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <BrandIcon
                        name={sub.name}
                        id={sub.id}
                        domain={sub.domain}
                        color={sub.color}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                          {sub.name}
                        </div>
                        <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                          {formatDayMonthShort(sub.next_charge_date)}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          urgent
                            ? 'bg-[#FB4934]/15 text-[var(--gruv-red)]'
                            : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        }`}
                      >
                        {when}
                      </span>
                      <span className="font-mono text-sm font-bold text-[var(--text-primary)] tabular-nums">
                        {formatEur(sub.amount_eur)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* BLOCK 2 — RECORDATORIOS */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-2.5">
            <span className="font-mono text-xs font-medium tracking-wider text-[var(--accent)]">02</span>
            <span className="text-xs text-[var(--text-tertiary)]">—</span>
            <h2 className="text-sm font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
              Recordatorios
            </h2>
          </div>

          <div className="flex items-center gap-3">
            <div className="glass-pill inline-flex items-center p-1" role="tablist">
              {(['pending', 'done', 'all'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={filter === tab}
                  onClick={() => setFilter(tab)}
                  className={`pressable rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                    filter === tab
                      ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab === 'pending' ? 'Pendientes' : tab === 'done' ? 'Hechos' : 'Todos'}
                </button>
              ))}
            </div>
            <span className="font-mono text-xs text-[var(--text-tertiary)] tabular-nums">
              {filtered.length}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div
            className="glass-pill inline-flex items-center p-1"
            role="group"
            aria-label="Orden de recordatorios"
          >
            {(
              [
                { mode: 'manual' as const, label: 'Manual' },
                { mode: 'priority' as const, label: 'Prioridad' },
              ] as const
            ).map((option) => (
              <button
                key={option.mode}
                type="button"
                aria-pressed={sortMode === option.mode}
                disabled={reorderBusy}
                onClick={() => handleSortModeChange(option.mode)}
                className={`pressable rounded-full px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-60 ${
                  sortMode === option.mode
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-[var(--text-tertiary)]">
            {sortMode === 'manual'
              ? 'Arrastra los avisos para cambiar su orden.'
              : 'Los avisos de mayor prioridad aparecen primero.'}
          </span>
        </div>

        <form onSubmit={handleCreate} className="glass-card space-y-3.5 p-4 sm:p-5">
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <input
              type="text"
              required
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Nuevo recordatorio"
              aria-label="Nuevo recordatorio"
              className="input-field flex-1"
            />
            <button type="submit" disabled={submitting} className="btn-primary shrink-0">
              <Plus className="h-4 w-4" />
              {submitting ? 'Añadiendo…' : 'Añadir'}
            </button>
          </div>

          <div className="flex flex-wrap items-start justify-between gap-3 text-xs">
            {/* Priority Chips */}
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span className="mr-1 text-[var(--text-tertiary)]">Prioridad:</span>
              {(
                [
                  {
                    val: 5,
                    label: 'Alta',
                    activeCls:
                      'border-[#FB4934]/50 bg-[#FB4934]/18 text-[var(--gruv-red)]',
                  },
                  {
                    val: 3,
                    label: 'Media',
                    activeCls:
                      'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]',
                  },
                  {
                    val: 1,
                    label: 'Baja',
                    activeCls:
                      'border-[var(--glass-border)] bg-white/10 text-[var(--text-primary)]',
                  },
                ] as const
              ).map((chip) => {
                const active =
                  (chip.val === 5 && priority >= 4) ||
                  (chip.val === 3 && priority === 3) ||
                  (chip.val === 1 && priority <= 2);
                return (
                  <button
                    key={chip.val}
                    type="button"
                    onClick={() => setPriority(chip.val)}
                    className={`pressable rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors ${
                      active
                        ? chip.activeCls
                        : 'border-[var(--glass-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>

            <DateField
              value={dueAt}
              onChange={setDueAt}
              ariaLabel="Fecha del recordatorio"
            />

            <label className="flex cursor-pointer items-center gap-2 pt-1.5 text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={showInFeed}
                onChange={(e) => setShowInFeed(e.target.checked)}
                className="h-4 w-4 rounded accent-[var(--accent)]"
              />
              <span>En Mado Notch</span>
            </label>
          </div>
        </form>

        {/* Reminder Rows */}
        {loading && reminders.length === 0 ? (
          <div className="glass-card p-8 text-center text-sm text-[var(--text-secondary)]">
            Cargando recordatorios…
          </div>
        ) : filtered.length === 0 ? (
          <div className="glass-card flex flex-col items-center justify-center p-10 text-center">
            <Bell className="h-7 w-7 text-[var(--text-tertiary)]" />
            <p className="mt-2.5 text-sm font-medium text-[var(--text-primary)]">
              No hay recordatorios en esta vista
            </p>
          </div>
        ) : (
          <div className="glass-card divide-y divide-[var(--divider)] overflow-hidden">
            {filtered.map((r) => {
              const badge = priorityBadge(r.priority);
              const isEditing = editingId === r.id;
              const groupIds = r.done ? doneIds : pendingIds;
              const groupIndex = groupIds.indexOf(r.id);
              const movable = sortMode === 'manual' && !reorderBusy && editingId === null;
              const dueYmd = normalizeDueDateInput(r.due_at);

              return (
                <div
                  key={r.id}
                  data-reminder={r.id}
                  data-drag={
                    drag?.id === r.id
                      ? 'moving'
                      : drag?.over === r.id
                        ? drag.down
                          ? 'below'
                          : 'above'
                        : undefined
                  }
                  onPointerDown={(event) => {
                    const el = event.target as HTMLElement;
                    if (
                      !movable ||
                      !event.isPrimary ||
                      event.button !== 0 ||
                      el.closest('button:not([data-grip]),input,a')
                    )
                      return;
                    if (event.pointerType !== 'mouse' && !el.closest('[data-grip]'))
                      return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    pointer.current = {
                      id: r.id,
                      y: event.clientY,
                      destination: groupIndex,
                    };
                  }}
                  onPointerMove={(event) => {
                    const active = pointer.current;
                    if (
                      !active ||
                      active.id !== r.id ||
                      !event.currentTarget.hasPointerCapture(event.pointerId)
                    )
                      return;
                    if (!drag && Math.abs(event.clientY - active.y) < 4) return;
                    const row = document
                      .elementFromPoint(event.clientX, event.clientY)
                      ?.closest('[data-reminder]');
                    const over = Number(row?.getAttribute('data-reminder'));
                    const destination = groupIds.indexOf(over);
                    active.destination = destination < 0 ? groupIndex : destination;
                    setDrag({
                      id: r.id,
                      over: destination < 0 ? r.id : over,
                      down: destination > groupIndex,
                    });
                  }}
                  onPointerUp={() => {
                    const active = pointer.current;
                    if (active?.id === r.id)
                      void handleMoveReminder(r, active.destination - groupIndex);
                    pointer.current = null;
                    setDrag(null);
                  }}
                  onLostPointerCapture={() => {
                    pointer.current = null;
                    setDrag(null);
                  }}
                  className={`flex items-start justify-between gap-2 px-4 py-3.5 sm:gap-3 sm:px-5 ${
                    r.done && !isEditing ? 'opacity-60' : ''
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <button
                      type="button"
                      onClick={() => void toggleDone(r)}
                      className="pressable mt-0.5 shrink-0 text-[var(--text-secondary)] transition-colors hover:text-[var(--accent)]"
                      title={r.done ? 'Marcar como pendiente' : 'Marcar como completado'}
                    >
                      {r.done ? (
                        <CheckCircle2 className="h-5 w-5 text-[var(--accent)]" />
                      ) : (
                        <Circle className="h-5 w-5" />
                      )}
                    </button>

                    {isEditing ? (
                      <form
                        onSubmit={(e) => void handleSaveEdit(e, r.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            cancelEdit();
                          }
                        }}
                        className="min-w-0 flex-1 space-y-2.5"
                      >
                        <input
                          autoFocus
                          type="text"
                          required
                          value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                          aria-label="Texto del recordatorio"
                          className="input-field py-1.5 text-sm"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <DateField
                            value={editDueAt}
                            onChange={setEditDueAt}
                            ariaLabel="Fecha del recordatorio"
                          />
                          <button
                            type="button"
                            onClick={() => void handleDelete(r.id)}
                            disabled={editSaving}
                            className="pressable inline-flex items-center gap-1 rounded-full border border-[#FB4934]/40 bg-[#FB4934]/12 px-3 py-1.5 text-xs font-semibold text-[var(--gruv-red)] transition-colors hover:bg-[#FB4934]/20 disabled:opacity-45"
                            aria-label={`Eliminar ${r.text}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Eliminar
                          </button>
                          <div className="ml-auto flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={cancelEdit}
                              disabled={editSaving}
                              className="btn-secondary px-3 py-1.5 text-xs"
                            >
                              <X className="h-3.5 w-3.5" />
                              Cancelar
                            </button>
                            <button
                              type="submit"
                              disabled={editSaving || !editText.trim()}
                              className="btn-primary px-3 py-1.5 text-xs"
                            >
                              <Check className="h-3.5 w-3.5" />
                              {editSaving ? 'Guardando…' : 'Guardar'}
                            </button>
                          </div>
                        </div>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => startEdit(r)}
                        className="min-w-0 flex-1 text-left"
                        title="Toca para editar o eliminar"
                      >
                        <p
                          className={`break-words text-sm font-medium ${
                            r.done
                              ? 'line-through text-[var(--text-tertiary)]'
                              : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {r.text}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                          {dueYmd && (
                            <span className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                              {formatDayMonthShort(dueYmd)}
                            </span>
                          )}
                        </div>
                      </button>
                    )}
                  </div>

                  {!isEditing && (
                    <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
                      {sortMode === 'manual' && groupIds.length > 1 && (
                        <button
                          type="button"
                          data-grip
                          aria-disabled={!movable}
                          aria-label={`Mover ${r.text}, flecha arriba o abajo`}
                          title="Arrastra o usa ↑ y ↓"
                          className="grid h-10 w-8 cursor-grab place-items-center text-[var(--text-secondary)] active:cursor-grabbing"
                          style={{ touchAction: 'none' }}
                          onKeyDown={(event) => {
                            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')
                              return;
                            event.preventDefault();
                            void handleMoveReminder(r, event.key === 'ArrowUp' ? -1 : 1);
                          }}
                        >
                          <GripVertical className="h-4 w-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void toggleFeed(r)}
                        className={`pressable rounded-full p-2 transition-colors ${
                          r.show_in_feed
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'text-[var(--text-tertiary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10'
                        }`}
                        title={
                          r.show_in_feed ? 'Visible en el feed' : 'Oculto en el feed'
                        }
                        aria-label={
                          r.show_in_feed ? 'Ocultar del feed' : 'Mostrar en el feed'
                        }
                      >
                        {r.show_in_feed ? (
                          <Eye className="h-4 w-4" />
                        ) : (
                          <EyeOff className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

    </div>
  );
}
