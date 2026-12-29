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
  created_at: string;
  updated_at: string;
}

export type TokenScope = 'feed' | 'mcp' | 'wol' | 'expense' | 'full';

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

export interface ExpenseListResponse {
  month: string;
  total_eur: number;
  expenses: QuickExpense[];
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

export interface CreateTokenResponse {
  api_token: ApiTokenPublic;
  token: string;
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

export interface TotpSetupResponse {
  secret: string;
  otpauth_uri: string;
}

export interface UserSessionPublic {
  id: number;
  device_id: string | null;
  device_label: string | null;
  created_at: string;
  expires_at: string;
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

export interface HomelabContainer {
  nombre: string;
  estado: string;
  detalle?: string;
  cpu?: string | number;
  mem?: string;
}

export interface HomelabDisk {
  punto: string;
  total_gb: number;
  usado_gb: number;
  libre_gb: number;
  pct: number;
}

export interface HomelabTemp {
  sensor: string;
  celsius: number;
}

export interface HomelabSystemdService {
  estado?: string;
  resultado?: string;
  ultima_salida?: string;
}

export interface HomelabSnapshot {
  generado_utc?: string;
  host?: {
    uptime_segundos?: number;
    load_avg?: [number, number, number] | number[];
  };
  memoria?: {
    ram_total_mib?: number;
    ram_usada_mib?: number;
    ram_disponible_mib?: number;
    swap_total_mib?: number;
    swap_usada_mib?: number;
  };
  discos?: HomelabDisk[];
  temperaturas?: HomelabTemp[];
  gpu?: {
    modelo?: string;
    temp_c?: number;
    uso_pct?: number;
    vram_usada_mib?: number;
    vram_total_mib?: number;
  };
  docker?: {
    disponible?: boolean;
    total?: number;
    running?: number;
    unhealthy?: number;
    stopped?: number;
    contenedores?: HomelabContainer[];
  };
  seguridad_y_tareas?: {
    fail2ban_sshd?: {
      activos?: number;
      totales?: number;
    };
    servicios_systemd?: Record<string, HomelabSystemdService>;
    wazuh?: {
      ok?: boolean;
      version?: string;
      cis?: number | string;
      total_24h?: number;
      por_nivel?: {
        leves?: number;
        medias?: number;
        graves?: number;
      };
      frecuentes?: Array<{ regla?: string; n?: number }>;
      agentes?: Array<{ id?: string; nombre?: string; estado?: string }>;
      n_graves_nuevas?: number;
    };
    suricata?: {
      contenedor?: string;
      reglas?: number;
      total_24h?: number;
      por_gravedad?: Record<string, number>;
      frecuentes?: Array<{ sid?: number; firma?: string; n?: number }>;
      n_graves_nuevas?: number;
    };
    antivirus?: {
      ok?: boolean;
      firmas?: number | string;
      archivos?: number;
      duracion?: number;
      errores?: number;
      n_infectados?: number;
    };
  };
  anomalias_activas?: {
    seguridad?: unknown[];
    rendimiento?: unknown[];
  };
}

export interface HomelabServiceItem {
  nombre: string;
  url: string;
  que?: string;
}

export interface HomelabServiceGroup {
  grupo: string;
  servicios: HomelabServiceItem[];
}

export interface ControlStatusResponse {
  pc: {
    host: string;
    mac_configured: boolean;
    online: boolean;
    checked_at: string;
    state: 'online' | 'offline' | 'unknown';
  };
  tintero?: {
    running?: boolean;
    online?: boolean;
    active?: boolean;
    models?: string[];
    model?: string | null;
    agent_configured?: boolean;
    status?: string;
    url?: string;
    checked_at?: string;
  };
  homelab: {
    available: boolean;
    snapshot_path: string;
    snapshot: HomelabSnapshot | null;
  };
  services?: HomelabServiceGroup[];
}

export type ContainerAction = 'restart' | 'stop' | 'start';
export type TinteroAction = 'start' | 'stop';

export interface QbitTorrentItem {
  hash: string;
  name: string;
  state: string;
  progress: number;
  size: number;
  dlspeed: number;
  upspeed: number;
  eta: number;
  category: string;
  added_on: number;
  num_seeds: number;
  num_leechs: number;
}

export interface QbitQueueResponse {
  available: boolean;
  error?: string;
  transfer: {
    dl_speed: number;
    up_speed: number;
    dht_nodes: number;
    connection_status: string;
  } | null;
  torrents: QbitTorrentItem[];
}

export interface Fail2banStatusResponse {
  available: boolean;
  jail: string;
  currently_failed: number;
  total_failed: number;
  currently_banned: number;
  total_banned: number;
  banned_ips: string[];
  recent_bans: Array<{ time: string; jail: string; ip: string }>;
}

export interface ControlActionResponse {
  ok: boolean;
  message?: string;
  output?: string;
  action?: string;
  target?: string;
}

export interface QuickNote {
  text: string;
  pinned?: boolean;
  updated_at?: string | null;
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

export type DevicePowerAction = 'wake' | 'sleep' | 'reboot' | 'shutdown';

export interface DeviceMetrics {
  cpu_pct?: number | null;
  cpu_label?: string | null;
  load_avg?: number[] | null;
  ram_used_mib?: number | null;
  ram_total_mib?: number | null;
  ram_pct?: number | null;
  ram_label?: string | null;
  disk_used_gb?: number | null;
  disk_total_gb?: number | null;
  disk_pct?: number | null;
  disk_label?: string | null;
  gpu_model?: string | null;
  gpu_temp_c?: number | null;
  gpu_usage_pct?: number | null;
  vram_used_mib?: number | null;
  vram_total_mib?: number | null;
  gpu_label?: string | null;
  network_label?: string | null;
  uptime_seconds?: number | null;
}

export interface DeviceSummary {
  id: string;
  name: string;
  subtitle?: string;
  os?: string;
  kind?: 'server' | 'desktop' | 'laptop' | 'tablet' | 'other';
  host?: string;
  online: boolean;
  state: 'online' | 'asleep' | 'offline' | 'unknown';
  can_wake?: boolean;
  can_terminal?: boolean;
  can_reboot?: boolean;
  moonlight_url?: string | null;
  tintero?: {
    running?: boolean;
    online?: boolean;
    active?: boolean;
    model?: string | null;
    port?: number;
  } | null;
  docker?: {
    running?: number;
    total?: number;
  } | null;
  metrics?: DeviceMetrics | null;
  checked_at?: string;
}

export interface TerminalSnippet {
  id: number;
  user_id?: number;
  name: string;
  command: string;
  device_id?: string | null;
  category?: string | null;
  created_at?: string;
}

export interface TerminalUnlockResponse {
  terminal_token?: string;
  expires_at?: string;
  expires_in_seconds?: number;
  step?: 'totp_required' | 'ssh_totp_required';
  totp_required?: boolean;
  ssh_totp_required?: boolean;
  ssh_user?: string;
  ssh_host?: string;
  message?: string;
}

export interface TerminalExecResponse {
  ok: boolean;
  device_id?: string;
  command: string;
  stdout: string;
  stderr: string;
  exit_code: number;
  duration_ms: number;
  executed_at?: string;
}

export type FileKind =
  | 'folder'
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'text'
  | 'archive'
  | 'other';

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
  mime: string;
  kind: FileKind;
}

export interface FileListResponse {
  root: string;
  path: string;
  parent: string | null;
  readonly: boolean;
  entries: FileEntry[];
}

export interface FileTextResponse {
  content: string;
  truncated: boolean;
  size: number;
  name: string;
}
