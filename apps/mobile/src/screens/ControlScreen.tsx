import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { cache } from '../lib/cache';
import { useTheme } from '../theme';
import { GlassButton, GlassCard, GlassSheetModal } from '../components/Glass';
import type {
  ContainerAction,
  ControlAuditEntry,
  ControlStatusResponse,
  HomelabContainer,
  TinteroAction,
} from '../types';

interface ControlScreenProps {
  bottomInset?: number;
}

type ContainerFilter = 'all' | 'running' | 'issues';

function formatUptime(seconds?: number): string {
  if (!seconds || seconds <= 0) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function mibToGb(mib?: number): string {
  if (typeof mib !== 'number' || Number.isNaN(mib)) return '—';
  return `${(mib / 1024).toFixed(1)} GB`;
}

function clampPct(val: number): number {
  if (Number.isNaN(val)) return 0;
  return Math.max(0, Math.min(100, val));
}

function barColor(pct: number, ok: string, warn: string, danger: string): string {
  if (pct >= 88) return danger;
  if (pct >= 72) return warn;
  return ok;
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

/** Signature homelab.akit4.com 3 concentric Aperture Rings SVG */
function ApertureRings({
  cpuPct,
  ramPct,
  tempPct,
  uptimeLabel,
  online,
  isDark,
}: {
  cpuPct: number;
  ramPct: number;
  tempPct: number;
  uptimeLabel: string;
  online: boolean;
  isDark: boolean;
}) {
  const size = 184;
  const cx = size / 2;
  const cy = size / 2;

  const rings = [
    { r: 80, pct: clampPct(cpuPct), color: isDark ? '#ECECEE' : '#111114', stroke: 6 },
    { r: 66, pct: clampPct(ramPct), color: isDark ? '#A8A8B0' : '#52525B', stroke: 6 },
    {
      r: 52,
      pct: clampPct(tempPct),
      color: tempPct >= 80 ? '#dc3c3d' : tempPct >= 65 ? '#fbb315' : '#0aac23',
      stroke: 5.5,
    },
  ];

  const trackColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)';

  return (
    <View style={styles.apertureWrap}>
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <Defs>
          <RadialGradient id="coreSphere" cx="50%" cy="35%" r="65%">
            <Stop
              offset="0%"
              stopColor={isDark ? '#1E1E24' : '#26262C'}
              stopOpacity="1"
            />
            <Stop
              offset="100%"
              stopColor={isDark ? '#0B0B0E' : '#111114'}
              stopOpacity="1"
            />
          </RadialGradient>
        </Defs>

        {rings.map((ring, idx) => {
          const circumference = 2 * Math.PI * ring.r;
          const dashOffset = circumference * (1 - ring.pct / 100);
          return (
            <React.Fragment key={idx}>
              <Circle
                cx={cx}
                cy={cy}
                r={ring.r}
                stroke={trackColor}
                strokeWidth={ring.stroke}
                fill="none"
              />
              <Circle
                cx={cx}
                cy={cy}
                r={ring.r}
                stroke={ring.color}
                strokeWidth={ring.stroke}
                strokeLinecap="round"
                strokeDasharray={`${circumference} ${circumference}`}
                strokeDashoffset={dashOffset}
                fill="none"
                rotation={-90}
                origin={`${cx}, ${cy}`}
              />
            </React.Fragment>
          );
        })}

        {/* Dark center sphere */}
        <Circle
          cx={cx}
          cy={cy}
          r={40}
          fill="url(#coreSphere)"
          stroke={isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.16)'}
          strokeWidth={1}
        />
      </Svg>

      <View style={styles.apertureCenterText} pointerEvents="none">
        <Text style={styles.apertureUptime} numberOfLines={1}>
          {uptimeLabel}
        </Text>
        <View style={styles.apertureStatusRow}>
          <View
            style={[
              styles.apertureDot,
              { backgroundColor: online ? '#0aac23' : '#dc3c3d' },
            ]}
          />
          <Text style={styles.apertureStatus}>
            {online ? 'ENCENDIDO' : 'SIN DATOS'}
          </Text>
        </View>
      </View>
    </View>
  );
}

function SectionHeading({ num, title }: { num: string; title: string }) {
  const { theme } = useTheme();
  return (
    <View style={styles.sectionHeadingRow}>
      <Text style={[styles.sectionNum, { color: theme.textTertiary }]}>
        {num}
      </Text>
      <Text style={[styles.sectionDash, { color: theme.textTertiary }]}>—</Text>
      <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
        {title}
      </Text>
    </View>
  );
}

function MetricBar({
  label,
  valueText,
  pct,
  color,
}: {
  label: string;
  valueText: string;
  pct: number;
  color: string;
}) {
  const { theme } = useTheme();
  const safePct = clampPct(pct);
  return (
    <View style={styles.barBlock}>
      <View style={styles.barHeader}>
        <Text style={[styles.barLabel, { color: theme.text }]} numberOfLines={1}>
          {label}
        </Text>
        <Text style={[styles.barValue, { color: theme.textSecondary }]}>
          {valueText}
        </Text>
      </View>
      <View
        style={[
          styles.barTrack,
          { backgroundColor: theme.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)' },
        ]}
      >
        <View
          style={[
            styles.barFill,
            { width: `${safePct}%`, backgroundColor: color },
          ]}
        />
      </View>
    </View>
  );
}

export function ControlScreen({ bottomInset = 96 }: ControlScreenProps) {
  const { theme } = useTheme();
  const [status, setStatus] = useState<ControlStatusResponse | null>(null);
  const [audit, setAudit] = useState<ControlAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [offline, setOffline] = useState(false);
  const [waking, setWaking] = useState(false);
  const [wolMsg, setWolMsg] = useState<string | null>(null);
  const [tinteroBusy, setTinteroBusy] = useState(false);
  const [tinteroMsg, setTinteroMsg] = useState<string | null>(null);

  // Container search & filter + action sheet
  const [containerQuery, setContainerQuery] = useState('');
  const [containerFilter, setContainerFilter] = useState<ContainerFilter>('all');
  const [selectedContainer, setSelectedContainer] = useState<HomelabContainer | null>(null);
  const [pendingAction, setPendingAction] = useState<ContainerAction | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionResult, setActionResult] = useState<{ ok: boolean; text: string } | null>(null);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    if (!isRefresh) {
      const [cachedStatus, cachedAudit] = await Promise.all([
        cache.getControlStatus(),
        cache.getControlAudit(),
      ]);
      if (cachedStatus) {
        setStatus(cachedStatus);
        setLoading(false);
      }
      if (cachedAudit) {
        setAudit(cachedAudit);
      }
    }
    try {
      const [st, aud] = await Promise.all([
        api.getControlStatus(),
        api.getControlAudit().catch(() => []),
      ]);
      setStatus(st);
      setAudit(aud);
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
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      await loadData(true);
    } catch (err) {
      setWolMsg(err instanceof Error ? err.message : 'Error al enviar WoL.');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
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
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      await loadData(true);
    } catch (err) {
      setTinteroMsg(
        err instanceof Error ? err.message : 'Error al controlar Tintero.'
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    } finally {
      setTinteroBusy(false);
    }
  }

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
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      loadData(true).catch(() => {});
    } catch (err) {
      setActionResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Error ejecutando acción.',
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    } finally {
      setActionBusy(false);
    }
  }

  const snap = status?.homelab.snapshot ?? null;
  const homelabUp = Boolean(status?.homelab.available && snap);
  const pcOnline = Boolean(status?.pc.online);
  const tinteroOnline = Boolean(
    status?.tintero?.online ?? status?.tintero?.active
  );
  const tinteroModel = status?.tintero?.model || null;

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

  const services = status?.services ?? [];

  return (
    <View style={styles.flex}>
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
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
        {/* Header */}
        <View style={styles.headerBlock}>
          <View style={styles.headerTitleRow}>
            <Text style={[styles.largeTitle, { color: theme.text }]}>Homelab</Text>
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
                <Text style={[styles.offlineBadgeText, { color: theme.textSecondary }]}>
                  Offline · caché local
                </Text>
              </View>
            )}
          </View>
          <Text style={[styles.subMono, { color: theme.textTertiary }]}>
            {snap?.generado_utc
              ? `snapshot · ${snap.generado_utc.slice(11, 16)} UTC`
              : 'homelab.akit4.com'}
          </Text>
        </View>

        {loading && !status ? (
          <View style={styles.centerPad}>
            <ActivityIndicator color={theme.accent} size="large" />
          </View>
        ) : (
          <>
            {/* 00 — ESTADO */}
            <SectionHeading num="00" title="ESTADO" />

            <GlassCard radius={20} contentStyle={styles.heroCard}>
              <ApertureRings
                cpuPct={cpuLoadPct}
                ramPct={ramPct}
                tempPct={tempRingPct}
                uptimeLabel={formatUptime(snap?.host?.uptime_segundos)}
                online={homelabUp}
                isDark={theme.isDark}
              />

              {/* Quick Stats Row */}
              <View style={styles.quickStatsRow}>
                <View style={styles.quickStat}>
                  <Text style={[styles.quickStatLabel, { color: theme.textTertiary }]}>
                    CARGA
                  </Text>
                  <Text style={[styles.quickStatVal, { color: theme.text }]}>
                    {snap?.host?.load_avg ? load1m.toFixed(2) : '—'}
                  </Text>
                </View>
                <View style={[styles.statDivider, { backgroundColor: theme.separator }]} />
                <View style={styles.quickStat}>
                  <Text style={[styles.quickStatLabel, { color: theme.textTertiary }]}>
                    RAM
                  </Text>
                  <Text style={[styles.quickStatVal, { color: theme.text }]}>
                    {ramTotal > 0 ? `${Math.round(ramPct)}%` : '—'}
                  </Text>
                </View>
                <View style={[styles.statDivider, { backgroundColor: theme.separator }]} />
                <View style={styles.quickStat}>
                  <Text style={[styles.quickStatLabel, { color: theme.textTertiary }]}>
                    GPU
                  </Text>
                  <Text style={[styles.quickStatVal, { color: theme.text }]}>
                    {gpu?.temp_c !== undefined ? `${gpu.temp_c}°C` : '—'}
                  </Text>
                </View>
                <View style={[styles.statDivider, { backgroundColor: theme.separator }]} />
                <View style={styles.quickStat}>
                  <Text style={[styles.quickStatLabel, { color: theme.textTertiary }]}>
                    DOCKER
                  </Text>
                  <Text
                    style={[
                      styles.quickStatVal,
                      {
                        color:
                          dockerIssues > 0
                            ? theme.warning
                            : dockerTotal > 0
                              ? theme.success
                              : theme.text,
                      },
                    ]}
                  >
                    {dockerTotal > 0 ? `${dockerRunning}/${dockerTotal}` : '—'}
                  </Text>
                </View>
              </View>
            </GlassCard>

            {/* PC Principal (Arch) + Motor Tintero (:8085) Card */}
            <GlassCard radius={20} contentStyle={styles.remoteCard}>
              <View style={styles.remoteRow}>
                <View style={styles.wolLeft}>
                  <View style={styles.wolTitleRow}>
                    <View
                      style={[
                        styles.statusDot,
                        {
                          backgroundColor: pcOnline
                            ? theme.success
                            : theme.textTertiary,
                        },
                      ]}
                    />
                    <Text style={[styles.wolTitle, { color: theme.text }]}>
                      PC Principal (Arch)
                    </Text>
                  </View>
                  <Text style={[styles.wolSub, { color: theme.textSecondary }]}>
                    {pcOnline ? 'Online' : 'Offline'} · {status?.pc.host || 'LAN'}
                  </Text>
                </View>
                <GlassButton
                  label={waking ? 'Enviando...' : 'Encender PC (WoL)'}
                  icon="power"
                  variant="primary"
                  compact
                  disabled={waking}
                  onPress={handleWake}
                />
              </View>

              <View
                style={[
                  styles.remoteDivider,
                  { backgroundColor: theme.separator },
                ]}
              />

              <View style={styles.remoteRow}>
                <View style={styles.wolLeft}>
                  <View style={styles.wolTitleRow}>
                    <View
                      style={[
                        styles.statusDot,
                        {
                          backgroundColor: tinteroOnline
                            ? theme.success
                            : theme.textTertiary,
                        },
                      ]}
                    />
                    <Text style={[styles.wolTitle, { color: theme.text }]}>
                      Motor Tintero (:8085)
                    </Text>
                  </View>
                  <Text
                    style={[styles.wolSub, { color: theme.textSecondary }]}
                    numberOfLines={1}
                  >
                    {tinteroOnline ? 'Activo' : 'Apagado'}
                    {tinteroModel ? ` · ${tinteroModel}` : ''}
                  </Text>
                </View>
                <GlassButton
                  label={
                    tinteroBusy
                      ? 'Procesando...'
                      : tinteroOnline
                        ? 'Parar Tintero'
                        : 'Encender Tintero'
                  }
                  icon={tinteroOnline ? 'stop-circle-outline' : 'play-circle-outline'}
                  variant={tinteroOnline ? 'danger' : 'success'}
                  compact
                  disabled={tinteroBusy}
                  onPress={() => handleTintero(tinteroOnline ? 'stop' : 'start')}
                />
              </View>
            </GlassCard>

            {wolMsg ? (
              <GlassCard radius={16} contentStyle={styles.noticeCard}>
                <Ionicons name="radio-outline" size={16} color={theme.text} />
                <Text style={[styles.noticeText, { color: theme.text }]}>
                  {wolMsg}
                </Text>
              </GlassCard>
            ) : null}

            {tinteroMsg ? (
              <GlassCard radius={16} contentStyle={styles.noticeCard}>
                <Ionicons name="hardware-chip-outline" size={16} color={theme.text} />
                <Text style={[styles.noticeText, { color: theme.text }]}>
                  {tinteroMsg}
                </Text>
              </GlassCard>
            ) : null}

            {/* 01 — RENDIMIENTO & DISCOS */}
            <SectionHeading num="01" title="RENDIMIENTO & DISCOS" />
            <GlassCard radius={20} contentStyle={styles.stackCard}>
              <MetricBar
                label="RAM"
                valueText={
                  ramTotal > 0
                    ? `${mibToGb(ramUsed)} / ${mibToGb(ramTotal)} (${Math.round(ramPct)}%)`
                    : '—'
                }
                pct={ramPct}
                color={barColor(ramPct, theme.text, theme.warning, theme.danger)}
              />
              {swapTotal > 0 && (
                <MetricBar
                  label="Swap"
                  valueText={`${mibToGb(swapUsed)} / ${mibToGb(swapTotal)} (${Math.round(swapPct)}%)`}
                  pct={swapPct}
                  color={barColor(swapPct, theme.textSecondary, theme.warning, theme.danger)}
                />
              )}
              {(snap?.discos ?? []).map((disk) => (
                <MetricBar
                  key={disk.punto}
                  label={`Disco ${disk.punto}`}
                  valueText={`${disk.usado_gb.toFixed(0)} / ${disk.total_gb.toFixed(0)} GB (${Math.round(disk.pct)}%)`}
                  pct={disk.pct}
                  color={barColor(disk.pct, theme.text, theme.warning, theme.danger)}
                />
              ))}

              {gpu && (
                <View
                  style={[
                    styles.gpuBox,
                    {
                      backgroundColor: theme.glassFillSubtle,
                      borderColor: theme.glassBorderSubtle,
                    },
                  ]}
                >
                  <View style={styles.gpuHeader}>
                    <Text
                      style={[styles.gpuTitle, { color: theme.text }]}
                      numberOfLines={1}
                    >
                      {gpu.modelo || 'GPU'}
                    </Text>
                    <Text style={[styles.gpuMeta, { color: theme.textSecondary }]}>
                      {gpu.temp_c ?? '—'}°C · {gpu.uso_pct ?? 0}% uso
                    </Text>
                  </View>
                  <MetricBar
                    label="VRAM"
                    valueText={`${gpu.vram_usada_mib ?? 0} / ${gpu.vram_total_mib ?? 0} MiB`}
                    pct={gpuVramPct}
                    color={barColor(gpuVramPct, theme.success, theme.warning, theme.danger)}
                  />
                </View>
              )}
            </GlassCard>

            {/* 02 — SEGURIDAD */}
            <SectionHeading num="02" title="SEGURIDAD" />
            <View style={styles.secGrid}>
              {/* Wazuh */}
              <View style={styles.secCol}>
                <GlassCard radius={18} contentStyle={styles.secCard}>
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
                              ? theme.danger
                              : seg?.wazuh?.ok
                                ? theme.success
                                : theme.warning,
                        },
                      ]}
                    />
                  </View>
                  <Text style={[styles.secBig, { color: theme.text }]}>
                    CIS {seg?.wazuh?.cis ?? '—'}
                  </Text>
                  <Text style={[styles.secMeta, { color: theme.textSecondary }]}>
                    24h: {seg?.wazuh?.total_24h ?? 0} · graves:{' '}
                    {seg?.wazuh?.n_graves_nuevas ?? 0}
                  </Text>
                </GlassCard>
              </View>

              {/* Suricata */}
              <View style={styles.secCol}>
                <GlassCard radius={18} contentStyle={styles.secCard}>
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
                              ? theme.danger
                              : theme.success,
                        },
                      ]}
                    />
                  </View>
                  <Text style={[styles.secBig, { color: theme.text }]}>
                    {seg?.suricata?.reglas
                      ? `${(seg.suricata.reglas / 1000).toFixed(1)}k reglas`
                      : '—'}
                  </Text>
                  <Text style={[styles.secMeta, { color: theme.textSecondary }]}>
                    24h: {seg?.suricata?.total_24h ?? 0} · graves:{' '}
                    {seg?.suricata?.n_graves_nuevas ?? 0}
                  </Text>
                </GlassCard>
              </View>

              {/* ClamAV */}
              <View style={styles.secCol}>
                <GlassCard radius={18} contentStyle={styles.secCard}>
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
                              ? theme.danger
                              : seg?.antivirus?.ok
                                ? theme.success
                                : theme.warning,
                        },
                      ]}
                    />
                  </View>
                  <Text style={[styles.secBig, { color: theme.text }]}>
                    {seg?.antivirus?.n_infectados ?? 0} infect.
                  </Text>
                  <Text style={[styles.secMeta, { color: theme.textSecondary }]}>
                    {seg?.antivirus?.archivos ?? 0} archivos
                  </Text>
                </GlassCard>
              </View>

              {/* Fail2ban */}
              <View style={styles.secCol}>
                <GlassCard radius={18} contentStyle={styles.secCard}>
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
                              ? theme.warning
                              : theme.success,
                        },
                      ]}
                    />
                  </View>
                  <Text style={[styles.secBig, { color: theme.text }]}>
                    {seg?.fail2ban_sshd?.activos ?? 0} activos
                  </Text>
                  <Text style={[styles.secMeta, { color: theme.textSecondary }]}>
                    {seg?.fail2ban_sshd?.totales ?? 0} bans totales
                  </Text>
                </GlassCard>
              </View>
            </View>

            {/* 03 — CONTENEDORES */}
            <SectionHeading
              num="03"
              title={`CONTENEDORES (${dockerRunning}/${dockerTotal})`}
            />
            <GlassCard radius={20} contentStyle={styles.stackCard}>
              <View
                style={[
                  styles.searchBox,
                  {
                    backgroundColor: theme.inputFill,
                    borderColor: theme.glassBorder,
                  },
                ]}
              >
                <Ionicons
                  name="search"
                  size={16}
                  color={theme.textTertiary}
                />
                <TextInput
                  value={containerQuery}
                  onChangeText={setContainerQuery}
                  placeholder="Filtrar contenedor..."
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
                    { key: 'all', label: 'Todos' },
                    { key: 'running', label: 'En marcha' },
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

              {filteredContainers.length === 0 ? (
                <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                  Sin contenedores que coincidan.
                </Text>
              ) : (
                <View style={styles.containerList}>
                  {filteredContainers.map((c) => {
                    const issue = isContainerIssue(c);
                    const statusLabel = (c.estado || (issue ? 'issue' : 'running')).toLowerCase();
                    const cpuText =
                      c.cpu !== undefined && c.cpu !== ''
                        ? `CPU ${c.cpu}`
                        : null;
                    const memText = c.mem ? `RAM ${c.mem}` : null;
                    const uptimeText = c.detalle ? c.detalle : null;
                    return (
                      <Pressable
                        key={c.nombre}
                        onPress={() => openContainerSheet(c)}
                        style={({ pressed }) => [
                          styles.containerCard,
                          {
                            backgroundColor: theme.glassFillSubtle,
                            borderColor: theme.glassBorderSubtle,
                            opacity: pressed ? 0.78 : 1,
                            transform: [{ scale: pressed ? 0.99 : 1 }],
                          },
                        ]}
                      >
                        {/* Top Row: dot + 15px bold name + status pill + chevron */}
                        <View style={styles.containerTopRow}>
                          <View
                            style={[
                              styles.statusDotLg,
                              {
                                backgroundColor: issue ? theme.danger : '#0aac23',
                              },
                            ]}
                          />
                          <Text
                            style={[styles.containerName, { color: theme.text }]}
                            numberOfLines={1}
                          >
                            {c.nombre}
                          </Text>
                          <View
                            style={[
                              styles.statusPill,
                              {
                                backgroundColor: issue
                                  ? 'rgba(220, 60, 61, 0.16)'
                                  : 'rgba(10, 172, 35, 0.16)',
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.statusPillText,
                                { color: issue ? theme.danger : '#0aac23' },
                              ]}
                              numberOfLines={1}
                            >
                              {statusLabel}
                            </Text>
                          </View>
                          <Ionicons
                            name="chevron-forward"
                            size={16}
                            color={theme.textTertiary}
                          />
                        </View>

                        {/* Bottom Row: well-spaced 13px tabular-nums stats */}
                        <View style={styles.containerBottomRow}>
                          {cpuText && (
                            <Text
                              style={[
                                styles.containerStatText,
                                { color: theme.textSecondary },
                              ]}
                              numberOfLines={1}
                            >
                              {cpuText}
                            </Text>
                          )}
                          {memText && (
                            <Text
                              style={[
                                styles.containerStatText,
                                { color: theme.textSecondary },
                              ]}
                              numberOfLines={1}
                            >
                              {memText}
                            </Text>
                          )}
                          {uptimeText && (
                            <Text
                              style={[
                                styles.containerStatUptime,
                                { color: theme.textTertiary },
                              ]}
                              numberOfLines={1}
                            >
                              {uptimeText}
                            </Text>
                          )}
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </GlassCard>

            {/* 04 — ACCESOS */}
            {services.length > 0 && (
              <>
                <SectionHeading num="04" title="ACCESOS" />
                <GlassCard radius={20} contentStyle={styles.stackCard}>
                  {services.map((group) => (
                    <View key={group.grupo} style={styles.serviceGroup}>
                      <Text
                        style={[
                          styles.serviceGroupTitle,
                          { color: theme.textTertiary },
                        ]}
                      >
                        {group.grupo.toUpperCase()}
                      </Text>
                      <View style={styles.servicePillsWrap}>
                        {group.servicios.map((s) => (
                          <Pressable
                            key={`${group.grupo}-${s.nombre}`}
                            onPress={() => {
                              Haptics.impactAsync(
                                Haptics.ImpactFeedbackStyle.Light
                              ).catch(() => {});
                              Linking.openURL(s.url).catch(() => {});
                            }}
                            style={({ pressed }) => [
                              styles.servicePill,
                              {
                                backgroundColor: theme.glassFillSubtle,
                                borderColor: theme.glassBorder,
                                opacity: pressed ? 0.72 : 1,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.servicePillText,
                                { color: theme.text },
                              ]}
                              numberOfLines={1}
                            >
                              {s.nombre}
                            </Text>
                            <Ionicons
                              name="arrow-up-outline"
                              size={12}
                              color={theme.textTertiary}
                              style={{ transform: [{ rotate: '45deg' }] }}
                            />
                          </Pressable>
                        ))}
                      </View>
                    </View>
                  ))}
                </GlassCard>
              </>
            )}

            {/* 05 — TAREAS & AUDITORÍA */}
            <SectionHeading num="05" title="TAREAS & AUDITORÍA" />
            <GlassCard radius={20} contentStyle={styles.stackCard}>
              {systemdEntries.length > 0 && (
                <View style={styles.subSection}>
                  <Text
                    style={[
                      styles.serviceGroupTitle,
                      { color: theme.textTertiary },
                    ]}
                  >
                    SYSTEMD
                  </Text>
                  {systemdEntries.map(([name, info], idx) => {
                    const ok =
                      info.estado === 'active' ||
                      info.resultado === 'success';
                    return (
                      <View
                        key={name}
                        style={[
                          styles.auditRow,
                          idx < systemdEntries.length - 1 && {
                            borderBottomWidth: StyleSheet.hairlineWidth,
                            borderBottomColor: theme.separator,
                          },
                        ]}
                      >
                        <View
                          style={[
                            styles.statusDot,
                            {
                              backgroundColor: ok
                                ? theme.success
                                : theme.warning,
                            },
                          ]}
                        />
                        <Text
                          style={[styles.auditAction, { color: theme.text, flex: 1 }]}
                          numberOfLines={1}
                        >
                          {name}
                        </Text>
                        <Text
                          style={[
                            styles.auditTime,
                            { color: theme.textSecondary },
                          ]}
                        >
                          {info.estado || info.resultado || '—'}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              )}

              <View style={styles.subSection}>
                <Text
                  style={[
                    styles.serviceGroupTitle,
                    { color: theme.textTertiary },
                  ]}
                >
                  AUDITORÍA WOL
                </Text>
                {audit.length === 0 ? (
                  <Text
                    style={[styles.emptyText, { color: theme.textSecondary }]}
                  >
                    Sin eventos registrados.
                  </Text>
                ) : (
                  audit.slice(0, 5).map((entry, idx) => (
                    <View
                      key={entry.id}
                      style={[
                        styles.auditRow,
                        idx < Math.min(audit.length, 5) - 1 && {
                          borderBottomWidth: StyleSheet.hairlineWidth,
                          borderBottomColor: theme.separator,
                        },
                      ]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[styles.auditAction, { color: theme.text }]}
                        >
                          {entry.action} · {entry.target}
                        </Text>
                        <Text
                          style={[
                            styles.auditMeta,
                            { color: theme.textSecondary },
                          ]}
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
              </View>
            </GlassCard>
          </>
        )}
      </ScrollView>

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
                <Text style={[styles.sheetInfoLabel, { color: theme.textTertiary }]}>
                  Estado
                </Text>
                <Text
                  style={[
                    styles.sheetInfoVal,
                    {
                      color: isContainerIssue(selectedContainer)
                        ? theme.danger
                        : '#0aac23',
                    },
                  ]}
                >
                  {selectedContainer.estado}
                </Text>
              </View>
              <View style={styles.sheetInfoRow}>
                <Text style={[styles.sheetInfoLabel, { color: theme.textTertiary }]}>
                  CPU
                </Text>
                <Text style={[styles.sheetInfoVal, { color: theme.text }]}>
                  {selectedContainer.cpu !== undefined && selectedContainer.cpu !== ''
                    ? String(selectedContainer.cpu)
                    : '—'}
                </Text>
              </View>
              <View style={styles.sheetInfoRow}>
                <Text style={[styles.sheetInfoLabel, { color: theme.textTertiary }]}>
                  RAM
                </Text>
                <Text style={[styles.sheetInfoVal, { color: theme.text }]}>
                  {selectedContainer.mem || '—'}
                </Text>
              </View>
              <View style={styles.sheetInfoRow}>
                <Text style={[styles.sheetInfoLabel, { color: theme.textTertiary }]}>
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
                      ? 'rgba(10, 172, 35, 0.14)'
                      : 'rgba(220, 60, 61, 0.14)',
                    borderColor: actionResult.ok
                      ? 'rgba(10, 172, 35, 0.35)'
                      : 'rgba(220, 60, 61, 0.35)',
                  },
                ]}
              >
                <Ionicons
                  name={actionResult.ok ? 'checkmark-circle' : 'alert-circle'}
                  size={18}
                  color={actionResult.ok ? '#0aac23' : theme.danger}
                />
                <Text style={[styles.resultText, { color: theme.text }]}>
                  {actionResult.text}
                </Text>
              </View>
            )}
          </>
        )}
      </GlassSheetModal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 6,
    gap: 12,
  },
  headerBlock: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  largeTitle: {
    fontSize: 32,
    fontWeight: '700',
    letterSpacing: -0.7,
  },
  subMono: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.3,
  },
  centerPad: {
    paddingVertical: 56,
    alignItems: 'center',
  },
  sectionHeadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
    paddingHorizontal: 2,
  },
  sectionNum: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.8,
  },
  sectionDash: {
    fontSize: 11,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  heroCard: {
    alignItems: 'center',
    gap: 16,
    paddingVertical: 20,
  },
  apertureWrap: {
    width: 184,
    height: 184,
    alignItems: 'center',
    justifyContent: 'center',
  },
  apertureCenterText: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    width: 76,
  },
  apertureUptime: {
    color: '#ECECEE',
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.3,
  },
  apertureStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 3,
  },
  apertureDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  apertureStatus: {
    color: '#A8A8B0',
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  quickStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    paddingTop: 4,
  },
  quickStat: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
  },
  quickStatLabel: {
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.7,
  },
  quickStatVal: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  statDivider: {
    width: 1,
    height: 24,
  },
  wolCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  wolLeft: {
    flex: 1,
    gap: 3,
  },
  wolTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  wolTitle: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  wolSub: {
    fontSize: 12,
    paddingLeft: 16,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  noticeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
  },
  noticeText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
  },
  stackCard: {
    gap: 12,
  },
  barBlock: {
    gap: 6,
  },
  barHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  barLabel: {
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },
  barValue: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  barTrack: {
    height: 6,
    borderRadius: 999,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 999,
  },
  gpuBox: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 10,
    marginTop: 2,
  },
  gpuHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  gpuTitle: {
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
  },
  gpuMeta: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  secGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -5,
    rowGap: 10,
  },
  secCol: {
    width: '50%',
    paddingHorizontal: 5,
  },
  secCard: {
    padding: 13,
    gap: 6,
  },
  secTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  secTitle: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  secBig: {
    fontSize: 17,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.3,
  },
  secMeta: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 40,
    gap: 8,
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
  containerScroll: {
    maxHeight: 280,
  },
  containerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    gap: 10,
  },
  containerMain: {
    flex: 1,
    gap: 2,
  },
  containerName: {
    fontSize: 15,
    fontWeight: '700',
    flex: 1,
    letterSpacing: -0.2,
  },
  containerDetail: {
    fontSize: 11,
  },
  containerStats: {
    alignItems: 'flex-end',
    gap: 1,
  },
  containerMono: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  containerMonoSub: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  serviceGroup: {
    gap: 8,
  },
  serviceGroupTitle: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
  },
  servicePillsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  servicePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  servicePillText: {
    fontSize: 13,
    fontWeight: '600',
  },
  subSection: {
    gap: 4,
  },
  emptyText: {
    fontSize: 13,
    paddingVertical: 6,
  },
  auditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    gap: 10,
  },
  auditAction: {
    fontSize: 13,
    fontWeight: '600',
  },
  auditMeta: {
    fontSize: 12,
    marginTop: 1,
  },
  auditTime: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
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
    fontWeight: '600',
  },
  remoteCard: {
    gap: 14,
  },
  remoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  remoteDivider: {
    height: StyleSheet.hairlineWidth,
  },
  containerList: {
    gap: 0,
  },
  containerCard: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    marginBottom: 10,
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
  },
  containerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  statusDotLg: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  containerBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 14,
    paddingLeft: 19,
  },
  containerStatText: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  containerStatUptime: {
    fontSize: 13,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  sheetInfoGrid: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  sheetInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  sheetInfoLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  sheetInfoVal: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
    textAlign: 'right',
  },
  confirmBox: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  confirmText: {
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
  confirmRow: {
    flexDirection: 'row',
    gap: 10,
  },
  sheetActionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  resultBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
  },
  resultText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
  },
});
