import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  Cpu,
  ExternalLink,
  FolderOpen,
  Lock,
  Monitor,
  Plus,
  Power,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type { UserPublic } from '@kairos/shared';
import {
  api,
  ApiError,
  type DeviceMetricRow,
  type DeviceSummary,
  type TerminalSnippet,
} from '../lib/api';
import { FilesModal } from './FilesModal';

interface DevicesViewProps {
  user: UserPublic;
  refreshTick: number;
}

interface TerminalEntry {
  id: string;
  command: string;
  stdout: string;
  stderr: string;
  exit_code: number;
  duration_ms: number;
  timestamp: string;
}

function formatCountLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function buildFallbackMetrics(device: DeviceSummary): DeviceMetricRow[] {
  if (Array.isArray(device.metrics) && device.metrics.length > 0) {
    return device.metrics;
  }
  const rows: DeviceMetricRow[] = [];
  if (device.os) {
    rows.push({ label: 'Sistema', value: device.os });
  }
  if (typeof device.cpu_pct === 'number') {
    rows.push({
      label: 'Procesador',
      value: `${Math.round(device.cpu_pct)}%`,
      detail: typeof device.temp_c === 'number' ? `${Math.round(device.temp_c)} °C` : undefined,
    });
  }
  if (typeof device.ram_pct === 'number') {
    rows.push({ label: 'Memoria', value: `${Math.round(device.ram_pct)}%` });
  }
  if (device.gpu) {
    rows.push({ label: 'Gráfica', value: device.gpu });
  }
  if (device.tintero) {
    const running = Boolean(device.tintero.running ?? device.tintero.online ?? device.tintero.active);
    const activeModel = device.tintero.models?.[0] ?? device.tintero.model ?? device.tintero.active_model;
    rows.push({
      label: 'IA / Tintero',
      value: running ? 'Activo' : 'Detenido',
      detail: activeModel ?? undefined,
    });
  }
  if (device.ip) {
    rows.push({ label: 'Red', value: device.ip });
  }
  if (device.uptime) {
    rows.push({ label: 'Uptime', value: device.uptime });
  }
  if (rows.length === 0) {
    rows.push({
      label: 'Estado',
      value: device.online ? 'En línea' : 'Dormido',
    });
  }
  return rows;
}

export function DevicesView({ user, refreshTick }: DevicesViewProps) {
  const [devices, setDevices] = useState<DeviceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Files modal state
  const [filesDevice, setFilesDevice] = useState<DeviceSummary | null>(null);

  // Terminal drawer state
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalToken, setTerminalToken] = useState<string | null>(null);
  const [totpRecommended, setTotpRecommended] = useState(false);
  const [unlockCode, setUnlockCode] = useState('');
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  const [command, setCommand] = useState('');
  const [execBusy, setExecBusy] = useState(false);
  const [entries, setEntries] = useState<TerminalEntry[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);

  // Snippets
  const [snippets, setSnippets] = useState<TerminalSnippet[]>([]);
  const [addingSnippet, setAddingSnippet] = useState(false);
  const [newSnippetName, setNewSnippetName] = useState('');
  const [newSnippetCmd, setNewSnippetCmd] = useState('');
  const [snippetBusy, setSnippetBusy] = useState(false);

  const outputEndRef = useRef<HTMLDivElement | null>(null);
  const cmdInputRef = useRef<HTMLInputElement | null>(null);

  const loadDevices = useCallback(async () => {
    setError(null);
    try {
      const list = await api.getDevices();
      setDevices(list);
      setSelectedId((prev) => {
        if (prev && list.some((d) => d.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudieron cargar los dispositivos.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSnippets = useCallback(async () => {
    try {
      const list = await api.getSnippets();
      setSnippets(list);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices, refreshTick]);

  useEffect(() => {
    if (terminalOpen) {
      void loadSnippets();
    }
  }, [terminalOpen, loadSnippets]);

  useEffect(() => {
    if (terminalOpen && terminalToken) {
      outputEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [entries, terminalOpen, terminalToken]);

  const selectedDevice = devices.find((d) => d.id === selectedId) ?? devices[0] ?? null;
  const onlineCount = devices.filter((d) => d.online).length;
  const sleepingCount = Math.max(0, devices.length - onlineCount);

  async function handlePower(device: DeviceSummary, action: 'wake' | 'tintero_start' | 'tintero_stop') {
    const key = `${device.id}:${action}`;
    setActionBusy(key);
    setActionMsg(null);
    setError(null);
    try {
      const res = await api.devicePower(device.id, action);
      setActionMsg(res.message ?? `Acción "${action}" enviada a ${device.name}.`);
      setTimeout(() => {
        void loadDevices();
      }, 1200);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo ejecutar la acción de energía.');
    } finally {
      setActionBusy(null);
    }
  }

  function handleOpenMoonlight(device: DeviceSummary) {
    const url = device.moonlight_url || 'moonlight://';
    window.open(url, '_blank', 'noopener,noreferrer');
    setActionMsg(`Abriendo Moonlight (${url})…`);
  }

  async function handleUnlockTerminal(e: FormEvent) {
    e.preventDefault();
    setUnlockError(null);
    setUnlockBusy(true);
    try {
      const payload = user.totp_enabled
        ? { totp_code: unlockCode.trim() }
        : { password: unlockPassword };
      const res = await api.unlockTerminal(payload);
      setTerminalToken(res.terminal_token);
      setTotpRecommended(Boolean(res.totp_recommended));
      setUnlockCode('');
      setUnlockPassword('');
      setTimeout(() => cmdInputRef.current?.focus(), 60);
    } catch (err) {
      setUnlockError(err instanceof ApiError ? err.message : 'No se pudo desbloquear la terminal.');
    } finally {
      setUnlockBusy(false);
    }
  }

  async function runTerminalCommand(rawCmd: string) {
    const trimmed = rawCmd.trim();
    if (!trimmed || !selectedDevice || !terminalToken) return;

    setExecBusy(true);
    setHistory((prev) => [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 50));
    setHistoryIdx(-1);
    setCommand('');

    try {
      const res = await api.execTerminal(selectedDevice.id, trimmed, terminalToken);
      setEntries((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          command: trimmed,
          stdout: res.stdout ?? '',
          stderr: res.stderr ?? '',
          exit_code: res.exit_code ?? (res.ok ? 0 : 1),
          duration_ms: res.duration_ms ?? 0,
          timestamp: new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        },
      ]);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setTerminalToken(null);
        setUnlockError('La sesión efímera de terminal caducó. Desbloquéala de nuevo.');
      } else {
        setEntries((prev) => [
          ...prev,
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            command: trimmed,
            stdout: '',
            stderr: err instanceof ApiError ? err.message : 'Error ejecutando el comando.',
            exit_code: 1,
            duration_ms: 0,
            timestamp: new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
          },
        ]);
      }
    } finally {
      setExecBusy(false);
      setTimeout(() => cmdInputRef.current?.focus(), 30);
    }
  }

  function handleCommandKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const nextIdx = Math.min(historyIdx + 1, history.length - 1);
      setHistoryIdx(nextIdx);
      setCommand(history[nextIdx] ?? '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setCommand('');
      } else {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setCommand(history[nextIdx] ?? '');
      }
    }
  }

  async function handleCreateSnippet(e: FormEvent) {
    e.preventDefault();
    if (!selectedDevice || !newSnippetName.trim() || !newSnippetCmd.trim()) return;
    setSnippetBusy(true);
    try {
      await api.createSnippet({
        device_id: selectedDevice.id,
        name: newSnippetName.trim(),
        command: newSnippetCmd.trim(),
      });
      setNewSnippetName('');
      setNewSnippetCmd('');
      setAddingSnippet(false);
      await loadSnippets();
    } catch {
      // ignore
    } finally {
      setSnippetBusy(false);
    }
  }

  async function handleDeleteSnippet(id: number) {
    try {
      await api.deleteSnippet(id);
      setSnippets((prev) => prev.filter((s) => s.id !== id));
    } catch {
      // ignore
    }
  }

  const deviceSnippets = selectedDevice
    ? snippets.filter((s) => s.device_id === selectedDevice.id || s.device_id === 'all' || s.device_id === 'homelab')
    : snippets;

  return (
    <div className="space-y-6">
      {/* Plugged In Dynamic Headline */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-medium">
            <span className="text-[var(--text-primary)]">
              {formatCountLabel(onlineCount, 'encendido', 'encendidos')}
            </span>
            <span className="mx-2 text-[var(--text-tertiary)]">·</span>
            <span className="text-[var(--text-secondary)]">
              {formatCountLabel(sleepingCount, 'dormido', 'dormidos')}
            </span>
          </p>
          <p className="mt-0.5 text-xs text-[var(--text-tertiary)]">
            Red privada Tailscale / LAN · Control directo y terminal con Step-up 2FA
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadDevices()}
          className="btn-secondary py-1.5 text-xs"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Comprobar estado
        </button>
      </div>

      {error && (
        <div className="rounded-2xl border border-[#FB4934]/35 bg-[#FB4934]/12 px-4 py-3 text-xs text-[var(--gruv-red)]">
          {error}
        </div>
      )}

      {actionMsg && (
        <div className="rounded-2xl border border-[#B8BB26]/35 bg-[#B8BB26]/12 px-4 py-3 text-xs text-[var(--gruv-green)]">
          {actionMsg}
        </div>
      )}

      {/* Device Cards Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="glass-card h-36 animate-pulse p-5" />
          <div className="glass-card h-36 animate-pulse p-5" />
        </div>
      ) : devices.length === 0 ? (
        <div className="glass-card p-8 text-center text-sm text-[var(--text-secondary)]">
          No hay dispositivos configurados todavía.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {devices.map((device) => {
            const isSelected = selectedDevice?.id === device.id;
            const isHomelab = device.id === 'homelab' || device.kind === 'homelab';
            const Icon = isHomelab ? Server : Monitor;
            const wakeBusy = actionBusy === `${device.id}:wake`;

            return (
              <div
                key={device.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedId(device.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedId(device.id);
                  }
                }}
                className={`glass-card pressable cursor-pointer p-5 transition-all ${
                  isSelected
                    ? 'ring-2 ring-[var(--accent)]/70'
                    : 'hover:border-[var(--accent)]/40'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3.5">
                    <div
                      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
                        device.online
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'bg-black/5 text-[var(--text-tertiary)] dark:bg-white/5'
                      }`}
                    >
                      <Icon className="h-6 w-6" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h2 className="truncate text-base font-semibold text-[var(--text-primary)]">
                          {device.name}
                        </h2>
                        <span
                          className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                            device.online
                              ? 'bg-[var(--gruv-green)] shadow-[0_0_8px_rgba(184,187,38,0.65)]'
                              : 'bg-[var(--text-tertiary)]/50'
                          }`}
                          title={device.online ? 'Encendido' : 'Dormido'}
                        />
                      </div>
                      <p className="truncate text-xs text-[var(--text-secondary)]">
                        {device.subtitle ?? device.os ?? (device.online ? 'En línea' : 'Dormido')}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setFilesDevice(device);
                      }}
                      className="btn-secondary shrink-0 px-3 py-1.5 text-xs"
                      title={`Abrir archivos de ${device.name}`}
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-[var(--accent)]" />
                      Archivos
                    </button>

                    {!device.online && (
                      <button
                        type="button"
                        disabled={wakeBusy}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handlePower(device, 'wake');
                        }}
                        className="btn-primary shrink-0 px-3.5 py-1.5 text-xs"
                      >
                        <Power className="h-3.5 w-3.5" />
                        {wakeBusy ? 'Despertando…' : 'Wake'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-medium ${
                      device.online
                        ? 'bg-[#B8BB26]/15 text-[var(--gruv-green)]'
                        : 'bg-black/5 text-[var(--text-tertiary)] dark:bg-white/10'
                    }`}
                  >
                    {device.online ? 'Encendido' : 'Dormido'}
                  </span>
                  {device.gpu && (
                    <span className="rounded-full bg-black/5 px-2.5 py-0.5 font-mono dark:bg-white/5">
                      {device.gpu}
                    </span>
                  )}
                  {typeof device.cpu_pct === 'number' && (
                    <span className="rounded-full bg-black/5 px-2.5 py-0.5 font-mono tabular-nums dark:bg-white/5">
                      CPU {Math.round(device.cpu_pct)}%
                    </span>
                  )}
                  {typeof device.ram_pct === 'number' && (
                    <span className="rounded-full bg-black/5 px-2.5 py-0.5 font-mono tabular-nums dark:bg-white/5">
                      RAM {Math.round(device.ram_pct)}%
                    </span>
                  )}
                  {device.summary && (
                    <span className="truncate text-[var(--text-tertiary)]">{device.summary}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Selected Device Detail Panel */}
      {selectedDevice && (
        <div className="glass-card space-y-5 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-[var(--text-primary)]">
                {selectedDevice.name}
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                {selectedDevice.subtitle ?? selectedDevice.os ?? 'Equipo gestionado'}
                {selectedDevice.ip ? ` · ${selectedDevice.ip}` : ''}
              </p>
            </div>
            <span
              className={`rounded-full px-3 py-1 font-mono text-xs font-medium ${
                selectedDevice.online
                  ? 'bg-[#B8BB26]/15 text-[var(--gruv-green)]'
                  : 'bg-black/5 text-[var(--text-secondary)] dark:bg-white/10'
              }`}
            >
              {selectedDevice.online ? 'ONLINE' : 'DORMIDO'}
            </span>
          </div>

          {/* Quick Actions (Plugged In layout) */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <button
              type="button"
              onClick={() => setFilesDevice(selectedDevice)}
              className="glass-inset pressable flex flex-col items-center justify-center gap-2 p-4 text-center transition-colors hover:border-[var(--accent)]/50 hover:bg-[var(--accent-soft)]"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)]">
                <FolderOpen className="h-5 w-5" />
              </div>
              <span className="text-xs font-semibold text-[var(--text-primary)]">Archivos</span>
            </button>

            <button
              type="button"
              onClick={() => setTerminalOpen(true)}
              className="glass-inset pressable flex flex-col items-center justify-center gap-2 p-4 text-center transition-colors hover:border-[var(--accent)]/50 hover:bg-[var(--accent-soft)]"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-black/10 text-[var(--text-primary)] dark:bg-white/10">
                <Terminal className="h-5 w-5" />
              </div>
              <span className="text-xs font-semibold text-[var(--text-primary)]">Terminal</span>
            </button>

            <button
              type="button"
              onClick={() => handleOpenMoonlight(selectedDevice)}
              className="glass-inset pressable flex flex-col items-center justify-center gap-2 p-4 text-center transition-colors hover:border-[var(--accent)]/50 hover:bg-[var(--accent-soft)]"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-black/10 text-[var(--text-primary)] dark:bg-white/10">
                <ExternalLink className="h-5 w-5" />
              </div>
              <span className="text-xs font-semibold text-[var(--text-primary)]">Pantalla / Moonlight</span>
            </button>

            <button
              type="button"
              disabled={
                actionBusy === `${selectedDevice.id}:tintero_start` ||
                actionBusy === `${selectedDevice.id}:tintero_stop`
              }
              onClick={() => {
                if (selectedDevice.id === 'homelab' || selectedDevice.kind === 'homelab') {
                  setActionMsg(
                    selectedDevice.gpu
                      ? `GPU Homelab: ${selectedDevice.gpu} (usa la terminal para nvidia-smi).`
                      : 'Abre la terminal para consultar el estado de la GPU.'
                  );
                } else {
                  const tinteroRunning = Boolean(
                    selectedDevice.tintero?.running ??
                      selectedDevice.tintero?.online ??
                      selectedDevice.tintero?.active
                  );
                  void handlePower(selectedDevice, tinteroRunning ? 'tintero_stop' : 'tintero_start');
                }
              }}
              className="glass-inset pressable flex flex-col items-center justify-center gap-2 p-4 text-center transition-colors hover:border-[var(--accent)]/50 hover:bg-[var(--accent-soft)]"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-black/10 text-[var(--text-primary)] dark:bg-white/10">
                <Cpu className="h-5 w-5" />
              </div>
              <span className="text-xs font-semibold text-[var(--text-primary)]">IA / GPU</span>
            </button>

            <button
              type="button"
              disabled={actionBusy === `${selectedDevice.id}:wake`}
              onClick={() => {
                if (selectedDevice.online) {
                  setActionMsg(`${selectedDevice.name} ya está encendido.`);
                } else {
                  void handlePower(selectedDevice, 'wake');
                }
              }}
              className="glass-inset pressable flex flex-col items-center justify-center gap-2 p-4 text-center transition-colors hover:border-[var(--accent)]/50 hover:bg-[var(--accent-soft)]"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-black/10 text-[var(--text-primary)] dark:bg-white/10">
                <Zap className="h-5 w-5" />
              </div>
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                {selectedDevice.online ? 'Energía' : 'Wake PC'}
              </span>
            </button>
          </div>

          {/* Hairline Metrics */}
          <div className="divide-y divide-[var(--divider)] border-t border-[var(--divider)]">
            {buildFallbackMetrics(selectedDevice).map((metric) => (
              <div key={metric.label} className="flex items-center justify-between gap-4 py-3 text-sm">
                <span className="text-[var(--text-secondary)]">{metric.label}</span>
                <div className="text-right">
                  <span className="font-mono text-xs font-medium text-[var(--text-primary)] tabular-nums">
                    {metric.value}
                  </span>
                  {metric.detail && (
                    <span className="ml-2 font-mono text-[11px] text-[var(--text-tertiary)]">
                      {metric.detail}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Apple Files-style File Manager Modal */}
      {filesDevice && (
        <FilesModal
          deviceId={filesDevice.id}
          deviceName={filesDevice.name}
          onClose={() => setFilesDevice(null)}
        />
      )}

      {/* Termius-Style Terminal Drawer */}
      {terminalOpen && selectedDevice && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-end bg-black/60 backdrop-blur-sm sm:items-stretch"
          role="dialog"
          aria-modal="true"
          aria-label={`Terminal ${selectedDevice.name}`}
        >
          <div className="flex h-[88dvh] w-full flex-col border-t border-[var(--divider)] bg-[#141418] text-[#EBDBB2] shadow-2xl sm:h-full sm:max-w-2xl sm:border-l sm:border-t-0">
            {/* Drawer Header */}
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <Terminal className="h-4 w-4 shrink-0 text-[#FE8019]" />
                <div className="min-w-0">
                  <div className="truncate font-mono text-sm font-semibold text-[#EBDBB2]">
                    {selectedDevice.name} · Terminal
                  </div>
                  <div className="text-[11px] text-[#A89984]">
                    {terminalToken ? 'Sesión efímera activa (15 min)' : 'Bloqueada · Step-up 2FA'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {terminalToken && (
                  <button
                    type="button"
                    onClick={() => {
                      setTerminalToken(null);
                      setUnlockError(null);
                    }}
                    className="pressable inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium text-[#EBDBB2] hover:bg-white/15"
                    title="Cerrar sesión efímera de terminal"
                  >
                    <Lock className="h-3 w-3 text-[#FE8019]" />
                    Bloquear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setTerminalOpen(false)}
                  className="pressable rounded-full p-1.5 text-[#A89984] hover:bg-white/10 hover:text-white"
                  aria-label="Cerrar terminal"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Gate vs Active Console */}
            {!terminalToken ? (
              <div className="flex flex-1 flex-col items-center justify-center p-6">
                <form
                  onSubmit={handleUnlockTerminal}
                  className="w-full max-w-sm space-y-4 rounded-2xl border border-white/10 bg-[#1D1D22] p-6"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FE8019]/15 text-[#FE8019]">
                      <ShieldCheck className="h-5 w-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-semibold text-[#EBDBB2]">Desbloquear terminal</h4>
                      <p className="text-xs text-[#A89984]">
                        {user.totp_enabled
                          ? 'Introduce tu código 2FA TOTP de 6 dígitos.'
                          : 'Introduce tu contraseña de administrador.'}
                      </p>
                    </div>
                  </div>

                  {!user.totp_enabled && (
                    <div className="flex items-start gap-2 rounded-xl border border-[#FABD2F]/30 bg-[#FABD2F]/10 p-3 text-[11px] text-[#FABD2F]">
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>Recomendado: activa 2FA TOTP en Ajustes para proteger la terminal con anti-replay.</span>
                    </div>
                  )}

                  {user.totp_enabled ? (
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      autoFocus
                      value={unlockCode}
                      onChange={(e) => setUnlockCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="000000"
                      className="w-full rounded-xl border border-white/15 bg-[#121216] px-4 py-2.5 text-center font-mono text-lg tracking-[0.3em] text-[#EBDBB2] outline-none focus:border-[#FE8019]"
                    />
                  ) : (
                    <input
                      type="password"
                      required
                      autoFocus
                      value={unlockPassword}
                      onChange={(e) => setUnlockPassword(e.target.value)}
                      placeholder="Contraseña de administrador"
                      className="w-full rounded-xl border border-white/15 bg-[#121216] px-3.5 py-2.5 text-sm text-[#EBDBB2] outline-none focus:border-[#FE8019]"
                    />
                  )}

                  {unlockError && <p className="text-xs text-[#FB4934]">{unlockError}</p>}

                  <button
                    type="submit"
                    disabled={unlockBusy}
                    className="btn-primary w-full justify-center"
                  >
                    {unlockBusy ? 'Verificando…' : 'Desbloquear 15 min'}
                  </button>
                </form>
              </div>
            ) : (
              <>
                {totpRecommended && (
                  <div className="border-b border-[#FABD2F]/20 bg-[#FABD2F]/10 px-4 py-1.5 text-[11px] text-[#FABD2F]">
                    Activa 2FA TOTP en Ajustes para mayor seguridad en sesiones de terminal.
                  </div>
                )}

                {/* Snippets Bar */}
                <div className="border-b border-white/10 bg-[#1A1A1F] px-3 py-2">
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    {deviceSnippets.map((snip) => (
                      <div
                        key={snip.id}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/5 pl-2.5 pr-1 py-1 text-[11px] text-[#EBDBB2]"
                      >
                        <button
                          type="button"
                          disabled={execBusy}
                          onClick={() => void runTerminalCommand(snip.command)}
                          className="font-medium hover:text-[#FE8019]"
                          title={snip.command}
                        >
                          {snip.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSnippet(snip.id)}
                          className="rounded-full p-0.5 text-[#A89984] hover:bg-white/10 hover:text-[#FB4934]"
                          title="Eliminar snippet"
                        >
                          <Trash2 className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => setAddingSnippet((v) => !v)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-[#FE8019]/50 px-2.5 py-1 text-[11px] font-medium text-[#FE8019] hover:bg-[#FE8019]/10"
                    >
                      <Plus className="h-3 w-3" />
                      Snippet
                    </button>
                  </div>

                  {addingSnippet && (
                    <form onSubmit={handleCreateSnippet} className="mt-2 flex flex-col gap-2 sm:flex-row">
                      <input
                        type="text"
                        required
                        value={newSnippetName}
                        onChange={(e) => setNewSnippetName(e.target.value)}
                        placeholder="Nombre (ej. Docker ps)"
                        className="rounded-lg border border-white/15 bg-[#121216] px-2.5 py-1.5 text-xs text-[#EBDBB2] outline-none focus:border-[#FE8019] sm:w-40"
                      />
                      <input
                        type="text"
                        required
                        value={newSnippetCmd}
                        onChange={(e) => setNewSnippetCmd(e.target.value)}
                        placeholder="Comando (ej. docker ps --format 'table {{.Names}}\t{{.Status}}')"
                        className="flex-1 rounded-lg border border-white/15 bg-[#121216] px-2.5 py-1.5 font-mono text-xs text-[#EBDBB2] outline-none focus:border-[#FE8019]"
                      />
                      <button
                        type="submit"
                        disabled={snippetBusy}
                        className="btn-primary px-3 py-1.5 text-xs"
                      >
                        Guardar
                      </button>
                    </form>
                  )}
                </div>

                {/* Monospace Output */}
                <div className="flex-1 space-y-3 overflow-y-auto p-4 font-mono text-xs">
                  {entries.length === 0 ? (
                    <div className="py-10 text-center text-[#A89984]">
                      Terminal lista en <span className="text-[#FE8019]">{selectedDevice.name}</span>.
                      Pulsa un snippet o escribe un comando abajo (usa ↑ / ↓ para el historial).
                    </div>
                  ) : (
                    entries.map((entry) => (
                      <div key={entry.id} className="space-y-1.5 rounded-xl border border-white/10 bg-[#1B1B20] p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="break-all font-semibold text-[#FE8019]">
                            $ {entry.command}
                          </div>
                          <div className="flex items-center gap-2 text-[10px]">
                            <span
                              className={`rounded px-1.5 py-0.5 font-semibold ${
                                entry.exit_code === 0
                                  ? 'bg-[#B8BB26]/20 text-[#B8BB26]'
                                  : 'bg-[#FB4934]/20 text-[#FB4934]'
                              }`}
                            >
                              exit {entry.exit_code}
                            </span>
                            <span className="text-[#A89984] tabular-nums">{entry.duration_ms} ms</span>
                            <span className="text-[#A89984] tabular-nums">{entry.timestamp}</span>
                          </div>
                        </div>
                        {entry.stdout && (
                          <pre className="overflow-x-auto whitespace-pre-wrap break-words text-[#EBDBB2]">
                            {entry.stdout}
                          </pre>
                        )}
                        {entry.stderr && (
                          <pre className="overflow-x-auto whitespace-pre-wrap break-words text-[#FB4934]">
                            {entry.stderr}
                          </pre>
                        )}
                      </div>
                    ))
                  )}
                  <div ref={outputEndRef} />
                </div>

                {/* Command Input Bar */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runTerminalCommand(command);
                  }}
                  className="flex items-center gap-2 border-t border-white/10 bg-[#1A1A1F] p-3"
                >
                  <span className="font-mono text-sm font-bold text-[#FE8019]">$</span>
                  <input
                    ref={cmdInputRef}
                    type="text"
                    value={command}
                    disabled={execBusy}
                    onChange={(e) => setCommand(e.target.value)}
                    onKeyDown={handleCommandKeyDown}
                    placeholder="Escribe un comando… (↑/↓ historial)"
                    className="flex-1 bg-transparent font-mono text-xs text-[#EBDBB2] outline-none placeholder:text-[#A89984]/60"
                  />
                  {entries.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setEntries([])}
                      className="rounded-lg px-2 py-1 text-[11px] text-[#A89984] hover:bg-white/10 hover:text-white"
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={execBusy || !command.trim()}
                    className="btn-primary px-3.5 py-1.5 text-xs"
                  >
                    {execBusy ? '…' : 'Ejecutar'}
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
