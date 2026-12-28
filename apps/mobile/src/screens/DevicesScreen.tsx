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
import Animated, { FadeInDown } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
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
  const [devices, setDevices] = useState<DeviceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Ephemeral terminal session shared across devices until expiry or manual lock
  const [terminalDevice, setTerminalDevice] = useState<DeviceSummary | null>(null);
  const [terminalToken, setTerminalToken] = useState<string | null>(null);
  const [terminalExpiresAt, setTerminalExpiresAt] = useState<string | null>(null);
  const [filesDevice, setFilesDevice] = useState<DeviceSummary | null>(null);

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
      setDevices(list);
    } catch {
      try {
        const status = await api.getControlStatus();
        setDevices(buildFallbackDevices(status));
      } catch {
        // keep previous state
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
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
        Alert.alert(
          'Moonlight no disponible',
          'No se pudo abrir Moonlight automáticamente. Comprueba que la app esté instalada.'
        );
      }
    },
    []
  );

  const handleAiGpuAction = useCallback(
    async (device: DeviceSummary) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      const isPc = device.kind === 'desktop' || device.id === 'pc';
      if (isPc) {
        const running = Boolean(
          device.tintero?.running ?? device.tintero?.online ?? device.tintero?.active
        );
        const nextAction = running ? 'stop' : 'start';
        setBusyAction(`tintero:${device.id}`);
        try {
          await api.controlTintero(nextAction);
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          showFeedback(
            nextAction === 'start'
              ? 'Tintero (:8085) iniciado en PC'
              : 'Tintero (:8085) detenido'
          );
          await loadDevices(false);
        } catch (err) {
          showFeedback(
            err instanceof Error ? err.message : 'No se pudo controlar Tintero.'
          );
        } finally {
          setBusyAction(null);
        }
        return;
      }

      const m = device.metrics;
      const vram =
        m?.vram_used_mib != null && m?.vram_total_mib != null
          ? `${mibToGb(m.vram_used_mib)} / ${mibToGb(m.vram_total_mib)}`
          : 'Sin lectura VRAM';
      const temp = m?.gpu_temp_c != null ? ` · ${m.gpu_temp_c}°C` : '';
      showFeedback(`${formatGpuShort(m?.gpu_model)}: ${vram}${temp}`);
    },
    [loadDevices, showFeedback]
  );

  const openTerminalFor = useCallback((device: DeviceSummary) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setSelectedId(null);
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
    return tinteroOn
      ? 'Arch Linux · Tintero :8085 activo'
      : 'Arch Linux · Tintero en espera';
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
                            source={isServer ? HP_VICTUS_IMG : FRACTAL_NORTH_IMG}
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
                                ? isServer
                                  ? `On · ${device.os || 'Debian'}`
                                  : `On · ${device.os || 'Arch'}`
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
                            {isServer
                              ? renderDeviceSummaryLine(device)
                              : device.online
                                ? renderDeviceSummaryLine(device)
                                : 'Fractal North · RTX 4070'}
                          </Text>
                        </View>

                        {!device.online && device.can_wake !== false ? (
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

        {/* Quick Actions Strip (eliminates dead space cleanly) */}
        {devices.length > 0 && (
          <Animated.View entering={FadeInDown.delay(140).duration(280)} style={styles.quickStrip}>
            <Text style={[styles.stripTitle, { color: theme.textTertiary }]}>
              ACCIONES DIRECTAS · TAILSCALE
            </Text>
            <View style={styles.quickStripRow}>
              <Pressable
                onPress={() => {
                  const homelab = devices.find((d) => d.kind === 'server' || d.id === 'homelab') ?? devices[0];
                  if (homelab) openTerminalFor(homelab);
                }}
                style={({ pressed }) => [
                  styles.quickTile,
                  {
                    backgroundColor: theme.glassFill,
                    borderColor: theme.glassBorder,
                    opacity: pressed ? 0.78 : 1,
                    transform: [{ scale: pressed ? 0.97 : 1 }],
                  },
                ]}
              >
                <View style={[styles.quickTileIcon, { backgroundColor: theme.accentSoft }]}>
                  <Ionicons name="terminal-outline" size={18} color={theme.accent} />
                </View>
                <Text style={[styles.quickTileLabel, { color: theme.text }]} numberOfLines={1}>
                  Terminal 2FA
                </Text>
                <Text style={[styles.quickTileSub, { color: theme.textTertiary }]} numberOfLines={1}>
                  Homelab · Termius
                </Text>
              </Pressable>

                <Pressable
                  onPress={() => {
                    const homelab = devices.find((d) => d.kind === 'server' || d.id === 'homelab') ?? devices[0];
                    if (homelab) openFilesFor(homelab);
                  }}
                style={({ pressed }) => [
                  styles.quickTile,
                  {
                    backgroundColor: theme.glassFill,
                    borderColor: theme.glassBorder,
                    opacity: pressed ? 0.78 : 1,
                    transform: [{ scale: pressed ? 0.97 : 1 }],
                  },
                ]}
              >
                <View style={[styles.quickTileIcon, { backgroundColor: theme.accentSoft }]}>
                  <Ionicons name="folder-outline" size={18} color={theme.accent} />
                </View>
                <Text style={[styles.quickTileLabel, { color: theme.text }]} numberOfLines={1}>
                  Archivos
                </Text>
                <Text style={[styles.quickTileSub, { color: theme.textTertiary }]} numberOfLines={1}>
                  PC & Homelab
                </Text>
              </Pressable>

                <Pressable
                  onPress={() => {
                    const pc = devices.find((d) => d.kind === 'desktop' || d.id === 'pc-principal' || d.id === 'pc');
                    if (pc) handleOpenScreen(pc);
                  }}
                style={({ pressed }) => [
                  styles.quickTile,
                  {
                    backgroundColor: theme.glassFill,
                    borderColor: theme.glassBorder,
                    opacity: pressed ? 0.78 : 1,
                    transform: [{ scale: pressed ? 0.97 : 1 }],
                  },
                ]}
              >
                <View style={[styles.quickTileIcon, { backgroundColor: theme.glassFillSubtle }]}>
                  <Ionicons name="tv-outline" size={18} color={theme.text} />
                </View>
                <Text style={[styles.quickTileLabel, { color: theme.text }]} numberOfLines={1}>
                  Moonlight
                </Text>
                <Text style={[styles.quickTileSub, { color: theme.textTertiary }]} numberOfLines={1}>
                  Escritorio remoto
                </Text>
              </Pressable>
            </View>
          </Animated.View>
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
                  source={
                    selectedDevice.kind === 'server' || selectedDevice.id === 'homelab'
                      ? HP_VICTUS_IMG
                      : FRACTAL_NORTH_IMG
                  }
                  style={styles.sheetHeroPhoto}
                  resizeMode="cover"
                />
              </View>
            </View>

            {/* 4 Circular Quick Action Buttons */}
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
  busy = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  accent?: boolean;
  busy?: boolean;
}) {
  const { theme } = useTheme();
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
            backgroundColor: accent ? theme.accent : theme.glassFillStrong,
            borderColor: accent ? theme.accent : theme.glassBorder,
          },
        ]}
      >
        {busy ? (
          <ActivityIndicator
            size="small"
            color={accent ? theme.accentText : theme.text}
          />
        ) : (
          <Ionicons
            name={icon}
            size={22}
            color={accent ? theme.accentText : theme.text}
          />
        )}
      </View>
      <Text
        style={[styles.quickActionLabel, { color: theme.textSecondary }]}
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
});
