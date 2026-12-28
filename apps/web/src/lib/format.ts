import type { BillingCycle, SubscriptionStatus } from '@kairos/shared';

const EUR_FORMATTER = new Intl.NumberFormat('es-ES', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatEur(value: number): string {
  return EUR_FORMATTER.format(Number.isFinite(value) ? value : 0);
}

export function formatCurrency(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('es-ES', {
      style: 'currency',
      currency: currency.toUpperCase(),
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency.toUpperCase()}`;
  }
}

const MONTH_NAMES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const MONTH_NAMES_SHORT = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
];

export function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return ym;
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

export function formatMonthNameLower(ym: string): string {
  const [, m] = ym.split('-').map(Number);
  if (!m || m < 1 || m > 12) return ym;
  return MONTH_NAMES[m - 1].toLowerCase();
}

export function formatMonthYearLower(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return ym;
  return `${MONTH_NAMES[m - 1].toLowerCase()} ${y}`;
}

export function formatDayMonthShort(isoOrYmd: string | null | undefined): string {
  if (!isoOrYmd) return 'Sin fecha';
  const clean = isoOrYmd.slice(0, 10);
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoOrYmd;
  const [, m, d] = parts;
  if (m < 1 || m > 12) return isoOrYmd;
  return `${d} ${MONTH_NAMES_SHORT[m - 1]}`;
}

export function getCurrentMonthYm(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function shiftMonthYm(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function getTodayYmd(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatShortDate(isoOrYmd: string | null | undefined): string {
  if (!isoOrYmd) return 'Sin fecha';
  const clean = isoOrYmd.slice(0, 10);
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoOrYmd;
  const [y, m, d] = parts;
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

export function cycleLabel(cycle: BillingCycle): string {
  switch (cycle) {
    case 'monthly':
      return 'Mensual';
    case 'yearly':
      return 'Anual';
    case 'weekly':
      return 'Semanal';
    case 'custom':
      return 'Personalizado';
  }
}

export function statusLabel(status: SubscriptionStatus): string {
  switch (status) {
    case 'active':
      return 'Activa';
    case 'trial':
      return 'Trial';
    case 'paused':
      return 'Pausada';
    case 'cancelled':
      return 'Cancelada';
  }
}

export const SUBSCRIPTION_COLORS = [
  '#10b981', // emerald
  '#06b6d4', // cyan
  '#8b5cf6', // violet
  '#f59e0b', // amber
  '#ec4899', // pink
  '#3b82f6', // blue
  '#ef4444', // red
  '#14b8a6', // teal
];

export function pickSubColor(color: string | null | undefined, id: number): string {
  if (color && /^#[0-9a-fA-F]{3,8}$/.test(color.trim())) {
    return color.trim();
  }
  return SUBSCRIPTION_COLORS[Math.abs(id) % SUBSCRIPTION_COLORS.length];
}
