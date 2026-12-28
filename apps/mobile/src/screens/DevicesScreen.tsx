import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { useTheme } from '../theme';
import { GlassCard, GlassSheetModal } from '../components/Glass';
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
        const supported = await Linking.canOpenURL(url);
        if (!supported) {
          Alert.alert(
            'Moonlight no disponible',
            'Instala Moonlight en este iPhone para abrir la pantalla remota con un toque.'
          );
          return;
        }
        await Linking.openURL(url);
      } catch {
        Alert.alert(
          'Moonlight no disponible',
          'No se pudo abrir Moonlight. Comprueba que la app esté instalada.'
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
        {/* Plugged In Style Header */}
        <Animated.View entering={FadeInDown.duration(260)} style={styles.headerBlock}>
          <Text style={[styles.title, { color: theme.text }]}>Dispositivos</Text>
          <View style={styles.subtitleRow}>
            <Text style={[styles.subtitleBright, { color: theme.text }]}>
              {onlineCount} {onlineCount === 1 ? 'encendido' : 'encendidos'}
            </Text>
            <Text style={[styles.subtitleMuted, { color: theme.textTertiary }]}>
              {' · '}
            </Text>
            <Text style={[styles.subtitleMuted, { color: theme.textSecondary }]}>
              {asleepCount} {asleepCount === 1 ? 'dormido' : 'dormidos'}
            </Text>
          </View>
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
                    <GlassCard contentStyle={styles.deviceCardBody}>
                      <View style={styles.deviceTopRow}>
                        <View
                          style={[
                            styles.deviceIconWrap,
                            {
                              backgroundColor: device.online
                                ? theme.accentSoft
                                : theme.glassFillSubtle,
                              borderColor: device.online
                                ? theme.accentBorder
                                : theme.glassBorder,
                            },
                          ]}
                        >
                          <Ionicons
                            name={isServer ? 'server-outline' : 'desktop-outline'}
                            size={22}
                            color={device.online ? theme.accent : theme.textSecondary}
                          />
                        </View>

                        <View style={styles.deviceTitleCol}>
                          <View style={styles.deviceNameRow}>
                            <Text
                              style={[styles.deviceName, { color: theme.text }]}
                              numberOfLines={1}
                            >
                              {device.name}
                            </Text>
                            <Text
                              style={[
                                styles.deviceOsTag,
                                { color: theme.textTertiary },
                              ]}
                              numberOfLines={1}
                            >
                              · {device.os || (isServer ? 'Debian' : 'Arch')}
                            </Text>
                          </View>
                          <View style={styles.deviceStatusRow}>
                            <View
                              style={[
                                styles.liveDot,
                                {
                                  backgroundColor: device.online
                                    ? theme.success
                                    : theme.textTertiary,
                                },
                              ]}
                            />
                            <Text
                              style={[
                                styles.deviceSummary,
                                { color: theme.textSecondary },
                              ]}
                              numberOfLines={1}
                            >
                              {renderDeviceSummaryLine(device)}
                            </Text>
                          </View>
                        </View>

                        {!device.online && device.can_wake !== false ? (
                          <Pressable
                            onPress={(e) => {
                              e.stopPropagation();
                              handleWake(device);
                            }}
                            disabled={isWaking}
                            style={({ pressed }) => [
                              styles.wakePill,
                              {
                                backgroundColor: theme.accent,
                                opacity: isWaking ? 0.6 : pressed ? 0.84 : 1,
                              },
                            ]}
                          >
                            {isWaking ? (
                              <ActivityIndicator size="small" color={theme.accentText} />
                            ) : (
                              <>
                                <Ionicons
                                  name="power"
                                  size={13}
                                  color={theme.accentText}
                                />
                                <Text
                                  style={[
                                    styles.wakePillText,
                                    { color: theme.accentText },
                                  ]}
                                >
                                  Wake
                                </Text>
                              </>
                            )}
                          </Pressable>
                        ) : (
                          <Ionicons
                            name="chevron-forward"
                            size={18}
                            color={theme.textTertiary}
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
            {/* 4 Circular Quick Action Buttons */}
            <View style={styles.quickActionsRow}>
              <QuickCircleAction
                icon="terminal-outline"
                label="Terminal"
                accent
                onPress={() => openTerminalFor(selectedDevice)}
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
              <QuickCircleAction
                icon="power-outline"
                label="Energía"
                busy={busyAction === `wake:${selectedDevice.id}`}
                onPress={() => {
                  if (!selectedDevice.online) {
                    handleWake(selectedDevice);
                  } else {
                    Haptics.selectionAsync().catch(() => {});
                    showFeedback(`${selectedDevice.name} ya está encendido`);
                  }
                }}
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
    gap: 4,
    paddingHorizontal: 2,
    marginBottom: 2,
  },
  title: {
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -0.9,
  },
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  subtitleBright: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  subtitleMuted: {
    fontSize: 15,
    fontWeight: '500',
    letterSpacing: -0.2,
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
    paddingVertical: 15,
    paddingHorizontal: 16,
  },
  deviceTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
  },
  deviceIconWrap: {
    width: 46,
    height: 46,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deviceTitleCol: {
    flex: 1,
    gap: 4,
  },
  deviceNameRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
  },
  deviceName: {
    fontSize: 16.5,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  deviceOsTag: {
    fontSize: 13,
    fontWeight: '500',
  },
  deviceStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  deviceSummary: {
    flex: 1,
    fontSize: 13,
    letterSpacing: -0.1,
  },
  wakePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  wakePillText: {
    fontSize: 12.5,
    fontWeight: '700',
    letterSpacing: -0.1,
  },
  sheetInner: {
    gap: 18,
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
