import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Cpu,
  HardDrive,
  History,
  MemoryStick,
  Monitor,
  Power,
  Server,
  Thermometer,
} from 'lucide-react';
import type { ControlAuditEntry, ControlStatusResponse } from '@kairos/shared';
import { api, ApiError } from '../lib/api';
import { formatDateTime } from '../lib/format';

interface ControlViewProps {
  refreshTick?: number;
}

function pickMetric(snapshot: Record<string, unknown> | null | undefined, keys: string[]): string | null {
  if (!snapshot) return null;
  for (const k of keys) {
    const val = snapshot[k];
    if (typeof val === 'string' || typeof val === 'number') {
      return String(val);
    }
  }
  return null;
}

export function ControlView({ refreshTick = 0 }: ControlViewProps) {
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
  }, [loadData, refreshTick]);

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

  const snap = status?.homelab.available ? (status.homelab.snapshot as Record<string, unknown> | null) : null;
  const cpuVal = pickMetric(snap, ['cpu', 'cpu_percent', 'cpu_usage', 'load']);
  const ramVal = pickMetric(snap, ['ram', 'ram_percent', 'memory', 'mem_percent']);
  const diskVal = pickMetric(snap, ['disk', 'disk_percent', 'storage']);
  const tempVal = pickMetric(snap, ['temp', 'temperature', 'cpu_temp', 'temp_c']);

  const extraEntries = snap
    ? Object.entries(snap).filter(
        ([k, v]) =>
          (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') &&
          !['cpu', 'cpu_percent', 'cpu_usage', 'load', 'ram', 'ram_percent', 'memory', 'mem_percent', 'disk', 'disk_percent', 'storage', 'temp', 'temperature', 'cpu_temp', 'temp_c'].includes(k)
      )
    : [];

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-2xl border border-rose-500/35 bg-rose-500/12 px-4 py-3 text-sm text-rose-600 dark:text-rose-300">
          {error}
        </div>
      )}

      {message && (
        <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/12 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
          {message}
        </div>
      )}

      {/* TailDeck 2-column Liquid Glass Device Cards */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* PC Principal (Arch) */}
        <section className="glass-panel flex flex-col justify-between p-6">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3.5">
                <div className="glass-inset flex h-12 w-12 items-center justify-center text-[#007AFF]">
                  <Monitor className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                    PC Principal (Arch)
                  </h2>
                  <p className="font-mono text-xs text-[var(--text-secondary)]">
                    {status?.pc.host || 'pc-principal'}
                  </p>
                </div>
              </div>

              <span className="glass-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-[var(--text-primary)]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    pcState === 'online'
                      ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)]'
                      : pcState === 'arrancando'
                        ? 'animate-pulse bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.8)]'
                        : 'bg-slate-400'
                  }`}
                />
                {pcState === 'online' ? 'Online' : pcState === 'arrancando' ? 'Arrancando…' : 'Offline'}
              </span>
            </div>

            <div className="glass-inset mt-5 grid grid-cols-2 gap-3 p-3.5 text-xs">
              <div>
                <div className="text-[var(--text-tertiary)]">MAC WoL</div>
                <div className="mt-0.5 font-medium text-[var(--text-primary)]">
                  {status?.pc.mac_configured ? 'Configurada' : 'No configurada'}
                </div>
              </div>
              <div>
                <div className="text-[var(--text-tertiary)]">Comprobado</div>
                <div className="mt-0.5 font-mono text-[var(--text-primary)] tabular-nums">
                  {formatDateTime(status?.pc.checked_at)}
                </div>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleWakePc()}
            disabled={waking || loading}
            className="btn-primary mt-5 w-full py-3"
          >
            <Power className="h-4 w-4" />
            {waking ? 'Enviando paquete mágico…' : 'Wake'}
          </button>
        </section>

        {/* Homelab Device Card */}
        <section className="glass-panel flex flex-col justify-between p-6">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3.5">
                <div className="glass-inset flex h-12 w-12 items-center justify-center text-emerald-500">
                  <Server className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                    Homelab
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Servidor local Kairos
                  </p>
                </div>
              </div>

              <span className="glass-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-[var(--text-primary)]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    status?.homelab.available
                      ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)]'
                      : 'bg-slate-400'
                  }`}
                />
                {status?.homelab.available ? 'Activo' : 'Sin snapshot'}
              </span>
            </div>

            {status?.homelab.available && (cpuVal || ramVal || diskVal || tempVal || extraEntries.length > 0) ? (
              <div className="mt-5 grid grid-cols-2 gap-3">
                <div className="glass-inset p-3.5">
                  <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                    <Cpu className="h-3.5 w-3.5 text-[#007AFF]" />
                    CPU
                  </div>
                  <div className="mt-1 font-mono text-base font-semibold text-[var(--text-primary)] tabular-nums">
                    {cpuVal ?? '—'}
                  </div>
                </div>

                <div className="glass-inset p-3.5">
                  <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                    <MemoryStick className="h-3.5 w-3.5 text-violet-500" />
                    RAM
                  </div>
                  <div className="mt-1 font-mono text-base font-semibold text-[var(--text-primary)] tabular-nums">
                    {ramVal ?? '—'}
                  </div>
                </div>

                <div className="glass-inset p-3.5">
                  <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                    <HardDrive className="h-3.5 w-3.5 text-emerald-500" />
                    Disco
                  </div>
                  <div className="mt-1 font-mono text-base font-semibold text-[var(--text-primary)] tabular-nums">
                    {diskVal ?? '—'}
                  </div>
                </div>

                <div className="glass-inset p-3.5">
                  <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                    <Thermometer className="h-3.5 w-3.5 text-amber-500" />
                    Temp
                  </div>
                  <div className="mt-1 font-mono text-base font-semibold text-[var(--text-primary)] tabular-nums">
                    {tempVal ?? '—'}
                  </div>
                </div>
              </div>
            ) : (
              <div className="glass-inset mt-5 flex flex-col items-center justify-center py-8 text-center">
                <Activity className="h-5 w-5 text-[var(--text-tertiary)]" />
                <p className="mt-2 text-xs font-medium text-[var(--text-primary)]">
                  Snapshot no disponible
                </p>
                <p className="mt-0.5 font-mono text-[11px] text-[var(--text-tertiary)]">
                  {status?.homelab.snapshot_path ?? '/var/lib/homelab-estado/snapshot.json'}
                </p>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Clean Audit Log Card */}
      <section className="glass-card overflow-hidden">
        <div className="flex items-center gap-2 border-b border-[var(--divider)] px-5 py-4 text-sm font-semibold text-[var(--text-primary)]">
          <History className="h-4 w-4 text-[#007AFF]" />
          Registro de auditoría
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--divider)] text-xs text-[var(--text-secondary)]">
              <tr>
                <th className="px-5 py-3 font-medium">Fecha</th>
                <th className="px-4 py-3 font-medium">Acción</th>
                <th className="px-4 py-3 font-medium">Objetivo</th>
                <th className="px-5 py-3 font-medium">Resultado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--divider)]">
              {audit.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-8 text-center text-sm text-[var(--text-secondary)]">
                    Sin eventos registrados todavía.
                  </td>
                </tr>
              ) : (
                audit.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-5 py-3 font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                      {formatDateTime(entry.created_at)}
                    </td>
                    <td className="px-4 py-3 font-medium text-[var(--text-primary)]">{entry.action}</td>
                    <td className="px-4 py-3 font-mono text-xs text-[var(--text-secondary)]">{entry.target}</td>
                    <td className="px-5 py-3 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                      {entry.result}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
