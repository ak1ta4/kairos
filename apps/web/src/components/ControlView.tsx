import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  Box,
  Check,
  Cpu,
  ExternalLink,
  HardDrive,
  History,
  MemoryStick,
  Monitor,
  Play,
  Power,
  RotateCw,
  Search,
  Server,
  Shield,
  Sparkles,
  Square,
  Star,
  Terminal,
} from 'lucide-react';
import type { ControlAuditEntry, UserPreferences } from '@kairos/shared';
import { api, ApiError, type ControlStatusExtended } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { ServiceIcon } from './ServiceIcon';

interface ControlViewProps {
  refreshTick?: number;
}

interface HomelabServiceItem {
  nombre: string;
  url: string;
  puerto?: number;
  ruta?: string;
  que?: string;
}

interface HomelabServiceGroup {
  grupo: string;
  servicios: HomelabServiceItem[];
}

interface FlatService extends HomelabServiceItem {
  grupo: string;
}

interface SnapshotDisk {
  punto: string;
  total_gb: number;
  usado_gb: number;
  libre_gb: number;
  pct: number;
}

interface SnapshotContainer {
  nombre: string;
  estado: string;
  detalle?: string;
  cpu?: string;
  mem?: string;
}

interface SnapshotSystemdService {
  estado?: string;
  resultado?: string;
  ultima_salida?: string;
}

interface HomelabSnapshot {
  generado_utc?: string;
  host?: {
    uptime_segundos?: number;
    load_avg?: number[];
  };
  memoria?: {
    ram_total_mib?: number;
    ram_usada_mib?: number;
    ram_disponible_mib?: number;
    swap_total_mib?: number;
    swap_usada_mib?: number;
  };
  discos?: SnapshotDisk[];
  temperaturas?: Array<{ sensor?: string; celsius?: number }>;
  gpu?: {
    modelo?: string;
    temp_c?: number;
    uso_pct?: number;
    vram_usada_mib?: number;
    vram_total_mib?: number;
  };
  docker?: {
    disponible?: boolean;
    total?: number;
    running?: number;
    unhealthy?: number;
    stopped?: number;
    contenedores?: SnapshotContainer[];
  };
  seguridad_y_tareas?: {
    fail2ban_sshd?: {
      activos?: number;
      totales?: number;
    };
    servicios_systemd?: Record<string, SnapshotSystemdService>;
    wazuh?: {
      ok?: boolean;
      version?: string;
      cis?: number;
      total_24h?: number;
      por_nivel?: { leves?: number; medias?: number; graves?: number };
      n_graves_nuevas?: number;
    };
    suricata?: {
      contenedor?: string;
      reglas?: number;
      total_24h?: number;
      por_gravedad?: Record<string, number>;
      n_graves_nuevas?: number;
    };
    antivirus?: {
      ok?: boolean;
      modo?: string;
      archivos?: number;
      n_infectados?: number;
      errores?: number;
      duracion?: number;
    };
  };
}

const SYSTEMD_LABELS: Record<string, string> = {
  'homelab-antivirus.service': 'Antivirus nocturno',
  'homelab-aide.service': 'Integridad AIDE',
  'homelab-actualizador.service': 'Actualizador',
  'homelab-panel.service': 'Panel Homelab',
};

function isSafeHttpUrl(url: string | undefined | null): boolean {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

function clampPct(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(100, val));
}

function formatUptimeShort(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  if (days > 0) return `${days}d`;
  if (hours > 0) return `${hours}h`;
  return `${Math.max(1, Math.floor(seconds / 60))}m`;
}

function formatGiB(mib?: number): string {
  if (mib === undefined || !Number.isFinite(mib)) return '—';
  return `${(mib / 1024).toFixed(1)} GiB`;
}

function SectionHeading({
  index,
  title,
  meta,
  right,
}: {
  index: string;
  title: string;
  meta?: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-baseline gap-2.5">
        <span className="font-mono text-xs font-medium tracking-wider text-[var(--accent)]">
          {index}
        </span>
        <span className="text-xs text-[var(--text-tertiary)]">—</span>
        <h2 className="text-sm font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
          {title}
        </h2>
        {meta && (
          <span className="font-mono text-[11px] text-[var(--text-tertiary)] tabular-nums">
            · {meta}
          </span>
        )}
      </div>
      {right}
    </div>
  );
}

function ProgressBar({
  pct,
  warnAt = 75,
  dangerAt = 90,
}: {
  pct: number;
  warnAt?: number;
  dangerAt?: number;
}) {
  const safe = clampPct(pct);
  const color =
    safe >= dangerAt
      ? 'var(--gruv-red)'
      : safe >= warnAt
        ? 'var(--gruv-yellow)'
        : 'var(--accent)';
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
      <div
        className="h-full rounded-full transition-all duration-300"
        style={{ width: `${safe}%`, backgroundColor: color }}
      />
    </div>
  );
}

function ApertureRings({
  loadPct,
  ramPct,
  tempPct,
  uptimeLabel,
  online,
}: {
  loadPct: number;
  ramPct: number;
  tempPct: number;
  uptimeLabel: string;
  online: boolean;
}) {
  const rings = [
    {
      r: 88,
      pct: clampPct(loadPct),
      stroke: loadPct >= 90 ? 'var(--gruv-red)' : 'var(--accent)',
      width: 6,
    },
    {
      r: 74,
      pct: clampPct(ramPct),
      stroke: ramPct >= 92 ? 'var(--gruv-red)' : 'var(--gruv-yellow)',
      width: 6,
    },
    {
      r: 60,
      pct: clampPct(tempPct),
      stroke: tempPct >= 82 ? 'var(--gruv-red)' : 'var(--gruv-aqua)',
      width: 6,
    },
  ];

  return (
    <div className="relative flex h-48 w-48 shrink-0 items-center justify-center text-[var(--text-primary)]">
      <svg viewBox="0 0 200 200" className="h-full w-full -rotate-90">
        {rings.map((ring, idx) => {
          const c = 2 * Math.PI * ring.r;
          const dashOffset = c - (ring.pct / 100) * c;
          return (
            <g key={idx}>
              <circle
                cx="100"
                cy="100"
                r={ring.r}
                fill="none"
                stroke="currentColor"
                strokeOpacity={0.09}
                strokeWidth={ring.width}
              />
              <circle
                cx="100"
                cy="100"
                r={ring.r}
                fill="none"
                stroke={ring.stroke}
                strokeWidth={ring.width}
                strokeLinecap="round"
                strokeDasharray={c}
                strokeDashoffset={dashOffset}
                className="transition-all duration-500"
              />
            </g>
          );
        })}
      </svg>

      {/* Dark sphere center */}
      <div className="absolute flex h-[92px] w-[92px] flex-col items-center justify-center rounded-full border border-[var(--glass-border)] bg-[var(--glass-bg-subtle)] text-center shadow-inner">
        <span className="font-mono text-xl font-semibold tracking-tight text-[var(--text-primary)] tabular-nums">
          {uptimeLabel}
        </span>
        <span className="mt-0.5 flex items-center gap-1 font-mono text-[9px] font-semibold tracking-[0.12em] text-[var(--text-secondary)]">
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: online ? 'var(--gruv-green)' : '#787880' }}
          />
          {online ? 'ENCENDIDO' : 'SIN DATOS'}
        </span>
      </div>
    </div>
  );
}

export function ControlView({ refreshTick = 0 }: ControlViewProps) {
  const [status, setStatus] = useState<ControlStatusExtended | null>(null);
  const [audit, setAudit] = useState<ControlAuditEntry[]>([]);
  const [prefs, setPrefs] = useState<UserPreferences | null>(null);
  const [shortcutOrder, setShortcutOrder] = useState<string[]>([]);
  const [pinnedShortcuts, setPinnedShortcuts] = useState<string[]>([]);
  const [reordering, setReordering] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [showAllShortcuts, setShowAllShortcuts] = useState(false);

  const [loading, setLoading] = useState(true);
  const [waking, setWaking] = useState(false);
  const [booting, setBooting] = useState(false);
  const [tinteroBusy, setTinteroBusy] = useState(false);
  const [containerBusy, setContainerBusy] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<{
    name: string;
    action: 'restart' | 'stop' | 'start';
  } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [containerQuery, setContainerQuery] = useState('');
  const [containerFilter, setContainerFilter] = useState<'all' | 'running' | 'issues'>('all');

  const pollRef = useRef<number | null>(null);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const [st, aud, prefRes] = await Promise.all([
        api.getControlStatus(),
        api.getControlAudit(),
        api.getPreferences().catch(() => null),
      ]);
      setStatus(st);
      setAudit(aud);
      if (prefRes) {
        setPrefs(prefRes);
        setShortcutOrder(prefRes.shortcut_order);
        setPinnedShortcuts(prefRes.pinned_shortcuts);
      }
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

  const serviceGroups = useMemo(() => {
    if (!Array.isArray(status?.services)) return [];
    return status.services as HomelabServiceGroup[];
  }, [status?.services]);

  const allServices = useMemo<FlatService[]>(() => {
    const flat: FlatService[] = [];
    for (const group of serviceGroups) {
      for (const svc of group.servicios) {
        flat.push({ ...svc, grupo: group.grupo });
      }
    }
    return flat;
  }, [serviceGroups]);

  const orderedServices = useMemo<FlatService[]>(() => {
    if (allServices.length === 0) return [];
    const byName = new Map(allServices.map((s) => [s.nombre, s]));
    const result: FlatService[] = [];
    const seen = new Set<string>();

    const effectiveOrder =
      shortcutOrder.length > 0 ? shortcutOrder : (prefs?.shortcut_order ?? []);

    for (const name of effectiveOrder) {
      const item = byName.get(name);
      if (item && !seen.has(name)) {
        result.push(item);
        seen.add(name);
      }
    }
    for (const item of allServices) {
      if (!seen.has(item.nombre)) {
        result.push(item);
        seen.add(item.nombre);
      }
    }
    return result;
  }, [allServices, prefs?.shortcut_order, shortcutOrder]);

  function moveShortcut(name: string, direction: -1 | 1) {
    const currentNames = orderedServices.map((s) => s.nombre);
    const idx = currentNames.indexOf(name);
    if (idx < 0) return;
    const nextIdx = idx + direction;
    if (nextIdx < 0 || nextIdx >= currentNames.length) return;
    const next = [...currentNames];
    const [moved] = next.splice(idx, 1);
    next.splice(nextIdx, 0, moved);
    setShortcutOrder(next);
  }

  function pinShortcutToTop(name: string) {
    const currentNames = orderedServices.map((s) => s.nombre);
    const idx = currentNames.indexOf(name);
    if (idx < 0) return;
    const next = [name, ...currentNames.filter((n) => n !== name)];
    setShortcutOrder(next);
    setPinnedShortcuts((prev) =>
      prev.includes(name) ? prev : [name, ...prev].slice(0, 8)
    );
  }

  async function toggleReorderMode() {
    if (!reordering) {
      setShowAllShortcuts(true);
      setReordering(true);
      return;
    }
    setSavingOrder(true);
    setError(null);
    try {
      const orderToSave = orderedServices.map((s) => s.nombre);
      const saved = await api.savePreferences({
        shortcut_order: orderToSave,
        pinned_shortcuts: pinnedShortcuts,
      });
      setPrefs(saved);
      setShortcutOrder(saved.shortcut_order);
      setPinnedShortcuts(saved.pinned_shortcuts);
      setMessage('Orden de accesos guardado y sincronizado con iPhone.');
      setReordering(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar el orden de accesos.');
    } finally {
      setSavingOrder(false);
    }
  }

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

  async function handleTintero(action: 'start' | 'stop') {
    setTinteroBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api.controlTintero(action);
      setMessage(
        res.message ??
          (action === 'start'
            ? 'Motor Tintero (:8085) iniciado correctamente.'
            : 'Motor Tintero (:8085) detenido correctamente.')
      );
      await loadData(true);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : `No se pudo ${action === 'start' ? 'encender' : 'parar'} Motor Tintero.`
      );
    } finally {
      setTinteroBusy(false);
    }
  }

  async function executeContainerAction(name: string, action: 'restart' | 'stop' | 'start') {
    setPendingAction(null);
    setContainerBusy(name);
    setError(null);
    setMessage(null);
    try {
      const res = await api.controlContainer(name, action);
      const label =
        action === 'restart' ? 'reiniciado' : action === 'stop' ? 'detenido' : 'arrancado';
      setMessage(res.message ?? `Contenedor ${name} ${label} correctamente.`);
      await loadData(true);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : `No se pudo ejecutar ${action} en ${name}.`
      );
    } finally {
      setContainerBusy(null);
    }
  }

  const tinteroOnline = Boolean(
    status?.tintero?.running ?? status?.tintero?.online ?? status?.tintero?.active
  );
  const tinteroModel =
    status?.tintero?.models?.[0] ??
    status?.tintero?.model ??
    status?.tintero?.active_model ??
    null;

  const pcState = booting
    ? 'arrancando'
    : status?.pc.online
      ? 'online'
      : status?.pc.state === 'unknown'
        ? 'unknown'
        : 'offline';

  const snap = (status?.homelab.available ? status.homelab.snapshot : null) as HomelabSnapshot | null;

  const load1 = snap?.host?.load_avg?.[0] ?? 0;
  const loadPct = clampPct((load1 / 8) * 100);
  const ramTotal = snap?.memoria?.ram_total_mib ?? 0;
  const ramUsed = snap?.memoria?.ram_usada_mib ?? 0;
  const ramPct = ramTotal > 0 ? clampPct((ramUsed / ramTotal) * 100) : 0;
  const swapTotal = snap?.memoria?.swap_total_mib ?? 0;
  const swapUsed = snap?.memoria?.swap_usada_mib ?? 0;
  const swapPct = swapTotal > 0 ? clampPct((swapUsed / swapTotal) * 100) : 0;
  const cpuTemp = snap?.temperaturas?.[0]?.celsius ?? 0;
  const tempPct = clampPct(cpuTemp);
  const uptimeLabel = formatUptimeShort(snap?.host?.uptime_segundos);

  const containers = snap?.docker?.contenedores ?? [];
  const filteredContainers = useMemo(() => {
    const q = containerQuery.trim().toLowerCase();
    return containers.filter((c) => {
      const isRunning = c.estado === 'running' && !(c.detalle ?? '').toLowerCase().includes('unhealthy');
      if (containerFilter === 'running' && !isRunning) return false;
      if (containerFilter === 'issues' && isRunning) return false;
      if (q && !c.nombre.toLowerCase().includes(q) && !(c.detalle ?? '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [containers, containerFilter, containerQuery]);

  const systemdEntries = useMemo(() => {
    const map = snap?.seguridad_y_tareas?.servicios_systemd;
    if (!map) return [];
    return Object.entries(map);
  }, [snap?.seguridad_y_tareas?.servicios_systemd]);

  const gpu = snap?.gpu;
  const gpuVramPct =
    gpu && gpu.vram_total_mib && gpu.vram_total_mib > 0
      ? clampPct(((gpu.vram_usada_mib ?? 0) / gpu.vram_total_mib) * 100)
      : 0;

  const wazuh = snap?.seguridad_y_tareas?.wazuh;
  const suricata = snap?.seguridad_y_tareas?.suricata;
  const antivirus = snap?.seguridad_y_tareas?.antivirus;
  const fail2ban = snap?.seguridad_y_tareas?.fail2ban_sshd;

  const visibleShortcuts =
    showAllShortcuts || reordering ? orderedServices : orderedServices.slice(0, 8);

  return (
    <div className="space-y-8">
      {error && (
        <div className="rounded-xl border border-[#FB4934]/40 bg-[#FB4934]/12 px-4 py-3 text-sm text-[var(--gruv-red)]">
          {error}
        </div>
      )}

      {message && (
        <div className="rounded-xl border border-[#B8BB26]/40 bg-[#B8BB26]/12 px-4 py-3 text-sm text-[var(--gruv-green)]">
          {message}
        </div>
      )}

      {/* 00 — ESTADO */}
      <section>
        <SectionHeading
          index="00"
          title="Estado"
          meta={snap?.generado_utc ? `Snapshot ${formatDateTime(snap.generado_utc)}` : undefined}
        />

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Aperture Rings Hero */}
          <div className="glass-panel flex flex-col items-center justify-between gap-6 p-6 sm:flex-row lg:col-span-7">
            <ApertureRings
              loadPct={loadPct}
              ramPct={ramPct}
              tempPct={tempPct}
              uptimeLabel={uptimeLabel}
              online={Boolean(snap)}
            />

            <div className="w-full flex-1 space-y-3">
              <div className="flex items-center justify-between border-b border-[var(--divider)] pb-2.5">
                <div className="flex items-center gap-2">
                  <Server className="h-4 w-4 text-[var(--accent)]" />
                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                    homelab.akit4.com
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[var(--text-secondary)]">
                  <span className="h-2 w-2 rounded-full bg-[var(--gruv-green)]" />
                  {snap?.docker ? `${snap.docker.running ?? 0}/${snap.docker.total ?? 0} ctr` : '—'}
                </span>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-[var(--text-secondary)]">
                    <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                    Carga CPU (1m / 5m / 15m)
                  </span>
                  <span className="font-mono font-medium text-[var(--text-primary)] tabular-nums">
                    {snap?.host?.load_avg
                      ? snap.host.load_avg.map((v) => v.toFixed(2)).join(' · ')
                      : '—'}
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-[var(--text-secondary)]">
                    <span className="h-2 w-2 rounded-full bg-[var(--gruv-yellow)]" />
                    Memoria RAM
                  </span>
                  <span className="font-mono font-medium text-[var(--text-primary)] tabular-nums">
                    {ramTotal > 0 ? `${ramPct.toFixed(0)}% · ${formatGiB(ramUsed)}` : '—'}
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-[var(--text-secondary)]">
                    <span className="h-2 w-2 rounded-full bg-[var(--gruv-aqua)]" />
                    Temperatura CPU
                  </span>
                  <span className="font-mono font-medium text-[var(--text-primary)] tabular-nums">
                    {cpuTemp > 0 ? `${cpuTemp.toFixed(0)}°C` : '—'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* PC Principal (Arch) WoL + Motor Tintero (:8085) */}
          <div className="flex flex-col gap-4 lg:col-span-5">
            {/* PC Principal (Arch) WoL Card */}
            <div className="glass-panel flex flex-col justify-between p-5">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="glass-inset flex h-10 w-10 items-center justify-center text-[var(--accent)]">
                      <Monitor className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                        PC Principal (Arch)
                      </h3>
                      <p className="font-mono text-xs text-[var(--text-tertiary)]">
                        {status?.pc.host || 'pc-principal'}
                      </p>
                    </div>
                  </div>

                  <span className="glass-pill inline-flex items-center gap-1.5 px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--text-primary)]">
                    <span
                      className={`h-2 w-2 rounded-full ${pcState === 'arrancando' ? 'animate-pulse' : ''}`}
                      style={{
                        backgroundColor:
                          pcState === 'online'
                            ? 'var(--gruv-green)'
                            : pcState === 'arrancando'
                              ? 'var(--gruv-yellow)'
                              : '#787880',
                      }}
                    />
                    {pcState === 'online'
                      ? 'ONLINE'
                      : pcState === 'arrancando'
                        ? 'ARRANCANDO'
                        : 'OFFLINE'}
                  </span>
                </div>

                <div className="glass-inset mt-4 grid grid-cols-2 gap-3 p-3 text-xs">
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">
                      MAC WoL
                    </div>
                    <div className="mt-0.5 font-medium text-[var(--text-primary)]">
                      {status?.pc.mac_configured ? 'Configurada' : 'No configurada'}
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">
                      Comprobado
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-[var(--text-primary)] tabular-nums">
                      {formatDateTime(status?.pc.checked_at)}
                    </div>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleWakePc()}
                disabled={waking || loading}
                className="btn-primary mt-4 w-full py-2.5"
              >
                <Power className="h-4 w-4" />
                {waking ? 'Enviando paquete mágico…' : 'Encender PC (WoL)'}
              </button>
            </div>

            {/* Motor Tintero (:8085) Card */}
            <div className="glass-panel flex flex-col justify-between p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="glass-inset flex h-10 w-10 items-center justify-center text-[var(--accent)]">
                    <Sparkles className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                      Motor Tintero (:8085)
                    </h3>
                    <p className="truncate font-mono text-xs text-[var(--text-tertiary)]">
                      {tinteroModel ? tinteroModel : 'LLM local homelab'}
                    </p>
                  </div>
                </div>

                <span className="glass-pill inline-flex items-center gap-1.5 px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--text-primary)]">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: tinteroOnline ? 'var(--gruv-green)' : '#787880' }}
                  />
                  {tinteroOnline ? 'ACTIVO' : 'APAGADO'}
                </span>
              </div>

              <button
                type="button"
                onClick={() => void handleTintero(tinteroOnline ? 'stop' : 'start')}
                disabled={tinteroBusy || loading}
                className={`pressable mt-4 inline-flex w-full items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold transition-colors disabled:opacity-50 ${
                  tinteroOnline
                    ? 'btn-danger'
                    : 'btn-primary'
                }`}
              >
                {tinteroOnline ? <Square className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                {tinteroBusy
                  ? tinteroOnline
                    ? 'Deteniendo Tintero…'
                    : 'Iniciando Tintero…'
                  : tinteroOnline
                    ? 'Parar Tintero'
                    : 'Encender Tintero'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 01 — ACCESOS RÁPIDOS (REORDERABLE + REAL PNG ICONS) */}
      {orderedServices.length > 0 && (
        <section>
          <SectionHeading
            index="01"
            title="Accesos rápidos"
            meta={`${orderedServices.length} servicios`}
            right={
              <div className="flex items-center gap-2">
                {!reordering && orderedServices.length > 8 && (
                  <button
                    type="button"
                    onClick={() => setShowAllShortcuts((v) => !v)}
                    className="btn-secondary px-3 py-1.5 text-xs"
                  >
                    {showAllShortcuts ? 'Ver menos' : `Ver todos (${orderedServices.length})`}
                  </button>
                )}
                <button
                  type="button"
                  disabled={savingOrder}
                  onClick={() => void toggleReorderMode()}
                  className={`pressable inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    reordering
                      ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                      : 'border border-[var(--glass-border)] bg-[var(--glass-bg-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-border)]'
                  }`}
                >
                  {reordering ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      {savingOrder ? 'Guardando…' : 'Listo'}
                    </>
                  ) : (
                    <>
                      <ArrowDownUp className="h-3.5 w-3.5 text-[var(--accent)]" />
                      Reordenar
                    </>
                  )}
                </button>
              </div>
            }
          />

          {reordering && (
            <div className="mb-3 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-2 text-xs text-[var(--text-primary)]">
              Usa <span className="font-semibold text-[var(--accent)]">← / →</span> para cambiar el orden o{' '}
              <span className="font-semibold text-[var(--accent)]">★</span> para fijar arriba. Los 8 primeros
              aparecen en la vista principal y en tu iPhone.
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {visibleShortcuts.map((svc, idx) => {
              const safeUrl = isSafeHttpUrl(svc.url);
              const isPinned = pinnedShortcuts.includes(svc.nombre);
              const isFirst = idx === 0;
              const isLast = idx === orderedServices.length - 1;

              if (reordering) {
                return (
                  <div
                    key={svc.nombre}
                    className="glass-card flex flex-col justify-between gap-3 border-[var(--accent-border)] bg-[var(--accent-soft)] p-3.5"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[var(--glass-border)] bg-[var(--glass-bg-strong)]">
                        <ServiceIcon name={svc.nombre} size={28} />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                          {svc.nombre}
                        </div>
                        <div className="truncate font-mono text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">
                          #{idx + 1} · {svc.grupo}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 border-t border-[var(--divider)] pt-2.5">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isFirst}
                          onClick={() => moveShortcut(svc.nombre, -1)}
                          className="pressable inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--glass-border)] bg-[var(--glass-bg-strong)] text-[var(--text-primary)] disabled:opacity-35"
                          title="Mover a la izquierda"
                          aria-label={`Mover ${svc.nombre} antes`}
                        >
                          <ArrowLeft className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isLast}
                          onClick={() => moveShortcut(svc.nombre, 1)}
                          className="pressable inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--glass-border)] bg-[var(--glass-bg-strong)] text-[var(--text-primary)] disabled:opacity-35"
                          title="Mover a la derecha"
                          aria-label={`Mover ${svc.nombre} después`}
                        >
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => pinShortcutToTop(svc.nombre)}
                        className={`pressable inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition-colors ${
                          isFirst
                            ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                            : 'border border-[var(--accent-border)] bg-[var(--glass-bg-strong)] text-[var(--accent)]'
                        }`}
                        title="Fijar al principio"
                      >
                        <Star className="h-3 w-3" />
                        Top
                      </button>
                    </div>
                  </div>
                );
              }

              const tileInner = (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--glass-border)] bg-[var(--glass-bg-subtle)] shadow-sm">
                      <ServiceIcon name={svc.nombre} size={30} />
                    </div>
                    <div className="flex items-center gap-1">
                      {isPinned && (
                        <Star className="h-3 w-3 fill-[var(--accent)] text-[var(--accent)]" />
                      )}
                      {safeUrl && (
                        <ExternalLink className="h-3.5 w-3.5 text-[var(--text-tertiary)] transition-colors group-hover:text-[var(--accent)]" />
                      )}
                    </div>
                  </div>
                  <div className="mt-3 min-w-0">
                    <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                      {svc.nombre}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-[var(--text-tertiary)]">
                      {svc.que || svc.grupo}
                    </div>
                  </div>
                </>
              );

              if (!safeUrl) {
                return (
                  <div
                    key={svc.nombre}
                    className="glass-card flex flex-col justify-between p-4 opacity-80"
                    title={svc.ruta || svc.url}
                  >
                    {tileInner}
                  </div>
                );
              }

              return (
                <a
                  key={svc.nombre}
                  href={svc.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="glass-card pressable group flex flex-col justify-between p-4 transition-colors hover:border-[var(--accent-border)]"
                >
                  {tileInner}
                </a>
              );
            })}
          </div>
        </section>
      )}

      {/* 02 — RENDIMIENTO & GPU */}
      <section>
        <SectionHeading index="02" title="Rendimiento & GPU" />

        {snap ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {/* Memoria RAM & Swap */}
            <div className="glass-card space-y-4 p-5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                <MemoryStick className="h-3.5 w-3.5 text-[var(--accent)]" />
                Memoria
              </div>

              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between text-xs">
                  <span className="text-[var(--text-secondary)]">RAM</span>
                  <span className="font-mono text-[var(--text-primary)] tabular-nums">
                    {formatGiB(ramUsed)} / {formatGiB(ramTotal)} ({ramPct.toFixed(0)}%)
                  </span>
                </div>
                <ProgressBar pct={ramPct} warnAt={80} dangerAt={92} />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between text-xs">
                  <span className="text-[var(--text-secondary)]">Swap</span>
                  <span className="font-mono text-[var(--text-primary)] tabular-nums">
                    {formatGiB(swapUsed)} / {formatGiB(swapTotal)} ({swapPct.toFixed(0)}%)
                  </span>
                </div>
                <ProgressBar pct={swapPct} warnAt={75} dangerAt={90} />
              </div>
            </div>

            {/* Discos */}
            <div className="glass-card space-y-4 p-5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                <HardDrive className="h-3.5 w-3.5 text-[var(--accent)]" />
                Discos
              </div>

              {(snap.discos ?? []).length === 0 ? (
                <p className="text-xs text-[var(--text-tertiary)]">Sin datos de discos.</p>
              ) : (
                <div className="space-y-3.5">
                  {(snap.discos ?? []).map((disk) => (
                    <div key={disk.punto} className="space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="font-mono font-medium text-[var(--text-primary)]">
                          {disk.punto}
                        </span>
                        <span className="font-mono text-[var(--text-secondary)] tabular-nums">
                          {disk.usado_gb.toFixed(1)} / {disk.total_gb.toFixed(0)} GB ({disk.pct.toFixed(1)}%)
                        </span>
                      </div>
                      <ProgressBar pct={disk.pct} warnAt={80} dangerAt={92} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* GPU */}
            <div className="glass-card space-y-4 p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  <Cpu className="h-3.5 w-3.5 text-[var(--accent)]" />
                  GPU
                </div>
                {gpu && (
                  <span className="font-mono text-xs text-[var(--text-primary)] tabular-nums">
                    {gpu.temp_c ?? 0}°C · {gpu.uso_pct ?? 0}%
                  </span>
                )}
              </div>

              {gpu ? (
                <div className="space-y-3">
                  <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                    {gpu.modelo ?? 'NVIDIA GPU'}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-baseline justify-between text-xs">
                      <span className="text-[var(--text-secondary)]">VRAM</span>
                      <span className="font-mono text-[var(--text-primary)] tabular-nums">
                        {gpu.vram_usada_mib ?? 0} / {gpu.vram_total_mib ?? 0} MiB
                      </span>
                    </div>
                    <ProgressBar pct={gpuVramPct} warnAt={80} dangerAt={92} />
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[var(--text-tertiary)]">Sin telemetría GPU.</p>
              )}
            </div>
          </div>
        ) : (
          <div className="glass-card flex flex-col items-center justify-center py-10 text-center">
            <Activity className="h-5 w-5 text-[var(--text-tertiary)]" />
            <p className="mt-2 text-xs font-medium text-[var(--text-primary)]">
              Snapshot del homelab no disponible
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-[var(--text-tertiary)]">
              {status?.homelab.snapshot_path ?? '/var/lib/homelab-estado/snapshot.json'}
            </p>
          </div>
        )}
      </section>

      {/* 03 — SEGURIDAD */}
      {snap?.seguridad_y_tareas && (
        <section>
          <SectionHeading index="03" title="Seguridad" />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {/* Wazuh */}
            <div className="glass-card p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  <Shield className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Wazuh
                </div>
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: wazuh?.ok ? 'var(--gruv-green)' : 'var(--gruv-red)' }}
                />
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="glass-inset py-2">
                  <div className="font-mono text-[10px] text-[var(--text-tertiary)]">CIS</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                    {wazuh?.cis ?? '—'}%
                  </div>
                </div>
                <div className="glass-inset py-2">
                  <div className="font-mono text-[10px] text-[var(--text-tertiary)]">24h</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                    {wazuh?.total_24h ?? 0}
                  </div>
                </div>
                <div className="glass-inset py-2">
                  <div className="font-mono text-[10px] text-[var(--text-tertiary)]">Graves</div>
                  <div
                    className="mt-0.5 font-mono text-sm font-semibold tabular-nums"
                    style={{
                      color: (wazuh?.por_nivel?.graves ?? 0) > 0 ? 'var(--gruv-red)' : 'var(--gruv-green)',
                    }}
                  >
                    {wazuh?.por_nivel?.graves ?? 0}
                  </div>
                </div>
              </div>
            </div>

            {/* Suricata */}
            <div className="glass-card p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  <Shield className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Suricata
                </div>
                <span
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: suricata?.contenedor === 'running' ? 'var(--gruv-green)' : 'var(--gruv-red)',
                  }}
                />
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="glass-inset py-2">
                  <div className="font-mono text-[10px] text-[var(--text-tertiary)]">Reglas</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                    {suricata?.reglas ? `${Math.round(suricata.reglas / 1000)}k` : '—'}
                  </div>
                </div>
                <div className="glass-inset py-2">
                  <div className="font-mono text-[10px] text-[var(--text-tertiary)]">24h</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                    {suricata?.total_24h ?? 0}
                  </div>
                </div>
                <div className="glass-inset py-2">
                  <div className="font-mono text-[10px] text-[var(--text-tertiary)]">Graves</div>
                  <div
                    className="mt-0.5 font-mono text-sm font-semibold tabular-nums"
                    style={{
                      color: (suricata?.n_graves_nuevas ?? 0) > 0 ? 'var(--gruv-red)' : 'var(--gruv-green)',
                    }}
                  >
                    {suricata?.n_graves_nuevas ?? 0}
                  </div>
                </div>
              </div>
            </div>

            {/* ClamAV */}
            <div className="glass-card p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  <Shield className="h-3.5 w-3.5 text-[var(--accent)]" />
                  ClamAV
                </div>
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: antivirus?.ok ? 'var(--gruv-green)' : 'var(--gruv-yellow)' }}
                />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-center">
                <div className="glass-inset py-2">
                  <div className="font-mono text-[10px] text-[var(--text-tertiary)]">Archivos</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                    {antivirus?.archivos ?? 0}
                  </div>
                </div>
                <div className="glass-inset py-2">
                  <div className="font-mono text-[10px] text-[var(--text-tertiary)]">Infectados</div>
                  <div
                    className="mt-0.5 font-mono text-sm font-semibold tabular-nums"
                    style={{
                      color: (antivirus?.n_infectados ?? 0) > 0 ? 'var(--gruv-red)' : 'var(--gruv-green)',
                    }}
                  >
                    {antivirus?.n_infectados ?? 0}
                  </div>
                </div>
              </div>
            </div>

            {/* Fail2ban */}
            <div className="glass-card p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  <Shield className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Fail2ban
                </div>
                <span className="h-2 w-2 rounded-full bg-[var(--gruv-green)]" />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-center">
                <div className="glass-inset py-2">
                  <div className="font-mono text-[10px] text-[var(--text-tertiary)]">Activos</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                    {fail2ban?.activos ?? 0}
                  </div>
                </div>
                <div className="glass-inset py-2">
                  <div className="font-mono text-[10px] text-[var(--text-tertiary)]">Totales</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                    {fail2ban?.totales ?? 0}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 04 — CONTENEDORES */}
      {snap?.docker && (
        <section>
          <SectionHeading
            index="04"
            title="Contenedores"
            meta={`${snap.docker.running ?? 0}/${snap.docker.total ?? 0}`}
          />

          <div className="glass-card overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-[var(--divider)] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-tertiary)]" />
                <input
                  type="text"
                  value={containerQuery}
                  onChange={(e) => setContainerQuery(e.target.value)}
                  placeholder="Buscar contenedor…"
                  className="input-field py-2 pl-9 text-sm"
                />
              </div>

              <div className="flex items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: 'Todos' },
                    { id: 'running', label: 'En marcha' },
                    { id: 'issues', label: 'Problemas' },
                  ] as const
                ).map((tab) => {
                  const active = containerFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setContainerFilter(tab.id)}
                      className={`pressable rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                          : 'border border-[var(--glass-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--divider)] font-mono text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">
                  <tr>
                    <th className="px-4 py-3.5 font-medium">Contenedor</th>
                    <th className="px-4 py-3.5 font-medium">CPU</th>
                    <th className="px-4 py-3.5 font-medium">RAM</th>
                    <th className="px-4 py-3.5 font-medium">Uptime</th>
                    <th className="px-4 py-3.5 text-right font-medium">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--divider)]">
                  {filteredContainers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-sm text-[var(--text-tertiary)]">
                        <Box className="mx-auto mb-2 h-5 w-5" />
                        No hay contenedores que coincidan con el filtro.
                      </td>
                    </tr>
                  ) : (
                    filteredContainers.map((ctr) => {
                      const unhealthy = (ctr.detalle ?? '').toLowerCase().includes('unhealthy');
                      const isRunning = ctr.estado === 'running';
                      const ok = isRunning && !unhealthy;
                      const isBusy = containerBusy === ctr.nombre;
                      return (
                        <tr key={ctr.nombre} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.03]">
                          <td className="px-4 py-3.5">
                            <div className="flex items-center gap-3">
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{ backgroundColor: ok ? 'var(--gruv-green)' : 'var(--gruv-red)' }}
                              />
                              <span className="font-mono text-[15px] font-medium text-[var(--text-primary)]">
                                {ctr.nombre}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3.5 font-mono text-[13px] text-[var(--text-secondary)] tabular-nums">
                            {ctr.cpu ?? '—'}
                          </td>
                          <td className="px-4 py-3.5 font-mono text-[13px] text-[var(--text-secondary)] tabular-nums">
                            {ctr.mem ? ctr.mem.split('/')[0].trim() : '—'}
                          </td>
                          <td className="px-4 py-3.5 font-mono text-[13px] text-[var(--text-tertiary)]">
                            {ctr.detalle ?? ctr.estado}
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="flex items-center justify-end gap-1.5">
                              {isRunning ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      setPendingAction({ name: ctr.nombre, action: 'restart' })
                                    }
                                    className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--glass-border)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
                                  >
                                    <RotateCw className={`h-3.5 w-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                                    Reiniciar
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      setPendingAction({ name: ctr.nombre, action: 'stop' })
                                    }
                                    className="pressable inline-flex items-center gap-1 rounded-full border border-[#FB4934]/35 bg-[#FB4934]/12 px-3 py-1.5 text-xs font-medium text-[var(--gruv-red)] transition-colors hover:bg-[#FB4934]/22 disabled:opacity-50"
                                  >
                                    <Square className="h-3.5 w-3.5" />
                                    Parar
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    setPendingAction({ name: ctr.nombre, action: 'start' })
                                  }
                                  className="pressable inline-flex items-center gap-1 rounded-full border border-[#B8BB26]/35 bg-[#B8BB26]/12 px-3 py-1.5 text-xs font-medium text-[var(--gruv-green)] transition-colors hover:bg-[#B8BB26]/22 disabled:opacity-50"
                                >
                                  <Play className="h-3.5 w-3.5" />
                                  Arrancar
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* 05 — TAREAS & AUDITORÍA */}
      <section>
        <SectionHeading index="05" title="Tareas & Auditoría" />

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Systemd Services */}
          <div className="glass-card overflow-hidden lg:col-span-5">
            <div className="flex items-center gap-2 border-b border-[var(--divider)] px-5 py-3.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              <Terminal className="h-3.5 w-3.5 text-[var(--accent)]" />
              Tareas automáticas
            </div>
            <div className="divide-y divide-[var(--divider)]">
              {systemdEntries.length === 0 ? (
                <div className="px-5 py-6 text-center text-xs text-[var(--text-tertiary)]">
                  Sin servicios registrados.
                </div>
              ) : (
                systemdEntries.map(([name, info]) => {
                  const ok = info.resultado === 'success' || info.estado === 'active';
                  const friendlyName = SYSTEMD_LABELS[name] ?? name.replace(/\.service$/, '');
                  return (
                    <div key={name} className="flex items-center justify-between gap-3 px-5 py-3">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                          {friendlyName}
                        </div>
                        {info.ultima_salida && (
                          <div className="truncate font-mono text-[11px] text-[var(--text-tertiary)]">
                            {info.ultima_salida}
                          </div>
                        )}
                      </div>
                      <span
                        className="shrink-0 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                        style={{
                          color: ok ? 'var(--gruv-green)' : 'var(--gruv-red)',
                          backgroundColor: ok ? 'rgba(184,187,38,0.14)' : 'rgba(251,73,52,0.14)',
                        }}
                      >
                        {ok ? 'OK' : (info.estado ?? info.resultado ?? '—')}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* WoL & Control Audit Log */}
          <div className="glass-card overflow-hidden lg:col-span-7">
            <div className="flex items-center gap-2 border-b border-[var(--divider)] px-5 py-3.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              <History className="h-3.5 w-3.5 text-[var(--accent)]" />
              Auditoría de control
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--divider)] font-mono text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">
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
                      <td colSpan={4} className="px-5 py-8 text-center text-xs text-[var(--text-tertiary)]">
                        Sin eventos registrados todavía.
                      </td>
                    </tr>
                  ) : (
                    audit.map((entry) => (
                      <tr key={entry.id}>
                        <td className="px-5 py-3 font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                          {formatDateTime(entry.created_at)}
                        </td>
                        <td className="px-4 py-3 text-xs font-medium text-[var(--text-primary)]">
                          {entry.action}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-[var(--text-secondary)]">
                          {entry.target}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-[var(--gruv-green)]">
                          {entry.result}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* Container Action Confirmation Dialog */}
      {pendingAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="container-confirm-title"
          onClick={() => setPendingAction(null)}
        >
          <div
            className="glass-panel w-full max-w-sm space-y-4 p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="container-confirm-title"
              className="text-base font-semibold tracking-[-0.01em] text-[var(--text-primary)]"
            >
              Confirmar acción en contenedor
            </h3>
            <p className="text-sm text-[var(--text-secondary)]">
              ¿Seguro que quieres{' '}
              <span className="font-semibold text-[var(--text-primary)]">
                {pendingAction.action === 'restart'
                  ? 'reiniciar'
                  : pendingAction.action === 'stop'
                    ? 'parar'
                    : 'arrancar'}
              </span>{' '}
              el contenedor{' '}
              <span className="font-mono font-semibold text-[var(--accent)]">
                {pendingAction.name}
              </span>
              ?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                className="btn-secondary px-4 py-2 text-xs"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void executeContainerAction(pendingAction.name, pendingAction.action)}
                className={`pressable rounded-full px-4 py-2 text-xs font-semibold transition-colors ${
                  pendingAction.action === 'stop'
                    ? 'bg-[#FB4934] text-white hover:bg-[#FB4934]/90'
                    : 'bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]'
                }`}
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
