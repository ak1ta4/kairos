import { NativeModules } from 'react-native';

/**
 * Snapshot-only bridge for the iOS WidgetKit extension.
 *
 * The app writes the sanitized response of `GET /api/feed/widget` to a
 * complete-protection file inside the existing App Group container. The
 * extension uses a reduced summary on the Lock Screen and as a Home fallback
 * while protected data is unavailable. Neither file contains credentials.
 */

export interface WidgetUpcomingCharge {
  name: string;
  amount_eur: number;
  next_charge_date: string;
  days_until: number;
}

export interface WidgetReminderItem {
  id: number;
  text: string;
  due_at: string | null;
}

export interface WidgetSnapshot {
  updated_at: string;
  homelab: {
    online: boolean;
    cpu_load: number;
    ram_pct: number;
    ram_used_gb: number;
    ram_total_gb: number;
    gpu_temp_c: number | null;
    gpu_util_pct: number | null;
    docker_running: number;
    docker_total: number;
  };
  spending: {
    month: string;
    total_eur: number;
    subs_count: number;
    upcoming: WidgetUpcomingCharge[];
  };
  reminders: {
    feed_text: string;
    pending_count: number;
    items: WidgetReminderItem[];
    lock_rows?: { id: number; title: string; due_at: string | null; revision: string }[];
  };
}

export const widgetSessions = new WeakMap<object, { session: string; origin: string }>();

interface KairosWidgetNativeBridge {
  writeSnapshot: (snapshotJSON: string, session: string, origin: string) => Promise<boolean>;
  clearSnapshot: () => Promise<boolean>;
  hasSnapshot: () => Promise<boolean>;
}

function getNativeBridge(): KairosWidgetNativeBridge | null {
  try {
    const bridge = (NativeModules as Record<string, unknown>)
      .KairosWidgetBridge as Partial<KairosWidgetNativeBridge> | undefined;
    if (
      !bridge ||
      typeof bridge.writeSnapshot !== 'function' ||
      typeof bridge.clearSnapshot !== 'function' ||
      typeof bridge.hasSnapshot !== 'function'
    ) {
      return null;
    }
    return bridge as KairosWidgetNativeBridge;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || value === undefined || isFiniteNumber(value);
}

function readUpcoming(raw: unknown): WidgetUpcomingCharge[] | null {
  if (!Array.isArray(raw)) return null;
  const result: WidgetUpcomingCharge[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) return null;
    if (
      typeof entry.name !== 'string' ||
      !isFiniteNumber(entry.amount_eur) ||
      typeof entry.next_charge_date !== 'string' ||
      !isFiniteNumber(entry.days_until)
    ) {
      return null;
    }
    result.push({
      name: entry.name,
      amount_eur: entry.amount_eur,
      next_charge_date: entry.next_charge_date,
      days_until: entry.days_until,
    });
  }
  return result;
}

function readReminderItems(raw: unknown): WidgetReminderItem[] | null {
  if (!Array.isArray(raw)) return null;
  const result: WidgetReminderItem[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) return null;
    if (
      !isFiniteNumber(entry.id) ||
      typeof entry.text !== 'string' ||
      (entry.due_at !== null &&
        entry.due_at !== undefined &&
        typeof entry.due_at !== 'string')
    ) {
      return null;
    }
    result.push({
      id: entry.id,
      text: entry.text,
      due_at: typeof entry.due_at === 'string' ? entry.due_at : null,
    });
  }
  return result;
}

/**
 * Validates the real `/api/feed/widget` contract and rebuilds the object with
 * only the fields the widget needs. Unknown fields (for example tokens or
 * credentials) are never forwarded to the native side.
 */
export function normalizeWidgetSnapshot(raw: unknown): WidgetSnapshot | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.updated_at !== 'string') return null;

  const homelab = raw.homelab;
  const spending = raw.spending;
  const reminders = raw.reminders;
  if (!isRecord(homelab) || !isRecord(spending) || !isRecord(reminders)) {
    return null;
  }

  if (
    typeof homelab.online !== 'boolean' ||
    !isFiniteNumber(homelab.cpu_load) ||
    !isFiniteNumber(homelab.ram_pct) ||
    !isFiniteNumber(homelab.ram_used_gb) ||
    !isFiniteNumber(homelab.ram_total_gb) ||
    !isNullableNumber(homelab.gpu_temp_c) ||
    !isNullableNumber(homelab.gpu_util_pct) ||
    !isFiniteNumber(homelab.docker_running) ||
    !isFiniteNumber(homelab.docker_total)
  ) {
    return null;
  }

  if (
    typeof spending.month !== 'string' ||
    !isFiniteNumber(spending.total_eur) ||
    !isFiniteNumber(spending.subs_count)
  ) {
    return null;
  }
  const upcoming = readUpcoming(spending.upcoming);
  if (!upcoming) return null;

  if (
    typeof reminders.feed_text !== 'string' ||
    !isFiniteNumber(reminders.pending_count)
  ) {
    return null;
  }
  const items = readReminderItems(reminders.items);
  if (!items) return null;

  return {
    updated_at: raw.updated_at,
    homelab: {
      online: homelab.online,
      cpu_load: homelab.cpu_load,
      ram_pct: homelab.ram_pct,
      ram_used_gb: homelab.ram_used_gb,
      ram_total_gb: homelab.ram_total_gb,
      gpu_temp_c: isFiniteNumber(homelab.gpu_temp_c)
        ? homelab.gpu_temp_c
        : null,
      gpu_util_pct: isFiniteNumber(homelab.gpu_util_pct)
        ? homelab.gpu_util_pct
        : null,
      docker_running: homelab.docker_running,
      docker_total: homelab.docker_total,
    },
    spending: {
      month: spending.month,
      total_eur: spending.total_eur,
      subs_count: spending.subs_count,
      upcoming,
    },
    reminders: {
      feed_text: reminders.feed_text,
      pending_count: reminders.pending_count,
      items,
      lock_rows: Array.isArray(reminders.lock_rows) ? reminders.lock_rows.slice(0, 4).flatMap(r => {
        if (!isRecord(r) || typeof r.id !== 'number' || !Number.isSafeInteger(r.id) || r.id <= 0 ||
            typeof r.title !== 'string' || typeof r.revision !== 'string') return [];
        const title = Array.from(r.title.split(/[\r\n]/, 1)[0].trim()).slice(0, 60).join('');
        const due_at = typeof r.due_at === 'string' && /^\d{4}-\d{2}-\d{2}(T[0-9:.+Z-]+)?$/.test(r.due_at)
          ? r.due_at : null;
        return title ? [{ id: r.id, title, due_at, revision: r.revision }] : [];
      }) : [],
    },
  };
}

export function isWidgetBridgeAvailable(): boolean {
  return getNativeBridge() !== null;
}

// Logout can run while SecureStore is resolving an earlier refresh.
let clearGeneration = 0;

export async function saveWidgetSnapshot(raw: unknown): Promise<string> {
  const started = clearGeneration;
  const snapshot = normalizeWidgetSnapshot(raw);
  if (!snapshot) return 'El servidor devolvió datos incompatibles con el widget.';
  const bridge = getNativeBridge();
  if (!bridge) return 'Esta instalación no tiene disponible el módulo nativo de widgets.';
  try {
    // Separate arguments stay inside the app process, never in the shared JSON.
    const { getStoredToken, getStoredServerUrl } = require('./api') as typeof import('./api');
    const binding = isRecord(raw) ? widgetSessions.get(raw) : undefined;
    if (!binding || binding.session !== await getStoredToken() || binding.origin !== await getStoredServerUrl() ||
        started !== clearGeneration) {
      return 'Sesión caducada.';
    }
    if (!(await bridge.writeSnapshot(JSON.stringify(snapshot), binding.session, binding.origin))) {
      return 'iOS no ha dado acceso al grupo compartido de Kairos. Hay que revisar la firma de la app y de la extensión.';
    }
    if (!(await bridge.hasSnapshot())) {
      return 'La app no encuentra el archivo compartido después de guardarlo.';
    }
    return 'Datos guardados. Se ha solicitado la actualización a iOS. Si sigue apareciendo «Sin configurar», hay que comprobar si la extensión puede leer el archivo.';
  } catch (error) {
    return (error as { code?: string } | null)?.code === 'E_SNAPSHOT'
      ? 'El módulo de widgets rechazó el formato o el tamaño de los datos.'
      : 'Error al guardar o comprobar el archivo compartido del widget.';
  }
}

export async function clearWidgetSnapshot(): Promise<void> {
  clearGeneration++;
  const bridge = getNativeBridge();
  if (!bridge) return;
  try {
    await bridge.clearSnapshot();
  } catch {
    // Best effort cleanup; never block logout or login.
  }
}

export async function hasWidgetSnapshot(): Promise<boolean> {
  const bridge = getNativeBridge();
  if (!bridge) return false;
  try {
    return Boolean(await bridge.hasSnapshot());
  } catch {
    return false;
  }
}
