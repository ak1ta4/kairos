import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { cache } from './cache';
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

const TOKEN_KEY = 'kairos_auth_token';
const SERVER_URL_KEY = 'kairos_server_url';
const DEVICE_ID_KEY = 'kairos_device_id';
const DEFAULT_SERVER_URL = 'https://homelab.tail856851.ts.net:3080';
const BLOCKED_SERVER_URLS = new Set([
  'https://homelab.tail856851.ts.net:3443',
  'https://homelab.tail856851.ts.net:8443',
  'http://100.114.132.124:3080',
  'http://192.168.1.46:3080',
]);

let cachedToken: string | null = null;
let cachedServerUrl: string | null = null;
let cachedDeviceId: string | null = null;

function generateDeviceId(): string {
  const rand = () => Math.random().toString(16).slice(2, 10);
  return `ios-${Date.now().toString(36)}-${rand()}${rand()}`;
}

async function safeStoreGet(key: string): Promise<string | null> {
  try {
    const v = await SecureStore.getItemAsync(key);
    if (v != null) return v;
  } catch {
    // Sideloaded apps without Keychain entitlement (-34018) fall back to AsyncStorage
  }
  try {
    return await AsyncStorage.getItem(`@kairos_kv:${key}`);
  } catch {
    return null;
  }
}

async function safeStoreSet(key: string, value: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(key, value);
    return;
  } catch {
    // Fallback to AsyncStorage if Keychain is unavailable under free Apple ID signing
  }
  try {
    await AsyncStorage.setItem(`@kairos_kv:${key}`, value);
  } catch {
    // Keep value in memory cache
  }
}

async function safeStoreDelete(key: string): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    // ignore
  }
  try {
    await AsyncStorage.removeItem(`@kairos_kv:${key}`);
  } catch {
    // ignore
  }
}

export async function getOrCreateDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  const saved = await safeStoreGet(DEVICE_ID_KEY);
  if (saved && saved.trim()) {
    cachedDeviceId = saved.trim();
    return cachedDeviceId;
  }
  const fresh = generateDeviceId();
  cachedDeviceId = fresh;
  await safeStoreSet(DEVICE_ID_KEY, fresh);
  return fresh;
}

export function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export async function getStoredServerUrl(): Promise<string> {
  if (cachedServerUrl) return cachedServerUrl;
  const saved = await safeStoreGet(SERVER_URL_KEY);
  const normalized = saved ? normalizeServerUrl(saved) : '';
  if (!normalized) {
    cachedServerUrl = DEFAULT_SERVER_URL;
    return cachedServerUrl;
  }
  if (BLOCKED_SERVER_URLS.has(normalized)) {
    cachedServerUrl = DEFAULT_SERVER_URL;
    await safeStoreSet(SERVER_URL_KEY, DEFAULT_SERVER_URL);
    return cachedServerUrl;
  }
  cachedServerUrl = normalized;
  return cachedServerUrl;
}

export async function setStoredServerUrl(url: string): Promise<string> {
  const normalized = normalizeServerUrl(url);
  cachedServerUrl = normalized;
  await safeStoreSet(SERVER_URL_KEY, normalized);
  return normalized;
}

export async function getStoredToken(): Promise<string | null> {
  if (cachedToken) return cachedToken;
  const saved = await safeStoreGet(TOKEN_KEY);
  cachedToken = saved;
  return saved;
}

export async function setStoredToken(token: string | null): Promise<void> {
  cachedToken = token;
  if (token) {
    await safeStoreSet(TOKEN_KEY, token);
  } else {
    await safeStoreDelete(TOKEN_KEY);
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  overrideServerUrl?: string
): Promise<T> {
  const baseUrl = overrideServerUrl
    ? normalizeServerUrl(overrideServerUrl)
    : await getStoredServerUrl();
  const token = await getStoredToken();

  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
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
    response = await fetch(`${baseUrl}${path}`, {
      ...options,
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
    const deviceId = await getOrCreateDeviceId();
    const body: Record<string, string> = {
      username,
      password,
      device_id: deviceId,
      device_label: 'iPhone · Kairos',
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
      normalized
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
      await Promise.all([setStoredToken(null), cache.clearAll()]);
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
    const baseUrl = await getStoredServerUrl();
    const qs = `root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}${
      download ? '&download=1' : ''
    }`;
    return `${baseUrl}/api/files/raw?${qs}`;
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
