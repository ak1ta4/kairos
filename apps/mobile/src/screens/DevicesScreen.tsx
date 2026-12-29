import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

const FRACTAL_NORTH_IMG = require('../../assets/devices/fractal-north.jpg');
const HP_VICTUS_IMG = require('../../assets/devices/hp-victus.jpg');
const IPAD_AIR_IMG = require('../../assets/devices/ipad-air-m2.jpg');

function getDeviceImage(device: DeviceSummary) {
  if (device.kind === 'server' || device.id === 'homelab') return HP_VICTUS_IMG;
  if (device.kind === 'tablet' || device.id === 'ipad-air-m2') return IPAD_AIR_IMG;
  return FRACTAL_NORTH_IMG;
}
import Animated, { FadeInDown } from 'react-native-reanimated';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';

const DEVICES_CACHE_KEY = 'kairos:devices:v1';
let memoryDevicesCache: DeviceSummary[] | null = null;
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { useTheme } from '../theme';
import { GlassCard, GlassSheetModal } from '../components/Glass';
import { FilesModal } from '../components/FilesModal';
import { TerminalModal } from '../components/TerminalModal';
import type { ControlStatusResponse, DeviceSummary, UserPublic } from '../types';

interface DevicesScreenProps {
  user: UserPublic;
  topInset?: number;
  bottomInset?: number;
}

function mibToGb(mib?: number | null): string {
  if (typeof mib !== 'number' || Number.isNaN(mib)) return '—';
  return `${(mib / 1024).toFixed(1)} GB`;
}

function formatGpuShort(model?: string | null): string {
  if (!model) return 'GPU';
  const rtx = model.match(/(RTX|GTX|RX|Arc)\s+\d{3,4}(?:\s?(?:Ti|Super|XT))?/i);
  if (rtx) return rtx[0].toUpperCase().replace(/\s+/g, ' ');
  return model.replace(/^NVIDIA\s+GeForce\s+/i, '').trim();
}

function buildFallbackDevices(status: ControlStatusResponse): DeviceSummary[] {
  const snap = status.homelab?.snapshot;
  const ramUsed = snap?.memoria?.ram_usada_mib ?? null;
  const ramTotal = snap?.memoria?.ram_total_mib ?? null;
  const ramPct =
    ramUsed != null && ramTotal && ramTotal > 0
      ? Math.round((ramUsed / ramTotal) * 100)
      : null;
  const rootDisk = snap?.discos?.find((d) => d.punto === '/') ?? snap?.discos?.[0];
  const tinteroRunning = Boolean(
    status.tintero?.running ?? status.tintero?.online ?? status.tintero?.active
  );

  return [
    {
      id: 'homelab',
      name: 'Homelab',
      subtitle: 'Debian · Tailscale',
      os: 'Debian',
      kind: 'server',
      host: 'homelab',
      online: status.homelab?.available ?? true,
      state: status.homelab?.available === false ? 'offline' : 'online',
      can_wake: false,
      can_terminal: true,
      docker: snap?.docker
        ? { running: snap.docker.running, total: snap.docker.total }
        : null,
      metrics: {
        load_avg: snap?.host?.load_avg ? [...snap.host.load_avg] : null,
        ram_used_mib: ramUsed,
        ram_total_mib: ramTotal,
        ram_pct: ramPct,
        disk_used_gb: rootDisk?.usado_gb ?? null,
        disk_total_gb: rootDisk?.total_gb ?? null,
        disk_pct: rootDisk?.pct ?? null,
        gpu_model: snap?.gpu?.modelo ?? 'RTX 3050',
        gpu_temp_c: snap?.gpu?.temp_c ?? null,
        gpu_usage_pct: snap?.gpu?.uso_pct ?? null,
        vram_used_mib: snap?.gpu?.vram_usada_mib ?? null,
        vram_total_mib: snap?.gpu?.vram_total_mib ?? null,
        network_label: 'Tailscale · LAN',
        uptime_seconds: snap?.host?.uptime_segundos ?? null,
      },
    },
    {
      id: 'pc',
      name: 'PC Principal',
      subtitle: 'Arch Linux · Wake-on-LAN',
      os: 'Arch',
      kind: 'desktop',
      host: status.pc?.host || 'arch-pc',
      online: Boolean(status.pc?.online),
      state: status.pc?.online ? 'online' : 'asleep',
      can_wake: true,
      can_terminal: true,
      moonlight_url: 'moonlight://',
      tintero: {
        running: tinteroRunning,
        model: status.tintero?.model ?? null,
        port: 8085,
      },
      metrics: {
        network_label: status.pc?.host || 'LAN / Tailscale',
      },
    },
  ];
}

export function DevicesScreen({
  user,
  topInset = 80,
  bottomInset = 100,
}: DevicesScreenProps) {
  const { theme } = useTheme();
  const [devices, setDevices] = useState<DeviceSummary[]>(() => memoryDevicesCache ?? []);
  const [loading, setLoading] = useState(() => !memoryDevicesCache);
  const [refreshing, setRefreshing] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Ephemeral terminal session shared across devices until expiry or manual lock
  const [terminalDevice, setTerminalDevice] = useState<DeviceSummary | null>(null);
  const [terminalToken, setTerminalToken] = useState<string | null>(null);
  const [terminalExpiresAt, setTerminalExpiresAt] = useState<string | null>(null);
  const [filesDevice, setFilesDevice] = useState<DeviceSummary | null>(null);

  // PC Principal AI / GPU modal state (OS-aware engines + quantization models)
  const [aiSheetOpen, setAiSheetOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiBootMsg, setAiBootMsg] = useState<string | null>(null);
  const [selectedEngine, setSelectedEngine] = useState<'tintero' | 'llama' | 'strata' | 'ollama'>('tintero');
  const [aiAgentState, setAiAgentState] = useState<{
    os: 'windows' | 'linux';
    active: boolean;
    profile: 'iq3' | 'q4';
    model: string;
    port: number;
    gen_tps: string;
    mtp_pct: number;
    telemetry?: {
      state: string;
      phase: string | null;
      tok_s: number;
      tok_s_mean: number;
      prefill_tok_s: number;
      peak_decode: number | null;
      spec_accept_pct?: number | null;
      prompt_read: number;
      prompt_total: number;
      generated: number;
      max_context: number;
      speculation: string | null;
      gpu_util: number | null;
      gpu_temp: number | null;
      gpu_power_w: number | null;
      gpu_power_limit_w: number | null;
      vram_used_gb: number | null;
      vram_total_gb: number | null;
      cpu_pct: number | null;
      ram_used_gb: number | null;
      ram_total_gb: number | null;
      requests: number;
    } | null;
    last_error?: string | null;
    models: Array<{ id: 'iq3' | 'q4'; label: string; desc: string }>;
    engines: Array<{ id: 'tintero' | 'llama' | 'strata' | 'ollama'; label: string; installed: boolean; active: boolean }>;
  } | null>(null);

  const showFeedback = useCallback((msg: string) => {
    setFeedback(msg);
    setTimeout(() => {
      setFeedback((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const loadDevices = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    try {
      const list = await api.getDevices();
      memoryDevicesCache = list;
      setDevices(list);
      AsyncStorage.setItem(DEVICES_CACHE_KEY, JSON.stringify(list)).catch(() => {});
    } catch {
      try {
        const status = await api.getControlStatus();
        const fb = buildFallbackDevices(status);
        memoryDevicesCache = fb;
        setDevices(fb);
      } catch {
        // keep previous state
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!memoryDevicesCache) {
      AsyncStorage.getItem(DEVICES_CACHE_KEY)
        .then((raw) => {
          if (!raw) return;
          const parsed = JSON.parse(raw) as DeviceSummary[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            memoryDevicesCache = parsed;
            setDevices(parsed);
            setLoading(false);
          }
        })
        .catch(() => {});
    }
    loadDevices();
  }, [loadDevices]);

  const selectedDevice = useMemo(
    () => devices.find((d) => d.id === selectedId) ?? null,
    [devices, selectedId]
  );

  const onlineCount = useMemo(
    () => devices.filter((d) => d.online).length,
    [devices]
  );
  const asleepCount = Math.max(0, devices.length - onlineCount);

  const handleWake = useCallback(
    async (device: DeviceSummary) => {
      if (busyAction) return;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      setBusyAction(`wake:${device.id}`);
      try {
        await api.devicePower(device.id, 'wake');
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        showFeedback(`Paquete Wake-on-LAN enviado a ${device.name}`);
        setTimeout(() => loadDevices(false), 1800);
      } catch {
        try {
          await api.triggerWol();
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          showFeedback(`Wake-on-LAN enviado a ${device.name}`);
        } catch (err) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
          showFeedback(
            err instanceof Error ? err.message : 'No se pudo despertar el equipo.'
          );
        }
      } finally {
        setBusyAction(null);
      }
    },
    [busyAction, loadDevices, showFeedback]
  );

  const handleOpenScreen = useCallback(
    async (device: DeviceSummary) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      const url = device.moonlight_url || 'moonlight://';
      try {
        await Linking.openURL(url);
      } catch {
        const hostInfo = device.host || '192.168.1.38';
        Alert.alert(
          'Abrir Moonlight en iOS',
          `La app oficial de Moonlight en iOS no permite abrirse mediante enlace directo desde otras apps.\n\nAbre Moonlight manualmente y conéctate a:\n• LAN: ${hostInfo}\n• Estado: ${device.online ? 'Encendido y listo' : 'Dormido (usa Wake primero)'}`,
          [{ text: 'Entendido' }]
        );
      }
    },
    []
  );

  const loadAiAgentStatus = useCallback(async (silent = false) => {
    if (!silent) setAiLoading(true);
    try {
      const st = await api.getTinteroAgentStatus();
      const pcDev = devices.find((d) => d.kind === 'desktop' || d.id === 'pc' || d.id === 'pc-principal');
      const detectedOs: 'windows' | 'linux' =
        st.os === 'windows'
          ? 'windows'
          : st.os === 'linux'
            ? 'linux'
            : pcDev?.os?.toLowerCase().includes('win')
              ? 'windows'
              : 'linux';
      const engines: Array<{ id: 'tintero' | 'llama' | 'strata' | 'ollama'; label: string; installed: boolean; active: boolean }> =
        st.engines?.length
          ? st.engines
          : detectedOs === 'windows'
            ? [
                { id: 'tintero', label: 'Tintero', installed: true, active: Boolean(st.active) },
                { id: 'llama', label: 'llama.cpp', installed: true, active: false },
                { id: 'ollama', label: 'Ollama', installed: false, active: false },
              ]
            : [
                { id: 'tintero', label: 'Tintero', installed: true, active: Boolean(st.active) },
                { id: 'strata', label: 'Strata', installed: false, active: false },
                { id: 'ollama', label: 'Ollama', installed: false, active: false },
              ];
      setAiAgentState({
        os: detectedOs,
        active: Boolean(st.active),
        profile: st.profile === 'q4' ? 'q4' : 'iq3',
        model: st.model || 'Qwen4-35B-A3B-Cyber',
        port: st.port || 8085,
        gen_tps: st.gen_tps || '0.0',
        mtp_pct: st.mtp_pct || 0,
        telemetry: st.telemetry ?? null,
        last_error: st.last_error ?? null,
        models:
          Array.isArray(st.models) &&
          st.models.length > 0 &&
          st.models.every((m) => m && typeof m === 'object' && typeof m.id === 'string' && typeof m.label === 'string')
            ? st.models
            : [
                { id: 'iq3', label: 'IQ3_XXS', desc: 'Turbo (-Turbo) · DFlash2 · ~130 tok/s' },
                { id: 'q4', label: 'Q4_K_M', desc: 'Alta calidad · DFlash2 · ~90 tok/s' },
              ],
        engines,
      });
      setSelectedEngine((prev) =>
        engines.some((e) => e.id === prev) ? prev : engines[0]?.id ?? 'tintero'
      );
      return { ...st, engines };
    } catch {
      const pcDev = devices.find((d) => d.kind === 'desktop' || d.id === 'pc' || d.id === 'pc-principal');
      const fallbackOs: 'windows' | 'linux' = pcDev?.os?.toLowerCase().includes('win') ? 'windows' : 'linux';
      setAiAgentState({
        os: fallbackOs,
        active: false,
        profile: 'iq3',
        model: 'Qwen4-35B-A3B-Cyber',
        port: 8085,
        gen_tps: '0.0',
        mtp_pct: 0,
        last_error: null,
        models: [
          { id: 'iq3', label: 'IQ3_XXS', desc: 'Rápido · ~130-167 tok/s' },
          { id: 'q4', label: 'Q4_K_M', desc: 'Alta calidad · Q4' },
        ],
        engines:
          fallbackOs === 'windows'
            ? [
                { id: 'tintero', label: 'Tintero', installed: true, active: false },
                { id: 'llama', label: 'llama.cpp', installed: true, active: false },
                { id: 'ollama', label: 'Ollama', installed: false, active: false },
              ]
            : [
                { id: 'tintero', label: 'Tintero', installed: true, active: false },
                { id: 'strata', label: 'Strata', installed: false, active: false },
                { id: 'ollama', label: 'Ollama', installed: false, active: false },
              ],
      });
      return null;
    } finally {
      if (!silent) setAiLoading(false);
    }
  }, [devices]);

  // Live telemetry polling (every 2.5s) while IA/GPU sheet is open and Tintero is active
  useEffect(() => {
    if (!aiSheetOpen || !aiAgentState?.active || aiBusy) return;
    const id = setInterval(() => {
      loadAiAgentStatus(true);
    }, 2500);
    return () => clearInterval(id);
  }, [aiSheetOpen, aiAgentState?.active, aiBusy, loadAiAgentStatus]);

  const handleSelectModelProfile = useCallback(
    async (profile: 'iq3' | 'q4') => {
      if (aiBusy) return;
      Haptics.selectionAsync().catch(() => {});
      setAiBusy(true);
      try {
        await api.setTinteroModel(profile);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        await loadAiAgentStatus();
        await loadDevices(false);
      } catch (err) {
        Alert.alert('Error cambiando modelo', err instanceof Error ? err.message : 'No se pudo cambiar el perfil.');
      } finally {
        setAiBusy(false);
      }
    },
    [aiBusy, loadAiAgentStatus, loadDevices]
  );

  const handleEnginePower = useCallback(
    async (engine: 'tintero' | 'llama' | 'strata' | 'ollama', action: 'start' | 'stop') => {
      if (aiBusy) return;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      setAiBusy(true);
      setAiBootMsg(
        action === 'start'
          ? `Iniciando ${engine === 'llama' ? 'llama-server' : engine}… cargando modelo en VRAM`
          : `Deteniendo ${engine === 'llama' ? 'llama-server' : engine}…`
      );
      try {
        await api.controlAiEngine(engine, action);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        const first = await loadAiAgentStatus(true);
        const alreadyDesired = Boolean(
          first?.engines?.find((e) => e.id === engine)?.active === (action === 'start')
        );
        if (action === 'start' && !alreadyDesired) {
          // Poll every 2.5s up to ~25s while model loads into VRAM on Windows/Arch
          for (let i = 0; i < 10; i += 1) {
            await new Promise((r) => setTimeout(r, 2500));
            const st = await loadAiAgentStatus(true);
            const cur = st?.engines?.find((e) => e.id === engine);
            if (cur?.active) break;
            if (st?.last_error) break;
          }
        }
        await loadDevices(false);
      } catch (err) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
        Alert.alert(
          `Motor ${engine}`,
          err instanceof Error ? err.message : 'No se pudo controlar el motor seleccionado.'
        );
      } finally {
        setAiBusy(false);
        setAiBootMsg(null);
      }
    },
    [aiBusy, loadAiAgentStatus, loadDevices]
  );

  const handleAiGpuAction = useCallback(
    async (device: DeviceSummary) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      const isPc =
        device.kind === 'desktop' ||
        device.id === 'pc' ||
        device.id === 'pc-principal';
      if (isPc) {
        setSelectedId(null);
        setTimeout(() => {
          setAiSheetOpen(true);
          loadAiAgentStatus();
        }, 160);
        return;
      }

      const m = device.metrics;
      const vram =
        m?.vram_used_mib != null && m?.vram_total_mib != null
          ? `${mibToGb(m.vram_used_mib)} / ${mibToGb(m.vram_total_mib)}`
          : 'En reposo (0 MB)';
      const temp = m?.gpu_temp_c != null ? `${m.gpu_temp_c} °C` : '—';
      const usage = m?.gpu_usage_pct != null ? `${Math.round(m.gpu_usage_pct)}%` : '0%';
      Alert.alert(
        `GPU · ${formatGpuShort(m?.gpu_model || 'RTX 3050')}`,
        `Temperatura: ${temp}\nUso GPU: ${usage}\nVRAM: ${vram}\n\nReservada libre para futuro stack de voz local (sin LLM residente).`,
        [{ text: 'Cerrar' }]
      );
    },
    [loadAiAgentStatus]
  );

  const handleReboot = useCallback(
    (device: DeviceSummary) => {
      if (busyAction) return;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      Alert.alert(
        `Reiniciar ${device.name}`,
        '¿Seguro que quieres reiniciar el servidor ahora? Kairos y los servicios tardarán unos 45 segundos en volver.',
        [
          { text: 'Cancelar', style: 'cancel' },
          {
            text: 'Reiniciar',
            style: 'destructive',
            onPress: async () => {
              setBusyAction(`reboot:${device.id}`);
              try {
                const res = await api.devicePower(device.id, 'reboot');
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                showFeedback(res.message || 'Reinicio programado en Homelab.');
              } catch (err) {
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
                showFeedback(
                  err instanceof Error ? err.message : 'No se pudo reiniciar el servidor.'
                );
              } finally {
                setBusyAction(null);
              }
            },
          },
        ]
      );
    },
    [busyAction, showFeedback]
  );

  const openTerminalFor = useCallback((device: DeviceSummary) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setSelectedId(null);
    setTerminalToken(null);
    setTerminalExpiresAt(null);
    setTimeout(() => {
      setTerminalDevice(device);
    }, 180);
  }, []);

  const openFilesFor = useCallback((device: DeviceSummary) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setSelectedId(null);
    setTimeout(() => {
      setFilesDevice(device);
    }, 180);
  }, []);

  const renderDeviceSummaryLine = (d: DeviceSummary): string => {
    const m = d.metrics;
    if (d.kind === 'tablet' || d.id === 'ipad-air-m2') {
      return `Apple M2 · 11" · ${d.host || 'Tailscale'}`;
    }
    if (d.kind === 'server' || d.id === 'homelab') {
      const parts: string[] = [];
      if (m?.load_avg && m.load_avg.length > 0) {
        parts.push(`CPU ${Number(m.load_avg[0]).toFixed(2)}`);
      } else if (m?.cpu_pct != null) {
        parts.push(`CPU ${Math.round(m.cpu_pct)}%`);
      }
      if (m?.ram_pct != null) {
        parts.push(`RAM ${Math.round(m.ram_pct)}%`);
      }
      if (m?.gpu_model) {
        parts.push(formatGpuShort(m.gpu_model));
      }
      return parts.length > 0 ? parts.join(' · ') : 'Debian · En línea';
    }
    const tinteroOn = Boolean(
      d.tintero?.running ?? d.tintero?.online ?? d.tintero?.active
    );
    if (!d.online) {
      return 'Dormido · Listo para Wake-on-LAN';
    }
    const osLabel = d.os || 'Arch Linux';
    return tinteroOn
      ? `${osLabel} · Tintero :8085 activo`
      : `${osLabel} · Tintero en espera`;
  };

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: topInset, paddingBottom: bottomInset + 16 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadDevices(true)}
            tintColor={theme.accent}
          />
        }
      >
        {/* Plugged In Exact Two-Line Bold Header */}
        <Animated.View entering={FadeInDown.duration(260)} style={styles.headerBlock}>
          <Text style={[styles.eyebrowTitle, { color: theme.textSecondary }]}>
            Dispositivos
          </Text>
          <Text style={[styles.heroLine1, { color: theme.text }]}>
            {onlineCount} {onlineCount === 1 ? 'equipo encendido' : 'equipos encendidos'}
          </Text>
          <Text style={[styles.heroLine2, { color: theme.textTertiary }]}>
            {asleepCount} {asleepCount === 1 ? 'dormido' : 'dormidos'}
          </Text>
        </Animated.View>

        {feedback ? (
          <View
            style={[
              styles.feedbackBanner,
              {
                backgroundColor: theme.accentSoft,
                borderColor: theme.accentBorder,
              },
            ]}
          >
            <Ionicons name="checkmark-circle" size={16} color={theme.accent} />
            <Text style={[styles.feedbackText, { color: theme.text }]}>
              {feedback}
            </Text>
          </View>
        ) : null}

        {loading && devices.length === 0 ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={theme.accent} size="large" />
          </View>
        ) : (
          <View style={styles.cardsList}>
            {devices.map((device, index) => {
              const isServer = device.kind === 'server' || device.id === 'homelab';
              const isTablet = device.kind === 'tablet' || device.id === 'ipad-air-m2';
              const isWaking = busyAction === `wake:${device.id}`;
              return (
                <Animated.View
                  key={device.id}
                  entering={FadeInDown.delay(index * 60).duration(280)}
                >
                  <Pressable
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setSelectedId(device.id);
                    }}
                    style={({ pressed }) => [
                      pressed && { opacity: 0.92, transform: [{ scale: 0.985 }] },
                    ]}
                  >
                    <GlassCard radius={24} contentStyle={styles.deviceCardBody}>
                      <View style={styles.deviceTopRow}>
                        <View
                          style={[
                            styles.devicePhotoWrap,
                            {
                              borderColor: theme.glassBorderSubtle,
                              backgroundColor: '#1C1C21',
                            },
                          ]}
                        >
                          <Image
                            source={getDeviceImage(device)}
                            style={styles.devicePhoto}
                            resizeMode="cover"
                          />
                        </View>

                        <View style={styles.deviceTitleCol}>
                          <Text
                            style={[styles.deviceName, { color: theme.text }]}
                            numberOfLines={1}
                          >
                            {device.name}
                          </Text>
                          <View style={styles.deviceStatusRow}>
                            {device.online ? (
                              <View
                                style={[
                                  styles.liveDot,
                                  { backgroundColor: theme.gruvGreen },
                                ]}
                              />
                            ) : (
                              <View
                                style={[
                                  styles.asleepRing,
                                  { borderColor: theme.textTertiary },
                                ]}
                              />
                            )}
                            <Text
                              style={[
                                styles.deviceSummary,
                                { color: theme.textSecondary },
                              ]}
                              numberOfLines={1}
                            >
                              {device.online
                                ? `On · ${device.os || (isServer ? 'Debian' : isTablet ? 'iPadOS' : 'Arch')}`
                                : isTablet
                                  ? 'En reposo · Tailscale'
                                  : 'Dormido'}
                            </Text>
                          </View>
                          <Text
                            style={[
                              styles.deviceSubMeta,
                              { color: theme.textTertiary },
                            ]}
                            numberOfLines={1}
                          >
                            {isServer || isTablet
                              ? renderDeviceSummaryLine(device)
                              : device.online
                                ? renderDeviceSummaryLine(device)
                                : 'Fractal North · RTX 4070'}
                          </Text>
                        </View>

                        {!device.online && !isTablet && device.can_wake !== false ? (
                          <Pressable
                            onPress={(e) => {
                              e.stopPropagation();
                              handleWake(device);
                            }}
                            disabled={isWaking}
                            hitSlop={6}
                            style={({ pressed }) => [
                              styles.wakePill,
                              {
                                backgroundColor: theme.isDark
                                  ? 'rgba(255, 255, 255, 0.92)'
                                  : '#111114',
                                opacity: isWaking ? 0.6 : pressed ? 0.8 : 1,
                                transform: [{ scale: pressed ? 0.96 : 1 }],
                              },
                            ]}
                          >
                            {isWaking ? (
                              <ActivityIndicator
                                size="small"
                                color={theme.isDark ? '#111114' : '#FFFFFF'}
                              />
                            ) : (
                              <Text
                                style={[
                                  styles.wakePillText,
                                  { color: theme.isDark ? '#111114' : '#FFFFFF' },
                                ]}
                              >
                                Wake
                              </Text>
                            )}
                          </Pressable>
                        ) : (
                          <Ionicons
                            name="chevron-forward"
                            size={18}
                            color={theme.textTertiary}
                            style={{ flexShrink: 0 }}
                          />
                        )}
                      </View>
                    </GlassCard>
                  </Pressable>
                </Animated.View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Plugged In Device Detail Sheet */}
      <GlassSheetModal
        visible={Boolean(selectedDevice)}
        onClose={() => setSelectedId(null)}
        title={selectedDevice?.name ?? ''}
        subtitle={
          selectedDevice
            ? `${selectedDevice.os || 'Linux'} · ${
                selectedDevice.online ? 'Encendido' : 'Dormido'
              }`
            : undefined
        }
      >
        {selectedDevice ? (
          <View style={styles.sheetInner}>
            {feedback ? (
              <View
                style={[
                  styles.feedbackBanner,
                  {
                    backgroundColor: theme.accentSoft,
                    borderColor: theme.accentBorder,
                  },
                ]}
              >
                <Ionicons name="information-circle" size={16} color={theme.accent} />
                <Text style={[styles.feedbackText, { color: theme.text }]}>
                  {feedback}
                </Text>
              </View>
            ) : null}

            {/* Plugged In Centered Hero Hardware Render */}
            <View style={styles.sheetHeroWrap}>
              <View
                style={[
                  styles.sheetHeroPhotoWrap,
                  { borderColor: theme.glassBorderSubtle, backgroundColor: '#1C1C21' },
                ]}
              >
                <Image
                  source={getDeviceImage(selectedDevice)}
                  style={styles.sheetHeroPhoto}
                  resizeMode="cover"
                />
              </View>
            </View>

            {/* Circular Quick Action Buttons (contextual per device) */}
            {selectedDevice.kind === 'tablet' || selectedDevice.id === 'ipad-air-m2' ? (
              <View style={styles.quickActionsRow}>
                <QuickCircleAction
                  icon="folder-outline"
                  label="Archivos"
                  accent
                  onPress={() => openFilesFor({ ...selectedDevice, id: 'pc-principal', name: 'PC & Syncthing' })}
                />
                <QuickCircleAction
                  icon="refresh-outline"
                  label="Actualizar"
                  onPress={() => loadDevices(true)}
                />
              </View>
            ) : selectedDevice.kind === 'server' || selectedDevice.id === 'homelab' ? (
              <View style={styles.quickActionsRow}>
                <QuickCircleAction
                  icon="terminal-outline"
                  label="Terminal"
                  accent
                  onPress={() => openTerminalFor(selectedDevice)}
                />
                <QuickCircleAction
                  icon="folder-outline"
                  label="Archivos"
                  onPress={() => openFilesFor(selectedDevice)}
                />
                <QuickCircleAction
                  icon="hardware-chip-outline"
                  label="GPU"
                  onPress={() => handleAiGpuAction(selectedDevice)}
                />
                <QuickCircleAction
                  icon="power-outline"
                  label="Reiniciar"
                  danger
                  busy={busyAction === `reboot:${selectedDevice.id}`}
                  onPress={() => handleReboot(selectedDevice)}
                />
              </View>
            ) : (
              <View style={styles.quickActionsRow}>
                <QuickCircleAction
                  icon="terminal-outline"
                  label="Terminal"
                  accent
                  onPress={() => openTerminalFor(selectedDevice)}
                />
                <QuickCircleAction
                  icon="folder-outline"
                  label="Archivos"
                  onPress={() => openFilesFor(selectedDevice)}
                />
                <QuickCircleAction
                  icon="tv-outline"
                  label="Pantalla"
                  onPress={() => handleOpenScreen(selectedDevice)}
                />
                <QuickCircleAction
                  icon="hardware-chip-outline"
                  label="IA / GPU"
                  busy={busyAction === `tintero:${selectedDevice.id}`}
                  onPress={() => handleAiGpuAction(selectedDevice)}
                />
              </View>
            )}

            {/* Clean Hairline Metric Rows */}
            <View
              style={[
                styles.metricsBox,
                {
                  backgroundColor: theme.glassFillSubtle,
                  borderColor: theme.glassBorder,
                },
              ]}
            >
              <MetricRow
                label="Procesador"
                value={
                  selectedDevice.metrics?.cpu_label ??
                  (selectedDevice.metrics?.load_avg?.length
                    ? `Load ${selectedDevice.metrics.load_avg
                        .slice(0, 3)
                        .map((n) => Number(n).toFixed(2))
                        .join(' · ')}`
                    : selectedDevice.metrics?.cpu_pct != null
                      ? `${Math.round(selectedDevice.metrics.cpu_pct)}%`
                      : selectedDevice.online
                        ? 'En línea'
                        : 'En suspensión')
                }
              />
              <MetricRow
                label="Memoria"
                value={
                  selectedDevice.metrics?.ram_label ??
                  (selectedDevice.metrics?.ram_used_mib != null &&
                  selectedDevice.metrics?.ram_total_mib != null
                    ? `${mibToGb(selectedDevice.metrics.ram_used_mib)} / ${mibToGb(
                        selectedDevice.metrics.ram_total_mib
                      )}`
                    : '—')
                }
              />
              <MetricRow
                label="Almacenamiento"
                value={
                  selectedDevice.metrics?.disk_label ??
                  (selectedDevice.metrics?.disk_used_gb != null &&
                  selectedDevice.metrics?.disk_total_gb != null
                    ? `${selectedDevice.metrics.disk_used_gb.toFixed(0)} / ${selectedDevice.metrics.disk_total_gb.toFixed(0)} GB`
                    : '—')
                }
              />
              <MetricRow
                label="Gráfica"
                value={
                  selectedDevice.metrics?.gpu_label ??
                  (selectedDevice.metrics?.gpu_model
                    ? `${formatGpuShort(selectedDevice.metrics.gpu_model)}${
                        selectedDevice.metrics.gpu_temp_c != null
                          ? ` · ${selectedDevice.metrics.gpu_temp_c}°C`
                          : ''
                      }`
                    : selectedDevice.tintero
                      ? selectedDevice.tintero.running
                        ? 'Tintero :8085 activo'
                        : 'Tintero :8085 detenido'
                      : '—')
                }
              />
              <MetricRow
                label="Red"
                value={
                  selectedDevice.metrics?.network_label ??
                  selectedDevice.host ??
                  'Tailscale / LAN'
                }
                last
              />
            </View>
          </View>
        ) : null}
      </GlassSheetModal>

      {/* Termius-Style Terminal Modal */}
      <TerminalModal
        visible={Boolean(terminalDevice)}
        onClose={() => setTerminalDevice(null)}
        device={terminalDevice}
        user={user}
        terminalToken={terminalToken}
        terminalExpiresAt={terminalExpiresAt}
        onUnlocked={(token, expiresAt) => {
          setTerminalToken(token);
          setTerminalExpiresAt(expiresAt);
        }}
        onLocked={() => {
          setTerminalToken(null);
          setTerminalExpiresAt(null);
        }}
      />

      {/* PC Principal IA / GPU Control Sheet (OS-aware: Windows 11 vs Arch Linux) */}
      <GlassSheetModal
        visible={aiSheetOpen}
        onClose={() => setAiSheetOpen(false)}
        title="IA & GPU · PC Principal"
        subtitle={`${aiAgentState?.os === 'windows' ? 'Windows 11' : 'Arch Linux'} · NVIDIA RTX 4070 (12 GB)`}
      >
        {aiLoading && !aiAgentState ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={theme.accent} />
          </View>
        ) : (
          <View style={styles.aiSheetBody}>
            {aiBootMsg ? (
              <View
                style={[
                  styles.feedbackBanner,
                  {
                    backgroundColor: theme.accentSoft,
                    borderColor: theme.accentBorder,
                  },
                ]}
              >
                <ActivityIndicator size="small" color={theme.accent} />
                <Text style={[styles.feedbackText, { color: theme.text }]}>{aiBootMsg}</Text>
              </View>
            ) : null}

            {aiAgentState?.last_error ? (
              <View
                style={[
                  styles.feedbackBanner,
                  {
                    backgroundColor: theme.dangerSoft,
                    borderColor: theme.danger,
                  },
                ]}
              >
                <Ionicons name="alert-circle" size={16} color={theme.danger} />
                <Text style={[styles.feedbackText, { color: theme.text }]}>
                  {aiAgentState.last_error}
                </Text>
              </View>
            ) : null}

            <Text style={[styles.aiSectionLbl, { color: theme.textTertiary }]}>
              MOTOR DE INFERENCIA ({aiAgentState?.os === 'windows' ? 'WINDOWS 11' : 'ARCH LINUX'})
            </Text>
            <View style={styles.aiEngineRow}>
              {(aiAgentState?.engines ?? [
                { id: 'tintero' as const, label: 'Tintero', installed: true, active: false },
                { id: 'strata' as const, label: 'Strata', installed: false, active: false },
                { id: 'ollama' as const, label: 'Ollama', installed: false, active: false },
              ]).map((eng) => {
                const chosen = selectedEngine === eng.id;
                return (
                  <Pressable
                    key={eng.id}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setSelectedEngine(eng.id);
                    }}
                    style={[
                      styles.aiEngineCard,
                      {
                        backgroundColor: chosen ? theme.accentSoft : theme.glassFillSubtle,
                        borderColor: chosen ? theme.accent : theme.glassBorder,
                      },
                    ]}
                  >
                    <View style={styles.aiEngineTop}>
                      <View
                        style={[
                          styles.liveDot,
                          {
                            backgroundColor: eng.active
                              ? theme.gruvGreen
                              : eng.installed
                                ? theme.textTertiary
                                : 'rgba(120,120,128,0.35)',
                          },
                        ]}
                      />
                      <Text
                        style={[
                          styles.aiEngineName,
                          { color: chosen ? theme.accent : theme.text },
                        ]}
                        numberOfLines={1}
                      >
                        {eng.label}
                      </Text>
                    </View>
                    <Text style={[styles.aiEngineSub, { color: theme.textTertiary }]}>
                      {eng.active ? 'Activo' : eng.installed ? 'Listo' : 'Sin instalar'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {selectedEngine === 'tintero' && (
              <>
                <Text style={[styles.aiSectionLbl, { color: theme.textTertiary }]}>
                  MODELO / CUANTIZACIÓN (QWEN4-35B-A3B)
                </Text>
                <View style={styles.aiModelsCol}>
                  {(aiAgentState?.models ?? [
                    { id: 'iq3' as const, label: 'IQ3_XXS', desc: 'Rápido · ~130-167 tok/s' },
                    { id: 'q4' as const, label: 'Q4_K_M', desc: 'Alta calidad · Q4' },
                  ]).map((m) => {
                    const activeProf = (aiAgentState?.profile ?? 'iq3') === m.id;
                    return (
                      <Pressable
                        key={m.id}
                        disabled={aiBusy}
                        onPress={() => handleSelectModelProfile(m.id)}
                        style={[
                          styles.aiModelRow,
                          {
                            backgroundColor: activeProf ? theme.accentSoft : theme.glassFillSubtle,
                            borderColor: activeProf ? theme.accent : theme.glassBorder,
                            opacity: aiBusy ? 0.6 : 1,
                          },
                        ]}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.aiModelName, { color: theme.text }]}>
                            {m.label}
                          </Text>
                          <Text style={[styles.aiEngineSub, { color: theme.textSecondary }]}>
                            {m.desc}
                          </Text>
                        </View>
                        {activeProf ? (
                          <Ionicons name="checkmark-circle" size={20} color={theme.accent} />
                        ) : (
                          <Ionicons name="ellipse-outline" size={20} color={theme.textTertiary} />
                        )}
                      </Pressable>
                    );
                  })}
                </View>

                {aiAgentState ? (
                  aiAgentState.telemetry ? (
                    <View style={styles.aiTelemetryBlock}>
                      <View style={styles.aiTelemetryHeader}>
                        <View style={styles.aiEngineTop}>
                          <View
                            style={[
                              styles.liveDot,
                              {
                                backgroundColor:
                                  aiAgentState.telemetry.state === 'reading' ||
                                  aiAgentState.telemetry.state === 'writing'
                                    ? theme.accent
                                    : theme.gruvGreen,
                              },
                            ]}
                          />
                          <Text style={[styles.aiEngineSub, { color: theme.text, fontWeight: '600' }]}>
                            {aiAgentState.telemetry.state === 'reading'
                              ? `Leyendo prompt (${Math.round(aiAgentState.telemetry.prompt_read / 1000)}k / ${Math.round(aiAgentState.telemetry.prompt_total / 1000)}k)`
                              : aiAgentState.telemetry.state === 'writing'
                                ? `Generando (${aiAgentState.telemetry.generated} toks)`
                                : 'En espera · Listo'}
                          </Text>
                        </View>
                        <Text style={[styles.aiEngineSub, { color: theme.textTertiary }]}>
                          :{aiAgentState.port} · {Math.round(aiAgentState.telemetry.max_context / 1024)}K
                          {aiAgentState.telemetry.speculation ? ` · ${aiAgentState.telemetry.speculation}` : ''}
                        </Text>
                      </View>
                      <View style={styles.aiTelemetryGrid}>
                        <View style={[styles.aiStatTile, { backgroundColor: theme.glassFillSubtle, borderColor: theme.glassBorder }]}>
                          <Text style={[styles.aiStatLbl, { color: theme.textTertiary }]}>DECODE</Text>
                          <Text style={[styles.aiStatVal, { color: theme.accent }]}>
                            {(aiAgentState.telemetry.tok_s || aiAgentState.telemetry.tok_s_mean || 0).toFixed(1)} tok/s
                          </Text>
                          {aiAgentState.telemetry.peak_decode != null || aiAgentState.telemetry.spec_accept_pct != null ? (
                            <Text style={[styles.aiStatSub, { color: theme.textTertiary }]}>
                              {[
                                aiAgentState.telemetry.peak_decode != null
                                  ? `Pico ${aiAgentState.telemetry.peak_decode.toFixed(1)}`
                                  : null,
                                aiAgentState.telemetry.spec_accept_pct != null
                                  ? `DFlash ${aiAgentState.telemetry.spec_accept_pct}%`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </Text>
                          ) : null}
                        </View>
                        <View style={[styles.aiStatTile, { backgroundColor: theme.glassFillSubtle, borderColor: theme.glassBorder }]}>
                          <Text style={[styles.aiStatLbl, { color: theme.textTertiary }]}>PREFILL</Text>
                          <Text style={[styles.aiStatVal, { color: theme.text }]}>
                            {Math.round(aiAgentState.telemetry.prefill_tok_s || 0)} tok/s
                          </Text>
                          <Text style={[styles.aiStatSub, { color: theme.textTertiary }]}>
                            Req {aiAgentState.telemetry.requests}
                          </Text>
                        </View>
                        <View style={[styles.aiStatTile, { backgroundColor: theme.glassFillSubtle, borderColor: theme.glassBorder }]}>
                          <Text style={[styles.aiStatLbl, { color: theme.textTertiary }]}>VRAM</Text>
                          <Text style={[styles.aiStatVal, { color: theme.text }]}>
                            {aiAgentState.telemetry.vram_used_gb != null && aiAgentState.telemetry.vram_total_gb != null
                              ? `${aiAgentState.telemetry.vram_used_gb} / ${aiAgentState.telemetry.vram_total_gb} GB`
                              : '—'}
                          </Text>
                          <Text style={[styles.aiStatSub, { color: theme.textTertiary }]}>
                            RAM {aiAgentState.telemetry.ram_used_gb ?? '—'} GB
                          </Text>
                        </View>
                        <View style={[styles.aiStatTile, { backgroundColor: theme.glassFillSubtle, borderColor: theme.glassBorder }]}>
                          <Text style={[styles.aiStatLbl, { color: theme.textTertiary }]}>GPU</Text>
                          <Text style={[styles.aiStatVal, { color: theme.text }]}>
                            {aiAgentState.telemetry.gpu_util != null ? `${aiAgentState.telemetry.gpu_util}%` : '—'}
                            {aiAgentState.telemetry.gpu_temp != null ? ` · ${aiAgentState.telemetry.gpu_temp}°C` : ''}
                          </Text>
                          <Text style={[styles.aiStatSub, { color: theme.textTertiary }]}>
                            {aiAgentState.telemetry.gpu_power_w != null
                              ? `${aiAgentState.telemetry.gpu_power_w}W / ${aiAgentState.telemetry.gpu_power_limit_w ?? 200}W`
                              : 'RTX 4070'}
                          </Text>
                        </View>
                      </View>
                    </View>
                  ) : (
                    <View
                      style={[
                        styles.aiTelemetryRow,
                        {
                          backgroundColor: theme.glassFillSubtle,
                          borderColor: theme.glassBorder,
                        },
                      ]}
                    >
                      <Text style={[styles.aiEngineSub, { color: theme.textSecondary }]}>
                        Puerto :{aiAgentState.port} · {aiAgentState.gen_tps} tok/s · MTP {aiAgentState.mtp_pct}%
                      </Text>
                    </View>
                  )
                ) : null}
              </>
            )}

            {selectedEngine === 'llama' && (
              <View
                style={[
                  styles.aiTelemetryRow,
                  {
                    backgroundColor: theme.glassFillSubtle,
                    borderColor: theme.glassBorder,
                  },
                ]}
              >
                <Text style={[styles.aiEngineSub, { color: theme.textSecondary }]}>
                  Puerto :8080 · Qwen4-35B-A3B-Cyber (96k + visión CPU) · qwen4.ps1
                </Text>
              </View>
            )}

            {(() => {
              const curEng = (aiAgentState?.engines ?? []).find((e) => e.id === selectedEngine);
              const isRunning = Boolean(curEng?.active);
              const isInstalled = curEng ? curEng.installed : selectedEngine === 'tintero';
              const engLabel = curEng?.label ?? (selectedEngine === 'llama' ? 'llama-server' : selectedEngine.charAt(0).toUpperCase() + selectedEngine.slice(1));
              const osName = aiAgentState?.os === 'windows' ? 'Windows 11' : 'Arch Linux';
              return (
                <Pressable
                  disabled={aiBusy || !isInstalled}
                  onPress={() => handleEnginePower(selectedEngine, isRunning ? 'stop' : 'start')}
                  style={({ pressed }) => [
                    styles.aiPowerBtn,
                    {
                      backgroundColor: !isInstalled
                        ? theme.glassFillSubtle
                        : isRunning
                          ? theme.dangerSoft
                          : theme.accent,
                      borderColor: !isInstalled
                        ? theme.glassBorder
                        : isRunning
                          ? theme.danger
                          : theme.accent,
                      opacity: aiBusy || !isInstalled ? 0.55 : pressed ? 0.8 : 1,
                    },
                  ]}
                >
                  {aiBusy ? (
                    <ActivityIndicator
                      size="small"
                      color={isRunning ? theme.danger : theme.accentText}
                    />
                  ) : (
                    <Ionicons
                      name={isRunning ? 'stop-circle-outline' : 'play-circle-outline'}
                      size={20}
                      color={!isInstalled ? theme.textTertiary : isRunning ? theme.danger : theme.accentText}
                    />
                  )}
                  <Text
                    style={[
                      styles.aiPowerBtnText,
                      {
                        color: !isInstalled
                          ? theme.textTertiary
                          : isRunning
                            ? theme.danger
                            : theme.accentText,
                      },
                    ]}
                  >
                    {!isInstalled
                      ? `${engLabel} no instalado en ${osName}`
                      : isRunning
                        ? `Detener ${engLabel}`
                        : `Encender ${engLabel}`}
                  </Text>
                </Pressable>
              );
            })()}
          </View>
        )}
      </GlassSheetModal>

      {/* Apple Files-Style File Manager Modal */}
      <FilesModal
        visible={Boolean(filesDevice)}
        deviceId={filesDevice?.id ?? 'homelab'}
        deviceName={filesDevice?.name ?? 'Archivos'}
        onClose={() => setFilesDevice(null)}
      />
    </View>
  );
}

function QuickCircleAction({
  icon,
  label,
  onPress,
  accent = false,
  danger = false,
  busy = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  accent?: boolean;
  danger?: boolean;
  busy?: boolean;
}) {
  const { theme } = useTheme();
  const circleBg = danger
    ? theme.dangerSoft
    : accent
      ? theme.accent
      : theme.glassFillStrong;
  const circleBorder = danger
    ? theme.danger
    : accent
      ? theme.accent
      : theme.glassBorder;
  const iconColor = danger
    ? theme.danger
    : accent
      ? theme.accentText
      : theme.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      style={({ pressed }) => [
        styles.quickActionCol,
        pressed && { opacity: 0.78, transform: [{ scale: 0.95 }] },
      ]}
    >
      <View
        style={[
          styles.quickCircle,
          {
            backgroundColor: circleBg,
            borderColor: circleBorder,
          },
        ]}
      >
        {busy ? (
          <ActivityIndicator size="small" color={iconColor} />
        ) : (
          <Ionicons name={icon} size={22} color={iconColor} />
        )}
      </View>
      <Text
        style={[
          styles.quickActionLabel,
          { color: danger ? theme.danger : theme.textSecondary },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function MetricRow({
  label,
  value,
  last = false,
}: {
  label: string;
  value: string;
  last?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <View
      style={[
        styles.metricRow,
        !last && {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.separator,
        },
      ]}
    >
      <Text style={[styles.metricLabel, { color: theme.textSecondary }]}>
        {label}
      </Text>
      <Text
        style={[styles.metricValue, { color: theme.text }]}
        numberOfLines={1}
      >
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    gap: 16,
  },
  headerBlock: {
    gap: 2,
    paddingHorizontal: 2,
    marginBottom: 4,
  },
  eyebrowTitle: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: -0.2,
    marginBottom: 4,
  },
  heroLine1: {
    fontSize: 33,
    fontWeight: '800',
    letterSpacing: -1.0,
    lineHeight: 37,
  },
  heroLine2: {
    fontSize: 33,
    fontWeight: '800',
    letterSpacing: -1.0,
    lineHeight: 37,
  },
  feedbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
  },
  feedbackText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  centerBox: {
    paddingVertical: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardsList: {
    gap: 12,
  },
  deviceCardBody: {
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  deviceTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  devicePhotoWrap: {
    width: 82,
    height: 82,
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
    flexShrink: 0,
  },
  devicePhoto: {
    width: '100%',
    height: '100%',
  },
  deviceTitleCol: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  deviceName: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  deviceStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  asleepRing: {
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
  },
  deviceSummary: {
    fontSize: 14,
    fontWeight: '500',
    letterSpacing: -0.1,
  },
  deviceSubMeta: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 1,
  },
  wakePill: {
    flexShrink: 0,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 74,
  },
  wakePillText: {
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  quickStrip: {
    gap: 10,
    marginTop: 4,
  },
  stripTitle: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1.1,
    paddingHorizontal: 2,
  },
  quickStripRow: {
    flexDirection: 'row',
    gap: 10,
  },
  quickTile: {
    flex: 1,
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
    gap: 6,
  },
  quickTileIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  quickTileLabel: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  quickTileSub: {
    fontSize: 12,
    fontWeight: '500',
  },
  sheetInner: {
    gap: 18,
  },
  sheetHeroWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  sheetHeroPhotoWrap: {
    width: 132,
    height: 132,
    borderRadius: 26,
    borderWidth: 1,
    overflow: 'hidden',
  },
  sheetHeroPhoto: {
    width: '100%',
    height: '100%',
  },
  quickActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  quickActionCol: {
    flex: 1,
    alignItems: 'center',
    gap: 7,
  },
  quickCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickActionLabel: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: -0.1,
  },
  metricsBox: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  metricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 15,
    paddingVertical: 13,
    gap: 12,
  },
  metricLabel: {
    fontSize: 14,
    fontWeight: '500',
  },
  metricValue: {
    flex: 1,
    textAlign: 'right',
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  aiSheetBody: {
    gap: 10,
    paddingBottom: 14,
  },
  aiSectionLbl: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginTop: 2,
  },
  aiEngineRow: {
    flexDirection: 'row',
    gap: 8,
  },
  aiEngineCard: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 11,
    paddingHorizontal: 10,
    gap: 4,
  },
  aiEngineTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  aiEngineName: {
    fontSize: 14,
    fontWeight: '700',
  },
  aiEngineSub: {
    fontSize: 11,
    fontWeight: '500',
  },
  aiModelsCol: {
    gap: 8,
  },
  aiModelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  aiModelName: {
    fontSize: 15,
    fontWeight: '700',
  },
  aiTelemetryRow: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
  },
  aiTelemetryBlock: {
    gap: 8,
    marginTop: 2,
  },
  aiTelemetryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  aiTelemetryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  aiStatTile: {
    width: '48.4%',
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 8,
    gap: 1,
  },
  aiStatLbl: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  aiStatVal: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  aiStatSub: {
    fontSize: 11,
    fontWeight: '500',
  },
  aiPowerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 48,
    borderRadius: 16,
    borderWidth: 1,
    marginTop: 4,
  },
  aiPowerBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
});
