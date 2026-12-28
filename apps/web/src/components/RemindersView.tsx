import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Bell,
  CalendarClock,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  Eye,
  EyeOff,
  Pin,
  Plus,
  Save,
  StickyNote,
  Trash2,
} from 'lucide-react';
import type { FeedResponse, Reminder, Subscription } from '@kairos/shared';
import { api, ApiError } from '../lib/api';
import {
  formatDateTime,
  formatDayMonthShort,
  formatEur,
  formatShortDate,
  getTodayYmd,
} from '../lib/format';
import { BrandIcon } from './BrandIcon';

interface RemindersViewProps {
  refreshTick?: number;
}

function getTomorrowYmd(): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + 1);
  return getTodayYmd(dt);
}

function daysUntilLabel(dateYmd: string): string {
  const today = new Date(`${getTodayYmd()}T00:00:00`);
  const target = new Date(`${dateYmd.slice(0, 10)}T00:00:00`);
  const diff = Math.round((target.getTime() - today.getTime()) / 86_400_000);
  if (diff <= 0) return 'Hoy';
  if (diff === 1) return 'Mañana';
  return `en ${diff}d`;
}

export function RemindersView({ refreshTick = 0 }: RemindersViewProps) {
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [upcomingSubs, setUpcomingSubs] = useState<Subscription[]>([]);
  const [feed, setFeed] = useState<FeedResponse | null>(null);
  const [filter, setFilter] = useState<'pending' | 'done' | 'all'>('pending');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Quick add state
  const [text, setText] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [priority, setPriority] = useState<number>(3);
  const [showInFeed, setShowInFeed] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [copiedUrl, setCopiedUrl] = useState(false);

  // Quick Note state
  const [noteText, setNoteText] = useState('');
  const [notePinned, setNotePinned] = useState(false);
  const [noteUpdatedAt, setNoteUpdatedAt] = useState<string | null>(null);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);

  const feedUrl = `${window.location.origin}/api/feed/text?format=text`;
  const todayYmd = getTodayYmd();
  const tomorrowYmd = getTomorrowYmd();

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [remList, feedRes, noteRes, summaryRes] = await Promise.all([
        api.listReminders(),
        api.getFeed(),
        api.getNote().catch(() => null),
        api.getSummary().catch(() => null),
      ]);
      setReminders(remList);
      setFeed(feedRes);
      if (noteRes) {
        setNoteText(noteRes.text);
        setNotePinned(noteRes.pinned);
        setNoteUpdatedAt(noteRes.updated_at || null);
      }
      if (summaryRes && Array.isArray(summaryRes.upcoming_7d)) {
        setUpcomingSubs(summaryRes.upcoming_7d);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Error al cargar recordatorios.');
    } finally {
      setLoading(false);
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
        due_at: dueAt || null,
        priority,
        show_in_feed: showInFeed,
      });
      setText('');
      setDueAt('');
      setPriority(3);
      setShowInFeed(true);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo crear el recordatorio.');
    } finally {
      setSubmitting(false);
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

  async function handleSaveNote(e: FormEvent) {
    e.preventDefault();
    setNoteSaving(true);
    setError(null);
    try {
      const saved = await api.saveNote(noteText.trim(), notePinned);
      setNoteText(saved.text);
      setNotePinned(saved.pinned);
      setNoteUpdatedAt(saved.updated_at || new Date().toISOString());
      setNoteSaved(true);
      setTimeout(() => setNoteSaved(false), 2000);
      const feedRes = await api.getFeed().catch(() => null);
      if (feedRes) setFeed(feedRes);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar la nota.');
    } finally {
      setNoteSaving(false);
    }
  }

  async function copyFeedUrl() {
    try {
      await navigator.clipboard.writeText(feedUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  const filtered = reminders.filter((r) => {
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

      {/* BLOCK 1 — NOTA FIJA · MADO & ARCH */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2.5">
            <span className="font-mono text-xs font-medium tracking-wider text-[var(--accent)]">01</span>
            <span className="text-xs text-[var(--text-tertiary)]">—</span>
            <h2 className="text-sm font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
              Nota fija · Mado &amp; Arch
            </h2>
          </div>
          {noteUpdatedAt && (
            <span className="font-mono text-[11px] text-[var(--text-tertiary)] tabular-nums">
              {formatDateTime(noteUpdatedAt)}
            </span>
          )}
        </div>

        {/* Live Mado Notch Feed Preview Pill */}
        <div className="glass-pill flex max-w-full items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-[var(--gruv-green)] shadow-[0_0_8px_rgba(184,187,38,0.7)]" />
            <span className="truncate font-mono text-xs text-[var(--text-primary)] sm:text-sm">
              {feed?.text ?? 'Cargando feed Mado Notch…'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void copyFeedUrl()}
            className="pressable inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--glass-border)] bg-[var(--glass-bg-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--text-primary)]"
            title="Copiar URL del feed"
          >
            {copiedUrl ? (
              <Check className="h-3.5 w-3.5 text-[var(--gruv-green)]" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">{copiedUrl ? 'Copiado' : 'Feed URL'}</span>
          </button>
        </div>

        {/* Editable Quick Note Card */}
        <form onSubmit={handleSaveNote} className="glass-card space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <StickyNote className="h-4 w-4 text-[var(--accent)]" />
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Nota sincronizada
              </span>
            </div>

            <button
              type="button"
              onClick={() => setNotePinned((p) => !p)}
              aria-pressed={notePinned}
              className={`pressable inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                notePinned
                  ? 'border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border border-[var(--glass-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Pin className="h-3.5 w-3.5" />
              {notePinned ? 'Fijada en feed' : 'Fijar en feed'}
            </button>
          </div>

          <textarea
            rows={2}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder="Escribe una nota rápida visible en Mado Notch y Quickshell (Arch)…"
            className="input-field min-h-[64px] resize-y text-sm"
          />

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-[var(--text-tertiary)]">
              {noteSaved ? (
                <span className="font-medium text-[var(--gruv-green)]">Nota guardada</span>
              ) : (
                'Si está fijada aparece al principio de /api/feed/text'
              )}
            </span>
            <button type="submit" disabled={noteSaving} className="btn-primary py-2 text-xs">
              <Save className="h-3.5 w-3.5" />
              {noteSaving ? 'Guardando…' : 'Guardar nota'}
            </button>
          </div>
        </form>
      </section>

      {/* BLOCK 2 — PRÓXIMOS COBROS (7 DÍAS) */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2.5">
            <span className="font-mono text-xs font-medium tracking-wider text-[var(--accent)]">02</span>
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

      {/* BLOCK 3 — RECORDATORIOS */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-2.5">
            <span className="font-mono text-xs font-medium tracking-wider text-[var(--accent)]">03</span>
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

        {/* Upgraded Quick Add Form with Priority & Quick Date Chips */}
        <form onSubmit={handleCreate} className="glass-card space-y-3.5 p-4 sm:p-5">
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <input
              type="text"
              required
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Añadir recordatorio (ej. Cancelar trial antes del viernes)…"
              className="input-field flex-1"
            />
            <button type="submit" disabled={submitting} className="btn-primary shrink-0">
              <Plus className="h-4 w-4" />
              {submitting ? 'Añadiendo…' : 'Añadir'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            {/* Priority Chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[var(--text-tertiary)]">Prioridad:</span>
              {(
                [
                  { val: 5, label: 'Alta', activeCls: 'border-[#FB4934]/50 bg-[#FB4934]/18 text-[var(--gruv-red)]' },
                  { val: 3, label: 'Media', activeCls: 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]' },
                  { val: 1, label: 'Baja', activeCls: 'border-[var(--glass-border)] bg-white/10 text-[var(--text-primary)]' },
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

            {/* Quick Date Chips + Custom Date */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[var(--text-tertiary)]">Fecha:</span>
              <button
                type="button"
                onClick={() => setDueAt(todayYmd)}
                className={`pressable rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                  dueAt === todayYmd
                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--glass-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Hoy
              </button>
              <button
                type="button"
                onClick={() => setDueAt(tomorrowYmd)}
                className={`pressable rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                  dueAt === tomorrowYmd
                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--glass-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Mañana
              </button>
              <button
                type="button"
                onClick={() => setDueAt('')}
                className={`pressable rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                  dueAt === ''
                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--glass-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Sin fecha
              </button>
              <input
                type="date"
                value={dueAt}
                onChange={(e) => setDueAt(e.target.value)}
                aria-label="Fecha personalizada"
                className="input-field w-auto py-1 text-xs tabular-nums"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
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
              return (
                <div
                  key={r.id}
                  className={`flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5 ${
                    r.done ? 'opacity-60' : ''
                  }`}
                >
                  <div className="flex min-w-0 items-start gap-3">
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

                    <div className="min-w-0">
                      <p
                        className={`text-sm font-medium ${
                          r.done
                            ? 'line-through text-[var(--text-tertiary)]'
                            : 'text-[var(--text-primary)]'
                        }`}
                      >
                        {r.text}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                          {badge.label}
                        </span>
                        {r.due_at && (
                          <span className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                            {formatShortDate(r.due_at)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void toggleFeed(r)}
                      className={`pressable rounded-full p-2 transition-colors ${
                        r.show_in_feed
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'text-[var(--text-tertiary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10'
                      }`}
                      title={r.show_in_feed ? 'Visible en el feed' : 'Oculto en el feed'}
                    >
                      {r.show_in_feed ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(r.id)}
                      className="pressable rounded-full p-2 text-[var(--text-tertiary)] transition-colors hover:bg-[#FB4934]/15 hover:text-[var(--gruv-red)]"
                      title="Eliminar"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
