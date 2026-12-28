import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { colors } from '../theme';
import type { ControlAuditEntry, ControlStatusResponse } from '../types';

export function ControlScreen() {
  const [status, setStatus] = useState<ControlStatusResponse | null>(null);
  const [audit, setAudit] = useState<ControlAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [waking, setWaking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const [statusData, auditData] = await Promise.all([
        api.getControlStatus(),
        api.getControlAudit().catch(() => []),
      ]);
      setStatus(statusData);
      setAudit(auditData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al consultar control');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleWakePc() {
    setWaking(true);
    try {
      const res = await api.triggerWol();
      Alert.alert(
        'Wake-on-LAN enviado',
        res.message || 'Paquete mágico UDP enviado desde el homelab.'
      );
      await loadData(true);
    } catch (err) {
      Alert.alert(
        'Error WoL',
        err instanceof Error ? err.message : 'No se pudo enviar el paquete WoL.'
      );
    } finally {
      setWaking(false);
    }
  }

  const pcState = status?.pc.state ?? 'unknown';
  const pcBadgeColor =
    pcState === 'online'
      ? colors.success
      : pcState === 'offline'
        ? colors.danger
        : colors.warning;

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => loadData(true)}
          tintColor={colors.accent}
        />
      }
    >
      <View style={styles.headerRow}>
        <Text style={styles.screenTitle}>Control PC / Homelab</Text>
        <View style={styles.adminBadge}>
          <Text style={styles.adminBadgeText}>ADMIN</Text>
        </View>
      </View>

      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      <TouchableOpacity
        style={[styles.wolButton, waking && { opacity: 0.7 }]}
        onPress={handleWakePc}
        disabled={waking}
        activeOpacity={0.85}
      >
        {waking ? (
          <ActivityIndicator color={colors.text} size="large" />
        ) : (
          <Ionicons name="power" size={36} color={colors.text} />
        )}
        <Text style={styles.wolTitle}>Encender PC (Wake-on-LAN)</Text>
        <Text style={styles.wolSubtitle}>
          Envía paquete mágico UDP desde el homelab
        </Text>
      </TouchableOpacity>

      {loading && !status ? (
        <View style={styles.centerBox}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : status ? (
        <>
          <View style={styles.card}>
            <View style={styles.cardRow}>
              <Text style={styles.cardTitle}>PC Principal</Text>
              <View style={[styles.statePill, { borderColor: pcBadgeColor }]}>
                <View style={[styles.stateDot, { backgroundColor: pcBadgeColor }]} />
                <Text style={[styles.stateText, { color: pcBadgeColor }]}>
                  {pcState.toUpperCase()}
                </Text>
              </View>
            </View>
            <Text style={styles.metaLine}>Host: {status.pc.host || 'No configurado'}</Text>
            <Text style={styles.metaLine}>
              MAC configurada: {status.pc.mac_configured ? 'Sí' : 'No'}
            </Text>
            <Text style={styles.metaLine}>
              Comprobado: {status.pc.checked_at}
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Homelab</Text>
            <Text style={styles.metaLine}>
              Snapshot disponible: {status.homelab.available ? 'Sí' : 'No'}
            </Text>
            {status.homelab.snapshot ? (
              <View style={styles.snapshotBox}>
                {Object.entries(status.homelab.snapshot)
                  .slice(0, 8)
                  .map(([k, v]) => (
                    <View key={k} style={styles.snapshotRow}>
                      <Text style={styles.snapshotKey}>{k}</Text>
                      <Text style={styles.snapshotVal} numberOfLines={1}>
                        {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                      </Text>
                    </View>
                  ))}
              </View>
            ) : null}
          </View>
        </>
      ) : null}

      <Text style={styles.sectionTitle}>Auditoría reciente</Text>
      {audit.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.metaLine}>Sin eventos registrados.</Text>
        </View>
      ) : (
        audit.slice(0, 10).map((entry) => (
          <View key={entry.id} style={styles.auditRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.auditAction}>
                {entry.action} → {entry.target}
              </Text>
              <Text style={styles.auditMeta}>
                {entry.username ? `${entry.username} · ` : ''}
                {entry.created_at}
              </Text>
            </View>
            <Text style={styles.auditResult}>{entry.result}</Text>
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    padding: 16,
    paddingBottom: 32,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  screenTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: colors.text,
  },
  adminBadge: {
    backgroundColor: colors.warningSoft,
    borderWidth: 1,
    borderColor: colors.warning,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  adminBadgeText: {
    color: colors.warning,
    fontSize: 11,
    fontWeight: '700',
  },
  wolButton: {
    backgroundColor: colors.accent,
    borderRadius: 20,
    paddingVertical: 24,
    paddingHorizontal: 16,
    alignItems: 'center',
    marginBottom: 16,
  },
  wolTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
    marginTop: 10,
  },
  wolSubtitle: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 13,
    marginTop: 4,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  cardTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 6,
  },
  statePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  stateDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  stateText: {
    fontSize: 11,
    fontWeight: '700',
  },
  metaLine: {
    color: colors.textMuted,
    fontSize: 13,
    marginTop: 3,
  },
  snapshotBox: {
    marginTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 8,
    gap: 6,
  },
  snapshotRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  snapshotKey: {
    color: colors.textDim,
    fontSize: 12,
  },
  snapshotVal: {
    color: colors.text,
    fontSize: 12,
    flex: 1,
    textAlign: 'right',
  },
  sectionTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
    marginTop: 6,
    marginBottom: 10,
  },
  auditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    gap: 10,
  },
  auditAction: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  auditMeta: {
    color: colors.textDim,
    fontSize: 12,
    marginTop: 2,
  },
  auditResult: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  centerBox: {
    paddingVertical: 30,
    alignItems: 'center',
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
    marginBottom: 12,
  },
});
