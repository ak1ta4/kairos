import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError, getStoredServerUrl } from '../lib/api';
import { useTheme } from '../theme';
import { GlassButton, GlassCard } from '../components/Glass';
import type { UserPublic } from '../types';

interface LoginScreenProps {
  onLoggedIn: (user: UserPublic) => void;
}

export function LoginScreen({ onLoggedIn }: LoginScreenProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const [serverUrl, setServerUrl] = useState('https://homelab.tail856851.ts.net:3080');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showTotp, setShowTotp] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getStoredServerUrl().then(setServerUrl).catch(() => {});
  }, []);

  async function handleSubmit() {
    if (!serverUrl.trim() || !username.trim() || !password) {
      setError('Completa servidor, usuario y contraseña.');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const res = await api.login(
        serverUrl.trim(),
        username.trim(),
        password,
        showTotp ? totpCode.trim() : undefined
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onLoggedIn(res.user);
    } catch (err) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error && err.message
            ? `Error de conexión: ${err.message}`
            : 'No se pudo conectar con el servidor.';
      setError(msg);
      if (msg.toLowerCase().includes('totp') || msg.toLowerCase().includes('2fa')) {
        setShowTotp(true);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: Math.max(insets.top, 20) + 16,
            paddingBottom: Math.max(insets.bottom, 20) + 24,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.brandBlock}>
          <View
            style={[
              styles.brandBadge,
              {
                backgroundColor: theme.glassFillStrong,
                borderColor: theme.glassBorder,
              },
            ]}
          >
            <Ionicons name="disc" size={28} color={theme.accent} />
          </View>
          <Text style={[styles.wordmark, { color: theme.text }]}>Kairos</Text>
          <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
            Suscripciones, avisos y control del homelab
          </Text>
        </View>

        <GlassCard radius={28} contentStyle={styles.cardBody}>
          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.textSecondary }]}>
              Servidor
            </Text>
            <TextInput
              value={serverUrl}
              onChangeText={setServerUrl}
              placeholder="https://homelab.tail856851.ts.net:3080"
              placeholderTextColor={theme.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={[
                styles.input,
                {
                  color: theme.text,
                  backgroundColor: theme.inputFill,
                  borderColor: theme.glassBorderSubtle,
                },
              ]}
            />
          </View>

          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.textSecondary }]}>
              Usuario
            </Text>
            <TextInput
              value={username}
              onChangeText={setUsername}
              placeholder="tu usuario"
              placeholderTextColor={theme.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="username"
              style={[
                styles.input,
                {
                  color: theme.text,
                  backgroundColor: theme.inputFill,
                  borderColor: theme.glassBorderSubtle,
                },
              ]}
            />
          </View>

          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.textSecondary }]}>
              Contraseña
            </Text>
            <TextInput
              value={password}
              onChangeText={setPassword}
              placeholder="••••••••"
              placeholderTextColor={theme.textTertiary}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="password"
              onSubmitEditing={handleSubmit}
              style={[
                styles.input,
                {
                  color: theme.text,
                  backgroundColor: theme.inputFill,
                  borderColor: theme.glassBorderSubtle,
                },
              ]}
            />
          </View>

          <Pressable
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setShowTotp((v) => !v);
            }}
            style={styles.totpToggle}
          >
            <Ionicons
              name={showTotp ? 'shield-checkmark' : 'shield-outline'}
              size={16}
              color={theme.accent}
            />
            <Text style={[styles.totpToggleText, { color: theme.accent }]}>
              {showTotp ? 'Ocultar código 2FA (TOTP)' : 'Tengo código 2FA (TOTP)'}
            </Text>
          </Pressable>

          {showTotp && (
            <View style={styles.field}>
              <Text style={[styles.label, { color: theme.textSecondary }]}>
                Código TOTP
              </Text>
              <TextInput
                value={totpCode}
                onChangeText={setTotpCode}
                placeholder="123456"
                placeholderTextColor={theme.textTertiary}
                keyboardType="number-pad"
                autoCapitalize="none"
                maxLength={6}
                style={[
                  styles.input,
                  styles.tabular,
                  {
                    color: theme.text,
                    backgroundColor: theme.inputFill,
                    borderColor: theme.glassBorderSubtle,
                  },
                ]}
              />
            </View>
          )}

          {error ? (
            <View
              style={[
                styles.errorBox,
                { backgroundColor: theme.dangerSoft, borderColor: theme.danger },
              ]}
            >
              <Ionicons name="alert-circle" size={16} color={theme.danger} />
              <Text style={[styles.errorText, { color: theme.danger }]}>
                {error}
              </Text>
            </View>
          ) : null}

          <View style={styles.ctaWrap}>
            {loading ? (
              <View
                style={[
                  styles.loadingBtn,
                  { backgroundColor: theme.accent },
                ]}
              >
                <ActivityIndicator color="#FFFFFF" />
              </View>
            ) : (
              <GlassButton
                label="Entrar"
                variant="primary"
                onPress={handleSubmit}
                style={styles.fullBtn}
              />
            )}
          </View>
        </GlassCard>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 20,
    gap: 24,
  },
  brandBlock: {
    alignItems: 'center',
    gap: 8,
  },
  brandBadge: {
    width: 60,
    height: 60,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  wordmark: {
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -0.8,
  },
  subtitle: {
    fontSize: 15,
    textAlign: 'center',
  },
  cardBody: {
    padding: 20,
    gap: 14,
  },
  field: {
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    marginLeft: 4,
  },
  input: {
    minHeight: 48,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 16,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
    letterSpacing: 3,
  },
  totpToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    paddingVertical: 4,
  },
  totpToggleText: {
    fontSize: 13,
    fontWeight: '600',
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
  },
  ctaWrap: {
    marginTop: 6,
  },
  fullBtn: {
    width: '100%',
    minHeight: 50,
  },
  loadingBtn: {
    width: '100%',
    minHeight: 50,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
