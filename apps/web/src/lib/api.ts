import type {
  AiAskResponse,
  AiStatusResponse,
  ApiTokenPublic,
  BillingCycle,
  ControlAuditEntry,
  ControlStatusResponse,
  ExpenseSource,
  FeedResponse,
  ImportDraftItem,
  QuickExpense,
  QuickNote,
  Reminder,
  Subscription,
  SubscriptionCalendarResponse,
  SubscriptionSource,
  SubscriptionStatus,
  SubscriptionSummaryResponse,
  TokenScope,
  UserPreferences,
  UserPublic,
  UserRole,
} from '@kairos/shared';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function request<T>(path: string, init: RequestInit = {}, skipAuthHandler = false): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...init,
    credentials: 'include',
    headers,
  });

  if (res.status === 401 && !skipAuthHandler && unauthorizedHandler) {
    unauthorizedHandler();
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const contentType = res.headers.get('content-type') ?? '';
  const isJson = contentType.includes('application/json');
  const payload = isJson ? await res.json().catch(() => null) : await res.text().catch(() => '');

  if (!res.ok) {
    const msg =
      (payload && typeof payload === 'object' && ('error' in payload || 'message' in payload)
        ? String((payload as Record<string, unknown>).error ?? (payload as Record<string, unknown>).message)
        : typeof payload === 'string' && payload.trim()
          ? payload
          : `Error HTTP ${res.status}`) || `Error HTTP ${res.status}`;
    const code =
      payload && typeof payload === 'object' && 'code' in payload
        ? String((payload as Record<string, unknown>).code)
        : undefined;
    throw new ApiError(msg, res.status, code);
  }

  return payload as T;
}

function unwrapList<T>(data: unknown, ...keys: string[]): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    for (const key of keys) {
      if (Array.isArray(obj[key])) return obj[key] as T[];
    }
  }
  return [];
}

export interface CreateSubscriptionInput {
  name: string;
  logo_slug?: string | null;
  domain?: string | null;
  color?: string | null;
  category?: string | null;
  amount_original: number;
  currency: string;
  amount_eur?: number;
  billing_cycle: BillingCycle;
  custom_interval_days?: number | null;
  billing_day?: number;
  next_charge_date: string;
  remind_days_before: number;
  source?: SubscriptionSource;
  status: SubscriptionStatus;
  notes?: string | null;
}

export interface CreateReminderInput {
  text: string;
  due_at?: string | null;
  done?: boolean;
  show_in_feed?: boolean;
  priority?: number;
  subscription_id?: number | null;
}

export interface TotpSetupResponse {
  secret: string;
  otpauth_uri: string;
}

export interface WolResponse {
  ok?: boolean;
  sent?: boolean;
  message?: string;
  target?: string;
}

export interface ExpensesListResponse {
  month: string;
  total_eur: number;
  expenses: QuickExpense[];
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

export interface TinteroStatus {
  online?: boolean;
  running?: boolean;
  active?: boolean;
  models?: string[];
  model?: string | null;
  active_model?: string | null;
  agent_configured?: boolean;
  url?: string;
  port?: number;
  checked_at?: string;
}

export type ControlStatusExtended = ControlStatusResponse & {
  services?: unknown[];
  tintero?: TinteroStatus | null;
};

export interface ControlActionResponse {
  ok?: boolean;
  status?: string;
  message?: string;
  output?: string;
  container?: string;
  action?: string;
}

export interface DeviceMetricRow {
  label: string;
  value: string;
  detail?: string | null;
}

export interface DeviceSummary {
  id: string;
  name: string;
  subtitle?: string;
  os?: string;
  kind?: 'homelab' | 'pc' | string;
  online: boolean;
  state?: 'online' | 'sleeping' | 'offline' | 'unknown';
  ip?: string | null;
  gpu?: string | null;
  cpu_pct?: number | null;
  ram_pct?: number | null;
  temp_c?: number | null;
  uptime?: string | null;
  moonlight_url?: string | null;
  wol_configured?: boolean;
  tintero?: TinteroStatus | null;
  metrics?: DeviceMetricRow[];
  summary?: string | null;
}

export interface TerminalUnlockResponse {
  terminal_token: string;
  expires_in_seconds: number;
  totp_verified: boolean;
  totp_recommended?: boolean;
}

export interface TerminalExecResponse {
  ok: boolean;
  stdout: string;
  stderr: string;
  exit_code: number;
  duration_ms: number;
}

export interface TerminalSnippet {
  id: number;
  user_id?: number;
  device_id: string;
  name: string;
  command: string;
  created_at?: string;
}

export interface UserSessionPublic {
  id: number;
  device_id: string | null;
  device_label: string | null;
  created_at: string;
  expires_at: string;
}

export type FileKind = 'folder' | 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'archive' | 'other';
export type FileSort = 'name' | 'date' | 'size';

export interface FileRoot {
  id: string;
  device: string;
  label: string;
  readonly: boolean;
  available: boolean;
}

export interface FileEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  mtime: string;
  mime: string | null;
  kind: FileKind;
}

export interface FileListResponse {
  root: string;
  path: string;
  parent: string | null;
  readonly: boolean;
  entries: FileEntry[];
}

export interface FileSearchResponse {
  root: string;
  q: string;
  entries: FileEntry[];
}

export interface FileTextResponse {
  content: string;
  truncated: boolean;
  size: number;
  name: string;
}

const DEVICE_ID_STORAGE_KEY = 'kairos_device_id';

export function getOrCreateDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.trim().length >= 8) {
      return existing.trim();
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return 'web-ephemeral-device';
  }
}

function getDeviceLabel(): string {
  try {
    return (navigator.userAgent || 'Web Browser').slice(0, 48);
  } catch {
    return 'Web Browser';
  }
}

export const api = {
  // Auth
  async me(): Promise<UserPublic> {
    const data = await request<{ user?: UserPublic } | UserPublic>('/api/auth/me', {}, true);
    if (data && typeof data === 'object' && 'user' in data && data.user) {
      return data.user;
    }
    return data as UserPublic;
  },

  async login(input: {
    username: string;
    password: string;
    totp_code?: string;
    device_id?: string;
    device_label?: string;
  }): Promise<{ user: UserPublic; token?: string }> {
    const payload = {
      ...input,
      device_id: input.device_id ?? getOrCreateDeviceId(),
      device_label: input.device_label ?? getDeviceLabel(),
    };
    return request<{ user: UserPublic; token?: string }>(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      true
    );
  },

  async logout(): Promise<void> {
    await request('/api/auth/logout', { method: 'POST' }, true);
  },

  async changePassword(input: { current_password: string; new_password: string }): Promise<void> {
    await request('/api/auth/password', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async setupTotp(): Promise<TotpSetupResponse> {
    return request<TotpSetupResponse>('/api/auth/totp/setup', { method: 'POST' });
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

  // Subscriptions
  async listSubscriptions(): Promise<Subscription[]> {
    const data = await request<unknown>('/api/subscriptions');
    return unwrapList<Subscription>(data, 'subscriptions', 'items');
  },

  async getCalendar(month: string): Promise<SubscriptionCalendarResponse> {
    return request<SubscriptionCalendarResponse>(`/api/subscriptions/calendar?month=${encodeURIComponent(month)}`);
  },

  async getSummary(): Promise<SubscriptionSummaryResponse> {
    return request<SubscriptionSummaryResponse>('/api/subscriptions/summary');
  },

  async createSubscription(input: CreateSubscriptionInput): Promise<Subscription> {
    const data = await request<{ subscription?: Subscription } | Subscription>('/api/subscriptions', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data && typeof data === 'object' && 'subscription' in data && data.subscription
      ? data.subscription
      : (data as Subscription);
  },

  async updateSubscription(id: number, input: Partial<CreateSubscriptionInput>): Promise<Subscription> {
    const data = await request<{ subscription?: Subscription } | Subscription>(`/api/subscriptions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
    return data && typeof data === 'object' && 'subscription' in data && data.subscription
      ? data.subscription
      : (data as Subscription);
  },

  async deleteSubscription(id: number): Promise<void> {
    await request(`/api/subscriptions/${id}`, { method: 'DELETE' });
  },

  async importPreview(mode: 'csv' | 'emails_json', content: string): Promise<ImportDraftItem[]> {
    const data = await request<unknown>('/api/subscriptions/import/preview', {
      method: 'POST',
      body: JSON.stringify({ mode, content }),
    });
    return unwrapList<ImportDraftItem>(data, 'items', 'drafts');
  },

  async importConfirm(items: CreateSubscriptionInput[]): Promise<{ created: number }> {
    const data = await request<{ count?: number; subscriptions?: Subscription[] }>(
      '/api/subscriptions/import/confirm',
      {
        method: 'POST',
        body: JSON.stringify({ items }),
      }
    );
    const created =
      typeof data?.count === 'number'
        ? data.count
        : Array.isArray(data?.subscriptions)
          ? data.subscriptions.length
          : items.length;
    return { created };
  },

  // Reminders & Feed
  async listReminders(): Promise<Reminder[]> {
    const data = await request<unknown>('/api/reminders');
    return unwrapList<Reminder>(data, 'reminders', 'items');
  },

  async createReminder(input: CreateReminderInput): Promise<Reminder> {
    const data = await request<{ reminder?: Reminder } | Reminder>('/api/reminders', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data && typeof data === 'object' && 'reminder' in data && data.reminder
      ? data.reminder
      : (data as Reminder);
  },

  async updateReminder(id: number, input: Partial<CreateReminderInput>): Promise<Reminder> {
    const data = await request<{ reminder?: Reminder } | Reminder>(`/api/reminders/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
    return data && typeof data === 'object' && 'reminder' in data && data.reminder
      ? data.reminder
      : (data as Reminder);
  },

  async deleteReminder(id: number): Promise<void> {
    await request(`/api/reminders/${id}`, { method: 'DELETE' });
  },

  async reorderReminders(ids: number[]): Promise<Reminder[]> {
    const data = await request<{ reminders?: Reminder[] } | Reminder[]>(
      '/api/reminders/reorder',
      {
        method: 'PUT',
        body: JSON.stringify({ ids }),
      }
    );
    return unwrapList<Reminder>(data, 'reminders', 'items');
  },

  async getFeed(): Promise<FeedResponse> {
    return request<FeedResponse>('/api/feed/text', {
      headers: { Accept: 'application/json' },
    });
  },

  async getNote(): Promise<QuickNote> {
    const data = await request<{ note?: QuickNote } | QuickNote>('/api/note');
    const note =
      data && typeof data === 'object' && 'note' in data && data.note
        ? data.note
        : (data as Partial<QuickNote>);
    return {
      text: typeof note?.text === 'string' ? note.text : '',
      pinned: Boolean(note?.pinned),
      updated_at: note?.updated_at ?? '',
    };
  },

  async saveNote(text: string, pinned: boolean): Promise<QuickNote> {
    const data = await request<{ note?: QuickNote } | QuickNote>('/api/note', {
      method: 'PUT',
      body: JSON.stringify({ text, pinned }),
    });
    const note =
      data && typeof data === 'object' && 'note' in data && data.note
        ? data.note
        : (data as Partial<QuickNote>);
    return {
      text: typeof note?.text === 'string' ? note.text : text,
      pinned: typeof note?.pinned === 'boolean' ? note.pinned : pinned,
      updated_at: note?.updated_at ?? new Date().toISOString(),
    };
  },

  // User Preferences (Shortcut Order / Pinned)
  async getPreferences(): Promise<UserPreferences> {
    const data = await request<{ preferences?: UserPreferences } | UserPreferences>('/api/preferences');
    const prefs =
      data && typeof data === 'object' && 'preferences' in data && data.preferences
        ? data.preferences
        : (data as Partial<UserPreferences>);
    return {
      shortcut_order: Array.isArray(prefs?.shortcut_order) ? prefs.shortcut_order : [],
      pinned_shortcuts: Array.isArray(prefs?.pinned_shortcuts) ? prefs.pinned_shortcuts : [],
      updated_at: typeof prefs?.updated_at === 'string' ? prefs.updated_at : '',
    };
  },

  async savePreferences(
    input: Partial<Pick<UserPreferences, 'shortcut_order' | 'pinned_shortcuts'>>
  ): Promise<UserPreferences> {
    const data = await request<{ preferences?: UserPreferences } | UserPreferences>('/api/preferences', {
      method: 'PUT',
      body: JSON.stringify(input),
    });
    const prefs =
      data && typeof data === 'object' && 'preferences' in data && data.preferences
        ? data.preferences
        : (data as Partial<UserPreferences>);
    return {
      shortcut_order: Array.isArray(prefs?.shortcut_order)
        ? prefs.shortcut_order
        : (input.shortcut_order ?? []),
      pinned_shortcuts: Array.isArray(prefs?.pinned_shortcuts)
        ? prefs.pinned_shortcuts
        : (input.pinned_shortcuts ?? []),
      updated_at: typeof prefs?.updated_at === 'string' ? prefs.updated_at : new Date().toISOString(),
    };
  },

  // Quick Expenses
  async listExpenses(month?: string): Promise<ExpensesListResponse> {
    const qs = month ? `?month=${encodeURIComponent(month)}` : '';
    const data = await request<Partial<ExpensesListResponse> | QuickExpense[]>(`/api/expenses${qs}`);
    if (Array.isArray(data)) {
      const total = data.reduce((acc, item) => acc + (Number(item.amount_eur) || 0), 0);
      return { month: month ?? '', total_eur: total, expenses: data };
    }
    const list = Array.isArray(data?.expenses) ? data.expenses : [];
    const total =
      typeof data?.total_eur === 'number'
        ? data.total_eur
        : list.reduce((acc, item) => acc + (Number(item.amount_eur) || 0), 0);
    return {
      month: typeof data?.month === 'string' ? data.month : (month ?? ''),
      total_eur: total,
      expenses: list,
    };
  },

  async createQuickExpense(input: QuickExpenseInput): Promise<QuickExpense> {
    const data = await request<{ expense?: QuickExpense } | QuickExpense>('/api/expenses/quick', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data && typeof data === 'object' && 'expense' in data && data.expense
      ? data.expense
      : (data as QuickExpense);
  },

  async deleteExpense(id: number): Promise<void> {
    await request(`/api/expenses/${id}`, { method: 'DELETE' });
  },

  // AI Assistant
  async getAiStatus(): Promise<AiStatusResponse> {
    return request<AiStatusResponse>('/api/ai/status');
  },

  async askAi(question: string): Promise<AiAskResponse> {
    return request<AiAskResponse>('/api/ai/ask', {
      method: 'POST',
      body: JSON.stringify({ question }),
    });
  },

  // Control (Admin only)
  async getControlStatus(): Promise<ControlStatusExtended> {
    return request<ControlStatusExtended>('/api/control/status');
  },

  async sendWol(): Promise<WolResponse> {
    return request<WolResponse>('/api/control/wol', { method: 'POST' });
  },

  async controlContainer(
    name: string,
    action: 'restart' | 'stop' | 'start'
  ): Promise<ControlActionResponse> {
    return request<ControlActionResponse>(
      `/api/control/containers/${encodeURIComponent(name)}/${action}`,
      { method: 'POST' }
    );
  },

  async controlTintero(action: 'start' | 'stop'): Promise<ControlActionResponse> {
    return request<ControlActionResponse>(`/api/control/tintero/${action}`, {
      method: 'POST',
    });
  },

  async getControlAudit(): Promise<ControlAuditEntry[]> {
    const data = await request<unknown>('/api/control/audit');
    return unwrapList<ControlAuditEntry>(data, 'audit', 'entries', 'items');
  },

  // API Tokens
  async listTokens(): Promise<ApiTokenPublic[]> {
    const data = await request<unknown>('/api/tokens');
    return unwrapList<ApiTokenPublic>(data, 'tokens', 'items');
  },

  async createToken(input: { name: string; scope: TokenScope }): Promise<{ token: string; api_token?: ApiTokenPublic }> {
    return request<{ token: string; api_token?: ApiTokenPublic }>('/api/tokens', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async deleteToken(id: number): Promise<void> {
    await request(`/api/tokens/${id}`, { method: 'DELETE' });
  },

  // Admin Users
  async listUsers(): Promise<UserPublic[]> {
    const data = await request<unknown>('/api/users');
    return unwrapList<UserPublic>(data, 'users', 'items');
  },

  async createUser(input: {
    username: string;
    password: string;
    role: UserRole;
    ai_daily_limit: number;
  }): Promise<UserPublic> {
    const data = await request<{ user?: UserPublic } | UserPublic>('/api/users', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data && typeof data === 'object' && 'user' in data && data.user ? data.user : (data as UserPublic);
  },

  async updateUser(
    id: number,
    input: Partial<{ role: UserRole; ai_daily_limit: number; active: boolean }>
  ): Promise<UserPublic> {
    const data = await request<{ user?: UserPublic } | UserPublic>(`/api/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
    return data && typeof data === 'object' && 'user' in data && data.user ? data.user : (data as UserPublic);
  },

  async getUserSessions(userId: number): Promise<UserSessionPublic[]> {
    const data = await request<unknown>(`/api/users/${userId}/sessions`);
    return unwrapList<UserSessionPublic>(data, 'sessions', 'items');
  },

  async revokeUserSessions(userId: number): Promise<{ ok?: boolean; revoked?: number }> {
    return request<{ ok?: boolean; revoked?: number }>(`/api/users/${userId}/sessions`, {
      method: 'DELETE',
    });
  },

  // Devices & Termius-style Terminal (Admin only)
  async getDevices(): Promise<DeviceSummary[]> {
    const data = await request<unknown>('/api/devices');
    return unwrapList<DeviceSummary>(data, 'devices', 'items');
  },

  async devicePower(
    id: string,
    action: 'wake' | 'tintero_start' | 'tintero_stop'
  ): Promise<ControlActionResponse> {
    return request<ControlActionResponse>(`/api/devices/${encodeURIComponent(id)}/power`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  },

  async unlockTerminal(payload: { totp_code?: string; password?: string }): Promise<TerminalUnlockResponse> {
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
    return request<TerminalExecResponse>(`/api/devices/${encodeURIComponent(deviceId)}/terminal/exec`, {
      method: 'POST',
      headers: {
        'X-Terminal-Token': terminalToken,
      },
      body: JSON.stringify({ command }),
    });
  },

  async getSnippets(): Promise<TerminalSnippet[]> {
    const data = await request<unknown>('/api/devices/snippets');
    return unwrapList<TerminalSnippet>(data, 'snippets', 'items');
  },

  async createSnippet(input: { device_id: string; name: string; command: string }): Promise<TerminalSnippet> {
    const data = await request<{ snippet?: TerminalSnippet } | TerminalSnippet>('/api/devices/snippets', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data && typeof data === 'object' && 'snippet' in data && data.snippet
      ? data.snippet
      : (data as TerminalSnippet);
  },

  async deleteSnippet(id: number): Promise<void> {
    await request(`/api/devices/snippets/${id}`, { method: 'DELETE' });
  },

  // File Manager (Admin only, device-separated)
  async getFileRoots(device?: string): Promise<FileRoot[]> {
    const qs = device ? `?device=${encodeURIComponent(device)}` : '';
    const data = await request<unknown>(`/api/files/roots${qs}`);
    return unwrapList<FileRoot>(data, 'roots', 'items');
  },

  async listFiles(root: string, path = '', sort: FileSort = 'name'): Promise<FileListResponse> {
    const params = new URLSearchParams({ root, path, sort });
    return request<FileListResponse>(`/api/files/list?${params.toString()}`);
  },

  async searchFiles(root: string, q: string, limit = 60): Promise<FileEntry[]> {
    const params = new URLSearchParams({ root, q, limit: String(limit) });
    const data = await request<unknown>(`/api/files/search?${params.toString()}`);
    return unwrapList<FileEntry>(data, 'entries', 'results', 'items');
  },

  async getFileText(root: string, path: string): Promise<FileTextResponse> {
    const params = new URLSearchParams({ root, path });
    return request<FileTextResponse>(`/api/files/text?${params.toString()}`);
  },

  async createFolder(root: string, path: string, name: string): Promise<void> {
    await request('/api/files/mkdir', {
      method: 'POST',
      body: JSON.stringify({ root, path, name }),
    });
  },

  async renameFile(root: string, path: string, newName: string): Promise<void> {
    await request('/api/files/rename', {
      method: 'POST',
      body: JSON.stringify({ root, path, new_name: newName }),
    });
  },

  async deleteFile(root: string, path: string): Promise<void> {
    const params = new URLSearchParams({ root, path });
    await request(`/api/files/item?${params.toString()}`, { method: 'DELETE' });
  },

  async uploadFile(root: string, path: string, file: File): Promise<void> {
    const params = new URLSearchParams({ root, path });
    const formData = new FormData();
    formData.append('file', file);
    await request(`/api/files/upload?${params.toString()}`, {
      method: 'POST',
      body: formData,
    });
  },

  getFileRawUrl(root: string, path: string, download = false): string {
    const params = new URLSearchParams({
      root,
      path,
      download: download ? '1' : '0',
    });
    return `/api/files/raw?${params.toString()}`;
  },
};
