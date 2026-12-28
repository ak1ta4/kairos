import React, { useEffect, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { api, getStoredServerUrl } from '../lib/api';
import { scheduleLocalNotifications } from '../lib/notifications';
import { useTheme, type ThemePreference } from '../theme';
import {
  GlassButton,
  GlassCard,
  GlassSegmentedControl,
} from '../components/Glass';
import type { UserPublic } from '../types';

interface SettingsScreenProps {
  user: UserPublic;
  topInset?: number;
  bottomInset?: number;
  onLoggedOut: () => void;
}

export function SettingsScreen({
  user,
  topInset = 0,
  bottomInset = 96,
  onLoggedOut,
}: SettingsScreenProps) {
  const { theme, preference, setPreference } = useTheme();
  const [serverUrl, setServerUrl] = useState('—');
  const [notifStatus, setNotifStatus] = useState<string | null>(null);

  useEffect(() => {
    getStoredServerUrl().then(setServerUrl).catch(() => {});
  }, []);

  async function handleSyncNotifs() {
    setNotifStatus(null);
    try {
      const [subs, rems] = await Promise.all([
        api.getSubscriptions(),
        api.getReminders(),
      ]);
      const res = await scheduleLocalNotifications(subs, rems);
      if (!res.permissionGranted) {
        setNotifStatus('Permiso de notificaciones denegado.');
      } else {
        setNotifStatus(`${res.scheduledCount} notificaciones locales programadas.`);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    } catch {
      setNotifStatus('Error al sincronizar notificaciones.');
    }
  }

  function handleLogout() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    Alert.alert('Cerrar sesión', '¿Quieres salir de tu cuenta en este dispositivo?', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Cerrar sesión',
        style: 'destructive',
        onPress: async () => {
          await api.logout();
          onLoggedOut();
        },
      },
    ]);
  }

  return (
    <ScrollView
      contentContainerStyle={[
        styles.scrollContent,
        { paddingTop: topInset, paddingBottom: bottomInset + 20 },
      ]}
      showsVerticalScrollIndicator={false}
    >
      <Text style={[styles.largeTitle, { color: theme.text }]}>Ajustes</Text>

      {/* Apariencia */}
      <GlassCard radius={24} contentStyle={styles.sectionCard}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>
          Apariencia
        </Text>
        <GlassSegmentedControl<ThemePreference>
          value={preference}
          onChange={setPreference}
          options={[
            { key: 'system', label: 'Sistema' },
            { key: 'dark', label: 'Oscuro' },
            { key: 'light', label: 'Claro' },
          ]}
        />
      </GlassCard>

      {/* Cuenta y servidor */}
      <GlassCard radius={24} contentStyle={styles.sectionCard}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>
          Cuenta y servidor
        </Text>
        <View
          style={[
            styles.infoRow,
            { borderBottomColor: theme.separator },
          ]}
        >
          <Text style={[styles.infoKey, { color: theme.textSecondary }]}>
            Usuario
          </Text>
          <Text style={[styles.infoVal, { color: theme.text }]}>
            {user.username}
          </Text>
        </View>
        <View
          style={[
            styles.infoRow,
            { borderBottomColor: theme.separator },
          ]}
        >
          <Text style={[styles.infoKey, { color: theme.textSecondary }]}>
            Rol
          </Text>
          <Text style={[styles.infoVal, { color: theme.text }]}>
            {user.role}
          </Text>
        </View>
        <View
          style={[
            styles.infoRow,
            { borderBottomColor: theme.separator },
          ]}
        >
          <Text style={[styles.infoKey, { color: theme.textSecondary }]}>
            2FA (TOTP)
          </Text>
          <Text style={[styles.infoVal, { color: theme.text }]}>
            {user.totp_enabled ? 'Activo' : 'Desactivado'}
          </Text>
        </View>
        <View style={styles.infoRowLast}>
          <Text style={[styles.infoKey, { color: theme.textSecondary }]}>
            Servidor
          </Text>
          <Text
            style={[styles.infoVal, { color: theme.text }]}
            numberOfLines={1}
          >
            {serverUrl}
          </Text>
        </View>
      </GlassCard>

      {/* Notificaciones locales */}
      <GlassCard radius={24} contentStyle={styles.sectionCard}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>
          Notificaciones locales
        </Text>
        <GlassButton
          label="Sincronizar ahora"
          icon="notifications-outline"
          onPress={handleSyncNotifs}
        />
        {notifStatus ? (
          <Text style={[styles.statusText, { color: theme.textSecondary }]}>
            {notifStatus}
          </Text>
        ) : null}
      </GlassCard>

      {/* Cerrar sesión */}
      <GlassButton
        label="Cerrar sesión"
        icon="log-out-outline"
        variant="danger"
        onPress={handleLogout}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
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
  sectionCard: {
    padding: 16,
    gap: 12,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  infoRowLast: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 8,
    gap: 12,
  },
  infoKey: {
    fontSize: 14,
  },
  infoVal: {
    fontSize: 14,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  statusText: {
    fontSize: 13,
  },
});
