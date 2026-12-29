import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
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
import { api, ApiError } from '../lib/api';
import { useTheme } from '../theme';
import { GlassButton, GlassIconButton } from './Glass';
import type { DeviceSummary, TerminalSnippet, UserPublic } from '../types';

interface TerminalModalProps {
  visible: boolean;
  onClose: () => void;
  device: DeviceSummary | null;
  user: UserPublic;
  terminalToken: string | null;
  terminalExpiresAt: string | null;
  onUnlocked: (token: string, expiresAt: string) => void;
  onLocked: () => void;
}

interface ConsoleEntry {
  id: string;
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  timestamp: string;
}

const DEFAULT_SNIPPETS: TerminalSnippet[] = [
  { id: -1, name: 'Docker activos', command: 'docker ps --format "table {{.Names}}\\t{{.Status}}"' },
  { id: -2, name: 'GPU nvidia-smi', command: 'nvidia-smi --query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total --format=csv,noheader' },
  { id: -3, name: 'Espacio discos', command: 'df -h / /srv/datos' },
  { id: -4, name: 'Memoria RAM', command: 'free -h' },
  { id: -5, name: 'Uptime', command: 'uptime' },
];

const QUICK_KEYS: ReadonlyArray<{ label: string; value: string; kind: 'insert' | 'up' | 'down' | 'clear' }> = [
  { label: 'Tab', value: '  ', kind: 'insert' },
  { label: '|', value: ' | ', kind: 'insert' },
  { label: '/', value: '/', kind: 'insert' },
  { label: '~', value: '~', kind: 'insert' },
  { label: '-', value: '-', kind: 'insert' },
  { label: '↑', value: '', kind: 'up' },
  { label: '↓', value: '', kind: 'down' },
  { label: 'Clear', value: '', kind: 'clear' },
];

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export function TerminalModal({
  visible,
  onClose,
  device,
  user,
  terminalToken,
  terminalExpiresAt,
  onUnlocked,
  onLocked,
}: TerminalModalProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const [unlockStep, setUnlockStep] = useState<'credentials' | 'totp'>('credentials');
  const [totpPromptMsg, setTotpPromptMsg] = useState<string>('');
  const [usernameInput, setUsernameInput] = useState('');
  const [connectedSshUser, setConnectedSshUser] = useState<string>('');
  const [passwordInput, setPasswordInput] = useState('');
  const [totpInput, setTotpInput] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  const [command, setCommand] = useState('');
  const [running, setRunning] = useState(false);
  const [entries, setEntries] = useState<ConsoleEntry[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [snippets, setSnippets] = useState<TerminalSnippet[]>(DEFAULT_SNIPPETS);

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const isTokenExpired = useMemo(() => {
    if (!terminalToken) return true;
    if (!terminalExpiresAt) return false;
    const ts = Date.parse(terminalExpiresAt);
    return !Number.isNaN(ts) && ts <= Date.now();
  }, [terminalToken, terminalExpiresAt]);

  const isUnlocked = Boolean(terminalToken) && !isTokenExpired;

  useEffect(() => {
    if (!visible) {
      setUnlockError(null);
      setUnlockStep('credentials');
      setPasswordInput('');
      setTotpInput('');
      return;
    }
    if (isUnlocked) {
      api
        .getSnippets()
        .then((remote) => {
          if (remote.length > 0) {
            setSnippets(remote);
          } else {
            setSnippets(DEFAULT_SNIPPETS);
          }
        })
        .catch(() => {
          setSnippets(DEFAULT_SNIPPETS);
        });
    }
  }, [visible, isUnlocked]);

  useEffect(() => {
    if (entries.length > 0) {
      setTimeout(() => {
        scrollRef.current?.scrollToEnd({ animated: true });
      }, 60);
    }
  }, [entries]);

  const isHomelab = !device || device.id === 'homelab' || device.kind === 'server';

  const handleUnlock = useCallback(async () => {
    const targetDeviceId = device?.id || 'homelab';

    // Homelab: Key + Usuario + Google Authenticator (1 paso limpio)
    if (isHomelab) {
      const uname = usernameInput.trim();
      const code = totpInput.trim();
      if (!uname) {
        setUnlockError('Introduce el usuario SSH (ej. ak1t4).');
        return;
      }
      if (code.length !== 6) {
        setUnlockError('Introduce el código de 6 dígitos de Google Authenticator.');
        return;
      }

      setUnlocking(true);
      setUnlockError(null);
      try {
        const res = await api.unlockTerminal({
          device_id: targetDeviceId,
          ssh_username: uname,
          ssh_totp: code,
        });
        if (res.terminal_token) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          setConnectedSshUser(res.ssh_user || uname);
          setTotpInput('');
          const exp =
            res.expires_at ??
            new Date(Date.now() + (res.expires_in_seconds ?? 900) * 1000).toISOString();
          onUnlocked(res.terminal_token, exp);
        }
      } catch (err) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
        const msg =
          err instanceof ApiError
            ? err.message
            : 'Usuario o código Google Authenticator incorrectos.';
        setUnlockError(msg);
      } finally {
        setUnlocking(false);
      }
      return;
    }

    if (unlockStep === 'credentials') {
      const uname = usernameInput.trim();
      const pwd = passwordInput;
      if (!uname || !pwd) {
        setUnlockError('Introduce usuario y contraseña SSH del equipo.');
        return;
      }

      setUnlocking(true);
      setUnlockError(null);
      try {
        const res = await api.unlockTerminal({
          device_id: targetDeviceId,
          ssh_username: uname,
          ssh_password: pwd,
        });
        if (res.totp_required || res.ssh_totp_required || res.step === 'totp_required' || res.step === 'ssh_totp_required') {
          Haptics.selectionAsync().catch(() => {});
          setTotpPromptMsg(res.message || '');
          setUnlockStep('totp');
          setTotpInput('');
          return;
        }
        if (res.terminal_token) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          setConnectedSshUser(res.ssh_user || uname);
          setPasswordInput('');
          setTotpInput('');
          setUnlockStep('credentials');
          const exp =
            res.expires_at ??
            new Date(Date.now() + (res.expires_in_seconds ?? 900) * 1000).toISOString();
          onUnlocked(res.terminal_token, exp);
        }
      } catch (err) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
        const msg =
          err instanceof ApiError
            ? err.message
            : 'Usuario o contraseña SSH incorrectos.';
        setUnlockError(msg);
      } finally {
        setUnlocking(false);
      }
      return;
    }

    // Step 2: TOTP verification
    const code = totpInput.trim();
    if (code.length !== 6) {
      setUnlockError('Introduce el código TOTP de 6 dígitos.');
      return;
    }

    setUnlocking(true);
    setUnlockError(null);
    try {
      const res = await api.unlockTerminal({
        device_id: targetDeviceId,
        ssh_username: usernameInput.trim(),
        ssh_password: passwordInput,
        ssh_totp: code,
        totp_code: code,
      });
      if (res.terminal_token) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        setConnectedSshUser(res.ssh_user || usernameInput.trim());
        setPasswordInput('');
        setTotpInput('');
        setUnlockStep('credentials');
        const exp =
          res.expires_at ??
          new Date(Date.now() + (res.expires_in_seconds ?? 900) * 1000).toISOString();
        onUnlocked(res.terminal_token, exp);
      }
    } catch (err) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Código TOTP incorrecto o expirado.';
      setUnlockError(msg);
    } finally {
      setUnlocking(false);
    }
  }, [device?.id, isHomelab, unlockStep, usernameInput, passwordInput, totpInput, onUnlocked]);

  const handleLock = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    onLocked();
  }, [onLocked]);

  const executeCommand = useCallback(
    async (rawCmd: string) => {
      if (!device || !terminalToken) return;
      const trimmed = rawCmd.trim();
      if (!trimmed || running) return;

      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      setRunning(true);
      setCommand('');
      setHistory((prev) => [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 40));
      setHistoryIndex(-1);

      const started = Date.now();
      try {
        const res = await api.execTerminal(device.id, trimmed, terminalToken);
        const entry: ConsoleEntry = {
          id: `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
          command: trimmed,
          stdout: res.stdout || '',
          stderr: res.stderr || '',
          exitCode: typeof res.exit_code === 'number' ? res.exit_code : res.ok ? 0 : 1,
          durationMs:
            typeof res.duration_ms === 'number'
              ? res.duration_ms
              : Math.max(1, Date.now() - started),
          timestamp: new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          }),
        };
        setEntries((prev) => [...prev, entry]);
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
          onLocked();
          setUnlockError('Sesión de terminal expirada. Desbloquéala de nuevo.');
          return;
        }
        const message =
          err instanceof Error ? err.message : 'Error al ejecutar el comando.';
        setEntries((prev) => [
          ...prev,
          {
            id: `${Date.now()}-err`,
            command: trimmed,
            stdout: '',
            stderr: message,
            exitCode: 1,
            durationMs: Math.max(1, Date.now() - started),
            timestamp: new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
          },
        ]);
      } finally {
        setRunning(false);
      }
    },
    [device, terminalToken, running, onLocked]
  );

  const handleQuickKey = useCallback(
    (item: (typeof QUICK_KEYS)[number]) => {
      Haptics.selectionAsync().catch(() => {});
      if (item.kind === 'clear') {
        setEntries([]);
        setCommand('');
        return;
      }
      if (item.kind === 'up') {
        if (history.length === 0) return;
        const nextIdx = Math.min(history.length - 1, historyIndex + 1);
        setHistoryIndex(nextIdx);
        setCommand(history[nextIdx]);
        return;
      }
      if (item.kind === 'down') {
        if (historyIndex <= 0) {
          setHistoryIndex(-1);
          setCommand('');
          return;
        }
        const nextIdx = historyIndex - 1;
        setHistoryIndex(nextIdx);
        setCommand(history[nextIdx]);
        return;
      }
      setCommand((prev) => prev + item.value);
      inputRef.current?.focus();
    },
    [history, historyIndex]
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={[
          styles.root,
          {
            backgroundColor: '#0E0E11',
            paddingTop: Math.max(insets.top, 14),
          },
        ]}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <View
              style={[
                styles.statusDot,
                {
                  backgroundColor: device?.online ? theme.success : theme.textTertiary,
                },
              ]}
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.headerTitle} numberOfLines={1}>
                {device ? device.name : 'Terminal'}
              </Text>
              <Text style={styles.headerSub} numberOfLines={1}>
                {isUnlocked
                  ? 'Sesión efímera activa (15 min)'
                  : 'Bloqueada · Step-up 2FA'}
              </Text>
            </View>
          </View>

          <View style={styles.headerActions}>
            {isUnlocked && (
              <Pressable
                onPress={handleLock}
                accessibilityLabel="Cerrar sesión terminal"
                style={({ pressed }) => [
                  styles.lockPill,
                  pressed && { opacity: 0.72 },
                ]}
              >
                <Ionicons name="lock-closed" size={14} color="#FE8019" />
                <Text style={styles.lockPillText}>Bloquear</Text>
              </Pressable>
            )}
            <GlassIconButton
              icon="close"
              onPress={onClose}
              size={34}
              iconSize={18}
              accessibilityLabel="Cerrar terminal"
            />
          </View>
        </View>

        {!isUnlocked ? (
          /* Step-up 2FA Security Gate (Step 1: User + Password -> Step 2: TOTP) */
          <ScrollView
            contentContainerStyle={styles.gateBody}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.gateIconWrap}>
              <Ionicons
                name={unlockStep === 'totp' ? 'key-outline' : 'shield-checkmark-outline'}
                size={34}
                color="#FE8019"
              />
            </View>
            <Text style={styles.gateTitle}>
              {isHomelab
                ? `SSH · ${device?.name ?? 'Homelab'}`
                : unlockStep === 'totp'
                  ? 'Verificación 2FA (Paso 2/2)'
                  : `SSH · ${device?.name ?? 'Terminal'}`}
            </Text>
            <Text style={styles.gateSubtitle}>
              {isHomelab
                ? 'Clave SSH dedicada + tu código Google Authenticator del servidor.'
                : unlockStep === 'totp'
                  ? totpPromptMsg || `Introduce el código TOTP de 6 dígitos para completar el acceso SSH (${usernameInput.trim()}).`
                  : 'Introduce el usuario y contraseña SSH reales del equipo (como en Termius).'}
            </Text>

            {isHomelab ? (
              <>
                <TextInput
                  value={usernameInput}
                  onChangeText={(t) => {
                    setUsernameInput(t);
                    if (unlockError) setUnlockError(null);
                  }}
                  placeholder="Usuario SSH (ej. ak1t4)"
                  placeholderTextColor="#686872"
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="next"
                  style={styles.gateInput}
                />
                <TextInput
                  value={totpInput}
                  onChangeText={(t) => {
                    setTotpInput(t.replace(/\D/g, '').slice(0, 6));
                    if (unlockError) setUnlockError(null);
                  }}
                  placeholder="000000"
                  placeholderTextColor="#686872"
                  keyboardType="number-pad"
                  maxLength={6}
                  returnKeyType="go"
                  onSubmitEditing={handleUnlock}
                  style={[styles.gateInput, styles.gateInputTotp]}
                />
              </>
            ) : unlockStep === 'credentials' ? (
              <>
                <TextInput
                  value={usernameInput}
                  onChangeText={(t) => {
                    setUsernameInput(t);
                    if (unlockError) setUnlockError(null);
                  }}
                  placeholder="Usuario SSH (ej. ak1t4, akit4)"
                  placeholderTextColor="#686872"
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="next"
                  style={styles.gateInput}
                />
                <TextInput
                  value={passwordInput}
                  onChangeText={(t) => {
                    setPasswordInput(t);
                    if (unlockError) setUnlockError(null);
                  }}
                  placeholder="Contraseña SSH"
                  placeholderTextColor="#686872"
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="go"
                  onSubmitEditing={handleUnlock}
                  style={styles.gateInput}
                />
              </>
            ) : (
              <TextInput
                value={totpInput}
                onChangeText={(t) => {
                  setTotpInput(t.replace(/\D/g, '').slice(0, 6));
                  if (unlockError) setUnlockError(null);
                }}
                placeholder="000000"
                placeholderTextColor="#686872"
                keyboardType="number-pad"
                maxLength={6}
                autoFocus
                returnKeyType="go"
                onSubmitEditing={handleUnlock}
                style={[styles.gateInput, styles.gateInputTotp]}
              />
            )}

            {unlockError ? (
              <Text style={styles.gateError}>{unlockError}</Text>
            ) : null}

            <GlassButton
              label={
                unlocking
                  ? 'Verificando…'
                  : unlockStep === 'totp'
                    ? 'Desbloquear terminal'
                    : user.totp_enabled
                      ? 'Verificar credenciales'
                      : 'Desbloquear terminal'
              }
              icon={unlockStep === 'totp' ? 'lock-open-outline' : 'arrow-forward'}
              variant="primary"
              disabled={unlocking}
              onPress={handleUnlock}
              style={{ width: '100%', marginTop: 6 }}
            />

            {unlockStep === 'totp' ? (
              <Pressable
                onPress={() => {
                  setUnlockStep('credentials');
                  setTotpInput('');
                  setUnlockError(null);
                }}
                style={{ marginTop: 10, padding: 8 }}
              >
                <Text style={{ color: '#A8A8B0', fontSize: 13, fontWeight: '600' }}>
                  ← Volver a usuario y contraseña
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        ) : (
          /* Termius Mobile Console */
          <View style={styles.consoleWrap}>
            {/* Horizontal Snippets Bar */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.snippetsBar}
              style={styles.snippetsBarWrap}
            >
              {snippets.map((snip) => (
                <Pressable
                  key={snip.id}
                  onPress={() => executeCommand(snip.command)}
                  disabled={running}
                  style={({ pressed }) => [
                    styles.snippetChip,
                    pressed && { opacity: 0.72, transform: [{ scale: 0.97 }] },
                  ]}
                >
                  <Ionicons name="flash-outline" size={13} color="#FE8019" />
                  <Text style={styles.snippetChipText} numberOfLines={1}>
                    {snip.name}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>

            {/* Dark Monospace Scrollable Output */}
            <ScrollView
              ref={scrollRef}
              style={styles.outputScroll}
              contentContainerStyle={styles.outputContent}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
            >
              {entries.length === 0 ? (
                <View style={styles.emptyConsole}>
                  <Text style={styles.emptyConsolePrompt}>
                    {connectedSshUser || 'ssh'}@{device?.id ?? 'host'}:~$
                  </Text>
                  <Text style={styles.emptyConsoleHint}>
                    Toca un snippet superior o escribe un comando para comenzar.
                  </Text>
                </View>
              ) : (
                entries.map((entry) => {
                  const ok = entry.exitCode === 0;
                  return (
                    <View key={entry.id} style={styles.entryBlock}>
                      <View style={styles.entryHeader}>
                        <Text style={styles.entryPrompt} numberOfLines={2}>
                          <Text style={{ color: '#FE8019' }}>$ </Text>
                          {entry.command}
                        </Text>
                        <View style={styles.entryMeta}>
                          <View
                            style={[
                              styles.exitBadge,
                              {
                                backgroundColor: ok
                                  ? 'rgba(184, 187, 38, 0.16)'
                                  : 'rgba(251, 73, 52, 0.18)',
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.exitBadgeText,
                                { color: ok ? '#B8BB26' : '#FB4934' },
                              ]}
                            >
                              {entry.exitCode}
                            </Text>
                          </View>
                          <Text style={styles.durationText}>
                            {entry.durationMs}ms
                          </Text>
                        </View>
                      </View>
                      {entry.stdout ? (
                        <Text selectable style={styles.stdoutText}>
                          {entry.stdout.trimEnd()}
                        </Text>
                      ) : null}
                      {entry.stderr ? (
                        <Text selectable style={styles.stderrText}>
                          {entry.stderr.trimEnd()}
                        </Text>
                      ) : null}
                    </View>
                  );
                })
              )}
              {running && (
                <View style={styles.runningRow}>
                  <ActivityIndicator size="small" color="#FE8019" />
                  <Text style={styles.runningText}>Ejecutando…</Text>
                </View>
              )}
            </ScrollView>

            {/* Termius Quick-Key Toolbar above keyboard */}
            <View style={styles.quickKeyBar}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                contentContainerStyle={styles.quickKeyRow}
              >
                {QUICK_KEYS.map((qk) => (
                  <Pressable
                    key={qk.label}
                    onPress={() => handleQuickKey(qk)}
                    style={({ pressed }) => [
                      styles.quickKeyBtn,
                      qk.kind === 'clear' && styles.quickKeyBtnClear,
                      pressed && { opacity: 0.7 },
                    ]}
                  >
                    <Text
                      style={[
                        styles.quickKeyText,
                        qk.kind === 'clear' && { color: '#FB4934' },
                      ]}
                    >
                      {qk.label}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>

            {/* Command Input Bar */}
            <View
              style={[
                styles.inputBar,
                { paddingBottom: Math.max(insets.bottom, 10) },
              ]}
            >
              <Text style={styles.inputPrompt}>$</Text>
              <TextInput
                ref={inputRef}
                value={command}
                onChangeText={setCommand}
                placeholder="Escribe un comando…"
                placeholderTextColor="#686872"
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                returnKeyType="send"
                onSubmitEditing={() => executeCommand(command)}
                style={styles.commandInput}
              />
              <Pressable
                onPress={() => executeCommand(command)}
                disabled={running || !command.trim()}
                accessibilityLabel="Ejecutar comando"
                style={({ pressed }) => [
                  styles.runBtn,
                  (!command.trim() || running) && { opacity: 0.4 },
                  pressed && { transform: [{ scale: 0.94 }] },
                ]}
              >
                <Ionicons name="return-down-back" size={18} color="#14110F" />
              </Pressable>
            </View>
          </View>
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
    gap: 10,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  statusDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  headerTitle: {
    color: '#ECECEE',
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  headerSub: {
    color: '#8E8E98',
    fontSize: 12,
    marginTop: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  lockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(254, 128, 25, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(254, 128, 25, 0.32)',
  },
  lockPillText: {
    color: '#FE8019',
    fontSize: 12,
    fontWeight: '700',
  },
  gateBody: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 32,
    gap: 12,
  },
  gateIconWrap: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: 'rgba(254, 128, 25, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(254, 128, 25, 0.34)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  gateTitle: {
    color: '#ECECEE',
    fontSize: 21,
    fontWeight: '700',
    letterSpacing: -0.4,
    textAlign: 'center',
  },
  gateSubtitle: {
    color: '#A8A8B0',
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 320,
  },
  totpTipBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(250, 189, 47, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(250, 189, 47, 0.28)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    width: '100%',
  },
  totpTipText: {
    flex: 1,
    color: '#FABD2F',
    fontSize: 12,
    lineHeight: 16,
  },
  gateInput: {
    width: '100%',
    height: 50,
    borderRadius: 14,
    backgroundColor: 'rgba(36, 36, 44, 0.9)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    color: '#ECECEE',
    paddingHorizontal: 16,
    fontSize: 16,
    marginTop: 4,
  },
  gateInputTotp: {
    textAlign: 'center',
    letterSpacing: 8,
    fontSize: 22,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  gateError: {
    color: '#FB4934',
    fontSize: 13,
    textAlign: 'center',
  },
  consoleWrap: {
    flex: 1,
  },
  snippetsBarWrap: {
    flexGrow: 0,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
  },
  snippetsBar: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  snippetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(30, 30, 36, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.10)',
  },
  snippetChipText: {
    color: '#ECECEE',
    fontSize: 12.5,
    fontWeight: '600',
  },
  outputScroll: {
    flex: 1,
    backgroundColor: '#0A0A0D',
  },
  outputContent: {
    padding: 14,
    gap: 14,
    flexGrow: 1,
  },
  emptyConsole: {
    paddingVertical: 20,
    gap: 6,
  },
  emptyConsolePrompt: {
    color: '#B8BB26',
    fontFamily: MONO_FONT,
    fontSize: 13,
  },
  emptyConsoleHint: {
    color: '#787880',
    fontSize: 13,
    lineHeight: 19,
  },
  entryBlock: {
    gap: 6,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.05)',
  },
  entryHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  entryPrompt: {
    flex: 1,
    color: '#ECECEE',
    fontFamily: MONO_FONT,
    fontSize: 13,
    fontWeight: '700',
  },
  entryMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  exitBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  exitBadgeText: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
  },
  durationText: {
    color: '#787880',
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
  stdoutText: {
    color: '#D4D4D8',
    fontFamily: MONO_FONT,
    fontSize: 12,
    lineHeight: 17,
  },
  stderrText: {
    color: '#FB4934',
    fontFamily: MONO_FONT,
    fontSize: 12,
    lineHeight: 17,
  },
  runningRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  runningText: {
    color: '#A8A8B0',
    fontFamily: MONO_FONT,
    fontSize: 12,
  },
  quickKeyBar: {
    backgroundColor: '#16161B',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
  },
  quickKeyRow: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 6,
  },
  quickKeyBtn: {
    minWidth: 38,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.09)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickKeyBtnClear: {
    backgroundColor: 'rgba(251, 73, 52, 0.12)',
    borderColor: 'rgba(251, 73, 52, 0.25)',
  },
  quickKeyText: {
    color: '#ECECEE',
    fontFamily: MONO_FONT,
    fontSize: 12.5,
    fontWeight: '600',
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 8,
    backgroundColor: '#141418',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.06)',
  },
  inputPrompt: {
    color: '#FE8019',
    fontFamily: MONO_FONT,
    fontSize: 16,
    fontWeight: '700',
  },
  commandInput: {
    flex: 1,
    height: 40,
    color: '#ECECEE',
    fontFamily: MONO_FONT,
    fontSize: 13.5,
    paddingHorizontal: 6,
  },
  runBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#FE8019',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
