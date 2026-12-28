import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { useTheme } from '../theme';
import { GlassButton, GlassCard, GlassSheetModal } from '../components/Glass';
import type { ControlAuditEntry, ControlStatusResponse } from '../types';

interface ControlScreenProps {
  bottomInset?: number;
}

type DetailTarget = 'pc' | 'homelab' | null;

function readMetric(
  snapshot: Record<string, unknown> | null | undefined,
  keys: string[],
  suffix = ''
): string {
  if (!snapshot) return '—';
  for (const key of keys) {
    const val = snapshot[key];
    if (typeof val === 'number') return `${val}${suffix}`;
    if (typeof val === 'string' && val.trim()) return `${val}${suffix}`;
  }
  return '—';
}

export function ControlScreen({ bottomInset = 96 }: ControlScreenProps) {
  const { theme } = useTheme();
  const [status, setStatus] = useState<ControlStatusResponse | null>(null);
  const [audit, setAudit] = useState<ControlAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [waking, setWaking] = useState(false);
  const [wolMsg, setWolMsg] = useState<string | null>(null);
  const [detailTarget, setDetailTarget] = useState<DetailTarget>(null);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const [st, aud] = await Promise.all([
        api.getControlStatus(),
        api.getControlAudit().catch(() => []),
      ]);
      setStatus(st);
      setAudit(aud);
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

  const pcOnline = Boolean(status?.pc.online);
  const homelabUp = Boolean(status?.homelab.available);
  const snap = status?.homelab.snapshot;

  const cpuVal = readMetric(snap, ['cpu_percent', 'cpu', 'cpu_usage'], '%');
  const ramVal = readMetric(snap, ['ram_percent', 'memory_percent', 'mem_percent'], '%');
  const tempVal = readMetric(snap, ['temp_c', 'temperature', 'cpu_temp'], '°C');
  const diskVal = readMetric(snap, ['disk_percent', 'disk_usage', 'disk'], '%');

  return (
    <View style={styles.flex}>
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: bottomInset + 20 },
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
        <Text style={[styles.largeTitle, { color: theme.text }]}>Control</Text>

        {loading && !status ? (
          <View style={styles.centerPad}>
            <ActivityIndicator color={theme.accent} size="large" />
          </View>
        ) : (
          <>
            {/* 2-Column Liquid Glass Fleet Cards */}
            <View style={styles.grid}>
              {/* PC Principal (Arch) */}
              <View style={styles.gridCol}>
                <Pressable
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setDetailTarget('pc');
                  }}
                  style={({ pressed }) => [
                    pressed && { transform: [{ scale: 0.97 }], opacity: 0.92 },
                  ]}
                >
                  <GlassCard radius={24} contentStyle={styles.deviceCard}>
                    <View style={styles.deviceTop}>
                      <View
                        style={[
                          styles.iconBadge,
                          { backgroundColor: theme.glassFillSubtle },
                        ]}
                      >
                        <Ionicons
                          name="desktop-outline"
                          size={22}
                          color={theme.text}
                        />
                      </View>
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
                    </View>

                    <View style={styles.deviceMeta}>
                      <Text
                        style={[styles.deviceTitle, { color: theme.text }]}
                        numberOfLines={1}
                      >
                        PC Principal
                      </Text>
                      <Text
                        style={[
                          styles.deviceSub,
                          { color: theme.textSecondary },
                        ]}
                        numberOfLines={1}
                      >
                        Arch · {pcOnline ? 'Online' : 'Offline'}
                      </Text>
                    </View>

                    <GlassButton
                      label={waking ? 'Enviando...' : 'Wake'}
                      icon="power"
                      variant="primary"
                      compact
                      disabled={waking}
                      onPress={handleWake}
                    />
                  </GlassCard>
                </Pressable>
              </View>

              {/* Homelab */}
              <View style={styles.gridCol}>
                <Pressable
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setDetailTarget('homelab');
                  }}
                  style={({ pressed }) => [
                    pressed && { transform: [{ scale: 0.97 }], opacity: 0.92 },
                  ]}
                >
                  <GlassCard radius={24} contentStyle={styles.deviceCard}>
                    <View style={styles.deviceTop}>
                      <View
                        style={[
                          styles.iconBadge,
                          { backgroundColor: theme.glassFillSubtle },
                        ]}
                      >
                        <Ionicons
                          name="server-outline"
                          size={22}
                          color={theme.text}
                        />
                      </View>
                      <View
                        style={[
                          styles.statusDot,
                          {
                            backgroundColor: homelabUp
                              ? theme.success
                              : theme.warning,
                          },
                        ]}
                      />
                    </View>

                    <View style={styles.deviceMeta}>
                      <Text
                        style={[styles.deviceTitle, { color: theme.text }]}
                        numberOfLines={1}
                      >
                        Homelab
                      </Text>
                      <Text
                        style={[
                          styles.deviceSub,
                          { color: theme.textSecondary },
                        ]}
                        numberOfLines={1}
                      >
                        {homelabUp ? 'Snapshot activo' : 'Sin snapshot'}
                      </Text>
                    </View>

                    <View style={styles.miniMetrics}>
                      <Text
                        style={[styles.miniMetricText, { color: theme.text }]}
                        numberOfLines={1}
                      >
                        CPU {cpuVal} · RAM {ramVal}
                      </Text>
                      <Text
                        style={[
                          styles.miniMetricSub,
                          { color: theme.textSecondary },
                        ]}
                        numberOfLines={1}
                      >
                        Temp {tempVal} · Disco {diskVal}
                      </Text>
                    </View>
                  </GlassCard>
                </Pressable>
              </View>
            </View>

            {wolMsg ? (
              <GlassCard radius={18} contentStyle={styles.noticeCard}>
                <Ionicons name="radio-outline" size={18} color={theme.accent} />
                <Text style={[styles.noticeText, { color: theme.text }]}>
                  {wolMsg}
                </Text>
              </GlassCard>
            ) : null}

            {/* Recent Audit Card */}
            <GlassCard radius={24} contentStyle={styles.auditCard}>
              <Text style={[styles.sectionTitle, { color: theme.text }]}>
                Actividad reciente
              </Text>
              {audit.length === 0 ? (
                <Text
                  style={[styles.emptyText, { color: theme.textSecondary }]}
                >
                  Sin eventos registrados.
                </Text>
              ) : (
                audit.slice(0, 6).map((entry, idx) => (
                  <View
                    key={entry.id}
                    style={[
                      styles.auditRow,
                      idx < Math.min(audit.length, 6) - 1 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.separator,
                      },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.auditAction, { color: theme.text }]}>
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
            </GlassCard>
          </>
        )}
      </ScrollView>

      {/* Device Details & Audit Sheet */}
      <GlassSheetModal
        visible={detailTarget !== null}
        onClose={() => setDetailTarget(null)}
        title={detailTarget === 'pc' ? 'PC Principal (Arch)' : 'Homelab'}
        subtitle={
          detailTarget === 'pc'
            ? status?.pc.host || 'Host local'
            : status?.homelab.snapshot_path || 'snapshot.json'
        }
      >
        {detailTarget === 'pc' ? (
          <View style={styles.sheetStack}>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: theme.textSecondary }]}>
                Estado
              </Text>
              <Text style={[styles.kvVal, { color: theme.text }]}>
                {status?.pc.state ?? 'unknown'}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: theme.textSecondary }]}>
                MAC configurada
              </Text>
              <Text style={[styles.kvVal, { color: theme.text }]}>
                {status?.pc.mac_configured ? 'Sí' : 'No'}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: theme.textSecondary }]}>
                Comprobado
              </Text>
              <Text style={[styles.kvVal, { color: theme.text }]}>
                {status?.pc.checked_at?.slice(0, 19).replace('T', ' ') || '—'}
              </Text>
            </View>
            <GlassButton
              label={waking ? 'Enviando...' : 'Despertar PC (WoL)'}
              icon="power"
              variant="primary"
              disabled={waking}
              onPress={handleWake}
            />
          </View>
        ) : (
          <View style={styles.sheetStack}>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: theme.textSecondary }]}>
                CPU
              </Text>
              <Text style={[styles.kvVal, { color: theme.text }]}>{cpuVal}</Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: theme.textSecondary }]}>
                RAM
              </Text>
              <Text style={[styles.kvVal, { color: theme.text }]}>{ramVal}</Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: theme.textSecondary }]}>
                Temperatura
              </Text>
              <Text style={[styles.kvVal, { color: theme.text }]}>{tempVal}</Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: theme.textSecondary }]}>
                Disco
              </Text>
              <Text style={[styles.kvVal, { color: theme.text }]}>{diskVal}</Text>
            </View>
          </View>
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
    paddingTop: 8,
    gap: 14,
  },
  largeTitle: {
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -0.7,
    marginBottom: 2,
  },
  centerPad: {
    paddingVertical: 48,
    alignItems: 'center',
  },
  grid: {
    flexDirection: 'row',
    marginHorizontal: -6,
  },
  gridCol: {
    flex: 1,
    paddingHorizontal: 6,
  },
  deviceCard: {
    padding: 15,
    gap: 12,
    minHeight: 176,
    justifyContent: 'space-between',
  },
  deviceTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  iconBadge: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  deviceMeta: {
    gap: 2,
  },
  deviceTitle: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  deviceSub: {
    fontSize: 12,
  },
  miniMetrics: {
    gap: 2,
  },
  miniMetricText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  miniMetricSub: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  noticeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
  },
  noticeText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
  },
  auditCard: {
    padding: 16,
    gap: 4,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.3,
    marginBottom: 6,
  },
  emptyText: {
    fontSize: 14,
    paddingVertical: 10,
  },
  auditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 10,
  },
  auditAction: {
    fontSize: 14,
    fontWeight: '600',
  },
  auditMeta: {
    fontSize: 12,
    marginTop: 2,
  },
  auditTime: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  sheetStack: {
    gap: 12,
  },
  kvRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  kvKey: {
    fontSize: 14,
  },
  kvVal: {
    fontSize: 15,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
