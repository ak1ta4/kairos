import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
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
import { WebView } from 'react-native-webview';
import { api, ApiError, getStoredServerUrl } from '../lib/api';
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

const PTY_QUICK_KEYS: Array<{ label: string; seq: string; danger?: boolean }> = [
  { label: 'Esc', seq: '\x1b' },
  { label: 'Tab', seq: '\t' },
  { label: 'Ctrl+C', seq: '\x03', danger: true },
  { label: '↑', seq: '\x1b[A' },
  { label: '↓', seq: '\x1b[B' },
  { label: '←', seq: '\x1b[D' },
  { label: '→', seq: '\x1b[C' },
  { label: 'PgUp', seq: '\x1b[5~' },
  { label: 'PgDn', seq: '\x1b[6~' },
  { label: '|', seq: '|' },
  { label: '/', seq: '/' },
  { label: '~', seq: '~' },
  { label: '-', seq: '-' },
];

function buildXtermHtml(wsUrl: string, token: string, deviceId: string): string {
  const safeUrl = JSON.stringify(wsUrl);
  const safeToken = JSON.stringify(token);
  const safeDevice = JSON.stringify(deviceId);
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.css" />
<style>
  html, body, #term {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: #0E0E11;
    overflow: hidden;
    -webkit-user-select: none;
  }
  .xterm {
    padding: 6px 8px;
    height: 100%;
    box-sizing: border-box;
  }
</style>
</head>
<body>
<div id="term"></div>
<script src="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/lib/xterm.js"></script>
<script src="https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.10.0/lib/addon-fit.js"></script>
<script>
  (function () {
    const term = new window.Terminal({
      cursorBlink: true,
      fontSize: 12.5,
      lineHeight: 1.18,
      scrollback: 3000,
      fontFamily: 'Menlo, ui-monospace, SFMono-Regular, monospace',
      theme: {
        background: '#0E0E11',
        foreground: '#ECECEE',
        cursor: '#FE8019',
        cursorAccent: '#0E0E11',
        selectionBackground: 'rgba(254, 128, 25, 0.32)',
        black: '#1D2021',
        red: '#FB4934',
        green: '#B8BB26',
        yellow: '#FABD2F',
        blue: '#83A598',
        magenta: '#D3869B',
        cyan: '#8EC07C',
        white: '#EBDBB2',
        brightBlack: '#665C54',
        brightRed: '#FB4934',
        brightGreen: '#34C759',
        brightYellow: '#FABD2F',
        brightBlue: '#83A598',
        brightMagenta: '#D3869B',
        brightCyan: '#8EC07C',
        brightWhite: '#FBF1C7',
      },
    });
    const fitAddon = new window.FitAddon.FitAddon();
    term.loadAddon(fitAddon);
    term.open(document.getElementById('term'));
    const helperTa = document.querySelector('.xterm-helper-textarea');
    if (helperTa) {
      helperTa.setAttribute('autocomplete', 'off');
      helperTa.setAttribute('autocorrect', 'off');
      helperTa.setAttribute('autocapitalize', 'off');
      helperTa.setAttribute('spellcheck', 'false');
    }
    fitAddon.fit();

    const wsUrl = ${safeUrl};
    const ws = new WebSocket(wsUrl);

    function sendResize() {
      fitAddon.fit();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
      }
    }

    ws.onopen = function () {
      // Send auth token in first JSON handshake frame (never in URL query string)
      ws.send(JSON.stringify({
        type: 'auth',
        token: ${safeToken},
        device: ${safeDevice},
        cols: term.cols,
        rows: term.rows,
      }));
      term.focus();
    };
    ws.onmessage = function (ev) {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'data' && typeof msg.data === 'string') {
          term.write(msg.data);
        } else if (msg.type === 'error') {
          term.writeln('\\r\\n\\x1b[31mError: ' + (msg.message || 'SSH') + '\\x1b[0m');
        } else if (msg.type === 'exit') {
          term.writeln('\\r\\n\\x1b[33m[Sesión cerrada]\\x1b[0m');
        }
      } catch (e) {
        term.write(ev.data);
      }
    };
    ws.onclose = function () {
      term.writeln('\\r\\n\\x1b[90m[Desconectado]\\x1b[0m');
    };
    ws.onerror = function () {
      term.writeln('\\r\\n\\x1b[31m[Error de WebSocket SSH]\\x1b[0m');
    };

    let ctrlArmed = false;
    let altArmed = false;

    term.onData(function (data) {
      if (ws.readyState !== WebSocket.OPEN) return;
      let out = data;
      if (ctrlArmed && data.length === 1) {
        const ch = data.toUpperCase().charCodeAt(0);
        if (ch >= 64 && ch <= 95) {
          out = String.fromCharCode(ch - 64);
        }
        ctrlArmed = false;
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage('ctrl_off');
        }
      } else if (altArmed && data.length === 1) {
        out = '\\x1b' + data;
        altArmed = false;
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage('alt_off');
        }
      }
      ws.send(JSON.stringify({ type: 'input', data: out }));
    });

    window.addEventListener('resize', sendResize);

    function handleNativeMsg(raw) {
      try {
        const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (msg.type === 'ctrl') {
          ctrlArmed = Boolean(msg.active);
          term.focus();
        } else if (msg.type === 'alt') {
          altArmed = Boolean(msg.active);
          term.focus();
        } else if (msg.type === 'input' && typeof msg.data === 'string' && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'input', data: msg.data }));
          term.focus();
        } else if (msg.type === 'resize') {
          sendResize();
        }
      } catch (e) {}
    }

    window.addEventListener('message', function (e) { handleNativeMsg(e.data); });
    document.addEventListener('message', function (e) { handleNativeMsg(e.data); });
  })();
</script>
</body>
</html>`;
}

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
  const [serverUrl, setServerUrl] = useState<string>('');
  const [ctrlActive, setCtrlActive] = useState(false);
  const [altActive, setAltActive] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const webViewRef = useRef<React.ComponentRef<typeof WebView>>(null);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const subShow = Keyboard.addListener(showEvent, () => {
      setKeyboardOpen(true);
      setTimeout(() => {
        webViewRef.current?.injectJavaScript(
          `window.dispatchEvent(new MessageEvent('message', { data: '{"type":"resize"}' })); true;`
        );
      }, 120);
    });
    const subHide = Keyboard.addListener(hideEvent, () => {
      setKeyboardOpen(false);
      setTimeout(() => {
        webViewRef.current?.injectJavaScript(
          `window.dispatchEvent(new MessageEvent('message', { data: '{"type":"resize"}' })); true;`
        );
      }, 120);
    });
    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, []);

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
      getStoredServerUrl()
        .then((url) => setServerUrl(url))
        .catch(() => {});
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

  const sendToPty = useCallback((data: string) => {
    Haptics.selectionAsync().catch(() => {});
    const payload = JSON.stringify({ type: 'input', data });
    webViewRef.current?.injectJavaScript(
      `window.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(payload)} })); true;`
    );
  }, []);

  const toggleModifier = useCallback(
    (mod: 'ctrl' | 'alt') => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      if (mod === 'ctrl') {
        const next = !ctrlActive;
        setCtrlActive(next);
        const payload = JSON.stringify({ type: 'ctrl', active: next });
        webViewRef.current?.injectJavaScript(
          `window.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(payload)} })); true;`
        );
      } else {
        const next = !altActive;
        setAltActive(next);
        const payload = JSON.stringify({ type: 'alt', active: next });
        webViewRef.current?.injectJavaScript(
          `window.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(payload)} })); true;`
        );
      }
    },
    [ctrlActive, altActive]
  );

  const ptyHtml = useMemo(() => {
    if (!isUnlocked || !terminalToken || !serverUrl) return null;
    const wsBase = serverUrl.replace(/^http/i, 'ws').replace(/\/+$/, '');
    const wsUrl = `${wsBase}/api/devices/terminal/ws`;
    return buildXtermHtml(wsUrl, terminalToken, device?.id || 'homelab');
  }, [isUnlocked, terminalToken, serverUrl, device?.id]);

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
          /* Termius Mobile Interactive PTY Console (xterm.js + WebSocket) */
          <View style={styles.consoleWrap}>
            {/* Horizontal Snippets Bar */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
              contentContainerStyle={styles.snippetsBar}
              style={styles.snippetsBarWrap}
            >
              {snippets.map((snip) => (
                <Pressable
                  key={snip.id}
                  onPress={() => sendToPty(`${snip.command}\r`)}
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

            {/* Full Interactive xterm.js PTY WebView */}
            <View style={styles.ptyWrap}>
              {ptyHtml ? (
                <WebView
                  ref={webViewRef}
                  source={{ html: ptyHtml }}
                  originWhitelist={['*']}
                  javaScriptEnabled
                  domStorageEnabled
                  keyboardDisplayRequiresUserAction={false}
                  hideKeyboardAccessoryView
                  scrollEnabled={false}
                  bounces={false}
                  onMessage={(e) => {
                    if (e.nativeEvent.data === 'ctrl_off') setCtrlActive(false);
                    if (e.nativeEvent.data === 'alt_off') setAltActive(false);
                  }}
                  style={styles.ptyWebView}
                />
              ) : (
                <View style={styles.ptyLoading}>
                  <ActivityIndicator size="small" color="#FE8019" />
                  <Text style={styles.runningText}>Abriendo PTY interactiva…</Text>
                </View>
              )}
            </View>

            {/* Termius Quick-Key Toolbar flush against keyboard */}
            <View
              style={[
                styles.quickKeyBar,
                { paddingBottom: keyboardOpen ? 2 : Math.max(insets.bottom, 8) },
              ]}
            >
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                contentContainerStyle={styles.quickKeyRow}
              >
                <Pressable
                  onPress={() => toggleModifier('ctrl')}
                  style={({ pressed }) => [
                    styles.quickKeyBtn,
                    ctrlActive && styles.quickKeyBtnActive,
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <Text
                    style={[
                      styles.quickKeyText,
                      ctrlActive && { color: '#14110F', fontWeight: '800' },
                    ]}
                  >
                    Ctrl
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => toggleModifier('alt')}
                  style={({ pressed }) => [
                    styles.quickKeyBtn,
                    altActive && styles.quickKeyBtnActive,
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <Text
                    style={[
                      styles.quickKeyText,
                      altActive && { color: '#14110F', fontWeight: '800' },
                    ]}
                  >
                    Alt
                  </Text>
                </Pressable>
                {PTY_QUICK_KEYS.map((qk) => (
                  <Pressable
                    key={qk.label}
                    onPress={() => sendToPty(qk.seq)}
                    style={({ pressed }) => [
                      styles.quickKeyBtn,
                      qk.danger && styles.quickKeyBtnClear,
                      pressed && { opacity: 0.7 },
                    ]}
                  >
                    <Text
                      style={[
                        styles.quickKeyText,
                        qk.danger && { color: '#FB4934' },
                      ]}
                    >
                      {qk.label}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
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
  ptyWrap: {
    flex: 1,
    backgroundColor: '#0E0E11',
  },
  ptyWebView: {
    flex: 1,
    backgroundColor: '#0E0E11',
  },
  ptyLoading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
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
  quickKeyBtnActive: {
    backgroundColor: '#FE8019',
    borderColor: '#FE8019',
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
