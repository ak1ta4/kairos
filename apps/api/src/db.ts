import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, validateEncryptionKey } from './sqlite.js';
import { randomBytes, scryptSync } from 'node:crypto';
import type {
  ApiTokenPublic,
  ControlAuditEntry,
  ExpenseSource,
  QuickExpense,
  Reminder,
  Subscription,
  TerminalSnippet,
  TokenScope,
  UserPreferences,
  UserPublic,
  UserRole,
  UserSessionPublic,
} from '@kairos/shared';

export interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  role: UserRole;
  ai_daily_limit: number;
  totp_secret: string | null;
  totp_enabled: number;
  totp_last_step: number | null;
  max_devices: number;
  active: number;
  created_at: string;
}

export function hashPasswordSync(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function toUserPublic(row: UserRow): UserPublic {
  return {
    id: Number(row.id),
    username: row.username,
    role: row.role,
    ai_daily_limit: Number(row.ai_daily_limit),
    totp_enabled: Boolean(row.totp_enabled),
    active: Boolean(row.active),
    created_at: row.created_at,
  };
}

export function toSubscription(row: Record<string, unknown>): Subscription {
  return {
    id: Number(row.id),
    user_id: Number(row.user_id),
    name: String(row.name),
    logo_slug: row.logo_slug == null ? null : String(row.logo_slug),
    domain: row.domain == null ? null : String(row.domain),
    color: row.color == null ? null : String(row.color),
    category: row.category == null ? null : String(row.category),
    amount_original: Number(row.amount_original),
    currency: String(row.currency),
    amount_eur: Number(row.amount_eur),
    billing_cycle: String(row.billing_cycle) as Subscription['billing_cycle'],
    custom_interval_days: row.custom_interval_days == null ? null : Number(row.custom_interval_days),
    billing_day: Number(row.billing_day),
    next_charge_date: String(row.next_charge_date),
    remind_days_before: Number(row.remind_days_before),
    source: String(row.source) as Subscription['source'],
    status: String(row.status) as Subscription['status'],
    notes: row.notes == null ? null : String(row.notes),
    last_notified_for_date: row.last_notified_for_date == null ? null : String(row.last_notified_for_date),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function toReminder(row: Record<string, unknown>): Reminder {
  return {
    id: Number(row.id),
    user_id: Number(row.user_id),
    subscription_id: row.subscription_id == null ? null : Number(row.subscription_id),
    text: String(row.text),
    due_at: row.due_at == null ? null : String(row.due_at),
    done: Boolean(row.done),
    show_in_feed: Boolean(row.show_in_feed),
    priority: Number(row.priority),
    position: Number(row.position ?? 0),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function toApiTokenPublic(row: Record<string, unknown>): ApiTokenPublic {
  return {
    id: Number(row.id),
    user_id: Number(row.user_id),
    name: String(row.name),
    scope: String(row.scope) as TokenScope,
    prefix: String(row.prefix),
    last_used_at: row.last_used_at == null ? null : String(row.last_used_at),
    created_at: String(row.created_at),
  };
}

export function toControlAuditEntry(row: Record<string, unknown>): ControlAuditEntry {
  return {
    id: Number(row.id),
    user_id: Number(row.user_id),
    username: row.username == null ? undefined : String(row.username),
    action: String(row.action),
    target: String(row.target),
    result: String(row.result),
    created_at: String(row.created_at),
  };
}

export function toQuickExpense(row: Record<string, unknown>): QuickExpense {
  return {
    id: Number(row.id),
    user_id: Number(row.user_id),
    merchant: String(row.merchant),
    amount_original: Number(row.amount_original),
    currency: String(row.currency),
    amount_eur: Number(row.amount_eur),
    category: String(row.category),
    expense_date: String(row.expense_date),
    source: String(row.source) as ExpenseSource,
    notes: row.notes == null ? null : String(row.notes),
    created_at: String(row.created_at),
  };
}

function parseJsonStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

export function toUserPreferences(row: Record<string, unknown> | undefined): UserPreferences {
  if (!row) {
    return {
      shortcut_order: [],
      pinned_shortcuts: [],
      updated_at: '',
    };
  }
  return {
    shortcut_order: parseJsonStringArray(row.shortcut_order),
    pinned_shortcuts: parseJsonStringArray(row.pinned_shortcuts),
    updated_at: row.updated_at == null ? '' : String(row.updated_at),
  };
}

export function toTerminalSnippet(row: Record<string, unknown>): TerminalSnippet {
  return {
    id: Number(row.id),
    user_id: Number(row.user_id),
    device_id: String(row.device_id),
    name: String(row.name),
    command: String(row.command),
    created_at: String(row.created_at),
  };
}

export function toUserSessionPublic(row: Record<string, unknown>): UserSessionPublic {
  return {
    id: Number(row.id),
    device_id: row.device_id == null ? null : String(row.device_id),
    device_label: row.device_label == null ? null : String(row.device_label),
    created_at: String(row.created_at),
    expires_at: String(row.expires_at),
  };
}

function migrateSecurityColumns(db: DatabaseSync): void {
  const userCols = new Set(
    (db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!userCols.has('totp_last_step')) {
    db.exec('ALTER TABLE users ADD COLUMN totp_last_step INTEGER');
  }
  if (!userCols.has('max_devices')) {
    db.exec('ALTER TABLE users ADD COLUMN max_devices INTEGER NOT NULL DEFAULT 1');
  }

  const sessionCols = new Set(
    (db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!sessionCols.has('device_id')) {
    db.exec('ALTER TABLE sessions ADD COLUMN device_id TEXT');
  }
  if (!sessionCols.has('device_label')) {
    db.exec('ALTER TABLE sessions ADD COLUMN device_label TEXT');
  }

  const reminderCols = new Set(
    (db.prepare('PRAGMA table_info(reminders)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!reminderCols.has('position')) {
    db.exec('ALTER TABLE reminders ADD COLUMN position INTEGER NOT NULL DEFAULT 0');
  }
}

function migrateApiTokensExpenseScope(db: DatabaseSync): void {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'api_tokens'")
    .get() as { sql?: string } | undefined;
  if (!row?.sql || row.sql.includes("'expense'")) {
    return;
  }

  db.exec(`
    PRAGMA foreign_keys = OFF;
    BEGIN;
    CREATE TABLE api_tokens_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      scope TEXT NOT NULL CHECK (scope IN ('feed', 'mcp', 'wol', 'expense', 'full')),
      prefix TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      last_used_at TEXT,
      created_at TEXT NOT NULL
    );
    INSERT INTO api_tokens_new (id, user_id, name, scope, prefix, token_hash, last_used_at, created_at)
    SELECT id, user_id, name, scope, prefix, token_hash, last_used_at, created_at FROM api_tokens;
    DROP TABLE api_tokens;
    ALTER TABLE api_tokens_new RENAME TO api_tokens;
    CREATE INDEX IF NOT EXISTS idx_api_tokens_user_id ON api_tokens(user_id);
    COMMIT;
    PRAGMA foreign_keys = ON;
  `);
}

export interface CreateDatabaseOptions {
  encryptionKey?: string;
  fileMustExist?: boolean;
}

function readDatabaseKeyFile(filePath: string, sourceLabel: string): string {
  try {
    return readFileSync(filePath, 'utf8').trim();
  } catch {
    throw new Error(`No se pudo leer la clave de base de datos desde ${sourceLabel}.`);
  }
}

function resolveEncryptionKey(explicitKey?: string): string | undefined {
  if (explicitKey !== undefined) {
    return validateEncryptionKey(explicitKey);
  }

  // Credencial de systemd (LoadCredentialEncrypted): tiene prioridad.
  const credentialsDirectory = process.env.CREDENTIALS_DIRECTORY?.trim();
  if (credentialsDirectory) {
    const credentialPath = path.join(credentialsDirectory, 'kairos-db-key');
    if (existsSync(credentialPath)) {
      return validateEncryptionKey(
        readDatabaseKeyFile(credentialPath, 'CREDENTIALS_DIRECTORY/kairos-db-key')
      );
    }
  }

  const keyFile = process.env.KAIROS_DB_KEY_FILE?.trim();
  if (keyFile) {
    return validateEncryptionKey(readDatabaseKeyFile(keyFile, 'KAIROS_DB_KEY_FILE'));
  }

  if (process.env.KAIROS_DB_KEY !== undefined) {
    return validateEncryptionKey(process.env.KAIROS_DB_KEY);
  }

  return undefined;
}

function envFlagEnabled(name: string): boolean {
  const value = process.env[name]?.trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'yes' || value === 'on';
}

function hardenSqliteFilePermissions(dbPath: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      chmodSync(`${dbPath}${suffix}`, 0o600);
    } catch {
      // El archivo auxiliar puede no existir todavía.
    }
  }
}

export function createDatabase(dbPath?: string, options: CreateDatabaseOptions = {}): DatabaseSync {
  const resolvedPath =
    dbPath ?? path.join(process.env.DATA_DIR || './data', 'kairos.sqlite');
  const isMemory = resolvedPath === ':memory:';
  const encryptionKey = isMemory ? undefined : resolveEncryptionKey(options.encryptionKey);
  const mustExist = !isMemory && (options.fileMustExist ?? envFlagEnabled('KAIROS_DB_MUST_EXIST'));

  if (mustExist) {
    const stat = lstatSync(resolvedPath);
    if (!stat.isFile() || stat.size === 0) throw new Error('La base requerida está vacía o no es un archivo regular.');
  }
  if (!isMemory && !mustExist) {
    mkdirSync(path.dirname(resolvedPath), { recursive: true, mode: 0o700 });
  }

  const db = new DatabaseSync(resolvedPath, {
    ...(encryptionKey !== undefined ? { encryptionKey } : {}),
    ...(mustExist ? { fileMustExist: true } : {}),
  });
  if (mustExist && !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='users'").get()) {
    db.close();
    throw new Error('La base requerida no pertenece a Kairos.');
  }
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'user')) DEFAULT 'user',
      ai_daily_limit INTEGER NOT NULL DEFAULT 25,
      totp_secret TEXT,
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      totp_last_step INTEGER,
      max_devices INTEGER NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      device_id TEXT,
      device_label TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      logo_slug TEXT,
      domain TEXT,
      color TEXT,
      category TEXT,
      amount_original REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'EUR',
      amount_eur REAL NOT NULL,
      billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'yearly', 'weekly', 'custom')) DEFAULT 'monthly',
      custom_interval_days INTEGER,
      billing_day INTEGER NOT NULL,
      next_charge_date TEXT NOT NULL,
      remind_days_before INTEGER NOT NULL DEFAULT 3,
      source TEXT NOT NULL CHECK (source IN ('manual', 'email', 'csv')) DEFAULT 'manual',
      status TEXT NOT NULL CHECK (status IN ('active', 'trial', 'paused', 'cancelled')) DEFAULT 'active',
      notes TEXT,
      last_notified_for_date TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subscription_id INTEGER REFERENCES subscriptions(id) ON DELETE SET NULL,
      text TEXT NOT NULL,
      due_at TEXT,
      done INTEGER NOT NULL DEFAULT 0,
      show_in_feed INTEGER NOT NULL DEFAULT 1,
      priority INTEGER NOT NULL DEFAULT 3,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      scope TEXT NOT NULL CHECK (scope IN ('feed', 'mcp', 'wol', 'expense', 'full')),
      prefix TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      last_used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date_ymd TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      UNIQUE(user_id, date_ymd)
    );

    CREATE TABLE IF NOT EXISTS control_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      target TEXT NOT NULL,
      result TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quick_notes (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL DEFAULT '',
      pinned INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      shortcut_order TEXT NOT NULL DEFAULT '[]',
      pinned_shortcuts TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      merchant TEXT NOT NULL,
      amount_original REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'EUR',
      amount_eur REAL NOT NULL,
      category TEXT NOT NULL DEFAULT 'Otros',
      expense_date TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual',
      notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS terminal_snippets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL,
      name TEXT NOT NULL,
      command TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_subscriptions_user_id ON subscriptions(user_id);
    CREATE INDEX IF NOT EXISTS idx_subscriptions_user_next_charge ON subscriptions(user_id, next_charge_date);
    CREATE INDEX IF NOT EXISTS idx_reminders_user_id ON reminders(user_id);
    CREATE INDEX IF NOT EXISTS idx_reminders_user_done ON reminders(user_id, done);
    CREATE INDEX IF NOT EXISTS idx_api_tokens_user_id ON api_tokens(user_id);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_user_date ON ai_usage(user_id, date_ymd);
    CREATE INDEX IF NOT EXISTS idx_control_audit_created_at ON control_audit(created_at);
    CREATE INDEX IF NOT EXISTS idx_expenses_user_date ON expenses(user_id, expense_date);
    CREATE INDEX IF NOT EXISTS idx_terminal_snippets_user_id ON terminal_snippets(user_id);
  `);

  migrateSecurityColumns(db);
  migrateApiTokensExpenseScope(db);

  if (resolvedPath !== ':memory:') {
    hardenSqliteFilePermissions(resolvedPath);
  }

  return db;
}

export function seedInitialAdmin(
  db: DatabaseSync,
  options?: { username?: string; password?: string }
): boolean {
  const row = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number } | undefined;
  if (row && Number(row.count) > 0) {
    return false;
  }

  const username = options?.username ?? process.env.ADMIN_USERNAME;
  const password = options?.password ?? process.env.ADMIN_PASSWORD;
  if (!username || !password) {
    return false;
  }

  const now = new Date().toISOString();
  const passwordHash = hashPasswordSync(password);
  db.prepare(
    `INSERT INTO users (username, password_hash, role, ai_daily_limit, totp_secret, totp_enabled, active, created_at)
     VALUES (?, ?, 'admin', 100, NULL, 0, 1, ?)`
  ).run(username.trim(), passwordHash, now);

  return true;
}
