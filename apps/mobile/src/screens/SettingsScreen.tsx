import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api, getStoredServerUrl } from '../lib/api';
import { scheduleLocalNotifications } from '../lib/notifications';
import { colors } from '../theme';
import type { UserPublic } from '../types';

interface SettingsScreenProps {
  user: UserPublic;
  onLoggedOut: () => void;
}

export function SettingsScreen({ user, onLoggedOut }: SettingsScreenProps) {
  const [serverUrl, setServerUrl] = useState('');
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    getStoredServerUrl().then(setServerUrl).catch(() => {});
  }, []);

  async function handleSyncNotifications() {
    setSyncing(true);
    try {
      const [subs, rems] = await Promise.all([
        api.getSubscriptions(),
        api.getReminders(),
      ]);
      const result = await scheduleLocalNotifications(subs, rems);
      if (!result.permissionGranted) {
        Alert.alert(
          'Permisos denegados',
          'Activa las notificaciones para Kairos en Ajustes de iOS.'
        );
      } else {
        Alert.alert(
          'Notificaciones sincronizadas',
          `${result.scheduledCount} avisos locales programados en el dispositivo.`
        );
      }
    } catch (err) {
      Alert.alert(
        'Error',
        err instanceof Error ? err.message : 'No se pudieron sincronizar los avisos.'
      );
    } finally {
      setSyncing(false);
    }
  }

  async function handleLogout() {
    await api.logout();
    onLoggedOut();
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.screenTitle}>Ajustes</Text>

      <View style={styles.card}>
        <Text style={styles.sectionLabel}>Cuenta</Text>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>Usuario</Text>
          <Text style={styles.infoVal}>{user.username}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>Rol</Text>
          <Text style={styles.infoVal}>{user.role}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>Límite IA diario</Text>
          <Text style={styles.infoVal}>{user.ai_daily_limit}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>2FA (TOTP)</Text>
          <Text style={styles.infoVal}>
            {user.totp_enabled ? 'Activado' : 'Desactivado'}
          </Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionLabel}>Servidor</Text>
        <Text style={styles.serverUrl}>{serverUrl || '—'}</Text>
      </View>

      <TouchableOpacity
        style={styles.actionBtn}
        onPress={handleSyncNotifications}
        disabled={syncing}
      >
        {syncing ? (
          <ActivityIndicator color={colors.text} size="small" />
        ) : (
          <Ionicons name="notifications-outline" size={18} color={colors.text} />
        )}
        <Text style={styles.actionBtnText}>Sincronizar avisos locales (iOS)</Text>
      </TouchableOpacity>

      <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
        <Ionicons name="log-out-outline" size={18} color={colors.danger} />
        <Text style={styles.logoutBtnText}>Cerrar sesión</Text>
      </TouchableOpacity>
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
  screenTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 16,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
  },
  sectionLabel: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 10,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  infoKey: {
    color: colors.textMuted,
    fontSize: 14,
  },
  infoVal: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  serverUrl: {
    color: colors.text,
    fontSize: 14,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 14,
    marginBottom: 12,
  },
  actionBtnText: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: 12,
    paddingVertical: 14,
  },
  logoutBtnText: {
    color: colors.danger,
    fontSize: 15,
    fontWeight: '600',
  },
});
