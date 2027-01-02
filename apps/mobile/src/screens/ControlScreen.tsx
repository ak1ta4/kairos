import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  FadeInDown,
  LinearTransition,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { cache } from '../lib/cache';
import { useTheme } from '../theme';
import { GlassButton, GlassCard, GlassSheetModal } from '../components/Glass';
import { ApertureRings, getApertureRingColors } from '../components/ApertureRings';
import { AnimatedBar } from '../components/AnimatedBar';
import { ServiceIcon } from '../components/ServiceIcon';
import { DraggableShortcutGrid } from '../components/DraggableShortcutGrid';
import { FilesModal } from '../components/FilesModal';
import type {
  AiStatusResponse,
  ContainerAction,
  ControlAuditEntry,
  ControlStatusResponse,
  Fail2banStatusResponse,
  HomelabContainer,
  HomelabServiceItem,
  QbitQueueResponse,
  QbitTorrentItem,
  TinteroAction,
} from '../types';

interface ControlScreenProps {
  topInset?: number;
  bottomInset?: number;
}

type SubTabKey = 'resumen' | 'contenedores' | 'descargas' | 'seguridad';
type ContainerFilter = 'all' | 'running' | 'issues';
type QbitFilter = 'active' | 'completed';

const SUB_TABS: ReadonlyArray<{ key: SubTabKey; label: string }> = [
  { key: 'resumen', label: 'Resumen' },
  { key: 'contenedores', label: 'Docker' },
  { key: 'descargas', label: 'Descargas' },
  { key: 'seguridad', label: 'Seguridad' },
];

function formatSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return '0 B/s';
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  if (bytesPerSec >= 1024) return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
  return `${bytesPerSec} B/s`;
}

function formatSizeBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}

function formatEta(etaSec: number): string {
  if (!etaSec || etaSec < 0 || etaSec >= 8640000) return '∞';
  const h = Math.floor(etaSec / 3600);
  const m = Math.floor((etaSec % 3600) / 60);
  const s = etaSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function isTorrentPaused(state: string): boolean {
  const s = state.toLowerCase();
  return s.includes('paused') || s.includes('stopped');
}

function formatTorrentState(state: string): string {
  const s = state.toLowerCase();
  if (s === 'downloading' || s === 'forceddl' || s === 'metadl') return 'Descargando';
  if (s === 'stalleddl') return 'Esperando peers';
  if (s === 'queueddl') return 'En cola';
  if (s === 'pauseddl' || s === 'stoppeddl') return 'Pausado';
  if (s === 'uploading' || s === 'forcedup' || s === 'stalledup') return 'Sembrando';
  if (s === 'pausedup' || s === 'stoppedup') return 'Completado';
  if (s.includes('checking')) return 'Verificando';
  if (s === 'error' || s === 'missingfiles') return 'Error';
  return state;
}

const SYSTEMD_LABELS: Record<string, string> = {
  'homelab-antivirus.service': 'Antivirus nocturno',
  'homelab-aide.service': 'Integridad AIDE',
  'homelab-actualizador.service': 'Actualizador',
  'homelab-panel.service': 'Panel Homelab',
};

function formatUptimeShort(seconds?: number): string {
  if (!seconds || seconds <= 0) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
}

function formatDiskLabel(mountPoint: string): string {
  if (mountPoint === '/') return 'Sistema';
  if (mountPoint === '/srv/datos') return 'Datos';
  return mountPoint;
}

function formatGpuShortName(model?: string): string {
  if (!model) return 'GPU';
  const rtx = model.match(/(RTX|GTX|RX|Arc)\s+\d{3,4}(?:\s?(?:Ti|Super|XT))?/i);
  if (rtx) return rtx[0].toUpperCase().replace(/\s+/g, ' ');
  return model
    .replace(/^NVIDIA\s+GeForce\s+/i, '')
    .replace(/\s+Laptop\s+GPU$/i, '')
    .trim();
}

function formatSystemdName(raw: string): string {
  if (SYSTEMD_LABELS[raw]) return SYSTEMD_LABELS[raw];
  const cleaned = raw.replace(/\.service$/i, '').replace(/^homelab-/, '');
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).replace(/[-_]/g, ' ');
}

function mibToGb(mib?: number): string {
  if (typeof mib !== 'number' || Number.isNaN(mib)) return '—';
  return `${(mib / 1024).toFixed(1)} GB`;
}

function clampPct(val: number): number {
  if (Number.isNaN(val)) return 0;
  return Math.max(0, Math.min(100, val));
}

function translateSecurityRule(raw?: string): string {
  if (!raw) return 'Evento de seguridad';
  const s = raw.trim();
  if (/half configured/i.test(s)) return 'Paquete Debian a medio configurar';
  if (/New dpkg.*installed/i.test(s)) return 'Nuevo paquete Debian instalado';
  if (/Integrity checksum changed/i.test(s)) return 'Cambio de integridad de archivo';
  if (/Log file size reduced/i.test(s)) return 'Rotación de archivo de registro';
  if (/failed attempts to run sudo/i.test(s)) return 'Intentos fallidos de sudo';
  if (/contains pwd= in cleartext/i.test(s)) return 'Petición HTTP con campo contraseña';
  if (/DNS Query for \.to TLD/i.test(s)) return 'Consulta DNS a dominio .to';
  if (/DNS Query to a \.tk domain/i.test(s)) return 'Consulta DNS a dominio .tk';
  if (/Request to a \*\.pw domain/i.test(s)) return 'Petición HTTP a dominio .pw';
  if (/Unexpected protocol/i.test(s)) return 'Protocolo de red inesperado';
  return s;
}

function isContainerIssue(c: HomelabContainer): boolean {
  const st = (c.estado || '').toLowerCase();
  return (
    st.includes('unhealthy') ||
    st.includes('exited') ||
    st.includes('dead') ||
    st.includes('restarting') ||
    st.includes('stopped')
  );
}

function FlatMetricRow({
  label,
  valueText,
  pct,
  color,
  isFirst = false,
}: {
  label: string;
  valueText: string;
  pct: number;
  color?: string;
  isFirst?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <View
      style={[
        styles.metricRow,
        !isFirst && {
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: theme.separator,
        },
      ]}
    >
      <View style={styles.metricRowHeader}>
        <Text
          style={[styles.metricLabel, { color: theme.text }]}
          numberOfLines={1}
        >
          {label}
        </Text>
        <Text style={[styles.metricValue, { color: theme.textSecondary }]}>
          {valueText}
        </Text>
      </View>
      <AnimatedBar pct={pct} color={color} height={4} />
    </View>
  );
}

export function ControlScreen({
  topInset = 0,
  bottomInset = 96,
}: ControlScreenProps) {
  const { theme } = useTheme();
  const { width: pageWidth } = useWindowDimensions();
  const pagerRef = useRef<Animated.ScrollView>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [subTabBarWidth, setSubTabBarWidth] = useState(0);

  const [status, setStatus] = useState<ControlStatusResponse | null>(null);
  const [audit, setAudit] = useState<ControlAuditEntry[]>([]);
  const [aiStatus, setAiStatus] = useState<AiStatusResponse | null>(null);
  const [qbit, setQbit] = useState<QbitQueueResponse | null>(null);
  const [qbitFilter, setQbitFilter] = useState<QbitFilter>('active');
  const [qbitBusyHash, setQbitBusyHash] = useState<string | null>(null);
  const [fail2ban, setFail2ban] = useState<Fail2banStatusResponse | null>(null);
  const [unbanBusyIp, setUnbanBusyIp] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [offline, setOffline] = useState(false);
  const [waking, setWaking] = useState(false);
  const [wolMsg, setWolMsg] = useState<string | null>(null);
  const [tinteroBusy, setTinteroBusy] = useState(false);
  const [tinteroMsg, setTinteroMsg] = useState<string | null>(null);
  const [allShortcutsOpen, setAllShortcutsOpen] = useState(false);
  const [networkFilesOpen, setNetworkFilesOpen] = useState(false);
  const [inspectSheet, setInspectSheet] = useState<
    null | 'perf' | 'wazuh' | 'suricata' | 'clamav' | 'fail2ban' | 'ai'
  >(null);
  const [shortcutOrder, setShortcutOrder] = useState<string[]>([]);
  const [reordering, setReordering] = useState(false);
  const [shortcutDragging, setShortcutDragging] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);

  // Container search & filter + action sheet
  const [containerQuery, setContainerQuery] = useState('');
  const [containerFilter, setContainerFilter] = useState<ContainerFilter>('all');
  const [selectedContainer, setSelectedContainer] =
    useState<HomelabContainer | null>(null);
  const [pendingAction, setPendingAction] = useState<ContainerAction | null>(
    null
  );
  const [actionBusy, setActionBusy] = useState(false);
  const [actionResult, setActionResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // Continuous 1:1 scroll tracking for horizontal pager
  const scrollX = useSharedValue(0);

  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollX.value = event.contentOffset.x;
    },
  });

  const innerBarWidth = Math.max(0, subTabBarWidth - 8);
  const singleTabWidth = innerBarWidth / SUB_TABS.length;

  const indicatorStyle = useAnimatedStyle(() => {
    const translateX =
      pageWidth > 0 && singleTabWidth > 0
        ? (scrollX.value / pageWidth) * singleTabWidth
        : 0;
    return {
      width: singleTabWidth,
      transform: [{ translateX }],
    };
  }, [pageWidth, singleTabWidth]);

  const handleSubTabPress = (index: number) => {
    if (index !== activeIndex) {
      Haptics.selectionAsync().catch(() => {});
      setActiveIndex(index);
    }
    pagerRef.current?.scrollTo({ x: index * pageWidth, animated: true });
  };

  const handleMomentumScrollEnd = (
    e: NativeSyntheticEvent<NativeScrollEvent>
  ) => {
    if (pageWidth <= 0) return;
    const nextIdx = Math.round(e.nativeEvent.contentOffset.x / pageWidth);
    const clamped = Math.max(0, Math.min(SUB_TABS.length - 1, nextIdx));
    if (clamped !== activeIndex) {
      Haptics.selectionAsync().catch(() => {});
      setActiveIndex(clamped);
    }
  };

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    if (!isRefresh) {
      const [cachedStatus, cachedAudit, cachedPrefs] = await Promise.all([
        cache.getControlStatus(),
        cache.getControlAudit(),
        cache.getPreferences(),
      ]);
      if (cachedStatus) {
        setStatus(cachedStatus);
        setLoading(false);
      }
      if (cachedAudit) {
        setAudit(cachedAudit);
      }
      if (cachedPrefs?.shortcut_order?.length) {
        setShortcutOrder(cachedPrefs.shortcut_order);
      }
    }
    try {
      const [st, aud, prefs, qb, aiSt, f2b] = await Promise.all([
        api.getControlStatus(),
        api.getControlAudit().catch(() => []),
        api.getPreferences().catch(() => null),
        api.getQbitQueue().catch(() => null),
        api.getAiStatus().catch(() => null),
        api.getFail2banStatus().catch(() => null),
      ]);
      setStatus(st);
      setAudit(aud);
      if (qb) setQbit(qb);
      if (aiSt) setAiStatus(aiSt);
      if (f2b) setFail2ban(f2b);
      if (prefs) {
        setShortcutOrder(prefs.shortcut_order ?? []);
        cache.setPreferences(prefs).catch(() => {});
      }
      setOffline(false);
      cache.setControlStatus(st).catch(() => {});
      cache.setControlAudit(aud).catch(() => {});
    } catch {
      setOffline(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleWake() {
    if (waking) return;
    setWaking(true);
    setWolMsg(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    try {
      const res = await api.triggerWol();
      setWolMsg(res.message || 'Paquete Wake-on-LAN enviado.');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {}
      );
      await loadData(true);
    } catch (err) {
      setWolMsg(err instanceof Error ? err.message : 'Error al enviar WoL.');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {}
      );
    } finally {
      setWaking(false);
    }
  }

  async function handleTintero(action: TinteroAction) {
    if (tinteroBusy) return;
    setTinteroBusy(true);
    setTinteroMsg(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    try {
      const res = await api.controlTintero(action);
      setTinteroMsg(
        res.message ||
          (action === 'start'
            ? 'Motor Tintero iniciado.'
            : 'Motor Tintero detenido.')
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {}
      );
      await loadData(true);
    } catch (err) {
      setTinteroMsg(
        err instanceof Error ? err.message : 'Error al controlar Tintero.'
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {}
      );
    } finally {
      setTinteroBusy(false);
    }
  }

  async function handleToggleTorrent(item: QbitTorrentItem) {
    if (qbitBusyHash) return;
    const paused = isTorrentPaused(item.state);
    const nextAction = paused ? 'resume' : 'pause';
    setQbitBusyHash(item.hash);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      await api.controlQbitTorrent(item.hash, nextAction);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      await new Promise((r) => setTimeout(r, 450));
      const updated = await api.getQbitQueue().catch(() => null);
      if (updated) setQbit(updated);
    } catch (err) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      Alert.alert(
        'Error en qBittorrent',
        err instanceof Error ? err.message : 'No se pudo cambiar el estado del torrent.'
      );
    } finally {
      setQbitBusyHash(null);
    }
  }

  function handleDeleteTorrent(item: QbitTorrentItem) {
    if (qbitBusyHash) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    Alert.alert(
      'Eliminar descarga',
      `¿Cómo quieres eliminar "${item.name}"?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Solo de la cola',
          onPress: async () => {
            setQbitBusyHash(item.hash);
            try {
              await api.controlQbitTorrent(item.hash, 'delete', { delete_files: false });
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
              await new Promise((r) => setTimeout(r, 400));
              const updated = await api.getQbitQueue().catch(() => null);
              if (updated) setQbit(updated);
            } catch (err) {
              Alert.alert('Error', err instanceof Error ? err.message : 'No se pudo eliminar.');
            } finally {
              setQbitBusyHash(null);
            }
          },
        },
        {
          text: 'Borrar archivos del disco',
          style: 'destructive',
          onPress: async () => {
            setQbitBusyHash(item.hash);
            try {
              await api.controlQbitTorrent(item.hash, 'delete', { delete_files: true });
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
              await new Promise((r) => setTimeout(r, 400));
              const updated = await api.getQbitQueue().catch(() => null);
              if (updated) setQbit(updated);
            } catch (err) {
              Alert.alert('Error', err instanceof Error ? err.message : 'No se pudo eliminar.');
            } finally {
              setQbitBusyHash(null);
            }
          },
        },
      ]
    );
  }

  async function handleUnbanIp(ip: string) {
    if (unbanBusyIp) return;
    setUnbanBusyIp(ip);
    try {
      await api.unbanFail2banIp(ip, fail2ban?.jail || 'sshd');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      const updated = await api.getFail2banStatus().catch(() => null);
      if (updated) setFail2ban(updated);
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'No se pudo desbanear la IP.');
    } finally {
      setUnbanBusyIp(null);
    }
  }

  const activeTorrents = useMemo(
    () => (qbit?.torrents ?? []).filter((t) => t.progress < 1),
    [qbit?.torrents]
  );

  const completedTorrents = useMemo(
    () => (qbit?.torrents ?? []).filter((t) => t.progress >= 1),
    [qbit?.torrents]
  );

  const filteredTorrents = useMemo(
    () => (qbitFilter === 'active' ? activeTorrents : completedTorrents),
    [qbitFilter, activeTorrents, completedTorrents]
  );

  function openContainerSheet(c: HomelabContainer) {
    Haptics.selectionAsync().catch(() => {});
    setSelectedContainer(c);
    setPendingAction(null);
    setActionResult(null);
  }

  function closeContainerSheet() {
    setSelectedContainer(null);
    setPendingAction(null);
    setActionResult(null);
  }

  async function executeContainerAction(action: ContainerAction) {
    if (!selectedContainer || actionBusy) return;
    setActionBusy(true);
    setActionResult(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    try {
      const res = await api.controlContainer(selectedContainer.nombre, action);
      setActionResult({
        ok: true,
        text:
          res.message ||
          res.output ||
          `Acción "${action}" completada en ${selectedContainer.nombre}.`,
      });
      setPendingAction(null);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {}
      );
      loadData(true).catch(() => {});
    } catch (err) {
      setActionResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Error ejecutando acción.',
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {}
      );
    } finally {
      setActionBusy(false);
    }
  }

  const snap = status?.homelab.snapshot ?? null;
  const homelabUp = Boolean(status?.homelab.available && snap);
  const pcOnline = Boolean(status?.pc.online);
  const tinteroOnline = Boolean(
    status?.tintero?.running ??
      status?.tintero?.online ??
      status?.tintero?.active
  );
  const tinteroModel =
    status?.tintero?.models?.[0] ?? status?.tintero?.model ?? null;

  // Derived metrics
  const load1m = snap?.host?.load_avg?.[0] ?? 0;
  const cpuLoadPct = clampPct((load1m / 4) * 100);

  const ramTotal = snap?.memoria?.ram_total_mib ?? 0;
  const ramUsed = snap?.memoria?.ram_usada_mib ?? 0;
  const ramPct = ramTotal > 0 ? clampPct((ramUsed / ramTotal) * 100) : 0;

  const swapTotal = snap?.memoria?.swap_total_mib ?? 0;
  const swapUsed = snap?.memoria?.swap_usada_mib ?? 0;
  const swapPct = swapTotal > 0 ? clampPct((swapUsed / swapTotal) * 100) : 0;

  const cpuTemp = useMemo(() => {
    const temps = snap?.temperaturas ?? [];
    if (temps.length === 0) return null;
    const preferred = temps.find((t) =>
      /package|tctl|tdie|cpu|core/i.test(t.sensor)
    );
    return (preferred ?? temps[0]).celsius;
  }, [snap?.temperaturas]);

  const tempRingPct = cpuTemp !== null ? clampPct((cpuTemp / 95) * 100) : 0;
  const ringColors = getApertureRingColors(cpuLoadPct, ramPct, tempRingPct, theme.isDark);

  const dockerTotal = snap?.docker?.total ?? 0;
  const dockerRunning = snap?.docker?.running ?? 0;
  const dockerIssues =
    (snap?.docker?.unhealthy ?? 0) + (snap?.docker?.stopped ?? 0);

  const filteredContainers = useMemo(() => {
    const list = snap?.docker?.contenedores ?? [];
    const q = containerQuery.trim().toLowerCase();
    return list.filter((c) => {
      if (containerFilter === 'running' && isContainerIssue(c)) return false;
      if (containerFilter === 'issues' && !isContainerIssue(c)) return false;
      if (q && !c.nombre.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [snap?.docker?.contenedores, containerQuery, containerFilter]);

  const gpu = snap?.gpu;
  const gpuVramPct =
    gpu && gpu.vram_total_mib && gpu.vram_total_mib > 0
      ? clampPct(((gpu.vram_usada_mib ?? 0) / gpu.vram_total_mib) * 100)
      : 0;

  const seg = snap?.seguridad_y_tareas;
  const systemdEntries = useMemo(
    () => Object.entries(seg?.servicios_systemd ?? {}),
    [seg?.servicios_systemd]
  );

  const anomaliesCount =
    (seg?.wazuh?.n_graves_nuevas ?? 0) +
    (seg?.suricata?.n_graves_nuevas ?? 0) +
    (seg?.antivirus?.n_infectados ?? 0);

  const services = useMemo(() => status?.services ?? [], [status?.services]);
  const flatServices = useMemo<Array<HomelabServiceItem & { grupo: string }>>(
    () =>
      services.flatMap((g) =>
        g.servicios.map((s) => ({ ...s, grupo: g.grupo }))
      ),
    [services]
  );

  const orderedServices = useMemo(() => {
    if (flatServices.length === 0) return [];
    if (shortcutOrder.length === 0) return flatServices;

    const orderIndex = new Map<string, number>();
    shortcutOrder.forEach((name, idx) => {
      orderIndex.set(name.toLowerCase(), idx);
    });

    return [...flatServices].sort((a, b) => {
      const idxA = orderIndex.get(a.nombre.toLowerCase());
      const idxB = orderIndex.get(b.nombre.toLowerCase());
      if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
      if (idxA !== undefined) return -1;
      if (idxB !== undefined) return 1;
      return 0;
    });
  }, [flatServices, shortcutOrder]);

  const visibleShortcuts = orderedServices.slice(0, 8);
  const hasMoreShortcuts = orderedServices.length > 8;

  const moveShortcut = useCallback(
    (serviceName: string, direction: 'left' | 'right' | 'top') => {
      const currentNames = orderedServices.map((s) => s.nombre);
      const idx = currentNames.findIndex(
        (n) => n.toLowerCase() === serviceName.toLowerCase()
      );
      if (idx === -1) return;

      const next = [...currentNames];
      if (direction === 'top') {
        if (idx === 0) return;
        const [item] = next.splice(idx, 1);
        next.unshift(item);
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      } else if (direction === 'left') {
        if (idx === 0) return;
        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
        Haptics.selectionAsync().catch(() => {});
      } else {
        if (idx >= next.length - 1) return;
        [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
        Haptics.selectionAsync().catch(() => {});
      }
      setShortcutOrder(next);
    },
    [orderedServices]
  );

  const handleOpenService = useCallback((s: HomelabServiceItem) => {
    if (/carpeta de red|^smb:\/\//i.test(s.nombre) || /^smb:\/\//i.test(s.url)) {
      setAllShortcutsOpen(false);
      setTimeout(() => setNetworkFilesOpen(true), 120);
      return;
    }
    if (!/^https?:\/\//i.test(s.url)) return;
    Linking.openURL(s.url).catch(() => {});
  }, []);

  const handleDragOrderChange = useCallback(
    (newOrderNames: string[], isPartialTop8: boolean) => {
      if (isPartialTop8) {
        const rest = orderedServices
          .map((s) => s.nombre)
          .filter((n) => !newOrderNames.includes(n));
        setShortcutOrder([...newOrderNames, ...rest]);
      } else {
        setShortcutOrder(newOrderNames);
      }
    },
    [orderedServices]
  );

  const toggleReorderMode = useCallback(async () => {
    if (!reordering) {
      Haptics.selectionAsync().catch(() => {});
      setShortcutOrder(orderedServices.map((s) => s.nombre));
      setReordering(true);
      return;
    }

    const finalOrder = orderedServices.map((s) => s.nombre);
    setReordering(false);
    setSavingOrder(true);
    const optimisticPrefs = {
      shortcut_order: finalOrder,
      pinned_shortcuts: finalOrder.slice(0, 8),
      updated_at: new Date().toISOString(),
    };
    cache.setPreferences(optimisticPrefs).catch(() => {});
    try {
      const saved = await api.savePreferences({
        shortcut_order: finalOrder,
        pinned_shortcuts: finalOrder.slice(0, 8),
      });
      setShortcutOrder(saved.shortcut_order);
      cache.setPreferences(saved).catch(() => {});
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {}
      );
    } catch {
      // Keep local cache order even if offline
      Haptics.selectionAsync().catch(() => {});
    } finally {
      setSavingOrder(false);
    }
  }, [reordering, orderedServices]);

  return (
    <View style={styles.flex}>
      {/* Fixed Header + 1:1 Synchronized Sub-Tab Bar */}
      <View style={[styles.fixedHeader, { paddingTop: topInset }]}>
        <View style={styles.headerBlock}>
          <View style={styles.headerTitleRow}>
            <View style={styles.greetingWrap}>
              <Text style={[styles.greetingEyebrow, { color: theme.textTertiary }]}>
                BIENVENIDO A
              </Text>
              <Text style={[styles.largeTitle, { color: theme.text }]}>
                Avalon
              </Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {offline && (
                <View
                  style={[
                    styles.offlineBadge,
                    {
                      backgroundColor: theme.glassFillSubtle,
                      borderColor: theme.glassBorder,
                    },
                  ]}
                >
                  <Ionicons
                    name="cloud-offline-outline"
                    size={12}
                    color={theme.warning}
                  />
                  <Text
                    style={[
                      styles.offlineBadgeText,
                      { color: theme.textSecondary },
                    ]}
                  >
                    Offline
                  </Text>
                </View>
              )}
            </View>
          </View>
        </View>

        {/* 1:1 Synchronized Sub-Tab Segmented Bar */}
        <View
          onLayout={(e) => setSubTabBarWidth(e.nativeEvent.layout.width)}
          style={[
            styles.subTabTrack,
            {
              backgroundColor: theme.glassFill,
              borderColor: theme.glassBorder,
            },
          ]}
        >
          {singleTabWidth > 0 && (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.subTabIndicator,
                {
                  backgroundColor: theme.accent,
                },
                indicatorStyle,
              ]}
            />
          )}
          {SUB_TABS.map((t, idx) => {
            const active = activeIndex === idx;
            return (
              <Pressable
                key={t.key}
                onPress={() => handleSubTabPress(idx)}
                style={styles.subTabItem}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Text
                  style={[
                    styles.subTabText,
                    {
                      color: active ? theme.accentText : theme.textSecondary,
                      fontWeight: active ? '700' : '600',
                    },
                  ]}
                  numberOfLines={1}
                >
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {loading && !status ? (
        <View style={styles.centerPad}>
          <ActivityIndicator color={theme.accent} size="large" />
        </View>
      ) : (
        /* Horizontal 3-Page Swipeable Pager */
        <Animated.ScrollView
          ref={pagerRef}
          horizontal
          pagingEnabled
          scrollEnabled={!reordering && !shortcutDragging}
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={16}
          decelerationRate="fast"
          onScroll={scrollHandler}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          style={styles.flex}
        >
          {/* ==================== PAGE 1: RESUMEN ==================== */}
          <ScrollView
            style={{ width: pageWidth }}
            scrollEnabled={!reordering && !shortcutDragging}
            contentContainerStyle={[
              styles.pageContent,
              { paddingBottom: bottomInset + 24 },
            ]}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => loadData(true)}
                tintColor={theme.accent}
              />
            }
          >
            {/* Compact 2-Column Aperture Rings Hero Card (tappable for deep telemetry) */}
            <Animated.View
              entering={FadeInDown.delay(0).springify().damping(18).stiffness(160)}
            >
              <Pressable
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setInspectSheet('perf');
                }}
                style={({ pressed }) => [pressed && { opacity: 0.92, transform: [{ scale: 0.99 }] }]}
              >
                <GlassCard radius={20} contentStyle={styles.heroCard}>
                <View style={styles.heroHorizontal}>
                  <ApertureRings
                    cpuPct={cpuLoadPct}
                    ramPct={ramPct}
                    tempPct={tempRingPct}
                    uptimeLabel={formatUptimeShort(snap?.host?.uptime_segundos)}
                    online={homelabUp}
                    isDark={theme.isDark}
                  />

                  <View style={styles.heroReadout}>
                    <View style={styles.readoutRow}>
                      <View style={styles.readoutLabelWrap}>
                        <View
                          style={[
                            styles.ringLegendDot,
                            { backgroundColor: ringColors.cpu },
                          ]}
                        />
                        <Text
                          style={[
                            styles.readoutLabel,
                            { color: theme.textTertiary },
                          ]}
                        >
                          CPU
                        </Text>
                      </View>
                      <Text style={[styles.readoutVal, { color: theme.text }]}>
                        {snap?.host?.load_avg ? load1m.toFixed(2) : '—'}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.readoutDivider,
                        { backgroundColor: theme.separator },
                      ]}
                    />
                    <View style={styles.readoutRow}>
                      <View style={styles.readoutLabelWrap}>
                        <View
                          style={[
                            styles.ringLegendDot,
                            { backgroundColor: ringColors.ram },
                          ]}
                        />
                        <Text
                          style={[
                            styles.readoutLabel,
                            { color: theme.textTertiary },
                          ]}
                        >
                          RAM
                        </Text>
                      </View>
                      <Text style={[styles.readoutVal, { color: theme.text }]}>
                        {ramTotal > 0 ? `${Math.round(ramPct)}%` : '—'}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.readoutDivider,
                        { backgroundColor: theme.separator },
                      ]}
                    />
                    <View style={styles.readoutRow}>
                      <View style={styles.readoutLabelWrap}>
                        <View
                          style={[
                            styles.ringLegendDot,
                            { backgroundColor: ringColors.temp },
                          ]}
                        />
                        <Text
                          style={[
                            styles.readoutLabel,
                            { color: theme.textTertiary },
                          ]}
                        >
                          Temp
                        </Text>
                      </View>
                      <Text style={[styles.readoutVal, { color: theme.text }]}>
                        {cpuTemp !== null ? `${Math.round(cpuTemp)}°C` : '—'}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.readoutDivider,
                        { backgroundColor: theme.separator },
                      ]}
                    />
                    <View style={styles.readoutRow}>
                      <Text
                        style={[
                          styles.readoutLabel,
                          { color: theme.textTertiary },
                        ]}
                      >
                        Docker
                      </Text>
                      <View style={styles.dockerInline}>
                        <View
                          style={[
                            styles.miniDot,
                            {
                              backgroundColor:
                                dockerIssues > 0
                                  ? theme.gruvYellow
                                  : theme.gruvGreen,
                            },
                          ]}
                        />
                        <Text style={[styles.readoutVal, { color: theme.text }]}>
                          {dockerTotal > 0
                            ? `${dockerRunning}/${dockerTotal}`
                            : '—'}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>
                <View style={styles.tapHintRow}>
                  <Text style={[styles.tapHintText, { color: theme.textTertiary }]}>
                    Toca para ver gráficas de carga, RAM y temperaturas
                  </Text>
                  <Ionicons name="chevron-forward" size={13} color={theme.textTertiary} />
                </View>
              </GlassCard>
              </Pressable>
            </Animated.View>

            {/* Quick Shortcuts (Accesos rápidos) right on Resumen */}
            {orderedServices.length > 0 && (
              <Animated.View
                entering={FadeInDown.delay(45)
                  .springify()
                  .damping(18)
                  .stiffness(160)}
                style={styles.sectionBlock}
              >
                <View style={styles.sectionHeaderRow}>
                  <Text
                    style={[styles.groupTitle, { color: theme.textTertiary }]}
                  >
                    ACCESOS RÁPIDOS
                  </Text>
                  <View style={styles.shortcutHeaderActions}>
                    <Pressable
                      onPress={toggleReorderMode}
                      disabled={savingOrder}
                      hitSlop={6}
                      style={({ pressed }) => [
                        styles.reorderPill,
                        reordering
                          ? {
                              backgroundColor: theme.accent,
                              borderColor: theme.accent,
                            }
                          : {
                              backgroundColor: theme.glassFillSubtle,
                              borderColor: theme.glassBorder,
                            },
                        pressed && { opacity: 0.78, transform: [{ scale: 0.96 }] },
                      ]}
                    >
                      <Ionicons
                        name={reordering ? 'checkmark' : 'swap-horizontal'}
                        size={12}
                        color={reordering ? theme.accentText : theme.textSecondary}
                      />
                      <Text
                        style={[
                          styles.reorderPillText,
                          {
                            color: reordering
                              ? theme.accentText
                              : theme.textSecondary,
                          },
                        ]}
                      >
                        {reordering ? 'Listo' : 'Reordenar'}
                      </Text>
                    </Pressable>
                    {hasMoreShortcuts && (
                      <Pressable
                        onPress={() => {
                          Haptics.selectionAsync().catch(() => {});
                          setAllShortcutsOpen(true);
                        }}
                        hitSlop={8}
                      >
                        <Text
                          style={[styles.seeAllText, { color: theme.accent }]}
                        >
                          Ver todos ({orderedServices.length})
                        </Text>
                      </Pressable>
                    )}
                  </View>
                </View>

                <GlassCard
                  radius={20}
                  contentStyle={styles.shortcutsCard}
                  allowOverflow={reordering || shortcutDragging}
                >
                  <DraggableShortcutGrid
                    items={visibleShortcuts}
                    reordering={reordering}
                    onOrderChange={(names) => handleDragOrderChange(names, true)}
                    onPressService={handleOpenService}
                    onDragStateChange={setShortcutDragging}
                  />
                </GlassCard>
              </Animated.View>
            )}

            {/* Rendimiento & Temperaturas (Compacto + interactivo al toque) */}
            <Animated.View
              entering={FadeInDown.delay(135)
                .springify()
                .damping(18)
                .stiffness(160)}
              style={styles.sectionBlock}
            >
              <View style={styles.sectionHeaderRow}>
                <Text style={[styles.groupTitle, { color: theme.textTertiary }]}>
                  RENDIMIENTO & TEMPERATURAS
                </Text>
                <Pressable
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setInspectSheet('perf');
                  }}
                >
                  <Text style={[styles.seeAllText, { color: theme.accent }]}>
                    Ver detalle
                  </Text>
                </Pressable>
              </View>
              <Pressable
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setInspectSheet('perf');
                }}
                style={({ pressed }) => [pressed && { opacity: 0.9 }]}
              >
                <GlassCard radius={20} contentStyle={styles.compactPerfCard}>
                  {(
                    [
                      {
                        label: 'RAM',
                        icon: 'hardware-chip-outline',
                        value: ramTotal ? Math.round(ramPct) + '%' : '—',
                        pct: ramPct,
                        detail: ramTotal ? mibToGb(ramUsed) + ' / ' + mibToGb(ramTotal) : 'Sin datos',
                        color: ramPct >= 90 ? theme.danger : ramPct >= 75 ? theme.warning : theme.accent,
                      },
                      ...(['CPU', 'GPU'] as const).map((label) => {
                        const temp = label === 'CPU' ? cpuTemp : gpu?.temp_c;
                        const available = temp != null && Number.isFinite(temp) && temp > 0;
                        return {
                          label,
                          icon:
                            label === 'CPU'
                              ? ('thermometer-outline' as const)
                              : ('desktop-outline' as const),
                          value: available ? Math.round(temp) + '°C' : '—',
                          pct: available ? clampPct((temp / 95) * 100) : 0,
                          detail: !available
                            ? 'Sin sensor'
                            : temp >= 80
                              ? 'Alto'
                              : temp >= 65
                                ? 'Templado'
                                : temp < 40
                                  ? 'Frío'
                                  : 'Normal',
                          color: !available
                            ? theme.textSecondary
                            : temp >= 80
                              ? theme.danger
                              : temp >= 65
                                ? theme.warning
                                : theme.success,
                        };
                      }),
                    ] as const
                  ).map((metric) => (
                    <View key={metric.label} style={styles.telemetryRow}>
                      <Ionicons name={metric.icon} size={19} color={metric.color} />
                      <View style={{ flex: 1, gap: 6 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
                          <Text style={{ color: theme.text, fontWeight: '600', fontSize: 13 }}>
                            {metric.label}
                          </Text>
                          <Text
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            style={{
                              flex: 1,
                              textAlign: 'right',
                              fontVariant: ['tabular-nums'],
                              color: theme.textSecondary,
                              fontSize: 12,
                            }}
                          >
                            {metric.detail}
                          </Text>
                        </View>
                        <View style={{ flexDirection: 'row', gap: 2 }}>
                          {Array.from({ length: 20 }, (_, i) => (
                            <View
                              key={i}
                              style={{
                                flex: 1,
                                height: 6,
                                borderRadius: 2,
                                backgroundColor:
                                  i < Math.round(metric.pct / 5) ? metric.color : theme.separator,
                              }}
                            />
                          ))}
                        </View>
                      </View>
                      <Text
                        adjustsFontSizeToFit
                        numberOfLines={1}
                        style={[styles.telemetryValue, { color: theme.text, width: 72, textAlign: 'right' }]}
                      >
                        {metric.value}
                      </Text>
                    </View>
                  ))}
                </GlassCard>
              </Pressable>
            </Animated.View>

            {/* Copias & Discos */}
            <Animated.View
              entering={FadeInDown.delay(170)
                .springify()
                .damping(18)
                .stiffness(160)}
              style={styles.sectionBlock}
            >
              <Text style={[styles.groupTitle, { color: theme.textTertiary }]}>
                COPIAS Y DISCOS
              </Text>
              <GlassCard radius={20} contentStyle={styles.groupedCard}>
                {(snap?.discos ?? []).map((disk, idx) => {
                  const color =
                    disk.pct >= 90 ? theme.danger : disk.pct >= 75 ? theme.warning : theme.success;
                  return (
                    <View
                      key={disk.punto}
                      style={{
                        padding: 16,
                        gap: 11,
                        borderTopWidth: idx ? StyleSheet.hairlineWidth : 0,
                        borderTopColor: theme.separator,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Ionicons name="server-outline" size={18} color={theme.textSecondary} />
                        <Text
                          numberOfLines={1}
                          style={{ flex: 1, fontSize: 16, fontWeight: '600', color: theme.text }}
                        >
                          {formatDiskLabel(disk.punto)}
                        </Text>
                        <View
                          style={{
                            backgroundColor: color + '24',
                            paddingHorizontal: 8,
                            paddingVertical: 4,
                            borderRadius: 14,
                          }}
                        >
                          <Text style={{ color: theme.text, fontSize: 11, fontWeight: '600' }}>
                            {disk.pct >= 90 ? 'Crítico' : disk.pct >= 75 ? 'Atención' : 'Normal'}
                          </Text>
                        </View>
                        <Text style={[styles.telemetryValue, { color: theme.text }]}>
                          {Math.round(disk.pct)}%
                        </Text>
                      </View>
                      <AnimatedBar pct={disk.pct} height={10} color={color} />
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        {(
                          [
                            ['Usado', disk.usado_gb],
                            ['Libre', disk.libre_gb],
                            ['Total', disk.total_gb],
                          ] as const
                        ).map(([label, gb]) => (
                          <View key={label} style={{ flex: 1, gap: 3 }}>
                            <Text style={{ fontSize: 11, color: theme.textSecondary }}>{label}</Text>
                            <Text
                              adjustsFontSizeToFit
                              numberOfLines={1}
                              style={{
                                fontSize: 13,
                                fontVariant: ['tabular-nums'],
                                fontWeight: '600',
                                color: theme.text,
                              }}
                            >
                              {gb.toFixed(1)} GB
                            </Text>
                          </View>
                        ))}
                      </View>
                    </View>
                  );
                })}
                <Pressable
                  onPress={() => setNetworkFilesOpen(true)}
                  style={[
                    styles.taskRow,
                    {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: theme.separator,
                    },
                  ]}
                >
                  <Ionicons name="folder-open-outline" size={21} color={theme.accent}/>
                  <Text style={[styles.taskName,{color:theme.text}]}>Copias y snapshots</Text>
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={theme.textTertiary}
                  />
                </Pressable>
              </GlassCard>
            </Animated.View>
          </ScrollView>

          {/* ==================== PAGE 2: CONTENEDORES ==================== */}
          <ScrollView
            style={{ width: pageWidth }}
            contentContainerStyle={[
              styles.pageContent,
              { paddingBottom: bottomInset + 24 },
            ]}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => loadData(true)}
                tintColor={theme.accent}
              />
            }
          >
            <View
              style={[
                styles.searchBox,
                {
                  backgroundColor: theme.inputFill,
                  borderColor: theme.glassBorder,
                },
              ]}
            >
              <Ionicons name="search" size={15} color={theme.textTertiary} />
              <TextInput
                value={containerQuery}
                onChangeText={setContainerQuery}
                placeholder="Buscar contenedor..."
                placeholderTextColor={theme.textTertiary}
                style={[styles.searchInput, { color: theme.text }]}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {containerQuery.length > 0 && (
                <Pressable onPress={() => setContainerQuery('')}>
                  <Ionicons
                    name="close-circle"
                    size={16}
                    color={theme.textTertiary}
                  />
                </Pressable>
              )}
            </View>

            <View style={styles.chipRow}>
              {(
                [
                  { key: 'all', label: `Todos (${dockerTotal})` },
                  { key: 'running', label: `Activos (${dockerRunning})` },
                  { key: 'issues', label: `Problemas (${dockerIssues})` },
                ] as const
              ).map((chip) => {
                const active = containerFilter === chip.key;
                return (
                  <Pressable
                    key={chip.key}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setContainerFilter(chip.key);
                    }}
                    style={[
                      styles.filterChip,
                      {
                        backgroundColor: active
                          ? theme.accent
                          : theme.glassFillSubtle,
                        borderColor: active
                          ? theme.accent
                          : theme.glassBorderSubtle,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        {
                          color: active
                            ? theme.accentText
                            : theme.textSecondary,
                        },
                      ]}
                    >
                      {chip.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <GlassCard radius={20} contentStyle={styles.groupedCard}>
              {filteredContainers.length === 0 ? (
                <View style={styles.emptyPad}>
                  <Text
                    style={[styles.emptyText, { color: theme.textSecondary }]}
                  >
                    Sin contenedores que coincidan.
                  </Text>
                </View>
              ) : (
                filteredContainers.map((c, idx) => {
                  const issue = isContainerIssue(c);
                  const cpuStr =
                    c.cpu !== undefined && c.cpu !== '' ? String(c.cpu) : '';
                  const memStr = c.mem ? String(c.mem) : '';
                  return (
                    <Pressable
                      key={c.nombre}
                      onPress={() => openContainerSheet(c)}
                      style={({ pressed }) => [
                        styles.containerRow,
                        idx > 0 && {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: theme.separator,
                        },
                        pressed && {
                          backgroundColor: theme.glassFillSubtle,
                        },
                      ]}
                    >
                      <View style={styles.containerRowLeft}>
                        <View
                          style={[
                            styles.statusDot,
                            {
                              backgroundColor: issue
                                ? theme.gruvRed
                                : theme.gruvGreen,
                            },
                          ]}
                        />
                        <View style={styles.containerNameCol}>
                          <Text
                            style={[
                              styles.containerRowName,
                              { color: theme.text },
                            ]}
                            numberOfLines={1}
                          >
                            {c.nombre}
                          </Text>
                          {c.detalle ? (
                            <Text
                              style={[
                                styles.containerRowSub,
                                { color: theme.textTertiary },
                              ]}
                              numberOfLines={1}
                            >
                              {c.detalle}
                            </Text>
                          ) : null}
                        </View>
                      </View>

                      <View style={styles.containerRowRight}>
                        <View style={styles.containerStatsCol}>
                          {cpuStr ? (
                            <Text
                              style={[
                                styles.containerStatVal,
                                { color: theme.textSecondary },
                              ]}
                              numberOfLines={1}
                            >
                              {cpuStr}
                            </Text>
                          ) : null}
                          {memStr ? (
                            <Text
                              style={[
                                styles.containerStatMem,
                                { color: theme.textTertiary },
                              ]}
                              numberOfLines={1}
                            >
                              {memStr}
                            </Text>
                          ) : null}
                        </View>
                        <Ionicons
                          name="chevron-forward"
                          size={15}
                          color={theme.textTertiary}
                        />
                      </View>
                    </Pressable>
                  );
                })
              )}
            </GlassCard>
          </ScrollView>

          {/* ==================== PAGE 3: DESCARGAS (QBITTORRENT) ==================== */}
          <ScrollView
            style={{ width: pageWidth }}
            contentContainerStyle={[
              styles.pageContent,
              { paddingBottom: bottomInset + 24 },
            ]}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => loadData(true)}
                tintColor={theme.accent}
              />
            }
          >
            {/* Transfer Summary Card */}
            <GlassCard radius={20} contentStyle={styles.qbitHeroCard}>
              <View style={styles.qbitHeroRow}>
                <View style={styles.qbitStatCol}>
                  <Text style={[styles.qbitStatLabel, { color: theme.textTertiary }]}>
                    ↓ BAJADA
                  </Text>
                  <Text style={[styles.qbitStatVal, { color: theme.gruvGreen }]}>
                    {formatSpeed(qbit?.transfer?.dl_speed ?? 0)}
                  </Text>
                </View>
                <View style={[styles.qbitDivider, { backgroundColor: theme.separator }]} />
                <View style={styles.qbitStatCol}>
                  <Text style={[styles.qbitStatLabel, { color: theme.textTertiary }]}>
                    ↑ SUBIDA
                  </Text>
                  <Text style={[styles.qbitStatVal, { color: theme.accent }]}>
                    {formatSpeed(qbit?.transfer?.up_speed ?? 0)}
                  </Text>
                </View>
                <View style={[styles.qbitDivider, { backgroundColor: theme.separator }]} />
                <View style={styles.qbitStatCol}>
                  <Text style={[styles.qbitStatLabel, { color: theme.textTertiary }]}>
                    EN COLA
                  </Text>
                  <Text style={[styles.qbitStatVal, { color: theme.text }]}>
                    {activeTorrents.length}
                  </Text>
                </View>
              </View>
            </GlassCard>

            {/* Filter Pills */}
            <View style={styles.filterRow}>
              {(
                [
                  {
                    key: 'active',
                    label: `En cola (${activeTorrents.length})`,
                  },
                  {
                    key: 'completed',
                    label: `Completados (${completedTorrents.length})`,
                  },
                ] as const
              ).map((f) => {
                const active = qbitFilter === f.key;
                return (
                  <Pressable
                    key={f.key}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setQbitFilter(f.key);
                    }}
                    style={[
                      styles.filterPill,
                      {
                        backgroundColor: active ? theme.accent : theme.glassFillSubtle,
                        borderColor: active ? theme.accent : theme.glassBorder,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterPillText,
                        { color: active ? theme.accentText : theme.textSecondary },
                      ]}
                    >
                      {f.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Torrent List */}
            <GlassCard radius={20} contentStyle={styles.listCardPad}>
              {!qbit?.available ? (
                <Text style={[styles.emptyMsg, { color: theme.textSecondary }]}>
                  {qbit?.error
                    ? `qBittorrent no disponible (${qbit.error})`
                    : 'qBittorrent no conectado.'}
                </Text>
              ) : filteredTorrents.length === 0 ? (
                <Text style={[styles.emptyMsg, { color: theme.textSecondary }]}>
                  {qbitFilter === 'active'
                    ? 'No hay descargas activas en cola.'
                    : 'No hay descargas completadas.'}
                </Text>
              ) : (
                filteredTorrents.map((t, idx) => {
                  const pct = clampPct(t.progress * 100);
                  const paused = isTorrentPaused(t.state);
                  const done = pct >= 100;
                  const busy = qbitBusyHash === t.hash;
                  const barColor = done
                    ? theme.gruvGreen
                    : paused
                      ? theme.textTertiary
                      : theme.accent;
                  return (
                    <View
                      key={t.hash}
                      style={[
                        styles.qbitRow,
                        idx > 0 && {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: theme.separator,
                        },
                      ]}
                    >
                      <View style={styles.qbitRowTop}>
                        <View style={styles.qbitTitleWrap}>
                          <Text
                            style={[styles.qbitName, { color: theme.text }]}
                            numberOfLines={2}
                          >
                            {t.name}
                          </Text>
                          <Text
                            style={[styles.qbitMeta, { color: theme.textTertiary }]}
                            numberOfLines={1}
                          >
                            {formatTorrentState(t.state)} · {formatSizeBytes(t.size)} ·{' '}
                            {pct.toFixed(0)}%
                            {t.dlspeed > 0 ? ` · ↓ ${formatSpeed(t.dlspeed)}` : ''}
                            {!done && t.dlspeed > 0 ? ` · ETA ${formatEta(t.eta)}` : ''}
                          </Text>
                        </View>

                        <View style={styles.qbitActionsRow}>
                          <Pressable
                            onPress={() => handleToggleTorrent(t)}
                            disabled={busy}
                            style={({ pressed }) => [
                              styles.qbitToggleBtn,
                              {
                                backgroundColor: theme.glassFillSubtle,
                                borderColor: theme.glassBorder,
                                opacity: busy ? 0.5 : pressed ? 0.75 : 1,
                              },
                            ]}
                          >
                            {busy ? (
                              <ActivityIndicator size="small" color={theme.accent} />
                            ) : (
                              <Ionicons
                                name={paused ? 'play' : 'pause'}
                                size={15}
                                color={paused ? theme.gruvGreen : theme.text}
                              />
                            )}
                          </Pressable>
                          <Pressable
                            onPress={() => handleDeleteTorrent(t)}
                            disabled={busy}
                            style={({ pressed }) => [
                              styles.qbitToggleBtn,
                              {
                                backgroundColor: theme.dangerSoft,
                                borderColor: 'rgba(255,69,58,0.35)',
                                opacity: busy ? 0.5 : pressed ? 0.75 : 1,
                              },
                            ]}
                          >
                            <Ionicons
                              name="trash-outline"
                              size={15}
                              color={theme.gruvRed}
                            />
                          </Pressable>
                        </View>
                      </View>
                      <AnimatedBar pct={pct} color={barColor} height={4} />
                    </View>
                  );
                })
              )}
            </GlassCard>
          </ScrollView>

          {/* ==================== PAGE 4: SEGURIDAD ==================== */}
          <ScrollView
            style={{ width: pageWidth }}
            contentContainerStyle={[
              styles.pageContent,
              { paddingBottom: bottomInset + 24 },
            ]}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => loadData(true)}
                tintColor={theme.accent}
              />
            }
          >
            {/* Anomalías Pill */}
            <View
              style={[
                styles.anomalyPill,
                {
                  backgroundColor:
                    anomaliesCount > 0 ? theme.dangerSoft : theme.successSoft,
                  borderColor:
                    anomaliesCount > 0
                      ? 'rgba(251, 73, 52, 0.35)'
                      : 'rgba(184, 187, 38, 0.35)',
                },
              ]}
            >
              <View
                style={[
                  styles.statusDot,
                  {
                    backgroundColor:
                      anomaliesCount > 0 ? theme.gruvRed : theme.gruvGreen,
                  },
                ]}
              />
              <Text
                style={[
                  styles.anomalyPillText,
                  {
                    color: anomaliesCount > 0 ? theme.gruvRed : theme.gruvGreen,
                  },
                ]}
              >
                {anomaliesCount > 0
                  ? `${anomaliesCount} anomalías activas`
                  : 'Sin anomalías activas'}
              </Text>
            </View>

            {/* Clean Interactive 2x2 Hairline Grid: Wazuh, Suricata, ClamAV, Fail2ban */}
            <GlassCard radius={20} contentStyle={styles.groupedCard}>
              <View style={styles.secGridRow}>
                {/* Wazuh */}
                <Pressable
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setInspectSheet('wazuh');
                  }}
                  style={({ pressed }) => [
                    styles.secGridCell,
                    {
                      borderRightWidth: StyleSheet.hairlineWidth,
                      borderRightColor: theme.separator,
                      opacity: pressed ? 0.72 : 1,
                    },
                  ]}
                >
                  <View style={styles.secTop}>
                    <Text style={[styles.secTitle, { color: theme.text }]}>
                      Wazuh
                    </Text>
                    <View
                      style={[
                        styles.statusDot,
                        {
                          backgroundColor:
                            (seg?.wazuh?.n_graves_nuevas ?? 0) > 0
                              ? theme.gruvRed
                              : seg?.wazuh?.ok
                                ? theme.gruvGreen
                                : theme.gruvYellow,
                        },
                      ]}
                    />
                  </View>
                  <Text style={[styles.secBig, { color: theme.text }]}>
                    CIS {seg?.wazuh?.cis ?? '—'}
                  </Text>
                  <Text style={[styles.secMeta, { color: theme.textTertiary }]}>
                    24h: {seg?.wazuh?.total_24h ?? 0} · Toca detalle ›
                  </Text>
                </Pressable>

                {/* Suricata */}
                <Pressable
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setInspectSheet('suricata');
                  }}
                  style={({ pressed }) => [
                    styles.secGridCell,
                    { opacity: pressed ? 0.72 : 1 },
                  ]}
                >
                  <View style={styles.secTop}>
                    <Text style={[styles.secTitle, { color: theme.text }]}>
                      Suricata
                    </Text>
                    <View
                      style={[
                        styles.statusDot,
                        {
                          backgroundColor:
                            (seg?.suricata?.n_graves_nuevas ?? 0) > 0
                              ? theme.gruvRed
                              : theme.gruvGreen,
                        },
                      ]}
                    />
                  </View>
                  <Text style={[styles.secBig, { color: theme.text }]}>
                    {seg?.suricata?.reglas
                      ? `${(seg.suricata.reglas / 1000).toFixed(1)}k reglas`
                      : '—'}
                  </Text>
                  <Text style={[styles.secMeta, { color: theme.textTertiary }]}>
                    24h: {seg?.suricata?.total_24h ?? 0} · Toca detalle ›
                  </Text>
                </Pressable>
              </View>

              <View
                style={[
                  styles.secGridRow,
                  {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: theme.separator,
                  },
                ]}
              >
                {/* ClamAV */}
                <Pressable
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setInspectSheet('clamav');
                  }}
                  style={({ pressed }) => [
                    styles.secGridCell,
                    {
                      borderRightWidth: StyleSheet.hairlineWidth,
                      borderRightColor: theme.separator,
                      opacity: pressed ? 0.72 : 1,
                    },
                  ]}
                >
                  <View style={styles.secTop}>
                    <Text style={[styles.secTitle, { color: theme.text }]}>
                      ClamAV
                    </Text>
                    <View
                      style={[
                        styles.statusDot,
                        {
                          backgroundColor:
                            (seg?.antivirus?.n_infectados ?? 0) > 0
                              ? theme.gruvRed
                              : seg?.antivirus?.ok
                                ? theme.gruvGreen
                                : theme.gruvYellow,
                        },
                      ]}
                    />
                  </View>
                  <Text style={[styles.secBig, { color: theme.text }]}>
                    {seg?.antivirus?.n_infectados ?? 0} infect.
                  </Text>
                  <Text style={[styles.secMeta, { color: theme.textTertiary }]}>
                    {seg?.antivirus?.archivos ?? 0} archivos · Detalle ›
                  </Text>
                </Pressable>

                {/* Fail2ban */}
                <Pressable
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setInspectSheet('fail2ban');
                  }}
                  style={({ pressed }) => [
                    styles.secGridCell,
                    { opacity: pressed ? 0.72 : 1 },
                  ]}
                >
                  <View style={styles.secTop}>
                    <Text style={[styles.secTitle, { color: theme.text }]}>
                      Fail2ban
                    </Text>
                    <View
                      style={[
                        styles.statusDot,
                        {
                          backgroundColor:
                            (seg?.fail2ban_sshd?.activos ?? 0) > 0
                              ? theme.gruvYellow
                              : theme.gruvGreen,
                        },
                      ]}
                    />
                  </View>
                  <Text style={[styles.secBig, { color: theme.text }]}>
                    {seg?.fail2ban_sshd?.activos ?? 0} activos
                  </Text>
                  <Text style={[styles.secMeta, { color: theme.textTertiary }]}>
                    {seg?.fail2ban_sshd?.totales ?? 0} bans · Detalle ›
                  </Text>
                </Pressable>
              </View>
            </GlassCard>

            {/* Detalle Wazuh & Suricata (español y espaciado limpio) */}
            {(seg?.wazuh || seg?.suricata || seg?.antivirus) && (
              <View style={styles.sectionBlock}>
                <Text style={[styles.groupTitle, { color: theme.textTertiary }]}>
                  DETALLE DE SEGURIDAD (24H)
                </Text>
                <GlassCard radius={20} contentStyle={styles.groupedCard}>
                  {seg?.wazuh && (
                    <View style={styles.secDetailBlock}>
                      <View style={styles.metricRowHeader}>
                        <Text style={[styles.taskName, { color: theme.text }]}>
                          Wazuh {seg.wazuh.version ?? ''}
                        </Text>
                        <View
                          style={[
                            styles.okBadge,
                            { backgroundColor: theme.successSoft },
                          ]}
                        >
                          <Text
                            style={[
                              styles.okBadgeText,
                              { color: theme.gruvGreen },
                            ]}
                          >
                            {seg.wazuh.agentes?.[0]?.estado === 'Active'
                              ? 'Activo'
                              : seg.wazuh.agentes?.[0]?.estado || 'Activo'}
                          </Text>
                        </View>
                      </View>
                      <Text style={[styles.secDetailSub, { color: theme.textSecondary }]}>
                        Leves: {seg.wazuh.por_nivel?.leves ?? 0}  ·  Medias:{' '}
                        {seg.wazuh.por_nivel?.medias ?? 0}  ·  Graves:{' '}
                        {seg.wazuh.por_nivel?.graves ?? 0}
                      </Text>
                      {(seg.wazuh.frecuentes ?? []).slice(0, 3).map((f, i) => (
                        <View key={`w-${i}`} style={styles.secRuleRow}>
                          <Text
                            style={[styles.secRuleLine, { color: theme.textTertiary }]}
                            numberOfLines={1}
                          >
                            {translateSecurityRule(f.regla)}
                          </Text>
                          <Text style={[styles.secRuleCount, { color: theme.textSecondary }]}>
                            ×{f.n ?? 0}
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}

                  {seg?.suricata && (
                    <View
                      style={[
                        styles.secDetailBlock,
                        {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: theme.separator,
                        },
                      ]}
                    >
                      <View style={styles.metricRowHeader}>
                        <Text style={[styles.taskName, { color: theme.text }]}>
                          Suricata IDS
                        </Text>
                        <Text style={[styles.secDetailSub, { color: theme.textSecondary }]}>
                          Alta: {seg.suricata.por_gravedad?.['1'] ?? 0} · Media:{' '}
                          {seg.suricata.por_gravedad?.['2'] ?? 0} · Baja:{' '}
                          {seg.suricata.por_gravedad?.['3'] ?? 0}
                        </Text>
                      </View>
                      {(seg.suricata.frecuentes ?? []).slice(0, 3).map((f, i) => (
                        <View key={`s-${i}`} style={styles.secRuleRow}>
                          <Text
                            style={[styles.secRuleLine, { color: theme.textTertiary }]}
                            numberOfLines={1}
                          >
                            {translateSecurityRule(f.firma)}
                          </Text>
                          <Text style={[styles.secRuleCount, { color: theme.textSecondary }]}>
                            ×{f.n ?? 0}
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}

                  {seg?.antivirus && (
                    <View
                      style={[
                        styles.secDetailBlock,
                        {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: theme.separator,
                        },
                      ]}
                    >
                      <View style={styles.metricRowHeader}>
                        <Text style={[styles.taskName, { color: theme.text }]}>
                          Antivirus ClamAV
                        </Text>
                        <Text style={[styles.secDetailSub, { color: theme.gruvGreen }]}>
                          {seg.antivirus.duracion ? `Escaneo en ${seg.antivirus.duracion}s` : 'Limpio'}
                        </Text>
                      </View>
                      <Text
                        style={[styles.secDetailSub, { color: theme.textTertiary }]}
                        numberOfLines={2}
                      >
                        {seg.antivirus.archivos ?? 0} archivos revisados ·{' '}
                        {seg.antivirus.n_infectados ?? 0} infectados ·{' '}
                        {seg.antivirus.errores ?? 0} errores
                      </Text>
                    </View>
                  )}
                </GlassCard>
              </View>
            )}

            {/* Tareas automáticas */}
            {systemdEntries.length > 0 && (
              <View style={styles.sectionBlock}>
                <Text
                  style={[styles.groupTitle, { color: theme.textTertiary }]}
                >
                  TAREAS AUTOMÁTICAS
                </Text>
                <GlassCard radius={20} contentStyle={styles.groupedCard}>
                  {systemdEntries.map(([rawName, info], idx) => {
                    const ok =
                      info.estado === 'active' || info.resultado === 'success';
                    return (
                      <View
                        key={rawName}
                        style={[
                          styles.taskRow,
                          idx > 0 && {
                            borderTopWidth: StyleSheet.hairlineWidth,
                            borderTopColor: theme.separator,
                          },
                        ]}
                      >
                        <View style={{ flex: 1 }}>
                          <Text
                            style={[styles.taskName, { color: theme.text }]}
                            numberOfLines={1}
                          >
                            {formatSystemdName(rawName)}
                          </Text>
                          {info.ultima_salida ? (
                            <Text
                              style={[styles.secMeta, { color: theme.textTertiary }]}
                              numberOfLines={1}
                            >
                              Última: {info.ultima_salida}
                            </Text>
                          ) : null}
                        </View>
                        <View
                          style={[
                            styles.okBadge,
                            {
                              backgroundColor: ok
                                ? theme.successSoft
                                : theme.warningSoft,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.okBadgeText,
                              {
                                color: ok ? theme.gruvGreen : theme.gruvYellow,
                              },
                            ]}
                          >
                            {ok ? 'OK' : info.estado || 'REV'}
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                </GlassCard>
              </View>
            )}

            {/* Auditoría reciente */}
            <View style={styles.sectionBlock}>
              <Text style={[styles.groupTitle, { color: theme.textTertiary }]}>
                AUDITORÍA RECIENTE
              </Text>
              <GlassCard radius={20} contentStyle={styles.groupedCard}>
                {audit.length === 0 ? (
                  <View style={styles.emptyPad}>
                    <Text
                      style={[styles.emptyText, { color: theme.textSecondary }]}
                    >
                      Sin eventos registrados.
                    </Text>
                  </View>
                ) : (
                  audit.slice(0, 6).map((entry, idx) => (
                    <View
                      key={entry.id}
                      style={[
                        styles.auditRow,
                        idx > 0 && {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: theme.separator,
                        },
                      ]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[styles.auditAction, { color: theme.text }]}
                          numberOfLines={1}
                        >
                          {entry.action} · {entry.target}
                        </Text>
                        <Text
                          style={[
                            styles.auditMeta,
                            { color: theme.textTertiary },
                          ]}
                          numberOfLines={1}
                        >
                          {entry.result}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.auditTime,
                          { color: theme.textTertiary },
                        ]}
                      >
                        {entry.created_at.slice(11, 16)}
                      </Text>
                    </View>
                  ))
                )}
              </GlassCard>
            </View>
          </ScrollView>
        </Animated.ScrollView>
      )}

      {/* All Shortcuts Sheet Modal */}
      <GlassSheetModal
        visible={allShortcutsOpen}
        scrollEnabled={!shortcutDragging}
        onClose={() => {
          setShortcutDragging(false);
          if (reordering) {
            toggleReorderMode();
          }
          setAllShortcutsOpen(false);
        }}
        title="Todos los accesos"
        subtitle={
          reordering
            ? 'Arrastra los iconos · Los 8 primeros aparecen en Resumen'
            : `${orderedServices.length} servicios disponibles`
        }
      >
        <View style={styles.sheetReorderBar}>
          <Text style={[styles.sheetReorderHint, { color: theme.textSecondary }]}>
            {reordering
              ? 'Mantén y arrastra cualquier icono'
              : 'Personaliza los 8 accesos de Resumen'}
          </Text>
          <Pressable
            onPress={toggleReorderMode}
            disabled={savingOrder}
            hitSlop={6}
            style={({ pressed }) => [
              styles.reorderPill,
              reordering
                ? {
                    backgroundColor: theme.accent,
                    borderColor: theme.accent,
                  }
                : {
                    backgroundColor: theme.glassFillSubtle,
                    borderColor: theme.glassBorder,
                  },
              pressed && { opacity: 0.78, transform: [{ scale: 0.96 }] },
            ]}
          >
            <Ionicons
              name={reordering ? 'checkmark' : 'swap-horizontal'}
              size={12}
              color={reordering ? theme.accentText : theme.textSecondary}
            />
            <Text
              style={[
                styles.reorderPillText,
                {
                  color: reordering ? theme.accentText : theme.textSecondary,
                },
              ]}
            >
              {reordering ? 'Listo' : 'Reordenar'}
            </Text>
          </Pressable>
        </View>

        {reordering ? (
          <View style={styles.sheetAccessGroup}>
            <Text style={[styles.groupTitle, { color: theme.accent }]}>
              ARRASTRA PARA ORDENAR (TOP 8 EN RESUMEN)
            </Text>
            <DraggableShortcutGrid
              items={orderedServices}
              reordering={true}
              showTop8Highlight={true}
              onOrderChange={(names) => handleDragOrderChange(names, false)}
              onPressService={handleOpenService}
              onDragStateChange={setShortcutDragging}
            />
          </View>
        ) : (
          services.map((group) => (
            <View key={group.grupo} style={styles.sheetAccessGroup}>
              <Text style={[styles.groupTitle, { color: theme.textTertiary }]}>
                {group.grupo.toUpperCase()}
              </Text>
              <View style={styles.shortcutsGrid}>
                {group.servicios.map((s) => (
                  <Pressable
                    key={`${group.grupo}-${s.nombre}`}
                    onPress={() => {
                      Haptics.impactAsync(
                        Haptics.ImpactFeedbackStyle.Light
                      ).catch(() => {});
                      handleOpenService(s);
                    }}
                    style={({ pressed }) => [
                      styles.shortcutCell,
                      pressed && { opacity: 0.72, transform: [{ scale: 0.94 }] },
                    ]}
                  >
                    <View
                      style={[
                        styles.shortcutTile,
                        {
                          backgroundColor: theme.isDark
                            ? 'rgba(20, 20, 25, 0.85)'
                            : 'rgba(0, 0, 0, 0.04)',
                          borderColor: theme.glassBorder,
                        },
                      ]}
                    >
                      <ServiceIcon name={s.nombre} size={30} />
                    </View>
                    <Text
                      style={[
                        styles.shortcutLabel,
                        { color: theme.textSecondary },
                      ]}
                      numberOfLines={1}
                    >
                      {s.nombre}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ))
        )}
      </GlassSheetModal>

      {/* Container Detail & Action Sheet */}
      <GlassSheetModal
        visible={Boolean(selectedContainer)}
        onClose={closeContainerSheet}
        title={selectedContainer?.nombre ?? 'Contenedor'}
        subtitle={
          selectedContainer
            ? `${selectedContainer.estado}${selectedContainer.detalle ? ` · ${selectedContainer.detalle}` : ''}`
            : undefined
        }
      >
        {selectedContainer && (
          <>
            <View
              style={[
                styles.sheetInfoGrid,
                {
                  backgroundColor: theme.glassFillSubtle,
                  borderColor: theme.glassBorderSubtle,
                },
              ]}
            >
              <View style={styles.sheetInfoRow}>
                <Text
                  style={[styles.sheetInfoLabel, { color: theme.textTertiary }]}
                >
                  Estado
                </Text>
                <Text
                  style={[
                    styles.sheetInfoVal,
                    {
                      color: isContainerIssue(selectedContainer)
                        ? theme.gruvRed
                        : theme.gruvGreen,
                    },
                  ]}
                >
                  {selectedContainer.estado}
                </Text>
              </View>
              <View style={styles.sheetInfoRow}>
                <Text
                  style={[styles.sheetInfoLabel, { color: theme.textTertiary }]}
                >
                  CPU
                </Text>
                <Text style={[styles.sheetInfoVal, { color: theme.text }]}>
                  {selectedContainer.cpu !== undefined &&
                  selectedContainer.cpu !== ''
                    ? String(selectedContainer.cpu)
                    : '—'}
                </Text>
              </View>
              <View style={styles.sheetInfoRow}>
                <Text
                  style={[styles.sheetInfoLabel, { color: theme.textTertiary }]}
                >
                  RAM
                </Text>
                <Text style={[styles.sheetInfoVal, { color: theme.text }]}>
                  {selectedContainer.mem || '—'}
                </Text>
              </View>
              <View style={styles.sheetInfoRow}>
                <Text
                  style={[styles.sheetInfoLabel, { color: theme.textTertiary }]}
                >
                  Uptime / Detalle
                </Text>
                <Text
                  style={[styles.sheetInfoVal, { color: theme.text }]}
                  numberOfLines={2}
                >
                  {selectedContainer.detalle || '—'}
                </Text>
              </View>
            </View>

            {pendingAction ? (
              <View
                style={[
                  styles.confirmBox,
                  {
                    backgroundColor: theme.glassFillSubtle,
                    borderColor: theme.glassBorder,
                  },
                ]}
              >
                <Text style={[styles.confirmText, { color: theme.text }]}>
                  ¿Confirmar{' '}
                  {pendingAction === 'restart'
                    ? 'reiniciar'
                    : pendingAction === 'stop'
                      ? 'parar'
                      : 'arrancar'}{' '}
                  {selectedContainer.nombre}?
                </Text>
                <View style={styles.confirmRow}>
                  <GlassButton
                    label="Cancelar"
                    variant="glass"
                    compact
                    disabled={actionBusy}
                    onPress={() => setPendingAction(null)}
                    style={{ flex: 1 }}
                  />
                  <GlassButton
                    label={actionBusy ? 'Ejecutando...' : 'Confirmar'}
                    variant={
                      pendingAction === 'stop'
                        ? 'danger'
                        : pendingAction === 'start'
                          ? 'success'
                          : 'primary'
                    }
                    compact
                    disabled={actionBusy}
                    onPress={() => executeContainerAction(pendingAction)}
                    style={{ flex: 1 }}
                  />
                </View>
              </View>
            ) : (
              <View style={styles.sheetActionRow}>
                <GlassButton
                  label="Reiniciar"
                  icon="refresh"
                  variant="primary"
                  compact
                  disabled={actionBusy}
                  onPress={() => {
                    setActionResult(null);
                    setPendingAction('restart');
                  }}
                  style={{ flex: 1 }}
                />
                <GlassButton
                  label="Parar"
                  icon="stop"
                  variant="danger"
                  compact
                  disabled={actionBusy}
                  onPress={() => {
                    setActionResult(null);
                    setPendingAction('stop');
                  }}
                  style={{ flex: 1 }}
                />
                <GlassButton
                  label="Arrancar"
                  icon="play"
                  variant="success"
                  compact
                  disabled={actionBusy}
                  onPress={() => {
                    setActionResult(null);
                    setPendingAction('start');
                  }}
                  style={{ flex: 1 }}
                />
              </View>
            )}

            {actionResult && (
              <View
                style={[
                  styles.resultBox,
                  {
                    backgroundColor: actionResult.ok
                      ? theme.successSoft
                      : theme.dangerSoft,
                    borderColor: actionResult.ok
                      ? 'rgba(184, 187, 38, 0.35)'
                      : 'rgba(251, 73, 52, 0.35)',
                  },
                ]}
              >
                <Ionicons
                  name={actionResult.ok ? 'checkmark-circle' : 'alert-circle'}
                  size={18}
                  color={actionResult.ok ? theme.gruvGreen : theme.gruvRed}
                />
                <Text style={[styles.resultText, { color: theme.text }]}>
                  {actionResult.text}
                </Text>
              </View>
            )}
          </>
        )}
      </GlassSheetModal>

      {/* Deep Inspection Sheet (Rendimiento, Seguridad, API IA) */}
      <GlassSheetModal
        visible={inspectSheet !== null}
        onClose={() => setInspectSheet(null)}
        title={
          inspectSheet === 'perf'
            ? 'Rendimiento y Temperaturas'
            : inspectSheet === 'wazuh'
              ? `Wazuh ${seg?.wazuh?.version ?? ''}`
              : inspectSheet === 'suricata'
                ? 'Suricata IDS'
                : inspectSheet === 'clamav'
                  ? 'Antivirus ClamAV'
                  : inspectSheet === 'fail2ban'
                    ? 'Fail2ban SSH'
                    : 'Estado API IA'
        }
        subtitle={
          inspectSheet === 'perf'
            ? 'Telemetría detallada en tiempo real del homelab'
            : inspectSheet === 'wazuh'
              ? `CIS ${seg?.wazuh?.cis ?? '—'} · ${seg?.wazuh?.total_24h ?? 0} eventos en 24h`
              : inspectSheet === 'suricata'
                ? `${seg?.suricata?.reglas ? `${(seg.suricata.reglas / 1000).toFixed(1)}k reglas` : ''} · ${seg?.suricata?.total_24h ?? 0} alertas en 24h`
                : inspectSheet === 'clamav'
                  ? `${seg?.antivirus?.archivos ?? 0} archivos revisados`
                  : inspectSheet === 'fail2ban'
                    ? 'Protección activa contra fuerza bruta SSH'
                    : aiStatus?.active_model || 'Motor IA'
        }
      >
        {inspectSheet === 'perf' ? (
          <View style={styles.inspectBody}>
            {/* Hero KPI Summary Strip */}
            <View style={styles.perfKpiRow}>
              {(
                [
                  {
                    key: 'ram',
                    label: 'RAM',
                    value: ramTotal ? `${Math.round(ramPct)}%` : '—',
                    status: !ramTotal
                      ? 'Sin datos'
                      : ramPct >= 90
                        ? 'Crítico'
                        : ramPct >= 75
                          ? 'Elevado'
                          : 'Normal',
                    color:
                      ramPct >= 90
                        ? theme.danger
                        : ramPct >= 75
                          ? theme.warning
                          : theme.accent,
                    icon: 'hardware-chip-outline' as const,
                  },
                  {
                    key: 'cpu',
                    label: 'CPU',
                    value:
                      cpuTemp != null && Number.isFinite(cpuTemp) && cpuTemp > 0
                        ? `${Math.round(cpuTemp)}°`
                        : '—',
                    status:
                      cpuTemp == null || !Number.isFinite(cpuTemp) || cpuTemp <= 0
                        ? 'Sin sensor'
                        : cpuTemp >= 80
                          ? 'Alto'
                          : cpuTemp >= 65
                            ? 'Templado'
                            : 'Óptimo',
                    color:
                      cpuTemp == null || !Number.isFinite(cpuTemp) || cpuTemp <= 0
                        ? theme.textTertiary
                        : cpuTemp >= 80
                          ? theme.danger
                          : cpuTemp >= 65
                            ? theme.warning
                            : theme.success,
                    icon: 'thermometer-outline' as const,
                  },
                  {
                    key: 'gpu',
                    label: 'GPU',
                    value:
                      gpu?.temp_c != null && Number.isFinite(gpu.temp_c) && gpu.temp_c > 0
                        ? `${Math.round(gpu.temp_c)}°`
                        : '—',
                    status:
                      gpu?.temp_c == null || gpu.temp_c <= 0
                        ? 'Sin sensor'
                        : gpu.temp_c >= 80
                          ? 'Alto'
                          : gpu.temp_c >= 65
                            ? 'Templado'
                            : 'Óptimo',
                    color:
                      gpu?.temp_c == null || gpu.temp_c <= 0
                        ? theme.textTertiary
                        : gpu.temp_c >= 80
                          ? theme.danger
                          : gpu.temp_c >= 65
                            ? theme.warning
                            : theme.success,
                    icon: 'desktop-outline' as const,
                  },
                ] as const
              ).map((kpi) => (
                <View
                  key={kpi.key}
                  style={[
                    styles.perfKpiCard,
                    {
                      backgroundColor: theme.glassFillSubtle,
                      borderColor: theme.glassBorderSubtle,
                    },
                  ]}
                >
                  <View style={styles.perfKpiHead}>
                    <Ionicons name={kpi.icon} size={13} color={kpi.color} />
                    <Text style={[styles.perfKpiLabel, { color: theme.textTertiary }]}>
                      {kpi.label}
                    </Text>
                  </View>
                  <Text style={[styles.perfKpiValue, { color: theme.text }]}>
                    {kpi.value}
                  </Text>
                  <View style={styles.perfKpiStatusRow}>
                    <View
                      style={[styles.perfStatusDot, { backgroundColor: kpi.color }]}
                    />
                    <Text
                      numberOfLines={1}
                      style={[styles.perfKpiStatus, { color: theme.textSecondary }]}
                    >
                      {kpi.status}
                    </Text>
                  </View>
                </View>
              ))}
            </View>

            {/* Memoria & Swap */}
            <View
              style={[
                styles.perfSectionCard,
                {
                  backgroundColor: theme.glassFillSubtle,
                  borderColor: theme.glassBorderSubtle,
                },
              ]}
            >
              <View style={styles.perfSectionHead}>
                <Text style={[styles.perfSectionTitle, { color: theme.textTertiary }]}>
                  MEMORIA
                </Text>
                {ramTotal > 0 ? (
                  <Text style={[styles.perfSectionMeta, { color: theme.textSecondary }]}>
                    {mibToGb(Math.max(0, ramTotal - ramUsed))} libres
                  </Text>
                ) : null}
              </View>

              <View style={styles.perfMetricBlock}>
                <View style={styles.metricRowHeader}>
                  <Text style={[styles.perfRowLabel, { color: theme.text }]}>
                    RAM principal
                  </Text>
                  <View style={styles.perfValueBadgeRow}>
                    <Text style={[styles.metricValue, { color: theme.textSecondary }]}>
                      {ramTotal ? `${mibToGb(ramUsed)} / ${mibToGb(ramTotal)}` : '—'}
                    </Text>
                    <View
                      style={[
                        styles.perfPctPill,
                        {
                          backgroundColor:
                            ramPct >= 90
                              ? theme.dangerSoft
                              : ramPct >= 75
                                ? theme.warningSoft
                                : theme.accentSoft,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.perfPctPillText,
                          {
                            color:
                              ramPct >= 90
                                ? theme.danger
                                : ramPct >= 75
                                  ? theme.warning
                                  : theme.accent,
                          },
                        ]}
                      >
                        {Math.round(ramPct)}%
                      </Text>
                    </View>
                  </View>
                </View>
                <View style={[styles.perfBarTrack, { backgroundColor: theme.separator }]}>
                  <View
                    style={[
                      styles.perfBarFill,
                      {
                        width: `${Math.max(3, Math.round(ramPct))}%`,
                        backgroundColor:
                          ramPct >= 90
                            ? theme.danger
                            : ramPct >= 75
                              ? theme.warning
                              : theme.accent,
                      },
                    ]}
                  />
                </View>
              </View>

              {swapTotal > 0 && (
                <>
                  <View style={[styles.rowDivider, { backgroundColor: theme.separator }]} />
                  <View style={styles.perfMetricBlock}>
                    <View style={styles.metricRowHeader}>
                      <Text style={[styles.perfRowLabel, { color: theme.text }]}>Swap</Text>
                      <View style={styles.perfValueBadgeRow}>
                        <Text style={[styles.metricValue, { color: theme.textSecondary }]}>
                          {`${mibToGb(swapUsed)} / ${mibToGb(swapTotal)}`}
                        </Text>
                        <Text style={[styles.perfMutedPct, { color: theme.textTertiary }]}>
                          {Math.round(swapPct)}%
                        </Text>
                      </View>
                    </View>
                    <View style={[styles.perfBarTrack, { backgroundColor: theme.separator }]}>
                      <View
                        style={[
                          styles.perfBarFill,
                          {
                            width: `${swapPct > 0 ? Math.max(2, Math.round(swapPct)) : 0}%`,
                            backgroundColor:
                              swapPct >= 80 ? theme.danger : theme.gruvYellow,
                          },
                        ]}
                      />
                    </View>
                  </View>
                </>
              )}
            </View>

            {/* Carga CPU */}
            {snap?.host?.load_avg && snap.host.load_avg.length > 0 && (
              <View
                style={[
                  styles.perfSectionCard,
                  {
                    backgroundColor: theme.glassFillSubtle,
                    borderColor: theme.glassBorderSubtle,
                  },
                ]}
              >
                <View style={styles.perfSectionHead}>
                  <Text style={[styles.perfSectionTitle, { color: theme.textTertiary }]}>
                    CARGA CPU
                  </Text>
                  <Text style={[styles.perfSectionMeta, { color: theme.textSecondary }]}>
                    {(snap.host.load_avg[0] ?? 0) >= 3.4
                      ? 'Exigente'
                      : (snap.host.load_avg[0] ?? 0) >= 2.0
                        ? 'Moderada'
                        : 'Holgada'}
                  </Text>
                </View>

                <View style={styles.perfLoadCols}>
                  {(['1 min', '5 min', '15 min'] as const).map((lbl, i) => {
                    const val = snap.host?.load_avg?.[i] ?? 0;
                    const pct = clampPct((val / 4) * 100);
                    const barColor =
                      pct >= 85
                        ? theme.danger
                        : pct >= 60
                          ? theme.warning
                          : theme.success;
                    return (
                      <View key={lbl} style={styles.perfLoadCol}>
                        <Text style={[styles.perfLoadVal, { color: theme.text }]}>
                          {val.toFixed(2)}
                        </Text>
                        <View
                          style={[
                            styles.perfLoadTrack,
                            { backgroundColor: theme.separator },
                          ]}
                        >
                          <View
                            style={[
                              styles.perfLoadFill,
                              {
                                height: `${Math.max(10, Math.round(pct))}%`,
                                backgroundColor: barColor,
                              },
                            ]}
                          />
                        </View>
                        <Text style={[styles.perfLoadLbl, { color: theme.textTertiary }]}>
                          {lbl}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            )}

            {/* Sensores térmicos */}
            {(snap?.temperaturas ?? []).length > 0 && (
              <View
                style={[
                  styles.perfSectionCard,
                  {
                    backgroundColor: theme.glassFillSubtle,
                    borderColor: theme.glassBorderSubtle,
                  },
                ]}
              >
                <View style={styles.perfSectionHead}>
                  <Text style={[styles.perfSectionTitle, { color: theme.textTertiary }]}>
                    SENSORES TÉRMICOS
                  </Text>
                  <Text style={[styles.perfSectionMeta, { color: theme.textTertiary }]}>
                    Umbral 80 °C
                  </Text>
                </View>

                {(snap?.temperaturas ?? []).map((t, idx) => {
                  const pct = clampPct((t.celsius / 95) * 100);
                  const tempColor =
                    t.celsius >= 80
                      ? theme.danger
                      : t.celsius >= 65
                        ? theme.warning
                        : theme.success;
                  const low = t.sensor.toLowerCase();
                  const friendly = low.includes('nvme') || low.includes('ssd')
                    ? 'Almacenamiento NVMe'
                    : low.includes('tctl') || low.includes('tdie') || low.includes('core') || low.includes('package') || low.includes('cpu') || low.includes('k10')
                      ? 'Procesador'
                      : low.includes('gpu') || low.includes('edge') || low.includes('junction')
                        ? 'Gráfica'
                        : low.includes('acpi') || low.includes('board') || low.includes('pch')
                          ? 'Placa base'
                          : t.sensor;
                  return (
                    <React.Fragment key={t.sensor}>
                      {idx > 0 ? (
                        <View
                          style={[styles.rowDivider, { backgroundColor: theme.separator }]}
                        />
                      ) : null}
                      <View style={styles.perfSensorRow}>
                        <View style={styles.perfSensorInfo}>
                          <Text
                            numberOfLines={1}
                            style={[styles.perfRowLabel, { color: theme.text }]}
                          >
                            {friendly}
                          </Text>
                          {friendly !== t.sensor ? (
                            <Text
                              numberOfLines={1}
                              style={[styles.perfSensorKey, { color: theme.textTertiary }]}
                            >
                              {t.sensor}
                            </Text>
                          ) : null}
                          <View style={styles.perfSegmentRow}>
                            {Array.from({ length: 14 }, (_, segIdx) => (
                              <View
                                key={segIdx}
                                style={[
                                  styles.perfSegmentCell,
                                  {
                                    backgroundColor:
                                      segIdx < Math.round((pct / 100) * 14)
                                        ? tempColor
                                        : theme.separator,
                                  },
                                ]}
                              />
                            ))}
                          </View>
                        </View>
                        <View
                          style={[
                            styles.perfTempPill,
                            {
                              backgroundColor: `${tempColor}1F`,
                              borderColor: `${tempColor}45`,
                            },
                          ]}
                        >
                          <Text style={[styles.perfTempPillText, { color: tempColor }]}>
                            {Math.round(t.celsius)}°C
                          </Text>
                        </View>
                      </View>
                    </React.Fragment>
                  );
                })}
              </View>
            )}

            {/* GPU dedicada */}
            {gpu && (
              <View
                style={[
                  styles.perfSectionCard,
                  {
                    backgroundColor: theme.glassFillSubtle,
                    borderColor: theme.glassBorderSubtle,
                  },
                ]}
              >
                <View style={styles.perfSectionHead}>
                  <Text style={[styles.perfSectionTitle, { color: theme.textTertiary }]}>
                    TARJETA GRÁFICA
                  </Text>
                  <View
                    style={[
                      styles.perfTempPill,
                      {
                        backgroundColor: `${
                          (gpu.temp_c ?? 0) >= 80
                            ? theme.danger
                            : (gpu.temp_c ?? 0) >= 65
                              ? theme.warning
                              : theme.success
                        }1F`,
                        borderColor: `${
                          (gpu.temp_c ?? 0) >= 80
                            ? theme.danger
                            : (gpu.temp_c ?? 0) >= 65
                              ? theme.warning
                              : theme.success
                        }45`,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.perfTempPillText,
                        {
                          color:
                            (gpu.temp_c ?? 0) >= 80
                              ? theme.danger
                              : (gpu.temp_c ?? 0) >= 65
                                ? theme.warning
                                : theme.success,
                        },
                      ]}
                    >
                      {gpu.temp_c != null ? `${Math.round(gpu.temp_c)}°C` : '—'}
                    </Text>
                  </View>
                </View>

                <Text
                  numberOfLines={1}
                  style={[styles.perfGpuModel, { color: theme.text }]}
                >
                  {formatGpuShortName(gpu.modelo)}
                </Text>

                {(gpu.vram_total_mib ?? 0) > 0 && (
                  <View style={styles.perfMetricBlock}>
                    <View style={styles.metricRowHeader}>
                      <Text style={[styles.perfRowLabel, { color: theme.textSecondary }]}>
                        Memoria VRAM
                      </Text>
                      <Text style={[styles.metricValue, { color: theme.text }]}>
                        {`${mibToGb(gpu.vram_usada_mib ?? 0)} / ${mibToGb(gpu.vram_total_mib ?? 0)} (${Math.round(gpuVramPct)}%)`}
                      </Text>
                    </View>
                    <View style={[styles.perfBarTrack, { backgroundColor: theme.separator }]}>
                      <View
                        style={[
                          styles.perfBarFill,
                          {
                            width: `${gpuVramPct > 0 ? Math.max(3, Math.round(gpuVramPct)) : 0}%`,
                            backgroundColor:
                              gpuVramPct >= 90 ? theme.danger : theme.accent,
                          },
                        ]}
                      />
                    </View>
                  </View>
                )}
              </View>
            )}
          </View>
        ) : inspectSheet === 'wazuh' ? (
          <View style={styles.inspectBody}>
            <Text style={[styles.secDetailSub, { color: theme.textSecondary }]}>
              Leves: {seg?.wazuh?.por_nivel?.leves ?? 0}  ·  Medias:{' '}
              {seg?.wazuh?.por_nivel?.medias ?? 0}  ·  Graves:{' '}
              {seg?.wazuh?.por_nivel?.graves ?? 0}
            </Text>
            {(seg?.wazuh?.frecuentes ?? []).map((f, i) => (
              <View key={`dw-${i}`} style={styles.secRuleRow}>
                <Text style={[styles.secRuleLine, { color: theme.text }]}>
                  {translateSecurityRule(f.regla)}
                </Text>
                <Text style={[styles.secRuleCount, { color: theme.accent }]}>
                  ×{f.n ?? 0}
                </Text>
              </View>
            ))}
          </View>
        ) : inspectSheet === 'suricata' ? (
          <View style={styles.inspectBody}>
            <Text style={[styles.secDetailSub, { color: theme.textSecondary }]}>
              Alta: {seg?.suricata?.por_gravedad?.['1'] ?? 0}  ·  Media:{' '}
              {seg?.suricata?.por_gravedad?.['2'] ?? 0}  ·  Baja:{' '}
              {seg?.suricata?.por_gravedad?.['3'] ?? 0}
            </Text>
            {(seg?.suricata?.frecuentes ?? []).map((f, i) => (
              <View key={`ds-${i}`} style={styles.secRuleRow}>
                <Text style={[styles.secRuleLine, { color: theme.text }]}>
                  {translateSecurityRule(f.firma)}
                </Text>
                <Text style={[styles.secRuleCount, { color: theme.accent }]}>
                  ×{f.n ?? 0}
                </Text>
              </View>
            ))}
          </View>
        ) : inspectSheet === 'clamav' ? (
          <View style={styles.inspectBody}>
            <Text style={[styles.secDetailSub, { color: theme.text }]}>
              Firmas: {String(seg?.antivirus?.firmas ?? 'Actualizadas')}
            </Text>
            <Text style={[styles.secDetailSub, { color: theme.textSecondary }]}>
              Archivos analizados: {seg?.antivirus?.archivos ?? 0} · Infectados:{' '}
              {seg?.antivirus?.n_infectados ?? 0} · Errores: {seg?.antivirus?.errores ?? 0}
            </Text>
            <Text style={[styles.secDetailSub, { color: theme.gruvGreen }]}>
              Duración último escaneo: {seg?.antivirus?.duracion ?? 0} segundos
            </Text>
          </View>
        ) : inspectSheet === 'fail2ban' ? (
          <View style={styles.inspectBody}>
            <View style={styles.secRuleRow}>
              <Text style={[styles.secDetailSub, { color: theme.textSecondary }]}>
                Baneos activos ahora
              </Text>
              <Text style={[styles.secRuleCount, { color: (fail2ban?.currently_banned ?? seg?.fail2ban_sshd?.activos ?? 0) > 0 ? theme.gruvYellow : theme.gruvGreen }]}>
                {fail2ban?.currently_banned ?? seg?.fail2ban_sshd?.activos ?? 0}
              </Text>
            </View>
            <View style={styles.secRuleRow}>
              <Text style={[styles.secDetailSub, { color: theme.textSecondary }]}>
                Total histórico bloqueado (SSH)
              </Text>
              <Text style={[styles.secRuleCount, { color: theme.text }]}>
                {fail2ban?.total_banned ?? seg?.fail2ban_sshd?.totales ?? 0}
              </Text>
            </View>
            {fail2ban ? (
              <View style={styles.secRuleRow}>
                <Text style={[styles.secDetailSub, { color: theme.textSecondary }]}>
                  Intentos fallidos (actuales / totales)
                </Text>
                <Text style={[styles.secRuleCount, { color: theme.text }]}>
                  {fail2ban.currently_failed} / {fail2ban.total_failed}
                </Text>
              </View>
            ) : null}

            <Text style={[styles.groupTitle, { color: theme.textTertiary, marginTop: 8 }]}>
              IPS BANEADAS ACTUALMENTE
            </Text>
            {fail2ban && fail2ban.banned_ips.length > 0 ? (
              fail2ban.banned_ips.map((ip) => (
                <View
                  key={ip}
                  style={[
                    styles.f2bIpRow,
                    {
                      backgroundColor: theme.glassFillSubtle,
                      borderColor: theme.glassBorder,
                    },
                  ]}
                >
                  <Text style={[styles.f2bIpText, { color: theme.text }]}>{ip}</Text>
                  <Pressable
                    onPress={() => handleUnbanIp(ip)}
                    disabled={unbanBusyIp === ip}
                    style={[
                      styles.okBadge,
                      { backgroundColor: theme.dangerSoft },
                    ]}
                  >
                    <Text style={[styles.okBadgeText, { color: theme.gruvRed }]}>
                      {unbanBusyIp === ip ? '…' : 'Desbanear'}
                    </Text>
                  </Pressable>
                </View>
              ))
            ) : (
              <Text style={[styles.secDetailSub, { color: theme.gruvGreen }]}>
                Sin IPs baneadas actualmente · SSH limpio.
              </Text>
            )}

            {fail2ban && fail2ban.recent_bans.length > 0 ? (
              <>
                <Text style={[styles.groupTitle, { color: theme.textTertiary, marginTop: 8 }]}>
                  HISTORIAL RECIENTE DE BLOQUEOS
                </Text>
                {fail2ban.recent_bans.map((b, i) => (
                  <View key={`${b.ip}-${i}`} style={styles.secRuleRow}>
                    <Text style={[styles.f2bIpText, { color: theme.text }]}>
                      {b.ip}
                    </Text>
                    <Text style={[styles.secDetailSub, { color: theme.textTertiary }]}>
                      {b.time}
                    </Text>
                  </View>
                ))}
              </>
            ) : null}
          </View>
        ) : inspectSheet === 'ai' ? (
          <View style={styles.inspectBody}>
            <Text style={[styles.secDetailSub, { color: theme.text }]}>
              Estado: {aiStatus?.available ? 'Conectada (UP)' : 'Sin conexión'}
            </Text>
            <Text style={[styles.secDetailSub, { color: theme.textSecondary }]}>
              Proveedor: {aiStatus?.active_provider ?? '—'} · Modelo: {aiStatus?.active_model ?? '—'}
            </Text>
            <Text style={[styles.secDetailSub, { color: theme.gruvGreen }]}>
              Uso hoy: {aiStatus?.usage.used_today ?? 0} / {aiStatus?.usage.daily_limit ?? 100} (quedan {aiStatus?.usage.remaining ?? 0})
            </Text>
          </View>
        ) : null}
      </GlassSheetModal>

      {/* Carpeta de red -> Native FilesModal */}
      <FilesModal
        visible={networkFilesOpen}
        deviceId="pc-principal"
        deviceName="Carpeta de red"
        onClose={() => setNetworkFilesOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  fixedHeader: {
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  headerBlock: {
    marginBottom: 12,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  greetingWrap: {
    gap: 0,
  },
  greetingEyebrow: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1.2,
  },
  largeTitle: {
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -1,
    lineHeight: 38,
  },
  offlineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  offlineBadgeText: {
    fontSize: 11,
    fontWeight: '500',
  },
  // 1:1 Synchronized Sub-Tab Bar
  subTabTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 40,
    borderRadius: 999,
    borderWidth: 1,
    padding: 4,
    position: 'relative',
    overflow: 'hidden',
  },
  subTabIndicator: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    borderRadius: 999,
  },
  subTabItem: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  subTabText: {
    fontSize: 13,
    letterSpacing: -0.1,
  },
  centerPad: {
    paddingVertical: 64,
    alignItems: 'center',
  },
  pageContent: {
    paddingHorizontal: 16,
    paddingTop: 4,
    gap: 14,
  },
  sectionBlock: {
    gap: 8,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: 4,
  },
  groupTitle: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.9,
    marginLeft: 4,
  },
  seeAllText: {
    fontSize: 12,
    fontWeight: '600',
  },
  // Hero card
  heroCard: {
    padding: 16,
  },
  heroHorizontal: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
  },
  heroReadout: {
    flex: 1,
    justifyContent: 'center',
  },
  readoutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 7,
  },
  readoutLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ringLegendDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  readoutDivider: {
    height: StyleSheet.hairlineWidth,
  },
  readoutLabel: {
    fontSize: 13,
    fontWeight: '500',
  },
  readoutVal: {
    fontSize: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  dockerInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  // Quick Shortcuts Grid
  shortcutHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  reorderPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  reorderPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  sheetReorderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sheetReorderHint: {
    fontSize: 12,
    flex: 1,
  },
  shortcutsCard: {
    paddingVertical: 14,
    paddingHorizontal: 10,
  },
  shortcutsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 14,
  },
  shortcutCell: {
    width: '25%',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 3,
  },
  shortcutPressInner: {
    alignItems: 'center',
    gap: 6,
    width: '100%',
  },
  shortcutTile: {
    width: 48,
    height: 48,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  orderBadge: {
    position: 'absolute',
    top: -5,
    right: -5,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orderBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  reorderControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    marginTop: 2,
  },
  microBtn: {
    width: 22,
    height: 20,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shortcutLabel: {
    fontSize: 11,
    fontWeight: '500',
    textAlign: 'center',
    letterSpacing: -0.1,
  },
  sheetAccessGroup: {
    gap: 10,
  },
  // Grouped card
  groupedCard: {
    padding: 0,
  },
  // Control Rápido
  controlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 14,
    gap: 12,
  },
  controlLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  controlTextWrap: {
    flex: 1,
  },
  controlTitle: {
    fontSize: 14,
    fontWeight: '500',
  },
  controlSub: {
    fontSize: 12,
    marginTop: 1,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  compactPillBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    minWidth: 76,
    alignItems: 'center',
  },
  compactPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  inlineNotice: {
    fontSize: 12,
    marginHorizontal: 6,
  },
  // Flat Metric Rows
  metricRow: {
    paddingVertical: 11,
    paddingHorizontal: 14,
    gap: 7,
  },
  metricRowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  metricLabel: {
    fontSize: 14,
    fontWeight: '500',
    flexShrink: 1,
  },
  metricValue: {
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  // Containers tab
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  containerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    paddingHorizontal: 14,
    gap: 10,
  },
  containerRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  containerNameCol: {
    flex: 1,
  },
  containerRowName: {
    fontSize: 14,
    fontWeight: '500',
  },
  containerRowSub: {
    fontSize: 11,
    marginTop: 1,
  },
  containerRowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  containerStatsCol: {
    alignItems: 'flex-end',
  },
  containerStatVal: {
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  containerStatMem: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    marginTop: 1,
  },
  emptyPad: {
    padding: 18,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 13,
  },
  // Seguridad tab
  anomalyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  anomalyPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  secGridRow: {
    flexDirection: 'row',
  },
  secGridCell: {
    flex: 1,
    padding: 14,
    gap: 4,
  },
  secTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  secTitle: {
    fontSize: 13,
    fontWeight: '500',
  },
  secBig: {
    fontSize: 16,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  secMeta: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  taskRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    paddingHorizontal: 14,
    gap: 10,
  },
  taskName: {
    fontSize: 14,
    fontWeight: '500',
    flex: 1,
  },
  okBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  okBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  auditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    paddingHorizontal: 14,
    gap: 10,
  },
  auditAction: {
    fontSize: 13,
    fontWeight: '500',
  },
  auditMeta: {
    fontSize: 11,
    marginTop: 1,
  },
  auditTime: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  // Container Action Sheet
  sheetInfoGrid: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 8,
    marginBottom: 14,
  },
  sheetInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  sheetInfoLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  sheetInfoVal: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
    textAlign: 'right',
  },
  sheetActionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  confirmBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  confirmText: {
    fontSize: 14,
    fontWeight: '500',
    textAlign: 'center',
  },
  confirmRow: {
    flexDirection: 'row',
    gap: 8,
  },
  resultBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
    marginTop: 12,
  },
  resultText: {
    fontSize: 13,
    flex: 1,
  },
  qbitHeroCard: {
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  qbitHeroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  qbitStatCol: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
  },
  qbitStatLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  qbitStatVal: {
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  qbitDivider: {
    width: StyleSheet.hairlineWidth,
    height: 28,
  },
  qbitRow: {
    paddingVertical: 12,
    gap: 8,
  },
  qbitRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  qbitTitleWrap: {
    flex: 1,
    gap: 3,
  },
  qbitName: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 18,
  },
  qbitMeta: {
    fontSize: 11,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  qbitToggleBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qbitActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  f2bIpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
  },
  f2bIpText: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
  },
  filterPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  filterPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  listCardPad: {
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  emptyMsg: {
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 18,
  },
  chartBlock: {
    paddingHorizontal: 4,
    paddingVertical: 10,
    gap: 10,
  },
  tapHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.08)',
  },
  tapHintText: {
    fontSize: 11,
    fontWeight: '500',
  },
  compactPerfCard: {
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  telemetryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
  },
  telemetryValue: {
    fontSize: 22,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  inspectBody: {
    gap: 12,
    paddingBottom: 12,
  },
  perfKpiRow: {
    flexDirection: 'row',
    gap: 8,
  },
  perfKpiCard: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 11,
    gap: 4,
  },
  perfKpiHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  perfKpiLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  perfKpiValue: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
  perfKpiStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  perfStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  perfKpiStatus: {
    fontSize: 11,
    fontWeight: '500',
  },
  perfSectionCard: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  perfSectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  perfSectionTitle: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  perfSectionMeta: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  perfMetricBlock: {
    gap: 7,
  },
  perfRowLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  perfValueBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  perfPctPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  perfPctPillText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  perfMutedPct: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  perfBarTrack: {
    height: 7,
    borderRadius: 999,
    overflow: 'hidden',
  },
  perfBarFill: {
    height: '100%',
    borderRadius: 999,
  },
  perfLoadCols: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 12,
    paddingTop: 2,
  },
  perfLoadCol: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
  },
  perfLoadVal: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  perfLoadTrack: {
    width: '100%',
    height: 54,
    borderRadius: 12,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  perfLoadFill: {
    width: '100%',
    borderRadius: 12,
  },
  perfLoadLbl: {
    fontSize: 11,
    fontWeight: '600',
  },
  perfSensorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 2,
  },
  perfSensorInfo: {
    flex: 1,
    gap: 4,
  },
  perfSensorKey: {
    fontSize: 10,
    fontWeight: '500',
  },
  perfSegmentRow: {
    flexDirection: 'row',
    gap: 2.5,
    marginTop: 2,
  },
  perfSegmentCell: {
    flex: 1,
    height: 5,
    borderRadius: 2,
  },
  perfTempPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    minWidth: 52,
    alignItems: 'center',
  },
  perfTempPillText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  perfGpuModel: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  loadBarsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-around',
    gap: 14,
    paddingTop: 4,
  },
  loadBarCol: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },
  loadBarTrack: {
    width: '100%',
    height: 44,
    borderRadius: 10,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  loadBarFill: {
    width: '100%',
    borderRadius: 10,
  },
  loadBarVal: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  loadBarLbl: {
    fontSize: 10,
    fontWeight: '600',
  },
  secDetailBlock: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 8,
  },
  secDetailSub: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 17,
  },
  secRuleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 2,
  },
  secRuleLine: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  secRuleCount: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
  },
});
