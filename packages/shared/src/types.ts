export type UserRole = 'admin' | 'user';

export interface UserPublic {
  id: number;
  username: string;
  role: UserRole;
  ai_daily_limit: number;
  totp_enabled: boolean;
  active: boolean;
  created_at: string;
}

export type BillingCycle = 'monthly' | 'yearly' | 'weekly' | 'custom';
export type SubscriptionStatus = 'active' | 'trial' | 'paused' | 'cancelled';
export type SubscriptionSource = 'manual' | 'email' | 'csv';

export interface Subscription {
  id: number;
  user_id: number;
  name: string;
  logo_slug: string | null;
  domain: string | null;
  color: string | null;
  category: string | null;
  amount_original: number;
  currency: string;
  amount_eur: number;
  billing_cycle: BillingCycle;
  custom_interval_days: number | null;
  billing_day: number;
  next_charge_date: string; // YYYY-MM-DD
  remind_days_before: number;
  source: SubscriptionSource;
  status: SubscriptionStatus;
  notes: string | null;
  last_notified_for_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface Reminder {
  id: number;
  user_id: number;
  subscription_id: number | null;
  text: string;
  due_at: string | null; // ISO or YYYY-MM-DD
  done: boolean;
  show_in_feed: boolean;
  priority: number; // 1 (low) to 5 (high)
  position?: number;
  created_at: string;
  updated_at: string;
}

export type TokenScope = 'feed' | 'mcp' | 'wol' | 'expense' | 'full';

export interface QuickNote {
  text: string;
  pinned: boolean;
  updated_at: string;
}

export interface UserPreferences {
  shortcut_order: string[];
  pinned_shortcuts: string[];
  updated_at: string;
}

export type ExpenseSource = 'manual' | 'apple_pay' | 'shortcut' | 'ai';

export interface QuickExpense {
  id: number;
  user_id: number;
  merchant: string;
  amount_original: number;
  currency: string;
  amount_eur: number;
  category: string;
  expense_date: string; // YYYY-MM-DD
  source: ExpenseSource;
  notes: string | null;
  created_at: string;
}

export interface AiStatusResponse {
  available: boolean;
  primary_configured: boolean;
  fallback_configured: boolean;
  active_provider: string;
  active_model: string;
  usage: {
    used_today: number;
    daily_limit: number;
    remaining: number;
  };
}

export interface ApiTokenPublic {
  id: number;
  user_id: number;
  name: string;
  scope: TokenScope;
  prefix: string;
  last_used_at: string | null;
  created_at: string;
}

export interface CalendarDayBucket {
  day: number;
  date: string; // YYYY-MM-DD
  total_eur: number;
  items: Array<{
    id: number;
    name: string;
    logo_slug: string | null;
    domain: string | null;
    color: string | null;
    amount_eur: number;
    amount_original: number;
    currency: string;
    billing_cycle: BillingCycle;
    status: SubscriptionStatus;
  }>;
}

export interface SubscriptionCalendarResponse {
  month: string; // YYYY-MM
  days_in_month: number;
  cashflow_eur: number;
  monthly_equivalent_eur: number;
  active_count: number;
  days: CalendarDayBucket[];
}

export interface SubscriptionSummaryResponse {
  month: string;
  cashflow_month_eur: number;
  monthly_equivalent_eur: number;
  yearly_projected_eur: number;
  active_count: number;
  trial_count: number;
  upcoming_7d: Subscription[];
  upcoming_30d: Subscription[];
  by_category: Array<{ category: string; monthly_eur: number; count: number }>;
}

export interface ImportDraftItem {
  temp_id: string;
  name: string;
  domain: string | null;
  amount_original: number;
  currency: string;
  amount_eur: number;
  billing_cycle: BillingCycle;
  billing_day: number;
  next_charge_date: string;
  source: SubscriptionSource;
  confidence: 'high' | 'medium' | 'low';
  raw_excerpt?: string;
}

export interface AiAskResponse {
  answer: string;
  provider: string;
  model: string;
  used_fallback: boolean;
  usage: {
    used_today: number;
    daily_limit: number;
    remaining: number;
  };
}

export interface ControlStatusResponse {
  pc: {
    host: string;
    mac_configured: boolean;
    online: boolean;
    checked_at: string;
    state: 'online' | 'offline' | 'unknown';
  };
  homelab: {
    available: boolean;
    snapshot_path: string;
    snapshot: Record<string, unknown> | null;
  };
}

export interface ControlAuditEntry {
  id: number;
  user_id: number;
  username?: string;
  action: string;
  target: string;
  result: string;
  created_at: string;
}

export interface FeedResponse {
  text: string;
  items: Array<{
    kind: 'reminder' | 'subscription';
    id: number;
    label: string;
    due_at: string | null;
    priority: number;
  }>;
  updated_at: string;
}

export interface DeviceSummary {
  id: 'homelab' | 'pc-principal' | 'ipad-air-m2' | string;
  name: string;
  subtitle: string;
  os: string;
  gpu: string;
  role: 'server' | 'workstation' | 'tablet';
  status: 'online' | 'offline' | 'unknown';
  host: string | null;
  tailscale_ip?: string | null;
  uptime_sec: number | null;
  cpu_load: number | null;
  ram_used_mib: number | null;
  ram_total_mib: number | null;
  disk_pct: number | null;
  gpu_temp_c: number | null;
  gpu_util_pct: number | null;
  vram_used_mib?: number | null;
  vram_total_mib?: number | null;
  docker_running: number | null;
  docker_total: number | null;
  tintero_running: boolean | null;
  tintero_models: string[];
  moonlight_url: string | null;
  can_wol: boolean;
  can_terminal: boolean;
  can_reboot?: boolean;
  cpu_label?: string | null;
  ram_label?: string | null;
  disk_label?: string | null;
  gpu_label?: string | null;
  network_label?: string | null;
  checked_at: string;
}

export interface TerminalSnippet {
  id: number;
  user_id: number;
  device_id: string;
  name: string;
  command: string;
  created_at: string;
}

export interface TerminalExecResponse {
  ok: boolean;
  stdout: string;
  stderr: string;
  exit_code: number;
  duration_ms: number;
}

export interface UserSessionPublic {
  id: number;
  device_id: string | null;
  device_label: string | null;
  created_at: string;
  expires_at: string;
}
