import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Bell,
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
import type { FeedResponse, Reminder } from '@kairos/shared';
import { api, ApiError } from '../lib/api';
import { formatDateTime, formatShortDate } from '../lib/format';

interface RemindersViewProps {
  refreshTick?: number;
}

export function RemindersView({ refreshTick = 0 }: RemindersViewProps) {
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [feed, setFeed] = useState<FeedResponse | null>(null);
  const [filter, setFilter] = useState<'pending' | 'done' | 'all'>('pending');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Quick add state
  const [text, setText] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [priority, setPriority] = useState(3);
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

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [remList, feedRes, noteRes] = await Promise.all([
        api.listReminders(),
        api.getFeed(),
        api.getNote().catch(() => null),
      ]);
      setReminders(remList);
      setFeed(feedRes);
      if (noteRes) {
        setNoteText(noteRes.text);
        setNotePinned(noteRes.pinned);
        setNoteUpdatedAt(noteRes.updated_at ?? null);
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
      setNoteUpdatedAt(saved.updated_at ?? new Date().toISOString());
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

  function priorityStyle(p: number): string {
    if (p >= 5) return 'bg-rose-500/15 text-rose-700 dark:text-rose-300';
    if (p === 4) return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
    if (p === 3) return 'bg-[#007AFF]/15 text-[#007AFF] dark:text-sky-300';
    return 'bg-slate-500/15 text-[var(--text-secondary)]';
  }

  return (
    <div className="space-y-6">
      {/* Translucent Mado Notch Live Feed Pill */}
      <div className="flex flex-col items-center gap-2.5">
        <div className="glass-pill flex max-w-full items-center gap-3 px-4 py-2.5 sm:px-5">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.75)]" />
          <span className="truncate font-mono text-xs text-[var(--text-primary)] sm:text-sm">
            {feed?.text ?? 'Cargando feed Mado Notch…'}
          </span>
          <button
            type="button"
            onClick={() => void copyFeedUrl()}
            className="pressable ml-1 inline-flex shrink-0 items-center gap-1 rounded-full bg-black/5 px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-black/10 hover:text-[var(--text-primary)] dark:bg-white/10 dark:hover:bg-white/15"
            title="Copiar URL del feed"
          >
            {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{copiedUrl ? 'Copiado' : 'Feed URL'}</span>
          </button>
        </div>
      </div>

      {/* Quick Note Card (Mado & Arch) */}
      <form onSubmit={handleSaveNote} className="glass-card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <StickyNote className="h-4 w-4 text-[var(--text-secondary)]" />
            <h2 className="text-sm font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
              Nota única (Mado &amp; Arch)
            </h2>
          </div>

          <div className="flex items-center gap-2.5">
            {noteUpdatedAt && (
              <span className="font-mono text-[11px] text-[var(--text-tertiary)] tabular-nums">
                {formatDateTime(noteUpdatedAt)}
              </span>
            )}
            <button
              type="button"
              onClick={() => setNotePinned((p) => !p)}
              aria-pressed={notePinned}
              className={`pressable inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                notePinned
                  ? 'bg-[#007AFF]/15 text-[#007AFF] dark:text-sky-300'
                  : 'border border-[var(--glass-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Pin className="h-3.5 w-3.5" />
              {notePinned ? 'Fijada' : 'Fijar'}
            </button>
          </div>
        </div>

        <textarea
          rows={2}
          value={noteText}
          onChange={(e) => setNoteText(e.target.value)}
          placeholder="Escribe una nota rápida sincronizada con Mado Notch y Arch…"
          className="input-field min-h-[68px] resize-y text-sm"
        />

        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-[var(--text-tertiary)]">
            {noteSaved ? (
              <span className="font-medium text-emerald-600 dark:text-emerald-400">
                Nota guardada
              </span>
            ) : (
              'Se muestra en el feed de texto si está fijada'
            )}
          </span>
          <button type="submit" disabled={noteSaving} className="btn-primary py-2 text-xs">
            <Save className="h-3.5 w-3.5" />
            {noteSaving ? 'Guardando…' : 'Guardar nota'}
          </button>
        </div>
      </form>

      {/* Quick Add Form */}
      <form onSubmit={handleCreate} className="glass-card space-y-3 p-4 sm:p-5">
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

        <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--text-secondary)]">
          <label className="flex items-center gap-2">
            <span>Fecha</span>
            <input
              type="date"
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
              className="input-field w-auto py-1 text-xs"
            />
          </label>

          <label className="flex items-center gap-2">
            <span>Prioridad</span>
            <select
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value))}
              className="input-field w-auto py-1 text-xs"
            >
              <option value={1}>1 · Baja</option>
              <option value={2}>2 · Normal-</option>
              <option value={3}>3 · Normal</option>
              <option value={4}>4 · Alta</option>
              <option value={5}>5 · Urgente</option>
            </select>
          </label>

          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={showInFeed}
              onChange={(e) => setShowInFeed(e.target.checked)}
              className="h-4 w-4 rounded accent-[#007AFF]"
            />
            <span>Mostrar en Mado Notch</span>
          </label>
        </div>
      </form>

      {/* Filter Segmented Control */}
      <div className="flex items-center justify-between gap-3">
        <div className="glass-pill inline-flex items-center p-1" role="tablist">
          {(['pending', 'done', 'all'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={filter === tab}
              onClick={() => setFilter(tab)}
              className={`pressable rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                filter === tab
                  ? 'bg-[#007AFF] text-white shadow-[0_4px_12px_-2px_rgba(0,122,255,0.55)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab === 'pending' ? 'Pendientes' : tab === 'done' ? 'Completados' : 'Todos'}
            </button>
          ))}
        </div>
        <span className="text-xs text-[var(--text-secondary)] tabular-nums">
          {filtered.length} {filtered.length === 1 ? 'aviso' : 'avisos'}
        </span>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-500/35 bg-rose-500/12 px-4 py-3 text-sm text-rose-600 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Crisp Grouped Inset Reminder Rows inside Frosted Glass */}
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
          {filtered.map((r) => (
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
                  className="pressable mt-0.5 shrink-0 text-[var(--text-secondary)] transition-colors hover:text-[#007AFF]"
                  title={r.done ? 'Marcar como pendiente' : 'Marcar como completado'}
                >
                  {r.done ? (
                    <CheckCircle2 className="h-5 w-5 text-[#007AFF]" />
                  ) : (
                    <Circle className="h-5 w-5" />
                  )}
                </button>

                <div className="min-w-0">
                  <p
                    className={`text-sm font-medium ${
                      r.done ? 'line-through text-[var(--text-tertiary)]' : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {r.text}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${priorityStyle(r.priority)}`}>
                      P{r.priority}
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
                      ? 'bg-[#007AFF]/15 text-[#007AFF]'
                      : 'text-[var(--text-tertiary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10'
                  }`}
                  title={r.show_in_feed ? 'Visible en el feed' : 'Oculto en el feed'}
                >
                  {r.show_in_feed ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(r.id)}
                  className="pressable rounded-full p-2 text-[var(--text-tertiary)] transition-colors hover:bg-rose-500/15 hover:text-rose-500"
                  title="Eliminar"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
