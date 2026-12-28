import React, { useEffect, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { api, getStoredServerUrl } from '../lib/api';
import { copyText } from '../lib/clipboard';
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

const APPLE_PAY_PAYLOAD =
  '{"merchant": "Comercio", "amount": "Importe", "source": "apple_pay"}';

export function SettingsScreen({
  user,
  topInset = 0,
  bottomInset = 96,
  onLoggedOut,
}: SettingsScreenProps) {
  const { theme, preference, setPreference } = useTheme();
  const [serverUrl, setServerUrl] = useState('—');
  const [notifStatus, setNotifStatus] = useState<string | null>(null);

  // Apple Pay & Back Tap Shortcut state
  const [creatingToken, setCreatingToken] = useState(false);
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'token' | 'url' | 'json' | null>(
    null
  );

  useEffect(() => {
    getStoredServerUrl().then(setServerUrl).catch(() => {});
  }, []);

  const quickExpenseUrl =
    serverUrl && serverUrl !== '—'
      ? `${serverUrl}/api/expenses/quick`
      : 'http://<servidor>:3080/api/expenses/quick';

  async function handleCopy(key: 'token' | 'url' | 'json', value: string) {
    Haptics.selectionAsync().catch(() => {});
    const res = await copyText(value).catch(() => 'shared');
    if (res === 'copied') {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    }
  }

  async function handleGenerateApplePayToken() {
    if (creatingToken) return;
    setCreatingToken(true);
    setTokenError(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      const label = `Apple Pay iOS ${new Date().toISOString().slice(0, 10)}`;
      const res = await api.createToken(label, 'expense');
      setGeneratedToken(res.token);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {}
      );
    } catch (err) {
      setTokenError(
        err instanceof Error
          ? err.message
          : 'No se pudo generar el token (requiere sesión activa).'
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {}
      );
    } finally {
      setCreatingToken(false);
    }
  }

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
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
          () => {}
        );
      }
    } catch {
      setNotifStatus('Error al sincronizar notificaciones.');
    }
  }

  function handleLogout() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    Alert.alert(
      'Cerrar sesión',
      '¿Quieres salir de tu cuenta en este dispositivo?',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Cerrar sesión',
          style: 'destructive',
          onPress: async () => {
            await api.logout();
            onLoggedOut();
          },
        },
      ]
    );
  }

  return (
    <ScrollView
      contentContainerStyle={[
        styles.scrollContent,
        { paddingTop: topInset, paddingBottom: bottomInset + 24 },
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

      {/* Atajos iOS (Apple Pay & Doble toque) */}
      <GlassCard radius={24} contentStyle={styles.sectionCard}>
        <View style={styles.shortcutHeader}>
          <View
            style={[
              styles.shortcutIconBadge,
              {
                backgroundColor: theme.accentSoft,
                borderColor: theme.accentBorder,
              },
            ]}
          >
            <Ionicons name="card-outline" size={18} color={theme.accent} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>
              Atajos iOS (Apple Pay & Doble toque)
            </Text>
            <Text style={[styles.shortcutSub, { color: theme.textSecondary }]}>
              Registra gastos al instante con Wallet o doble toque trasero.
            </Text>
          </View>
        </View>

        <GlassButton
          label={
            creatingToken
              ? 'Generando token...'
              : 'Generar token para Apple Pay'
          }
          icon="key-outline"
          variant="primary"
          disabled={creatingToken}
          onPress={handleGenerateApplePayToken}
        />

        {tokenError ? (
          <Text style={[styles.errorText, { color: theme.danger }]}>
            {tokenError}
          </Text>
        ) : null}

        {generatedToken ? (
          <View
            style={[
              styles.codeBox,
              {
                backgroundColor: theme.accentSoft,
                borderColor: theme.accentBorder,
              },
            ]}
          >
            <View style={styles.codeHeader}>
              <Text style={[styles.codeLabel, { color: theme.accent }]}>
                TOKEN SCOPE: EXPENSE (COPIA AHORA)
              </Text>
              <Pressable
                onPress={() => handleCopy('token', generatedToken)}
                hitSlop={8}
                style={styles.copyInlineBtn}
              >
                <Ionicons
                  name={copiedKey === 'token' ? 'checkmark' : 'copy-outline'}
                  size={14}
                  color={theme.accent}
                />
                <Text style={[styles.copyInlineText, { color: theme.accent }]}>
                  {copiedKey === 'token' ? 'Copiado' : 'Copiar'}
                </Text>
              </Pressable>
            </View>
            <Text
              selectable
              style={[styles.codeMono, { color: theme.text }]}
            >
              {generatedToken}
            </Text>
            <Text style={[styles.codeHint, { color: theme.textSecondary }]}>
              Header: Authorization: Bearer {generatedToken.slice(0, 14)}...
            </Text>
          </View>
        ) : null}

        {/* Copyable Endpoint URL */}
        <View
          style={[
            styles.codeBox,
            {
              backgroundColor: theme.inputFill,
              borderColor: theme.glassBorderSubtle,
            },
          ]}
        >
          <View style={styles.codeHeader}>
            <Text style={[styles.codeLabel, { color: theme.textTertiary }]}>
              POST URL
            </Text>
            <Pressable
              onPress={() => handleCopy('url', quickExpenseUrl)}
              hitSlop={8}
              style={styles.copyInlineBtn}
            >
              <Ionicons
                name={copiedKey === 'url' ? 'checkmark' : 'copy-outline'}
                size={14}
                color={copiedKey === 'url' ? theme.gruvGreen : theme.accent}
              />
              <Text
                style={[
                  styles.copyInlineText,
                  {
                    color: copiedKey === 'url' ? theme.gruvGreen : theme.accent,
                  },
                ]}
              >
                {copiedKey === 'url' ? 'Copiada' : 'Copiar URL'}
              </Text>
            </Pressable>
          </View>
          <Text selectable style={[styles.codeMono, { color: theme.text }]}>
            {quickExpenseUrl}
          </Text>
        </View>

        {/* Copyable JSON Payload */}
        <View
          style={[
            styles.codeBox,
            {
              backgroundColor: theme.inputFill,
              borderColor: theme.glassBorderSubtle,
            },
          ]}
        >
          <View style={styles.codeHeader}>
            <Text style={[styles.codeLabel, { color: theme.textTertiary }]}>
              CUERPO JSON (ATAJOS)
            </Text>
            <Pressable
              onPress={() => handleCopy('json', APPLE_PAY_PAYLOAD)}
              hitSlop={8}
              style={styles.copyInlineBtn}
            >
              <Ionicons
                name={copiedKey === 'json' ? 'checkmark' : 'copy-outline'}
                size={14}
                color={copiedKey === 'json' ? theme.gruvGreen : theme.accent}
              />
              <Text
                style={[
                  styles.copyInlineText,
                  {
                    color: copiedKey === 'json' ? theme.gruvGreen : theme.accent,
                  },
                ]}
              >
                {copiedKey === 'json' ? 'Copiado' : 'Copiar JSON'}
              </Text>
            </Pressable>
          </View>
          <Text selectable style={[styles.codeMono, { color: theme.text }]}>
            {APPLE_PAY_PAYLOAD}
          </Text>
        </View>
      </GlassCard>

      {/* Cuenta y servidor */}
      <GlassCard radius={24} contentStyle={styles.sectionCard}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>
          Cuenta y servidor
        </Text>
        <View
          style={[styles.infoRow, { borderBottomColor: theme.separator }]}
        >
          <Text style={[styles.infoKey, { color: theme.textSecondary }]}>
            Usuario
          </Text>
          <Text style={[styles.infoVal, { color: theme.text }]}>
            {user.username}
          </Text>
        </View>
        <View
          style={[styles.infoRow, { borderBottomColor: theme.separator }]}
        >
          <Text style={[styles.infoKey, { color: theme.textSecondary }]}>
            Rol
          </Text>
          <Text style={[styles.infoVal, { color: theme.text }]}>
            {user.role}
          </Text>
        </View>
        <View
          style={[styles.infoRow, { borderBottomColor: theme.separator }]}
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
  shortcutHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  shortcutIconBadge: {
    width: 36,
    height: 36,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shortcutSub: {
    fontSize: 12,
    marginTop: 2,
    lineHeight: 17,
  },
  codeBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 11,
    gap: 6,
  },
  codeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  codeLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  copyInlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  copyInlineText: {
    fontSize: 11,
    fontWeight: '700',
  },
  codeMono: {
    fontSize: 12,
    fontFamily: 'Menlo',
    lineHeight: 17,
  },
  codeHint: {
    fontSize: 11,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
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
