import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  History,
  Power,
  RefreshCw,
  Server,
  ShieldAlert,
} from 'lucide-react';
import type { ControlAuditEntry, ControlStatusResponse } from '@kairos/shared';
import { api, ApiError } from '../lib/api';
import { formatDateTime } from '../lib/format';

export function ControlView() {
  const [status, setStatus] = useState<ControlStatusResponse | null>(null);
  const [audit, setAudit] = useState<ControlAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [waking, setWaking] = useState(false);
  const [booting, setBooting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pollRef = useRef<number | null>(null);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const [st, aud] = await Promise.all([api.getControlStatus(), api.getControlAudit()]);
      setStatus(st);
      setAudit(aud);
      if (st.pc.online) {
        setBooting(false);
        if (pollRef.current !== null) {
          window.clearInterval(pollRef.current);
          pollRef.current = null;
        }
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo consultar el estado del homelab.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
    return () => {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
      }
    };
  }, [loadData]);

  async function handleWakePc() {
    setWaking(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api.sendWol();
      setBooting(true);
      setMessage(res.message ?? 'Paquete mágico Wake-on-LAN enviado correctamente.');
      await loadData(true);

      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
      }
      let attempts = 0;
      pollRef.current = window.setInterval(() => {
        attempts += 1;
        void loadData(true);
        if (attempts >= 12 && pollRef.current !== null) {
          window.clearInterval(pollRef.current);
          pollRef.current = null;
          setBooting(false);
        }
      }, 5000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo enviar Wake-on-LAN.');
    } finally {
      setWaking(false);
    }
  }

  const pcState = booting
    ? 'arrancando'
    : status?.pc.online
      ? 'online'
      : status?.pc.state === 'unknown'
        ? 'unknown'
        : 'offline';

  const snapshotEntries =
    status?.homelab.available && status.homelab.snapshot
      ? Object.entries(status.homelab.snapshot).filter(
          ([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
        )
      : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-violet-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-violet-300">
            <ShieldAlert className="h-3 w-3" />
            Solo administrador
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">Control PC & Homelab</h1>
          <p className="mt-0.5 text-sm text-slate-400">
            Wake-on-LAN en red local, estado del servidor y registro de auditoría.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          className="btn-secondary"
          disabled={loading}
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Actualizar
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
          {error}
        </div>
      )}

      {message && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          {message}
        </div>
      )}

      {/* Wake-on-LAN Hero Card */}
      <div className="glass-card flex flex-col items-start justify-between gap-6 p-6 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2.5">
            <span
              className={`h-3 w-3 rounded-full ${
                pcState === 'online'
                  ? 'bg-emerald-400 shadow-[0_0_12px_#10b981]'
                  : pcState === 'arrancando'
                    ? 'animate-pulse bg-amber-400 shadow-[0_0_12px_#f59e0b]'
                    : 'bg-slate-500'
              }`}
            />
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              PC Principal ·{' '}
              <span
                className={
                  pcState === 'online'
                    ? 'text-emerald-400'
                    : pcState === 'arrancando'
                      ? 'text-amber-400'
                      : 'text-slate-300'
                }
              >
                {pcState === 'online'
                  ? 'Online'
                  : pcState === 'arrancando'
                    ? 'Arrancando...'
                    : 'Offline'}
              </span>
            </span>
          </div>
          <h2 className="mt-2 text-xl font-bold text-white">
            {status?.pc.host || 'pc-principal'}
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            MAC configurada: {status?.pc.mac_configured ? 'Sí' : 'No'} · Última comprobación:{' '}
            {formatDateTime(status?.pc.checked_at)}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleWakePc()}
          disabled={waking}
          className="inline-flex w-full items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-cyan-500 px-6 py-4 text-sm font-bold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:brightness-110 disabled:opacity-50 sm:w-auto"
        >
          <Power className="h-5 w-5" />
          {waking ? 'Enviando paquete mágico...' : 'Encender PC (Wake-on-LAN)'}
        </button>
      </div>

      {/* Homelab Health Cards */}
      <div className="glass-card p-6">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Server className="h-4 w-4 text-cyan-400" />
          Estado del Homelab
        </div>

        {status?.homelab.available && snapshotEntries.length > 0 ? (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {snapshotEntries.slice(0, 8).map(([key, value]) => (
              <div
                key={key}
                className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-3.5"
              >
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  {key.replace(/_/g, ' ')}
                </div>
                <div className="mt-1 truncate font-mono text-sm font-semibold text-slate-100">
                  {String(value)}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 py-8 text-center">
            <Activity className="h-6 w-6 text-slate-600" />
            <p className="mt-2 text-sm font-medium text-slate-300">Snapshot del homelab no disponible</p>
            <p className="mt-1 font-mono text-xs text-slate-500">
              {status?.homelab.snapshot_path ?? '/var/lib/homelab-estado/snapshot.json'}
            </p>
          </div>
        )}
      </div>

      {/* Audit Log */}
      <div className="glass-card overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-800 px-6 py-4 text-sm font-semibold text-white">
          <History className="h-4 w-4 text-violet-400" />
          Registro de auditoría
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 bg-slate-950/50 text-xs uppercase text-slate-400">
              <tr>
                <th className="px-6 py-3">Fecha</th>
                <th className="px-4 py-3">Acción</th>
                <th className="px-4 py-3">Objetivo</th>
                <th className="px-6 py-3">Resultado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {audit.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-6 py-8 text-center text-slate-400">
                    Sin eventos registrados todavía.
                  </td>
                </tr>
              ) : (
                audit.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-6 py-3 font-mono text-xs text-slate-400">
                      {formatDateTime(entry.created_at)}
                    </td>
                    <td className="px-4 py-3 font-medium text-white">{entry.action}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-300">{entry.target}</td>
                    <td className="px-6 py-3 text-xs text-emerald-300">{entry.result}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
