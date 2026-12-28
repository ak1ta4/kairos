import type { BillingCycle, Subscription } from './types.js';

/** Static fallback FX rates to EUR (offline-safe, zero external dependency required). */
export const DEFAULT_FX_TO_EUR: Record<string, number> = {
  EUR: 1.0,
  USD: 0.92,
  GBP: 1.17,
  CHF: 1.05,
  CAD: 0.67,
  AUD: 0.60,
  JPY: 0.0061,
  MXN: 0.048,
  BRL: 0.16,
};

export function roundEur(value: number): number {
  return Math.round(value * 100) / 100;
}

export function convertToEur(amount: number, currency: string, rates = DEFAULT_FX_TO_EUR): number {
  const code = currency.toUpperCase();
  const rate = rates[code] ?? 1.0;
  return roundEur(amount * rate);
}

export function toMonthlyEquivalentEur(
  amountEur: number,
  cycle: BillingCycle,
  customIntervalDays?: number | null
): number {
  switch (cycle) {
    case 'monthly':
      return roundEur(amountEur);
    case 'yearly':
      return roundEur(amountEur / 12);
    case 'weekly':
      return roundEur((amountEur * 52) / 12);
    case 'custom': {
      const days = customIntervalDays && customIntervalDays > 0 ? customIntervalDays : 30;
      return roundEur((amountEur * 30.4375) / days);
    }
  }
}

export function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

export function clampDay(year: number, month1Based: number, billingDay: number): number {
  return Math.min(Math.max(1, billingDay), daysInMonth(year, month1Based));
}

export function formatYmd(year: number, month1Based: number, day: number): string {
  const m = String(month1Based).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
}

export function parseYmd(ymd: string): { year: number; month: number; day: number } {
  const [y, m, d] = ymd.split('-').map(Number);
  return { year: y, month: m, day: d };
}

/**
 * Returns all charge days (1..daysInMonth) on which a subscription falls in a given YYYY-MM month.
 */
export function getChargeDaysInMonth(sub: Subscription, year: number, month1Based: number): number[] {
  if (sub.status !== 'active' && sub.status !== 'trial') return [];

  const totalDays = daysInMonth(year, month1Based);
  const anchor = parseYmd(sub.next_charge_date);

  if (sub.billing_cycle === 'monthly') {
    const day = clampDay(year, month1Based, sub.billing_day || anchor.day);
    return [day];
  }

  if (sub.billing_cycle === 'yearly') {
    if (anchor.month !== month1Based) return [];
    const day = clampDay(year, month1Based, sub.billing_day || anchor.day);
    return [day];
  }

  const intervalDays =
    sub.billing_cycle === 'weekly'
      ? 7
      : sub.custom_interval_days && sub.custom_interval_days > 0
        ? sub.custom_interval_days
        : 30;

  const anchorMs = Date.UTC(anchor.year, anchor.month - 1, anchor.day);
  const monthStartMs = Date.UTC(year, month1Based - 1, 1);
  const monthEndMs = Date.UTC(year, month1Based - 1, totalDays);
  const dayMs = 86_400_000;

  const diffDays = Math.floor((monthStartMs - anchorMs) / dayMs);
  const steps = Math.floor(diffDays / intervalDays);
  let cursorMs = anchorMs + steps * intervalDays * dayMs;
  while (cursorMs < monthStartMs) {
    cursorMs += intervalDays * dayMs;
  }

  const days: number[] = [];
  while (cursorMs <= monthEndMs) {
    const dt = new Date(cursorMs);
    days.push(dt.getUTCDate());
    cursorMs += intervalDays * dayMs;
  }
  return days;
}

export function daysUntil(ymd: string, now = new Date()): number {
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const { year, month, day } = parseYmd(ymd);
  const targetUtc = Date.UTC(year, month - 1, day);
  return Math.round((targetUtc - todayUtc) / 86_400_000);
}
