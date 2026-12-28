import * as SecureStore from 'expo-secure-store';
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
  UserPreferences,
  UserPublic,
} from '../types';

const TOKEN_KEY = 'kairos_auth_token';
const SERVER_URL_KEY = 'kairos_server_url';
const DEVICE_ID_KEY = 'kairos_device_id';
const DEFAULT_SERVER_URL = 'http://100.64.0.1:3080';

let cachedToken: string | null = null;
let cachedServerUrl: string | null = null;
let cachedDeviceId: string | null = null;

function generateDeviceId(): string {
  const rand = () => Math.random().toString(16).slice(2, 10);
  return `ios-${Date.now().toString(36)}-${rand()}${rand()}`;
}

export async function getOrCreateDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  const saved = await SecureStore.getItemAsync(DEVICE_ID_KEY);
  if (saved && saved.trim()) {
    cachedDeviceId = saved.trim();
    return cachedDeviceId;
  }
  const fresh = generateDeviceId();
  cachedDeviceId = fresh;
  await SecureStore.setItemAsync(DEVICE_ID_KEY, fresh);
  return fresh;
}

export function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export async function getStoredServerUrl(): Promise<string> {
  if (cachedServerUrl) return cachedServerUrl;
  const saved = await SecureStore.getItemAsync(SERVER_URL_KEY);
  cachedServerUrl = saved ? normalizeServerUrl(saved) : DEFAULT_SERVER_URL;
  return cachedServerUrl;
}

export async function setStoredServerUrl(url: string): Promise<string> {
  const normalized = normalizeServerUrl(url);
  cachedServerUrl = normalized;
  await SecureStore.setItemAsync(SERVER_URL_KEY, normalized);
  return normalized;
}

export async function getStoredToken(): Promise<string | null> {
  if (cachedToken) return cachedToken;
  const saved = await SecureStore.getItemAsync(TOKEN_KEY);
  cachedToken = saved;
  return saved;
}

export async function setStoredToken(token: string | null): Promise<void> {
  cachedToken = token;
  if (token) {
    await SecureStore.setItemAsync(TOKEN_KEY, token);
  } else {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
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
      { devices?: DeviceSummary[]; items?: DeviceSummary[] } | DeviceSummary[]
    >('/api/devices');
    return Array.isArray(data) ? data : data.devices ?? data.items ?? [];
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
};
