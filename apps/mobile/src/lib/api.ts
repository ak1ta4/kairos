import { widgetRows } from './widgetTitles';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { cache } from './cache';
import { cancelScheduledNotifications } from './notifications';
import { widgetSessions, type WidgetSnapshot } from './widget';
import type {
  AiAskResponse,
  AiStatusResponse,
  ApiTokenPublic,
  BillingCycle,
  ContainerAction,
  ControlActionResponse,
  ControlAuditEntry,
  ControlStatusResponse,
  CreateTokenResponse,
  DevicePowerAction,
  DeviceSummary,
  ExpenseListResponse,
  ExpenseSource,
  FeedResponse,
  Fail2banStatusResponse,
  FileEntry,
  FileListResponse,
  FileRoot,
  FileTextResponse,
  QbitQueueResponse,
  QuickExpense,
  QuickNote,
  Reminder,
  Subscription,
  SubscriptionCalendarResponse,
  SubscriptionSummaryResponse,
  TerminalExecResponse,
  TerminalSnippet,
  TerminalUnlockResponse,
  TinteroAction,
  TokenScope,
  TotpSetupResponse,
  UserPreferences,
  UserPublic,
  UserRole,
} from '../types';

const LEGACY_TOKEN_KEY = 'kairos_auth_token';
const SESSION_KEY = 'kairos_session_v1';
const SERVER_URL_KEY = 'kairos_server_url';
const DEVICE_ID_KEY = 'kairos_device_id';
const LEGACY_ASYNC_KV_PREFIX = '@kairos_kv:';
const LEGACY_ASYNC_TOKEN_KEYS = [
  `${LEGACY_ASYNC_KV_PREFIX}${LEGACY_TOKEN_KEY}`,
  LEGACY_TOKEN_KEY,
];
const DEFAULT_SERVER_URL = 'https://homelab.tail856851.ts.net:3080';
const BLOCKED_SERVER_URLS = new Set([
  'https://homelab.tail856851.ts.net:3443',
  'https://homelab.tail856851.ts.net:8443',
  'http://100.114.132.124:3080',
  'http://192.168.1.46:3080',
]);
const IS_DEV = typeof __DEV__ !== 'undefined' && __DEV__ === true;

let cachedToken: string | null = null;
let tokenInvalidated = false;
let cachedServerUrl: string | null = null;
let cachedDeviceId: string | null = null;
let legacyTokenPurge: Promise<void> | null = null;
let sessionEpoch = 0;

export interface SessionSnapshot {
  epoch: number;
  serverUrl: string | null;
  token: string | null;
}

export function getSessionEpoch(): number {
  return sessionEpoch;
}

export function getSessionSnapshot(): SessionSnapshot {
  return {
    epoch: sessionEpoch,
    serverUrl: cachedServerUrl,
    token: cachedToken,
  };
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

interface ParsedServerUrl {
  url: string;
  origin: string;
  protocol: 'http:' | 'https:';
}

interface StoredSession {
  serverUrl: string;
  token: string;
}

function parseServerUrl(raw: string): ParsedServerUrl | null {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || /[\\?#\s]/.test(trimmed)) return null;
  const match = /^(https?):\/\/(\[[^\]]+\]|[^/:]+)(?::(\d{1,5}))?(\/.*)?$/i.exec(
    trimmed
  );
  if (!match) return null;
  const scheme = match[1].toLowerCase() as 'http' | 'https';
  const host = match[2];
  const port = match[3];
  const pathPart = match[4] ?? '';
  if (!host || host === '.' || host.includes('@')) return null;
  if (host.startsWith('[')) {
    if (!/^\[[0-9A-Fa-f:.]+\]$/.test(host)) return null;
  } else if (!/^[A-Za-z0-9._-]+$/.test(host)) {
    return null;
  }
  if (port !== undefined) {
    const portNumber = Number(port);
    if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
      return null;
    }
  }
  const authority = `${host.toLowerCase()}${port ? `:${port}` : ''}`;
  const normalizedPath = pathPart.replace(/\/+$/, '');
  return {
    url: `${scheme}://${authority}${normalizedPath}`,
    origin: `${scheme}://${authority}`,
    protocol: `${scheme}:`,
  };
}

function assertHttpsInProduction(parsed: ParsedServerUrl): void {
  if (!IS_DEV && parsed.protocol !== 'https:') {
    throw new ApiError(
      'Avalon exige HTTPS en producción para el tráfico autenticado.',
      400
    );
  }
}

function parseStoredSession(raw: string): StoredSession | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const serverUrl = record.serverUrl;
    const token = record.token;
    if (typeof serverUrl !== 'string' || typeof token !== 'string' || !token) {
      return null;
    }
    const parsedUrl = parseServerUrl(serverUrl);
    if (!parsedUrl || parsedUrl.url !== serverUrl) return null;
    return { serverUrl, token };
  } catch {
    return null;
  }
}

function generateDeviceId(): string {
  const rand = () => Math.random().toString(16).slice(2, 10);
  return `ios-${Date.now().toString(36)}-${rand()}${rand()}`;
}

async function purgeLegacyPersistedToken(): Promise<void> {
  if (!legacyTokenPurge) {
    // Remove old persisted copies without ever reading or reusing them.
    legacyTokenPurge = Promise.resolve().then(async () => {
      let asyncFailed = false;
      try {
        await AsyncStorage.multiRemove(LEGACY_ASYNC_TOKEN_KEYS);
      } catch {
        asyncFailed = true;
      }
      try {
        // Legacy standalone SecureStore token had no server origin: discard it.
        await SecureStore.deleteItemAsync(LEGACY_TOKEN_KEY);
      } catch {
        // Best effort; the legacy key is never read again.
      }
      if (asyncFailed) legacyTokenPurge = null;
    });
  }
  await legacyTokenPurge;
}

void purgeLegacyPersistedToken();

// Auxiliary non-secret keys only (device id and server URL). The session token
// must never go through this helper.
async function auxStoreGet(key: string): Promise<string | null> {
  try {
    const v = await SecureStore.getItemAsync(key);
    if (v != null) return v;
  } catch {
    // Sideloaded apps without Keychain entitlement (-34018) fall back to AsyncStorage
  }
  try {
    return await AsyncStorage.getItem(`${LEGACY_ASYNC_KV_PREFIX}${key}`);
  } catch {
    return null;
  }
}

async function auxStoreSet(key: string, value: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(key, value);
    return;
  } catch {
    // Fallback to AsyncStorage if Keychain is unavailable under free Apple ID signing
  }
  try {
    await AsyncStorage.setItem(`${LEGACY_ASYNC_KV_PREFIX}${key}`, value);
  } catch {
    // Keep value in memory cache
  }
}

export async function getOrCreateDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  const saved = await auxStoreGet(DEVICE_ID_KEY);
  if (saved && saved.trim()) {
    cachedDeviceId = saved.trim();
    return cachedDeviceId;
  }
  const fresh = generateDeviceId();
  cachedDeviceId = fresh;
  await auxStoreSet(DEVICE_ID_KEY, fresh);
  return fresh;
}

export function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export async function getStoredServerUrl(): Promise<string> {
  if (cachedServerUrl) return cachedServerUrl;
  const saved = await auxStoreGet(SERVER_URL_KEY);
  const parsed = saved ? parseServerUrl(saved) : null;
  if (!parsed) {
    cachedServerUrl = DEFAULT_SERVER_URL;
    return cachedServerUrl;
  }
  const blocked = BLOCKED_SERVER_URLS.has(parsed.url);
  const insecureInProduction = !IS_DEV && parsed.protocol !== 'https:';
  if (blocked || insecureInProduction) {
    cachedServerUrl = DEFAULT_SERVER_URL;
    await auxStoreSet(SERVER_URL_KEY, DEFAULT_SERVER_URL);
    return cachedServerUrl;
  }
  cachedServerUrl = parsed.url;
  return cachedServerUrl;
}

export async function setStoredServerUrl(url: string): Promise<string> {
  const parsed = parseServerUrl(url);
  if (!parsed) {
    throw new ApiError('URL de servidor no válida. Usa https://host:puerto.', 400);
  }
  if (BLOCKED_SERVER_URLS.has(parsed.url)) {
    throw new ApiError('Ese servidor está bloqueado por seguridad.', 400);
  }
  assertHttpsInProduction(parsed);
  const previous = parseServerUrl(await getStoredServerUrl());
  if (!previous || previous.url !== parsed.url) {
    await clearSessionData();
  }
  cachedServerUrl = parsed.url;
  await auxStoreSet(SERVER_URL_KEY, parsed.url);
  return parsed.url;
}

export async function getStoredToken(): Promise<string | null> {
  await purgeLegacyPersistedToken();
  if (cachedToken) return cachedToken;
  if (tokenInvalidated) return null;
  const currentServerUrl = cachedServerUrl ?? (await getStoredServerUrl());
  try {
    const raw = await SecureStore.getItemAsync(SESSION_KEY);
    if (!raw) {
      cachedToken = null;
      return null;
    }
    const session = parseStoredSession(raw);
    if (!session || session.serverUrl !== currentServerUrl) {
      // Never reuse a token that is not bound to the exact current server.
      sessionEpoch += 1;
      tokenInvalidated = true;
      cachedToken = null;
      await SecureStore.deleteItemAsync(SESSION_KEY).catch(() => {});
      return null;
    }
    cachedToken = session.token;
    return cachedToken;
  } catch {
    // Keychain unavailable (SideStore): session token stays in memory only.
  }
  cachedToken = null;
  return null;
}

export async function setStoredToken(token: string | null): Promise<void> {
  if (token === null || token !== cachedToken) {
    sessionEpoch += 1;
  }
  const writeEpoch = sessionEpoch;
  cachedToken = token;
  tokenInvalidated = token === null;
  await purgeLegacyPersistedToken();
  if (writeEpoch !== sessionEpoch) return;
  if (token) {
    const serverUrl = cachedServerUrl ?? (await getStoredServerUrl());
    if (writeEpoch !== sessionEpoch) return;
    const parsedServer = parseServerUrl(serverUrl);
    if (!parsedServer) {
      sessionEpoch += 1;
      cachedToken = null;
      tokenInvalidated = true;
      throw new ApiError('No se puede guardar la sesión sin un servidor válido.', 400);
    }
    try {
      const session: StoredSession = { serverUrl: parsedServer.url, token };
      await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session), {
        keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
      });
    } catch {
      // Keychain unavailable: keep the token in memory for this session.
    }
  } else {
    try {
      await SecureStore.deleteItemAsync(SESSION_KEY);
    } catch {
      // Token is already suppressed in memory; never persist or reuse it.
    }
  }
}

async function clearWidgetSnapshotBestEffort(): Promise<void> {
  try {
    // Lazy require keeps this module usable in environments without the native
    // WidgetKit bridge (Android, old builds, SideStore without App Group).
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const bridge = require('./widget') as
      | typeof import('./widget')
      | undefined;
    if (bridge && typeof bridge.clearWidgetSnapshot === 'function') {
      await bridge.clearWidgetSnapshot();
    }
  } catch {
    // Never block logout, server change or login on widget cleanup.
  }
}

export async function clearSessionData(): Promise<void> {
  sessionEpoch += 1;
  cachedToken = null;
  tokenInvalidated = true;
  await Promise.all([
    setStoredToken(null),
    cache.clearAll(),
    cancelScheduledNotifications(),
    clearWidgetSnapshotBestEffort(),
  ]);
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  overrideServerUrl?: string,
  includeAuth = true,
  expectedSession?: SessionSnapshot
): Promise<T> {
  const startEpoch = sessionEpoch;
  if (includeAuth && expectedSession && sessionEpoch !== expectedSession.epoch) {
    throw new ApiError('La sesión ha cambiado; petición cancelada.', 409);
  }

  const storedServerUrl = await getStoredServerUrl();
  const base = parseServerUrl(overrideServerUrl ?? storedServerUrl);
  if (!base) {
    throw new ApiError('URL de servidor no válida.', 400);
  }
  assertHttpsInProduction(base);

  if (includeAuth) {
    if (
      sessionEpoch !== startEpoch ||
      (expectedSession && sessionEpoch !== expectedSession.epoch)
    ) {
      throw new ApiError('La sesión ha cambiado; petición cancelada.', 409);
    }
    const stored = parseServerUrl(storedServerUrl);
    if (!stored || stored.origin !== base.origin) {
      throw new ApiError(
        'El servidor solicitado no coincide con el origen de la sesión.',
        400
      );
    }
    if (expectedSession?.serverUrl && base.url !== expectedSession.serverUrl) {
      throw new ApiError('El servidor de la sesión ha cambiado.', 409);
    }
  }

  await purgeLegacyPersistedToken();
  const token = includeAuth ? await getStoredToken() : null;
  if (includeAuth) {
    if (
      sessionEpoch !== startEpoch ||
      (expectedSession && sessionEpoch !== expectedSession.epoch)
    ) {
      throw new ApiError('La sesión ha cambiado; petición cancelada.', 409);
    }
    if (
      expectedSession &&
      expectedSession.token !== null &&
      token !== expectedSession.token
    ) {
      throw new ApiError('Las credenciales de la sesión han cambiado.', 409);
    }
  }
  const authToken = includeAuth ? (expectedSession?.token ?? token) : null;

  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    ...((options.headers as Record<string, string>) || {}),
  };

  const isSlowEndpoint =
    path.startsWith('/api/ai/ask') ||
    path.startsWith('/api/control/containers/') ||
    path.startsWith('/api/control/tintero/') ||
    path.includes('/terminal/exec');
  const timeoutMs = isSlowEndpoint ? 35_000 : 10_000;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(`${base.url}${path}`, {
      ...options,
      credentials: 'omit',
      headers,
      signal: options.signal ?? controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ApiError('Tiempo de espera agotado al conectar con el servidor.', 408);
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const data = (await response.json()) as { error?: string; message?: string };
      message = data.error || data.message || message;
    } catch {
      // ignore json parse failure
    }
    throw new ApiError(message, response.status);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export interface LoginResponse {
  token: string;
  user: UserPublic;
}

export interface CreateSubscriptionInput {
  name: string;
  amount_original: number;
  currency?: string;
  billing_cycle: BillingCycle;
  billing_day: number;
  next_charge_date: string;
  remind_days_before?: number;
  category?: string;
  color?: string;
  domain?: string;
  notes?: string;
}

export interface CreateReminderInput {
  text: string;
  due_at?: string | null;
  show_in_feed?: boolean;
  priority?: number;
  subscription_id?: number | null;
}

export interface WolResponse {
  ok: boolean;
  message?: string;
  target?: string;
  sent_at?: string;
}

export interface QuickExpenseInput {
  text?: string;
  merchant?: string;
  amount?: number | string;
  currency?: string;
  category?: string;
  expense_date?: string;
  source?: ExpenseSource;
  notes?: string | null;
}

export interface SavePreferencesInput {
  shortcut_order?: string[];
  pinned_shortcuts?: string[];
}

export const api = {
  async login(
    serverUrl: string,
    username: string,
    password: string,
    totpCode?: string
  ): Promise<LoginResponse> {
    const normalized = await setStoredServerUrl(serverUrl);
    // Start every login from a clean local session so stale tokens/caches from a
    // previous session or user are never reused, even on the same server.
    await clearSessionData();
    const deviceId = await getOrCreateDeviceId();
    const body: Record<string, string> = {
      username,
      password,
      device_id: deviceId,
      device_label: 'iPhone · Avalon',
    };
    if (totpCode && totpCode.trim()) {
      body.totp_code = totpCode.trim();
    }
    const data = await request<LoginResponse>(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      normalized,
      false
    );
    await setStoredToken(data.token);
    return data;
  },

  async logout(): Promise<void> {
    try {
      await request('/api/auth/logout', { method: 'POST' });
    } catch {
      // clear local token even if server is unreachable
    } finally {
      await clearSessionData();
    }
  },

  async getMe(): Promise<UserPublic> {
    const data = await request<{ user?: UserPublic } & Partial<UserPublic>>('/api/auth/me');
    if (data.user) return data.user;
    return data as UserPublic;
  },

  async changePassword(
    current_password: string,
    new_password: string
  ): Promise<void> {
    await request('/api/auth/password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password }),
    });
  },

  async setupTotp(): Promise<TotpSetupResponse> {
    return request<TotpSetupResponse>('/api/auth/totp/setup', {
      method: 'POST',
    });
  },

  async verifyTotp(code: string): Promise<void> {
    await request('/api/auth/totp/verify', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  },

  async disableTotp(code: string): Promise<void> {
    await request('/api/auth/totp/disable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  },

  async getSubscriptions(): Promise<Subscription[]> {
    const data = await request<
      { subscriptions?: Subscription[]; items?: Subscription[] } | Subscription[]
    >('/api/subscriptions');
    return Array.isArray(data) ? data : data.subscriptions ?? data.items ?? [];
  },

  async getCalendar(month: string): Promise<SubscriptionCalendarResponse> {
    return request<SubscriptionCalendarResponse>(
      `/api/subscriptions/calendar?month=${encodeURIComponent(month)}`
    );
  },

  async getSummary(month?: string): Promise<SubscriptionSummaryResponse> {
    const qs = month ? `?month=${encodeURIComponent(month)}` : '';
    return request<SubscriptionSummaryResponse>(`/api/subscriptions/summary${qs}`);
  },

  async createSubscription(input: CreateSubscriptionInput): Promise<Subscription> {
    const data = await request<{ subscription?: Subscription } & Partial<Subscription>>(
      '/api/subscriptions',
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.subscription ?? (data as Subscription);
  },

  async updateSubscription(
    id: number,
    patch: Partial<CreateSubscriptionInput> & { status?: Subscription['status'] }
  ): Promise<Subscription> {
    const data = await request<{ subscription?: Subscription } & Partial<Subscription>>(
      `/api/subscriptions/${id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    return data.subscription ?? (data as Subscription);
  },

  async deleteSubscription(id: number): Promise<void> {
    await request<void>(`/api/subscriptions/${id}`, { method: 'DELETE' });
  },

  async getReminders(): Promise<Reminder[]> {
    const data = await request<
      { reminders?: Reminder[]; items?: Reminder[] } | Reminder[]
    >('/api/reminders');
    return Array.isArray(data) ? data : data.reminders ?? data.items ?? [];
  },

  async reorderReminders(
    ids: number[],
    expectedSession?: SessionSnapshot
  ): Promise<Reminder[]> {
    const data = await request<{ reminders?: Reminder[] } | Reminder[]>(
      '/api/reminders/reorder',
      {
        method: 'PUT',
        body: JSON.stringify({ ids }),
      },
      undefined,
      true,
      expectedSession
    );
    return Array.isArray(data) ? data : data.reminders ?? [];
  },

  async createReminder(input: CreateReminderInput): Promise<Reminder> {
    const data = await request<{ reminder?: Reminder } & Partial<Reminder>>(
      '/api/reminders',
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.reminder ?? (data as Reminder);
  },

  async updateReminder(
    id: number,
    patch: Partial<Pick<Reminder, 'text' | 'done' | 'due_at' | 'show_in_feed' | 'priority'>>
  ): Promise<Reminder> {
    const data = await request<{ reminder?: Reminder } & Partial<Reminder>>(
      `/api/reminders/${id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    return data.reminder ?? (data as Reminder);
  },

  async deleteReminder(id: number): Promise<void> {
    await request<void>(`/api/reminders/${id}`, { method: 'DELETE' });
  },

  async getFeed(): Promise<FeedResponse> {
    return request<FeedResponse>('/api/feed/text');
  },

  async getWidgetSnapshot(): Promise<WidgetSnapshot> {
    const session = await getStoredToken();
    const origin = await getStoredServerUrl();
    // The widget feed only includes four manually ordered reminders.
    const [snapshot, pending] = await Promise.all([
      request<WidgetSnapshot>('/api/feed/widget'),
      request<{ reminders: Reminder[] }>('/api/reminders?done=false'),
    ]);
    if (!session || session !== await getStoredToken() || origin !== await getStoredServerUrl()) {
      throw new Error('La sesión ha cambiado.');
    }
    if (!Array.isArray(pending.reminders)) throw new Error('Respuesta de avisos no válida.');
    snapshot.reminders.lock_rows = widgetRows(pending.reminders);
    widgetSessions.set(snapshot, { session, origin });
    return snapshot;
  },

  async askAi(question: string): Promise<AiAskResponse> {
    return request<AiAskResponse>('/api/ai/ask', {
      method: 'POST',
      body: JSON.stringify({ question }),
    });
  },

  async getAiStatus(): Promise<AiStatusResponse> {
    return request<AiStatusResponse>('/api/ai/status');
  },

  async getPreferences(): Promise<UserPreferences> {
    const data = await request<
      { preferences?: UserPreferences } & Partial<UserPreferences>
    >('/api/preferences');
    if (data.preferences) return data.preferences;
    return {
      shortcut_order: Array.isArray(data.shortcut_order) ? data.shortcut_order : [],
      pinned_shortcuts: Array.isArray(data.pinned_shortcuts) ? data.pinned_shortcuts : [],
      updated_at: data.updated_at ?? new Date().toISOString(),
    };
  },

  async savePreferences(prefs: SavePreferencesInput): Promise<UserPreferences> {
    const data = await request<
      { preferences?: UserPreferences } & Partial<UserPreferences>
    >('/api/preferences', {
      method: 'PUT',
      body: JSON.stringify(prefs),
    });
    if (data.preferences) return data.preferences;
    return {
      shortcut_order: Array.isArray(data.shortcut_order)
        ? data.shortcut_order
        : prefs.shortcut_order ?? [],
      pinned_shortcuts: Array.isArray(data.pinned_shortcuts)
        ? data.pinned_shortcuts
        : prefs.pinned_shortcuts ?? [],
      updated_at: data.updated_at ?? new Date().toISOString(),
    };
  },

  async listExpenses(month?: string): Promise<ExpenseListResponse> {
    const qs = month ? `?month=${encodeURIComponent(month)}` : '';
    const data = await request<
      Partial<ExpenseListResponse> & { items?: QuickExpense[] }
    >(`/api/expenses${qs}`);
    const expenses = Array.isArray(data.expenses)
      ? data.expenses
      : Array.isArray(data.items)
        ? data.items
        : [];
    const total =
      typeof data.total_eur === 'number'
        ? data.total_eur
        : expenses.reduce((sum, e) => sum + (e.amount_eur || 0), 0);
    return {
      month: data.month ?? month ?? new Date().toISOString().slice(0, 7),
      total_eur: total,
      expenses,
    };
  },

  async createQuickExpense(payload: QuickExpenseInput): Promise<QuickExpense> {
    const data = await request<{ expense?: QuickExpense } & Partial<QuickExpense>>(
      '/api/expenses/quick',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return data.expense ?? (data as QuickExpense);
  },

  async deleteExpense(id: number): Promise<void> {
    await request<void>(`/api/expenses/${id}`, { method: 'DELETE' });
  },

  async listTokens(): Promise<ApiTokenPublic[]> {
    const data = await request<{ tokens?: ApiTokenPublic[] } | ApiTokenPublic[]>(
      '/api/tokens'
    );
    return Array.isArray(data) ? data : data.tokens ?? [];
  },

  async createToken(name: string, scope: TokenScope): Promise<CreateTokenResponse> {
    return request<CreateTokenResponse>('/api/tokens', {
      method: 'POST',
      body: JSON.stringify({ name, scope }),
    });
  },

  async deleteToken(id: number): Promise<void> {
    await request<void>(`/api/tokens/${id}`, { method: 'DELETE' });
  },

  async listUsers(): Promise<UserPublic[]> {
    const data = await request<{ users?: UserPublic[] } | UserPublic[]>('/api/users');
    return Array.isArray(data) ? data : data.users ?? [];
  },

  async createUser(input: {
    username: string;
    password: string;
    role: UserRole;
    ai_daily_limit: number;
  }): Promise<UserPublic> {
    const data = await request<{ user?: UserPublic } & Partial<UserPublic>>(
      '/api/users',
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.user ?? (data as UserPublic);
  },

  async updateUser(
    id: number,
    patch: Partial<{
      role: UserRole;
      ai_daily_limit: number;
      active: boolean;
      password: string;
    }>
  ): Promise<UserPublic> {
    const data = await request<{ user?: UserPublic } & Partial<UserPublic>>(
      `/api/users/${id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    return data.user ?? (data as UserPublic);
  },

  async revokeUserSessions(id: number): Promise<{ ok?: boolean; revoked?: number }> {
    return request<{ ok?: boolean; revoked?: number }>(`/api/users/${id}/sessions`, {
      method: 'DELETE',
    });
  },

  async getControlStatus(): Promise<ControlStatusResponse> {
    return request<ControlStatusResponse>('/api/control/status');
  },

  async triggerWol(): Promise<WolResponse> {
    return request<WolResponse>('/api/control/wol', {
      method: 'POST',
    });
  },

  async getControlAudit(): Promise<ControlAuditEntry[]> {
    const data = await request<
      { entries?: ControlAuditEntry[]; items?: ControlAuditEntry[] } | ControlAuditEntry[]
    >('/api/control/audit');
    return Array.isArray(data) ? data : data.entries ?? data.items ?? [];
  },

  async controlContainer(
    name: string,
    action: ContainerAction
  ): Promise<ControlActionResponse> {
    return request<ControlActionResponse>(
      `/api/control/containers/${encodeURIComponent(name)}/${encodeURIComponent(action)}`,
      { method: 'POST' }
    );
  },

  async controlTintero(action: TinteroAction): Promise<ControlActionResponse> {
    return request<ControlActionResponse>(
      `/api/control/tintero/${encodeURIComponent(action)}`,
      { method: 'POST' }
    );
  },

  async getTinteroAgentStatus(): Promise<{
    ok: boolean;
    os?: 'windows' | 'linux';
    active: boolean;
    state: string;
    profile: 'iq3' | 'q4';
    model: string;
    port: number;
    gen_tps: string;
    mtp_pct: number;
    telemetry?: {
      state: string;
      phase: string | null;
      tok_s: number;
      tok_s_mean: number;
      prefill_tok_s: number;
      peak_decode: number | null;
      spec_accept_pct?: number | null;
      prompt_read: number;
      prompt_total: number;
      generated: number;
      max_context: number;
      speculation: string | null;
      gpu_util: number | null;
      gpu_temp: number | null;
      gpu_power_w: number | null;
      gpu_power_limit_w: number | null;
      vram_used_gb: number | null;
      vram_total_gb: number | null;
      cpu_pct: number | null;
      ram_used_gb: number | null;
      ram_total_gb: number | null;
      requests: number;
    } | null;
    last_error?: string | null;
    models: Array<{ id: 'iq3' | 'q4'; label: string; desc: string }>;
    engines: Array<{ id: 'tintero' | 'llama' | 'strata' | 'ollama'; label: string; installed: boolean; active: boolean }>;
  }> {
    return request('/api/control/tintero/status');
  },

  async setTinteroModel(profile: 'iq3' | 'q4'): Promise<Record<string, unknown>> {
    return request('/api/control/tintero/model', {
      method: 'POST',
      body: JSON.stringify({ profile }),
    });
  },

  async controlAiEngine(
    engine: 'tintero' | 'llama' | 'strata' | 'ollama',
    action: 'start' | 'stop'
  ): Promise<Record<string, unknown>> {
    return request('/api/control/tintero/engine', {
      method: 'POST',
      body: JSON.stringify({ engine, action }),
    });
  },

  async getQbitQueue(): Promise<QbitQueueResponse> {
    return request<QbitQueueResponse>('/api/control/qbittorrent');
  },

  async controlQbitTorrent(
    hash: string,
    action: 'pause' | 'resume' | 'delete',
    options?: { delete_files?: boolean }
  ): Promise<ControlActionResponse> {
    return request<ControlActionResponse>(
      `/api/control/qbittorrent/${encodeURIComponent(hash)}/${encodeURIComponent(action)}`,
      {
        method: 'POST',
        body: options ? JSON.stringify(options) : undefined,
      }
    );
  },

  async getFail2banStatus(): Promise<Fail2banStatusResponse> {
    return request<Fail2banStatusResponse>('/api/control/fail2ban');
  },

  async unbanFail2banIp(ip: string, jail = 'sshd'): Promise<ControlActionResponse> {
    return request<ControlActionResponse>('/api/control/fail2ban/unban', {
      method: 'POST',
      body: JSON.stringify({ ip, jail }),
    });
  },

  async getNote(): Promise<QuickNote> {
    const data = await request<{ note?: QuickNote } & Partial<QuickNote>>('/api/note');
    if (data.note) return data.note;
    return {
      text: data.text ?? '',
      pinned: data.pinned,
      updated_at: data.updated_at ?? null,
    };
  },

  async saveNote(text: string, pinned?: boolean): Promise<QuickNote> {
    const body: { text: string; pinned?: boolean } = { text };
    if (typeof pinned === 'boolean') {
      body.pinned = pinned;
    }
    const data = await request<{ note?: QuickNote } & Partial<QuickNote>>('/api/note', {
      method: 'PUT',
      body: JSON.stringify(body),
    });
    if (data.note) return data.note;
    return {
      text: data.text ?? text,
      pinned: data.pinned ?? pinned,
      updated_at: data.updated_at ?? new Date().toISOString(),
    };
  },

  async getDevices(): Promise<DeviceSummary[]> {
    const data = await request<
      { devices?: Array<Record<string, unknown>>; items?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>
    >('/api/devices');
    const rawList = Array.isArray(data) ? data : data.devices ?? data.items ?? [];
    return rawList.map((raw): DeviceSummary => {
      const id = String(raw.id ?? '');
      const role = typeof raw.role === 'string' ? raw.role : undefined;
      const kind: 'server' | 'desktop' | 'tablet' | 'other' =
        raw.kind === 'server' || role === 'server' || id === 'homelab'
          ? 'server'
          : raw.kind === 'tablet' || role === 'tablet' || id === 'ipad-air-m2'
            ? 'tablet'
            : 'desktop';
      const online =
        typeof raw.online === 'boolean'
          ? raw.online
          : raw.status === 'online';
      const ramUsed = typeof raw.ram_used_mib === 'number' ? raw.ram_used_mib : null;
      const ramTotal = typeof raw.ram_total_mib === 'number' ? raw.ram_total_mib : null;
      const ramPct =
        ramUsed != null && ramTotal != null && ramTotal > 0
          ? Math.round((ramUsed / ramTotal) * 100)
          : null;
      const cpuLoad = typeof raw.cpu_load === 'number' ? raw.cpu_load : null;
      const diskPct = typeof raw.disk_pct === 'number' ? raw.disk_pct : null;
      const gpuModel = typeof raw.gpu === 'string' ? raw.gpu : null;
      const gpuTemp = typeof raw.gpu_temp_c === 'number' ? raw.gpu_temp_c : null;
      const gpuUtil = typeof raw.gpu_util_pct === 'number' ? raw.gpu_util_pct : null;
      const vramUsed = typeof raw.vram_used_mib === 'number' ? raw.vram_used_mib : null;
      const vramTotal = typeof raw.vram_total_mib === 'number' ? raw.vram_total_mib : null;
      const dockerRun = typeof raw.docker_running === 'number' ? raw.docker_running : null;
      const dockerTot = typeof raw.docker_total === 'number' ? raw.docker_total : null;
      const existingMetrics =
        raw.metrics && typeof raw.metrics === 'object'
          ? (raw.metrics as DeviceSummary['metrics'])
          : undefined;
      const existingTintero =
        raw.tintero && typeof raw.tintero === 'object'
          ? (raw.tintero as DeviceSummary['tintero'])
          : undefined;

      return {
        id,
        name: String(raw.name ?? id),
        kind,
        os: typeof raw.os === 'string' ? raw.os : undefined,
        host: typeof raw.host === 'string' ? raw.host : undefined,
        online,
        state:
          raw.status === 'online' || raw.status === 'offline' || raw.status === 'unknown'
            ? raw.status
            : online
              ? 'online'
              : 'offline',
        can_wake:
          typeof raw.can_wake === 'boolean'
            ? raw.can_wake
            : typeof raw.can_wol === 'boolean'
              ? raw.can_wol || kind === 'desktop'
              : kind === 'desktop',
        can_terminal:
          typeof raw.can_terminal === 'boolean'
            ? raw.can_terminal
            : kind !== 'tablet',
        can_reboot:
          typeof raw.can_reboot === 'boolean'
            ? raw.can_reboot
            : kind === 'server',
        moonlight_url: typeof raw.moonlight_url === 'string' ? raw.moonlight_url : null,
        metrics: {
          ...existingMetrics,
          cpu_label:
            existingMetrics?.cpu_label ??
            (typeof raw.cpu_label === 'string' ? raw.cpu_label : undefined),
          load_avg: existingMetrics?.load_avg ?? (cpuLoad != null ? [cpuLoad] : undefined),
          ram_used_mib: existingMetrics?.ram_used_mib ?? ramUsed,
          ram_total_mib: existingMetrics?.ram_total_mib ?? ramTotal,
          ram_pct: existingMetrics?.ram_pct ?? ramPct,
          ram_label:
            existingMetrics?.ram_label ??
            (typeof raw.ram_label === 'string' ? raw.ram_label : undefined),
          disk_label:
            existingMetrics?.disk_label ??
            (typeof raw.disk_label === 'string'
              ? raw.disk_label
              : diskPct != null
                ? `${diskPct.toFixed(1)}% usado`
                : undefined),
          gpu_model: existingMetrics?.gpu_model ?? gpuModel,
          gpu_temp_c: existingMetrics?.gpu_temp_c ?? gpuTemp,
          gpu_usage_pct: existingMetrics?.gpu_usage_pct ?? gpuUtil,
          vram_used_mib: existingMetrics?.vram_used_mib ?? vramUsed,
          vram_total_mib: existingMetrics?.vram_total_mib ?? vramTotal,
          gpu_label:
            existingMetrics?.gpu_label ??
            (typeof raw.gpu_label === 'string'
              ? raw.gpu_label
              : gpuModel
                ? `${gpuModel.replace(/^NVIDIA\s+(GeForce\s+)?/i, '')}${
                    gpuTemp != null ? ` · ${gpuTemp}°C` : ''
                  }${gpuUtil != null ? ` · ${gpuUtil}%` : ''}`
                : undefined),
          network_label:
            existingMetrics?.network_label ??
            (typeof raw.network_label === 'string'
              ? raw.network_label
              : dockerRun != null && dockerTot != null
                ? `Docker ${dockerRun}/${dockerTot} · Tailscale`
                : typeof raw.host === 'string' && raw.host
                  ? raw.host
                  : 'Tailscale / LAN'),
        },
        tintero:
          existingTintero ??
          (raw.tintero_running != null
            ? {
                running: Boolean(raw.tintero_running),
                model:
                  Array.isArray(raw.tintero_models) && raw.tintero_models.length > 0
                    ? String(raw.tintero_models[0])
                    : null,
              }
            : null),
      };
    });
  },

  async devicePower(
    id: string,
    action: DevicePowerAction
  ): Promise<ControlActionResponse> {
    return request<ControlActionResponse>(
      `/api/devices/${encodeURIComponent(id)}/power`,
      {
        method: 'POST',
        body: JSON.stringify({ action }),
      }
    );
  },

  async unlockTerminal(payload: {
    device_id?: string;
    ssh_username?: string;
    ssh_password?: string;
    ssh_totp?: string;
    username?: string;
    totp_code?: string;
    password?: string;
  }): Promise<TerminalUnlockResponse> {
    return request<TerminalUnlockResponse>('/api/devices/terminal/unlock', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async execTerminal(
    deviceId: string,
    command: string,
    terminalToken: string
  ): Promise<TerminalExecResponse> {
    return request<TerminalExecResponse>(
      `/api/devices/${encodeURIComponent(deviceId)}/terminal/exec`,
      {
        method: 'POST',
        headers: {
          'X-Terminal-Token': terminalToken,
        },
        body: JSON.stringify({ command }),
      }
    );
  },

  async getSnippets(): Promise<TerminalSnippet[]> {
    const data = await request<
      { snippets?: TerminalSnippet[]; items?: TerminalSnippet[] } | TerminalSnippet[]
    >('/api/devices/snippets');
    return Array.isArray(data) ? data : data.snippets ?? data.items ?? [];
  },

  async createSnippet(data: {
    name: string;
    command: string;
    device_id?: string | null;
    category?: string | null;
  }): Promise<TerminalSnippet> {
    const res = await request<
      { snippet?: TerminalSnippet } & Partial<TerminalSnippet>
    >('/api/devices/snippets', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return res.snippet ?? (res as TerminalSnippet);
  },

  async deleteSnippet(id: number): Promise<void> {
    await request<void>(`/api/devices/snippets/${id}`, { method: 'DELETE' });
  },

  async getAuthHeaders(): Promise<Record<string, string>> {
    const token = await getStoredToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  },

  async getFileRawUrl(
    root: string,
    path: string,
    download = false
  ): Promise<string> {
    const base = parseServerUrl(await getStoredServerUrl());
    if (!base) {
      throw new ApiError('URL de servidor no válida.', 400);
    }
    assertHttpsInProduction(base);
    const qs = `root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}${
      download ? '&download=1' : ''
    }`;
    return `${base.url}/api/files/raw?${qs}`;
  },

  async createVideoStreamTicket(
    root: string,
    path: string,
    forceTranscode = false
  ): Promise<{
    ticket: string;
    stream_path: string;
    mode: 'direct' | 'transcode';
    duration: number | null;
    video_codec: string | null;
    audio_codec: string | null;
    expires_at: string;
  }> {
    return request('/api/files/stream-ticket', {
      method: 'POST',
      body: JSON.stringify({
        root,
        path,
        ...(forceTranscode ? { force_transcode: true } : {}),
      }),
    });
  },

  async getFileRoots(device?: string): Promise<FileRoot[]> {
    const qs = device ? `?device=${encodeURIComponent(device)}` : '';
    const data = await request<{ roots?: FileRoot[] } | FileRoot[]>(
      `/api/files/roots${qs}`
    );
    return Array.isArray(data) ? data : data.roots ?? [];
  },

  async listFiles(
    root: string,
    path = '',
    sort: 'name' | 'date' | 'size' = 'date'
  ): Promise<FileListResponse> {
    const qs = `root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}&sort=${encodeURIComponent(sort)}`;
    return request<FileListResponse>(`/api/files/list?${qs}`);
  },

  async searchFiles(
    root: string,
    q: string,
    limit = 60
  ): Promise<FileEntry[]> {
    const qs = `root=${encodeURIComponent(root)}&q=${encodeURIComponent(q)}&limit=${limit}`;
    const data = await request<
      { entries?: FileEntry[]; results?: FileEntry[] } | FileEntry[]
    >(`/api/files/search?${qs}`);
    return Array.isArray(data) ? data : data.entries ?? data.results ?? [];
  },

  async getFileText(root: string, path: string): Promise<FileTextResponse> {
    const qs = `root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`;
    return request<FileTextResponse>(`/api/files/text?${qs}`);
  },

  async createFolder(
    root: string,
    path: string,
    name: string
  ): Promise<{ ok?: boolean; path?: string }> {
    return request<{ ok?: boolean; path?: string }>('/api/files/mkdir', {
      method: 'POST',
      body: JSON.stringify({ root, path, name }),
    });
  },

  async renameFile(
    root: string,
    path: string,
    newName: string
  ): Promise<{ ok?: boolean; path?: string }> {
    return request<{ ok?: boolean; path?: string }>('/api/files/rename', {
      method: 'POST',
      body: JSON.stringify({ root, path, new_name: newName }),
    });
  },

  async deleteFile(root: string, path: string): Promise<void> {
    const qs = `root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`;
    await request<void>(`/api/files/item?${qs}`, { method: 'DELETE' });
  },
};
