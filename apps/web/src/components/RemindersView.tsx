import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Bell,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  Eye,
  EyeOff,
  Plus,
  Radio,
  Trash2,
} from 'lucide-react';
import type { FeedResponse, Reminder } from '@kairos/shared';
import { api, ApiError } from '../lib/api';
import { formatShortDate } from '../lib/format';

export function RemindersView() {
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

  const feedUrl = `${window.location.origin}/api/feed/text?format=text`;

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [remList, feedRes] = await Promise.all([api.listReminders(), api.getFeed()]);
      setReminders(remList);
      setFeed(feedRes);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Error al cargar recordatorios.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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
    if (p >= 5) return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    if (p === 4) return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    if (p === 3) return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30';
    return 'bg-slate-800 text-slate-400 border-slate-700';
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">Recordatorios & Texto Único</h1>
        <p className="mt-0.5 text-sm text-slate-400">
          Notas rápidas sincronizadas con el notch de Mado, Arch bar y Wallpaper Engine.
        </p>
      </div>

      {/* Live Mado Notch Preview Pill */}
      <div className="glass-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-400">
            <Radio className="h-4 w-4 animate-pulse" />
            Vista previa Mado Notch (Texto Único)
          </div>
          <button
            type="button"
            onClick={copyFeedUrl}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:text-white"
          >
            {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedUrl ? 'URL copiada' : 'Copiar URL del feed'}
          </button>
        </div>

        <div className="mt-4 flex justify-center">
          <div className="inline-flex max-w-full items-center gap-2.5 rounded-full border border-slate-700/90 bg-black px-5 py-2.5 shadow-lg shadow-emerald-500/5">
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
            <span className="truncate font-mono text-xs text-slate-100 sm:text-sm">
              {feed?.text ?? 'Cargando feed...'}
            </span>
          </div>
        </div>
        <p className="mt-3 text-center font-mono text-[11px] text-slate-500">{feedUrl}</p>
      </div>

      {/* Quick Add Form */}
      <form onSubmit={handleCreate} className="glass-card space-y-3 p-5">
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            required
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Añadir recordatorio rápido (ej. Cancelar trial antes del viernes)..."
            className="input-field flex-1"
          />
          <button type="submit" disabled={submitting} className="btn-primary shrink-0">
            <Plus className="h-4 w-4" />
            {submitting ? 'Añadiendo...' : 'Añadir'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
          <label className="flex items-center gap-2">
            <span>Fecha:</span>
            <input
              type="date"
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
              className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-xs text-slate-200 focus:border-emerald-500/60 focus:outline-none"
            />
          </label>

          <label className="flex items-center gap-2">
            <span>Prioridad:</span>
            <select
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value))}
              className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-xs text-slate-200 focus:border-emerald-500/60 focus:outline-none"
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
              className="h-3.5 w-3.5 rounded accent-emerald-500"
            />
            <span>Mostrar en feed / notch</span>
          </label>
        </div>
      </form>

      {/* Filter Bar */}
      <div className="flex items-center gap-2">
        {(['pending', 'done', 'all'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilter(tab)}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
              filter === tab
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-slate-900/70 text-slate-400 hover:text-slate-200'
            }`}
          >
            {tab === 'pending' ? 'Pendientes' : tab === 'done' ? 'Completados' : 'Todos'}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
          {error}
        </div>
      )}

      {/* List */}
      <div className="space-y-2.5">
        {loading && reminders.length === 0 ? (
          <div className="glass-card p-8 text-center text-sm text-slate-400">Cargando recordatorios...</div>
        ) : filtered.length === 0 ? (
          <div className="glass-card flex flex-col items-center justify-center p-10 text-center">
            <Bell className="h-8 w-8 text-slate-600" />
            <p className="mt-2 text-sm font-medium text-slate-300">No hay recordatorios en esta vista</p>
          </div>
        ) : (
          filtered.map((r) => (
            <div
              key={r.id}
              className={`glass-card flex items-center justify-between gap-3 p-4 transition ${
                r.done ? 'opacity-60' : ''
              }`}
            >
              <div className="flex min-w-0 items-start gap-3">
                <button
                  type="button"
                  onClick={() => void toggleDone(r)}
                  className="mt-0.5 shrink-0 text-slate-400 transition hover:text-emerald-400"
                  title={r.done ? 'Marcar como pendiente' : 'Marcar como completado'}
                >
                  {r.done ? (
                    <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                  ) : (
                    <Circle className="h-5 w-5" />
                  )}
                </button>

                <div className="min-w-0">
                  <p className={`text-sm font-medium ${r.done ? 'line-through text-slate-500' : 'text-slate-100'}`}>
                    {r.text}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                    <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${priorityStyle(r.priority)}`}>
                      P{r.priority}
                    </span>
                    {r.due_at && (
                      <span className="font-mono text-[11px] text-slate-400">
                        {formatShortDate(r.due_at)}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void toggleFeed(r)}
                  className={`rounded-lg p-2 transition ${
                    r.show_in_feed
                      ? 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'
                      : 'text-slate-500 hover:bg-slate-800 hover:text-slate-300'
                  }`}
                  title={r.show_in_feed ? 'Visible en el feed' : 'Oculto en el feed'}
                >
                  {r.show_in_feed ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(r.id)}
                  className="rounded-lg p-2 text-slate-500 transition hover:bg-rose-500/10 hover:text-rose-400"
                  title="Eliminar"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
