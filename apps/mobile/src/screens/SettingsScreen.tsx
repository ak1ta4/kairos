import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { api, getSessionEpoch, getStoredServerUrl } from '../lib/api';
import { cache } from '../lib/cache';
import { copyText } from '../lib/clipboard';
import {
  beginNotificationSync,
  getNotificationEpoch,
  scheduleLocalNotifications,
} from '../lib/notifications';
import {
  isSameMobileSession,
  syncLocalNotificationsForSession,
  type MobileSessionGuard,
} from '../lib/reminderSync';
import { palettes, useTheme, type ThemePreference } from '../theme';
import {
  GlassButton,
  GlassCard,
  GlassSegmentedControl,
  GlassSheetModal,
} from '../components/Glass';
import type {
  ApiTokenPublic,
  TokenScope,
  TotpSetupResponse,
  UserPublic,
  UserRole,
} from '../types';

interface SettingsScreenProps {
  user: UserPublic;
  topInset?: number;
  bottomInset?: number;
  onUserUpdated?: (user: UserPublic) => void;
  onRefreshWidgets: () => Promise<void>;
  onLoggedOut: () => void;
}

const APPLE_PAY_PAYLOAD =
  '{"merchant": "Comercio", "amount": "Importe", "source": "apple_pay"}';

const SCOPE_LABELS: Record<TokenScope, string> = {
  mcp: 'mcp · Mado/MCP',
  feed: 'feed · Texto',
  expense: 'expense · Pagos',
  wol: 'wol · WoL',
  full: 'full · Total',
};

function formatShortDate(iso: string | null): string {
  if (!iso) return 'Sin uso';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function SettingsScreen({
  user,
  topInset = 0,
  bottomInset = 96,
  onUserUpdated,
  onRefreshWidgets,
  onLoggedOut,
}: SettingsScreenProps) {
  const { theme, preference, setPreference, palette, setPalette } = useTheme();
  const [syncingWidgets, setSyncingWidgets] = useState(false);
  const isAdmin = user.role === 'admin';
  const mountedRef = useRef(true);
  const userIdRef = useRef(user.id);
  userIdRef.current = user.id;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const captureSessionGuard = useCallback(
    (): MobileSessionGuard => ({
      userId: userIdRef.current,
      apiEpoch: getSessionEpoch(),
      cacheEpoch: cache.getEpoch(),
    }),
    []
  );

  const isSessionValid = useCallback(
    (guard: MobileSessionGuard): boolean =>
      isSameMobileSession(guard, captureSessionGuard(), true),
    [captureSessionGuard]
  );

  const isSessionCurrent = useCallback(
    (guard: MobileSessionGuard): boolean =>
      mountedRef.current && isSessionValid(guard),
    [isSessionValid]
  );

  const [serverUrl, setServerUrl] = useState('—');
  const [refreshing, setRefreshing] = useState(false);
  const [notifStatus, setNotifStatus] = useState<string | null>(null);

  // Copy feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Security: Password & TOTP 2FA
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwStatus, setPwStatus] = useState<string | null>(null);

  const [totpModalOpen, setTotpModalOpen] = useState(false);
  const [totpSetup, setTotpSetup] = useState<TotpSetupResponse | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [totpBusy, setTotpBusy] = useState(false);
  const [totpError, setTotpError] = useState<string | null>(null);

  // API Tokens (all scopes + Mado & Apple Pay presets)
  const [tokens, setTokens] = useState<ApiTokenPublic[]>([]);
  const [tokenName, setTokenName] = useState('');
  const [tokenScope, setTokenScope] = useState<TokenScope>(isAdmin ? 'mcp' : 'expense');
  const [creatingToken, setCreatingToken] = useState(false);
  const [createdToken, setCreatedToken] = useState<{
    token: string;
    scope: TokenScope;
    name: string;
  } | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);

  // Admin: User Management
  const [users, setUsers] = useState<UserPublic[]>([]);
  const [userError, setUserError] = useState<string | null>(null);
  const [userStatus, setUserStatus] = useState<string | null>(null);
  const [revokingUserId, setRevokingUserId] = useState<number | null>(null);

  // Admin: Create User Modal
  const [createUserModalOpen, setCreateUserModalOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('user');
  const [newUserAiLimit, setNewUserAiLimit] = useState('25');
  const [creatingUser, setCreatingUser] = useState(false);
  const [createUserErr, setCreateUserErr] = useState<string | null>(null);

  // Admin: Edit User Modal
  const [editingUser, setEditingUser] = useState<UserPublic | null>(null);
  const [editRole, setEditRole] = useState<UserRole>('user');
  const [editAiLimit, setEditAiLimit] = useState('25');
  const [editPassword, setEditPassword] = useState('');
  const [savingUser, setSavingUser] = useState(false);
  const [editUserErr, setEditUserErr] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const list = await api.listTokens();
      setTokens(list);
    } catch {
      // ignore offline
    }
    if (isAdmin) {
      try {
        const uList = await api.listUsers();
        setUsers(uList);
      } catch {
        // ignore offline
      }
    }
  }, [isAdmin]);

  useEffect(() => {
    getStoredServerUrl().then(setServerUrl).catch(() => {});
    void loadData();
  }, [loadData]);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await loadData();
    } finally {
      setRefreshing(false);
    }
  }

  const effectiveBaseUrl =
    serverUrl && serverUrl !== '—' ? serverUrl : 'https://homelab.tail856851.ts.net:3080';
  const quickExpenseUrl = `${effectiveBaseUrl}/api/expenses/quick`;

  const madoConfigSnippet =
    createdToken && (createdToken.scope === 'mcp' || createdToken.scope === 'full')
      ? `# %APPDATA%\\mado\\config.toml\nkairos_url = "${effectiveBaseUrl}"\nkairos_token = "${createdToken.token}"`
      : null;

  async function handleCopy(key: string, value: string) {
    Haptics.selectionAsync().catch(() => {});
    const res = await copyText(value).catch(() => 'shared');
    if (res === 'copied') {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    }
  }

  async function createNamedToken(name: string, scope: TokenScope) {
    if (creatingToken) return;
    setCreatingToken(true);
    setTokenError(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      const res = await api.createToken(name, scope);
      setCreatedToken({ token: res.token, scope, name });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      await loadData();
    } catch (err) {
      setTokenError(
        err instanceof Error
          ? err.message
          : 'No se pudo generar el token (requiere sesión activa).'
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    } finally {
      setCreatingToken(false);
    }
  }

  async function handleCreateCustomToken() {
    const trimmed = tokenName.trim();
    if (!trimmed) {
      setTokenError('Escribe un nombre para el token.');
      return;
    }
    await createNamedToken(trimmed, tokenScope);
    setTokenName('');
  }

  function confirmDeleteToken(t: ApiTokenPublic) {
    Alert.alert(
      'Revocar token',
      `¿Revocar "${t.name}" (${t.scope})? Dejará de funcionar inmediatamente.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Revocar',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.deleteToken(t.id);
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
              await loadData();
            } catch (err) {
              setTokenError(
                err instanceof Error ? err.message : 'No se pudo revocar el token.'
              );
            }
          },
        },
      ]
    );
  }

  async function handleChangePassword() {
    setPwError(null);
    setPwStatus(null);
    if (!currentPassword || newPassword.length < 8) {
      setPwError('Introduce tu contraseña actual y una nueva de al menos 8 caracteres.');
      return;
    }
    setPwBusy(true);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setPwStatus('Contraseña actualizada correctamente.');
      setPasswordModalOpen(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (err) {
      setPwError(
        err instanceof Error ? err.message : 'No se pudo actualizar la contraseña.'
      );
    } finally {
      setPwBusy(false);
    }
  }

  async function openTotpModal() {
    setTotpError(null);
    setTotpCode('');
    setTotpSetup(null);
    setTotpModalOpen(true);
    if (!user.totp_enabled) {
      setTotpBusy(true);
      try {
        const res = await api.setupTotp();
        setTotpSetup(res);
      } catch (err) {
        setTotpError(
          err instanceof Error ? err.message : 'No se pudo iniciar la configuración 2FA.'
        );
      } finally {
        setTotpBusy(false);
      }
    }
  }

  async function handleVerifyOrDisableTotp() {
    const clean = totpCode.replace(/\D/g, '').slice(0, 6);
    if (clean.length !== 6) {
      setTotpError('Introduce un código válido de 6 dígitos.');
      return;
    }
    setTotpError(null);
    setTotpBusy(true);
    try {
      if (user.totp_enabled) {
        await api.disableTotp(clean);
        onUserUpdated?.({ ...user, totp_enabled: false });
      } else {
        await api.verifyTotp(clean);
        onUserUpdated?.({ ...user, totp_enabled: true });
      }
      setTotpCode('');
      setTotpSetup(null);
      setTotpModalOpen(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (err) {
      setTotpError(err instanceof Error ? err.message : 'Código TOTP inválido.');
    } finally {
      setTotpBusy(false);
    }
  }

  async function handleCreateUser() {
    const username = newUsername.trim();
    if (!username || newUserPassword.length < 8) {
      setCreateUserErr('Indica usuario y contraseña (mínimo 8 caracteres).');
      return;
    }
    setCreateUserErr(null);
    setCreatingUser(true);
    try {
      await api.createUser({
        username,
        password: newUserPassword,
        role: newUserRole,
        ai_daily_limit: Math.max(0, Math.min(500, Number(newUserAiLimit) || 0)),
      });
      setNewUsername('');
      setNewUserPassword('');
      setNewUserRole('user');
      setNewUserAiLimit('25');
      setCreateUserModalOpen(false);
      setUserStatus(`Usuario "${username}" creado correctamente.`);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      await loadData();
    } catch (err) {
      setCreateUserErr(
        err instanceof Error ? err.message : 'No se pudo crear el usuario.'
      );
    } finally {
      setCreatingUser(false);
    }
  }

  function openEditUser(target: UserPublic) {
    setEditingUser(target);
    setEditRole(target.role);
    setEditAiLimit(String(target.ai_daily_limit));
    setEditPassword('');
    setEditUserErr(null);
  }

  async function handleSaveEditUser() {
    if (!editingUser) return;
    setEditUserErr(null);
    const patch: Partial<{
      role: UserRole;
      ai_daily_limit: number;
      password: string;
    }> = {
      role: editRole,
      ai_daily_limit: Math.max(0, Math.min(500, Number(editAiLimit) || 0)),
    };
    if (editPassword.trim()) {
      if (editPassword.length < 8) {
        setEditUserErr('La nueva contraseña debe tener al menos 8 caracteres.');
        return;
      }
      patch.password = editPassword;
    }
    setSavingUser(true);
    try {
      await api.updateUser(editingUser.id, patch);
      setUserStatus(`Usuario "${editingUser.username}" actualizado.`);
      setEditingUser(null);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      await loadData();
    } catch (err) {
      setEditUserErr(
        err instanceof Error ? err.message : 'No se pudo actualizar el usuario.'
      );
    } finally {
      setSavingUser(false);
    }
  }

  function confirmToggleUserActive(target: UserPublic) {
    Alert.alert(
      target.active ? 'Desactivar usuario' : 'Activar usuario',
      target.active
        ? `¿Desactivar a ${target.username}? Sus sesiones activas se cerrarán.`
        : `¿Volver a activar el acceso de ${target.username}?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: target.active ? 'Desactivar' : 'Activar',
          style: target.active ? 'destructive' : 'default',
          onPress: async () => {
            setUserError(null);
            setUserStatus(null);
            try {
              await api.updateUser(target.id, { active: !target.active });
              setUserStatus(
                `${target.username} ${target.active ? 'desactivado' : 'activado'}.`
              );
              await loadData();
            } catch (err) {
              setUserError(
                err instanceof Error ? err.message : 'No se pudo actualizar el usuario.'
              );
            }
          },
        },
      ]
    );
  }

  function confirmRevokeUserDevice(target: UserPublic) {
    Alert.alert(
      'Revocar dispositivo',
      `Se cerrarán las sesiones de ${target.username} para que pueda iniciar sesión desde un nuevo dispositivo.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Revocar',
          style: 'destructive',
          onPress: async () => {
            setUserError(null);
            setUserStatus(null);
            setRevokingUserId(target.id);
            try {
              await api.revokeUserSessions(target.id);
              setUserStatus(
                `Dispositivo de ${target.username} revocado. Ya puede acceder desde otro equipo.`
              );
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            } catch (err) {
              setUserError(
                err instanceof Error ? err.message : 'No se pudo revocar el dispositivo.'
              );
            } finally {
              setRevokingUserId(null);
            }
          },
        },
      ]
    );
  }

  async function handleSyncNotifs() {
    const session = captureSessionGuard();
    setNotifStatus(null);
    try {
      const outcome = await syncLocalNotificationsForSession({
        fetchSubscriptions: () => api.getSubscriptions(),
        fetchReminders: () => api.getReminders(),
        captureSession: captureSessionGuard,
        isSessionValid,
        beginSyncSeq: beginNotificationSync,
        getNotificationEpoch,
        schedule: (subs, rems, expectedSeq, checkSessionValid, expectedSessionEpoch) =>
          scheduleLocalNotifications(
            subs,
            rems,
            expectedSeq,
            checkSessionValid,
            expectedSessionEpoch
          ),
      });
      if (!isSessionCurrent(session) || outcome.status === 'cancelled') return;
      if (outcome.status === 'denied') {
        setNotifStatus('Permiso de notificaciones denegado.');
      } else {
        setNotifStatus(`${outcome.scheduledCount} notificaciones locales programadas.`);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    } catch {
      if (isSessionCurrent(session)) {
        setNotifStatus('Error al sincronizar notificaciones.');
      }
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

  const availableScopes: TokenScope[] = isAdmin
    ? ['mcp', 'feed', 'expense', 'wol', 'full']
    : ['expense', 'feed', 'mcp', 'full'];

  return (
    <>
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: topInset, paddingBottom: bottomInset + 24 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={theme.accent}
          />
        }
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
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {palettes.map((item) => {
              const selected = palette === item.id;
              const sample = item[theme.mode];
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  onPress={() => setPalette(item.id)}
                  style={{
                    flexBasis: '46%',
                    flexGrow: 1,
                    minHeight: 48,
                    paddingHorizontal: 10,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: selected ? theme.accent : theme.glassBorder,
                    backgroundColor: selected ? theme.accentSoft : theme.glassFillSubtle,
                  }}
                >
                  <View style={{ flexDirection: 'row', paddingLeft: 4 }}>
                    {[sample.backdropGradient[0], sample.accent].map((color) => (
                      <View
                        key={color}
                        style={{
                          width: 17,
                          height: 17,
                          borderRadius: 9,
                          marginLeft: -4,
                          backgroundColor: color,
                          borderWidth: 1,
                          borderColor: theme.glassBorderStrong,
                        }}
                      />
                    ))}
                  </View>
                  <Text style={{ flex: 1, fontSize: 13, fontWeight: '600', color: theme.text }}>
                    {item.name}
                  </Text>
                  {selected && <Ionicons name="checkmark" size={15} color={theme.text} />}
                </Pressable>
              );
            })}
          </View>
        </GlassCard>

        {/* Cuenta, seguridad y servidor */}
        <GlassCard radius={24} contentStyle={styles.sectionCard}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>
            Cuenta y seguridad
          </Text>
          <View style={[styles.infoRow, { borderBottomColor: theme.separator }]}>
            <Text style={[styles.infoKey, { color: theme.textSecondary }]}>
              Usuario
            </Text>
            <Text style={[styles.infoVal, { color: theme.text }]}>
              {user.username}
            </Text>
          </View>
          <View style={[styles.infoRow, { borderBottomColor: theme.separator }]}>
            <Text style={[styles.infoKey, { color: theme.textSecondary }]}>
              Rol · Límite IA
            </Text>
            <Text style={[styles.infoVal, { color: theme.accent }]}>
              {user.role} · {user.ai_daily_limit}/día
            </Text>
          </View>
          <View style={[styles.infoRow, { borderBottomColor: theme.separator }]}>
            <Text style={[styles.infoKey, { color: theme.textSecondary }]}>
              2FA (TOTP)
            </Text>
            <Text
              style={[
                styles.infoVal,
                { color: user.totp_enabled ? theme.success : theme.textSecondary },
              ]}
            >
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

          <View style={styles.buttonRow}>
            <GlassButton
              label="Contraseña"
              icon="lock-closed-outline"
              compact
              style={{ flex: 1 }}
              onPress={() => {
                setPwError(null);
                setPasswordModalOpen(true);
              }}
            />
            <GlassButton
              label={user.totp_enabled ? 'Gestionar 2FA' : 'Activar 2FA'}
              icon="shield-checkmark-outline"
              variant={user.totp_enabled ? 'glass' : 'primary'}
              compact
              style={{ flex: 1 }}
              onPress={openTotpModal}
            />
          </View>
          {isAdmin && Platform.OS === 'ios' && (
            <GlassButton
              label={syncingWidgets ? 'Actualizando…' : 'Actualizar widgets'}
              icon="refresh-outline"
              variant="glass"
              compact
              disabled={syncingWidgets}
              onPress={async () => {
                setSyncingWidgets(true);
                try {
                  await onRefreshWidgets();
                } finally {
                  setSyncingWidgets(false);
                }
              }}
            />
          )}
          {pwStatus ? (
            <Text style={[styles.successText, { color: theme.success }]}>
              {pwStatus}
            </Text>
          ) : null}
        </GlassCard>

        {/* Tokens de API (Mado, MCP, Apple Pay, WoL) */}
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
              <Ionicons name="key-outline" size={18} color={theme.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.sectionTitle, { color: theme.text }]}>
                Tokens de API · Mado &amp; Atajos
              </Text>
              <Text style={[styles.shortcutSub, { color: theme.textSecondary }]}>
                Sincroniza recordatorios en Mado (Windows 11), Arch, MCP o Apple Pay.
              </Text>
            </View>
          </View>

          {/* Presets rápidos */}
          <View style={styles.buttonRow}>
            {isAdmin && (
              <GlassButton
                label="Token Mado"
                icon="desktop-outline"
                variant="primary"
                compact
                disabled={creatingToken}
                style={{ flex: 1 }}
                onPress={() => createNamedToken('Mado Windows 11', 'mcp')}
              />
            )}
            <GlassButton
              label="Apple Pay"
              icon="card-outline"
              variant={isAdmin ? 'glass' : 'primary'}
              compact
              disabled={creatingToken}
              style={{ flex: 1 }}
              onPress={() =>
                createNamedToken(
                  `Apple Pay iOS ${new Date().toISOString().slice(0, 10)}`,
                  'expense'
                )
              }
            />
          </View>

          {/* Creación personalizada */}
          <View style={styles.divider} />
          <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>
            NUEVO TOKEN PERSONALIZADO
          </Text>
          <TextInput
            value={tokenName}
            onChangeText={setTokenName}
            placeholder="Nombre (ej. Mado PC, Orca MCP, Atajo WoL)"
            placeholderTextColor={theme.textTertiary}
            style={[
              styles.textInput,
              {
                backgroundColor: theme.inputFill,
                borderColor: theme.glassBorder,
                color: theme.text,
              },
            ]}
          />
          <View style={styles.chipRow}>
            {availableScopes.map((sc) => {
              const active = tokenScope === sc;
              return (
                <Pressable
                  key={sc}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setTokenScope(sc);
                  }}
                  style={[
                    styles.scopeChip,
                    {
                      backgroundColor: active ? theme.accent : theme.inputFill,
                      borderColor: active ? theme.accent : theme.glassBorder,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.scopeChipText,
                      { color: active ? theme.accentText : theme.textSecondary },
                    ]}
                  >
                    {SCOPE_LABELS[sc]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <GlassButton
            label={creatingToken ? 'Generando...' : 'Generar token'}
            icon="add-circle-outline"
            compact
            disabled={creatingToken}
            onPress={handleCreateCustomToken}
          />

          {tokenError ? (
            <Text style={[styles.errorText, { color: theme.danger }]}>
              {tokenError}
            </Text>
          ) : null}

          {createdToken ? (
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
                  {createdToken.name.toUpperCase()} · {createdToken.scope.toUpperCase()} (COPIA AHORA)
                </Text>
                <Pressable
                  onPress={() => handleCopy('created-token', createdToken.token)}
                  hitSlop={8}
                  style={styles.copyInlineBtn}
                >
                  <Ionicons
                    name={copiedKey === 'created-token' ? 'checkmark' : 'copy-outline'}
                    size={14}
                    color={theme.accent}
                  />
                  <Text style={[styles.copyInlineText, { color: theme.accent }]}>
                    {copiedKey === 'created-token' ? 'Copiado' : 'Copiar'}
                  </Text>
                </Pressable>
              </View>
              <Text selectable style={[styles.codeMono, { color: theme.text }]}>
                {createdToken.token}
              </Text>
              {madoConfigSnippet ? (
                <View style={{ marginTop: 6, gap: 4 }}>
                  <View style={styles.codeHeader}>
                    <Text style={[styles.codeLabel, { color: theme.textSecondary }]}>
                      CONFIG.TOML PARA MADO
                    </Text>
                    <Pressable
                      onPress={() => handleCopy('mado-toml', madoConfigSnippet)}
                      hitSlop={8}
                      style={styles.copyInlineBtn}
                    >
                      <Ionicons
                        name={copiedKey === 'mado-toml' ? 'checkmark' : 'copy-outline'}
                        size={14}
                        color={theme.accent}
                      />
                      <Text style={[styles.copyInlineText, { color: theme.accent }]}>
                        {copiedKey === 'mado-toml' ? 'Copiado' : 'Copiar TOML'}
                      </Text>
                    </Pressable>
                  </View>
                  <Text selectable style={[styles.codeMono, { color: theme.text }]}>
                    {madoConfigSnippet}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}

          {/* Lista de tokens existentes */}
          <View style={styles.divider} />
          <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>
            TOKENS ACTIVOS ({tokens.length})
          </Text>
          {tokens.length === 0 ? (
            <Text style={[styles.emptyHint, { color: theme.textTertiary }]}>
              No tienes tokens creados.
            </Text>
          ) : (
            <View style={styles.listStack}>
              {tokens.map((t, idx) => (
                <View
                  key={t.id}
                  style={[
                    styles.listRow,
                    idx < tokens.length - 1 && {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: theme.separator,
                    },
                  ]}
                >
                  <View style={{ flex: 1, gap: 3 }}>
                    <View style={styles.rowTitleLine}>
                      <Text
                        style={[styles.rowTitle, { color: theme.text }]}
                        numberOfLines={1}
                      >
                        {t.name}
                      </Text>
                      <View
                        style={[
                          styles.badgePill,
                          {
                            backgroundColor: theme.accentSoft,
                            borderColor: theme.accentBorder,
                          },
                        ]}
                      >
                        <Text style={[styles.badgeText, { color: theme.accent }]}>
                          {t.scope}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.rowMeta, { color: theme.textSecondary }]}>
                      {t.prefix}… · {formatShortDate(t.last_used_at)}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => confirmDeleteToken(t)}
                    hitSlop={8}
                    style={[
                      styles.iconActionBtn,
                      { backgroundColor: theme.dangerSoft },
                    ]}
                    accessibilityLabel={`Revocar ${t.name}`}
                  >
                    <Ionicons name="trash-outline" size={16} color={theme.danger} />
                  </Pressable>
                </View>
              ))}
            </View>
          )}
        </GlassCard>

        {/* Gestión de usuarios (solo Admin) */}
        {isAdmin && (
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
                <Ionicons name="people-outline" size={18} color={theme.accent} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.sectionTitle, { color: theme.text }]}>
                  Gestión de usuarios (Admin)
                </Text>
                <Text style={[styles.shortcutSub, { color: theme.textSecondary }]}>
                  {users.length} cuenta{users.length === 1 ? '' : 's'} · control de acceso y dispositivos.
                </Text>
              </View>
            </View>

            <GlassButton
              label="Nuevo usuario"
              icon="person-add-outline"
              variant="primary"
              compact
              onPress={() => {
                setCreateUserErr(null);
                setCreateUserModalOpen(true);
              }}
            />

            {userError ? (
              <Text style={[styles.errorText, { color: theme.danger }]}>
                {userError}
              </Text>
            ) : null}
            {userStatus ? (
              <Text style={[styles.successText, { color: theme.success }]}>
                {userStatus}
              </Text>
            ) : null}

            <View style={styles.listStack}>
              {users.map((u, idx) => (
                <View
                  key={u.id}
                  style={[
                    styles.userRowCard,
                    idx < users.length - 1 && {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: theme.separator,
                    },
                  ]}
                >
                  <View style={styles.rowTitleLine}>
                    <Text style={[styles.rowTitle, { color: theme.text }]}>
                      {u.username}
                    </Text>
                    <View
                      style={[
                        styles.badgePill,
                        {
                          backgroundColor: theme.accentSoft,
                          borderColor: theme.accentBorder,
                        },
                      ]}
                    >
                      <Text style={[styles.badgeText, { color: theme.accent }]}>
                        {u.role}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.badgePill,
                        {
                          backgroundColor: u.active
                            ? theme.successSoft
                            : theme.dangerSoft,
                          borderColor: 'transparent',
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.badgeText,
                          { color: u.active ? theme.success : theme.danger },
                        ]}
                      >
                        {u.active ? 'Activo' : 'Inactivo'}
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.rowMeta, { color: theme.textSecondary }]}>
                    IA: {u.ai_daily_limit}/día · 2FA: {u.totp_enabled ? 'Sí' : 'No'}
                  </Text>

                  {u.id !== user.id ? (
                    <View style={styles.userActionsRow}>
                      <Pressable
                        onPress={() => openEditUser(u)}
                        style={[
                          styles.miniActionBtn,
                          {
                            backgroundColor: theme.inputFill,
                            borderColor: theme.glassBorder,
                          },
                        ]}
                      >
                        <Text style={[styles.miniActionText, { color: theme.text }]}>
                          Editar
                        </Text>
                      </Pressable>
                      {u.role !== 'admin' && (
                        <Pressable
                          disabled={revokingUserId === u.id}
                          onPress={() => confirmRevokeUserDevice(u)}
                          style={[
                            styles.miniActionBtn,
                            {
                              backgroundColor: theme.inputFill,
                              borderColor: theme.glassBorder,
                              opacity: revokingUserId === u.id ? 0.5 : 1,
                            },
                          ]}
                        >
                          <Text style={[styles.miniActionText, { color: theme.text }]}>
                            {revokingUserId === u.id ? 'Revocando...' : 'Revocar disp.'}
                          </Text>
                        </Pressable>
                      )}
                      <Pressable
                        onPress={() => confirmToggleUserActive(u)}
                        style={[
                          styles.miniActionBtn,
                          {
                            backgroundColor: u.active
                              ? theme.dangerSoft
                              : theme.successSoft,
                            borderColor: 'transparent',
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.miniActionText,
                            { color: u.active ? theme.danger : theme.success },
                          ]}
                        >
                          {u.active ? 'Desactivar' : 'Activar'}
                        </Text>
                      </Pressable>
                    </View>
                  ) : (
                    <Text style={[styles.rowMeta, { color: theme.textTertiary }]}>
                      Cuenta administradora actual
                    </Text>
                  )}
                </View>
              ))}
            </View>
          </GlassCard>
        )}

        {/* Atajos iOS (Endpoint & JSON Apple Pay) */}
        <GlassCard radius={24} contentStyle={styles.sectionCard}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>
            Atajos iOS · Apple Pay y Doble toque
          </Text>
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
                    { color: copiedKey === 'url' ? theme.gruvGreen : theme.accent },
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
                    { color: copiedKey === 'json' ? theme.gruvGreen : theme.accent },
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

      {/* Modal: Cambiar contraseña */}
      <GlassSheetModal
        visible={passwordModalOpen}
        onClose={() => setPasswordModalOpen(false)}
        title="Cambiar contraseña"
        subtitle="Se cerrarán las sesiones en otros dispositivos."
      >
        <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>
          CONTRASEÑA ACTUAL
        </Text>
        <TextInput
          secureTextEntry
          value={currentPassword}
          onChangeText={setCurrentPassword}
          placeholder="Contraseña actual"
          placeholderTextColor={theme.textTertiary}
          style={[
            styles.textInput,
            {
              backgroundColor: theme.inputFill,
              borderColor: theme.glassBorder,
              color: theme.text,
            },
          ]}
        />
        <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>
          NUEVA CONTRASEÑA (MÍN. 8 CARACTERES)
        </Text>
        <TextInput
          secureTextEntry
          value={newPassword}
          onChangeText={setNewPassword}
          placeholder="Nueva contraseña"
          placeholderTextColor={theme.textTertiary}
          style={[
            styles.textInput,
            {
              backgroundColor: theme.inputFill,
              borderColor: theme.glassBorder,
              color: theme.text,
            },
          ]}
        />
        {pwError ? (
          <Text style={[styles.errorText, { color: theme.danger }]}>{pwError}</Text>
        ) : null}
        <GlassButton
          label={pwBusy ? 'Guardando...' : 'Actualizar contraseña'}
          variant="primary"
          disabled={pwBusy}
          onPress={handleChangePassword}
        />
      </GlassSheetModal>

      {/* Modal: 2FA TOTP */}
      <GlassSheetModal
        visible={totpModalOpen}
        onClose={() => setTotpModalOpen(false)}
        title={user.totp_enabled ? 'Desactivar 2FA (TOTP)' : 'Configurar 2FA (TOTP)'}
        subtitle={
          user.totp_enabled
            ? 'Introduce un código actual de 6 dígitos para desactivar 2FA.'
            : 'Añade la clave a Vaultwarden, 1Password o Apple Contraseñas.'
        }
      >
        {!user.totp_enabled && totpSetup ? (
          <View
            style={[
              styles.codeBox,
              {
                backgroundColor: theme.inputFill,
                borderColor: theme.glassBorder,
              },
            ]}
          >
            <View style={styles.codeHeader}>
              <Text style={[styles.codeLabel, { color: theme.textTertiary }]}>
                CLAVE SECRETA (BASE32)
              </Text>
              <Pressable
                onPress={() => handleCopy('totp-secret', totpSetup.secret)}
                hitSlop={8}
                style={styles.copyInlineBtn}
              >
                <Ionicons
                  name={copiedKey === 'totp-secret' ? 'checkmark' : 'copy-outline'}
                  size={14}
                  color={theme.accent}
                />
                <Text style={[styles.copyInlineText, { color: theme.accent }]}>
                  {copiedKey === 'totp-secret' ? 'Copiada' : 'Copiar'}
                </Text>
              </Pressable>
            </View>
            <Text selectable style={[styles.codeMono, { color: theme.accent }]}>
              {totpSetup.secret}
            </Text>
          </View>
        ) : null}

        <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>
          CÓDIGO DE 6 DÍGITOS
        </Text>
        <TextInput
          keyboardType="number-pad"
          maxLength={6}
          value={totpCode}
          onChangeText={(v) => setTotpCode(v.replace(/\D/g, '').slice(0, 6))}
          placeholder="000000"
          placeholderTextColor={theme.textTertiary}
          style={[
            styles.textInput,
            {
              backgroundColor: theme.inputFill,
              borderColor: theme.glassBorder,
              color: theme.text,
              fontFamily: 'Menlo',
              letterSpacing: 4,
            },
          ]}
        />
        {totpError ? (
          <Text style={[styles.errorText, { color: theme.danger }]}>
            {totpError}
          </Text>
        ) : null}
        <GlassButton
          label={
            totpBusy
              ? 'Verificando...'
              : user.totp_enabled
                ? 'Desactivar 2FA'
                : 'Verificar y activar'
          }
          variant={user.totp_enabled ? 'danger' : 'primary'}
          disabled={totpBusy}
          onPress={handleVerifyOrDisableTotp}
        />
      </GlassSheetModal>

      {/* Modal: Nuevo usuario (Admin) */}
      <GlassSheetModal
        visible={createUserModalOpen}
        onClose={() => setCreateUserModalOpen(false)}
        title="Nuevo usuario de Avalon"
        subtitle="Aislado por cuenta; usuarios normales quedan ligados a 1 dispositivo."
      >
        <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>
          USUARIO
        </Text>
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          value={newUsername}
          onChangeText={setNewUsername}
          placeholder="nombre_usuario"
          placeholderTextColor={theme.textTertiary}
          style={[
            styles.textInput,
            {
              backgroundColor: theme.inputFill,
              borderColor: theme.glassBorder,
              color: theme.text,
            },
          ]}
        />
        <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>
          CONTRASEÑA (MÍN. 8 CARACTERES)
        </Text>
        <TextInput
          secureTextEntry
          value={newUserPassword}
          onChangeText={setNewUserPassword}
          placeholder="••••••••"
          placeholderTextColor={theme.textTertiary}
          style={[
            styles.textInput,
            {
              backgroundColor: theme.inputFill,
              borderColor: theme.glassBorder,
              color: theme.text,
            },
          ]}
        />
        <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>
          ROL
        </Text>
        <GlassSegmentedControl<UserRole>
          value={newUserRole}
          onChange={setNewUserRole}
          options={[
            { key: 'user', label: 'Usuario' },
            { key: 'admin', label: 'Admin' },
          ]}
        />
        <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>
          LÍMITE IA DIARIO
        </Text>
        <TextInput
          keyboardType="number-pad"
          value={newUserAiLimit}
          onChangeText={(v) => setNewUserAiLimit(v.replace(/\D/g, '').slice(0, 3))}
          placeholder="25"
          placeholderTextColor={theme.textTertiary}
          style={[
            styles.textInput,
            {
              backgroundColor: theme.inputFill,
              borderColor: theme.glassBorder,
              color: theme.text,
            },
          ]}
        />
        {createUserErr ? (
          <Text style={[styles.errorText, { color: theme.danger }]}>
            {createUserErr}
          </Text>
        ) : null}
        <GlassButton
          label={creatingUser ? 'Creando...' : 'Crear usuario'}
          icon="person-add-outline"
          variant="primary"
          disabled={creatingUser}
          onPress={handleCreateUser}
        />
      </GlassSheetModal>

      {/* Modal: Editar usuario (Admin) */}
      <GlassSheetModal
        visible={Boolean(editingUser)}
        onClose={() => setEditingUser(null)}
        title={editingUser ? `Editar ${editingUser.username}` : 'Editar usuario'}
        subtitle="Ajusta rol, cuota diaria de IA o restablece contraseña."
      >
        <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>
          ROL
        </Text>
        <GlassSegmentedControl<UserRole>
          value={editRole}
          onChange={setEditRole}
          options={[
            { key: 'user', label: 'Usuario' },
            { key: 'admin', label: 'Admin' },
          ]}
        />
        <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>
          LÍMITE IA DIARIO
        </Text>
        <TextInput
          keyboardType="number-pad"
          value={editAiLimit}
          onChangeText={(v) => setEditAiLimit(v.replace(/\D/g, '').slice(0, 3))}
          placeholder="25"
          placeholderTextColor={theme.textTertiary}
          style={[
            styles.textInput,
            {
              backgroundColor: theme.inputFill,
              borderColor: theme.glassBorder,
              color: theme.text,
            },
          ]}
        />
        <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>
          NUEVA CONTRASEÑA (OPCIONAL)
        </Text>
        <TextInput
          secureTextEntry
          value={editPassword}
          onChangeText={setEditPassword}
          placeholder="Dejar vacío para no cambiar"
          placeholderTextColor={theme.textTertiary}
          style={[
            styles.textInput,
            {
              backgroundColor: theme.inputFill,
              borderColor: theme.glassBorder,
              color: theme.text,
            },
          ]}
        />
        {editUserErr ? (
          <Text style={[styles.errorText, { color: theme.danger }]}>
            {editUserErr}
          </Text>
        ) : null}
        <GlassButton
          label={savingUser ? 'Guardando...' : 'Guardar cambios'}
          variant="primary"
          disabled={savingUser}
          onPress={handleSaveEditUser}
        />
      </GlassSheetModal>
    </>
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
    letterSpacing: -0.9,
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
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(128,128,128,0.2)',
    marginVertical: 2,
  },
  fieldLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  textInput: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 14,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  scopeChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  scopeChipText: {
    fontSize: 11,
    fontWeight: '600',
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
    flexShrink: 1,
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
  errorText: {
    fontSize: 12,
    fontWeight: '600',
  },
  successText: {
    fontSize: 12,
    fontWeight: '600',
  },
  emptyHint: {
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 8,
  },
  listStack: {
    gap: 2,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    gap: 10,
  },
  userRowCard: {
    paddingVertical: 11,
    gap: 6,
  },
  rowTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  rowMeta: {
    fontSize: 11,
  },
  badgePill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  iconActionBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  userActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  miniActionBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  miniActionText: {
    fontSize: 11,
    fontWeight: '700',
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
