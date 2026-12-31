import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from '../sqlite.js';
import { Hono } from 'hono';
import {
  convertToEur,
  createSubscriptionSchema,
  daysInMonth,
  daysUntil,
  formatYmd,
  getChargeDaysInMonth,
  importConfirmSchema,
  importPreviewSchema,
  parseYmd,
  roundEur,
  toMonthlyEquivalentEur,
  updateSubscriptionSchema,
  type BillingCycle,
  type CalendarDayBucket,
  type ImportDraftItem,
  type SubscriptionCalendarResponse,
  type SubscriptionSummaryResponse,
} from '@kairos/shared';
import { requireAuth, type AppEnv } from '../auth.js';
import { toSubscription } from '../db.js';
import { jsonWithEtag } from '../etag.js';

function currentMonthYm(now = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

const MONTH_YM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function parseMonthParam(monthParam?: string): { ym: string; year: number; month: number } | null {
  const ym = monthParam === undefined || monthParam === '' ? currentMonthYm() : monthParam;
  if (!MONTH_YM_RE.test(ym)) return null;
  const [yearStr, monthStr] = ym.split('-');
  return { ym, year: Number(yearStr), month: Number(monthStr) };
}

function normalizeDateYmd(raw?: string): string {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return raw.trim();
  }
  const now = new Date();
  return formatYmd(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate());
}

function parseCycleHeuristic(text: string): BillingCycle {
  const lower = text.toLowerCase();
  if (lower.includes('year') || lower.includes('anual') || lower.includes('annual')) return 'yearly';
  if (lower.includes('week') || lower.includes('semanal')) return 'weekly';
  return 'monthly';
}

function parseCsvImport(content: string): ImportDraftItem[] {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const firstLower = lines[0].toLowerCase();
  const hasHeader =
    firstLower.includes('name') ||
    firstLower.includes('nombre') ||
    firstLower.includes('amount') ||
    firstLower.includes('importe');

  const dataLines = hasHeader ? lines.slice(1) : lines;
  const drafts: ImportDraftItem[] = [];

  for (const line of dataLines) {
    const cols = line.split(/[;,]/).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cols.length < 2) continue;

    const name = cols[0] || 'Suscripción';
    const rawAmount = Number(String(cols[1]).replace(/[^\d.,-]/g, '').replace(',', '.'));
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) continue;

    const currency = (cols[2] && /^[A-Za-z]{3}$/.test(cols[2]) ? cols[2] : 'EUR').toUpperCase();
    const cycle = cols[3] ? parseCycleHeuristic(cols[3]) : 'monthly';
    const nextChargeDate = normalizeDateYmd(cols[4]);
    const billingDay = parseYmd(nextChargeDate).day;

    drafts.push({
      temp_id: randomUUID(),
      name,
      domain: cols[5] || null,
      amount_original: roundEur(rawAmount),
      currency,
      amount_eur: convertToEur(rawAmount, currency),
      billing_cycle: cycle,
      billing_day: billingDay,
      next_charge_date: nextChargeDate,
      source: 'csv',
      confidence: cols[4] ? 'high' : 'medium',
      raw_excerpt: line.slice(0, 160),
    });
  }

  return drafts;
}

function parseEmailsJsonImport(content: string): ImportDraftItem[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [];
  }

  const emails = Array.isArray(parsed) ? parsed : [parsed];
  const drafts: ImportDraftItem[] = [];

  for (const entry of emails) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const subject = String(obj.subject ?? '');
    const from = String(obj.from ?? '');
    const body = String(obj.body ?? obj.text ?? obj.snippet ?? '');
    const dateRaw = typeof obj.date === 'string' ? obj.date.slice(0, 10) : undefined;
    const combined = `${subject} ${body}`;

    const amountMatch =
      /(?:€|EUR|\$|USD|£|GBP)\s*(\d+(?:[.,]\d{1,2})?)|(\d+(?:[.,]\d{1,2})?)\s*(?:€|EUR|\$|USD|£|GBP)/i.exec(
        combined
      );
    if (!amountMatch) continue;

    const numStr = (amountMatch[1] ?? amountMatch[2] ?? '').replace(',', '.');
    const amount = Number(numStr);
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const matchedToken = amountMatch[0].toUpperCase();
    let currency = 'EUR';
    if (matchedToken.includes('$') || matchedToken.includes('USD')) currency = 'USD';
    else if (matchedToken.includes('£') || matchedToken.includes('GBP')) currency = 'GBP';

    const domainMatch = /@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/.exec(from);
    const domain = domainMatch ? domainMatch[1].toLowerCase() : null;
    const nameFromDomain = domain ? domain.split('.')[0] : null;
    const name =
      (typeof obj.vendor === 'string' && obj.vendor.trim()) ||
      (nameFromDomain ? nameFromDomain.charAt(0).toUpperCase() + nameFromDomain.slice(1) : null) ||
      subject.slice(0, 40).trim() ||
      'Suscripción';

    const nextChargeDate = normalizeDateYmd(dateRaw);
    const billingDay = parseYmd(nextChargeDate).day;

    drafts.push({
      temp_id: randomUUID(),
      name,
      domain,
      amount_original: roundEur(amount),
      currency,
      amount_eur: convertToEur(amount, currency),
      billing_cycle: parseCycleHeuristic(combined),
      billing_day: billingDay,
      next_charge_date: nextChargeDate,
      source: 'email',
      confidence: domain ? 'high' : 'medium',
      raw_excerpt: `${subject} — ${body}`.slice(0, 160),
    });
  }

  return drafts;
}

export function createSubscriptionsRoutes(db: DatabaseSync): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', requireAuth(db, ['full', 'mcp']));

  app.get('/', (c) => {
    const auth = c.get('auth');
    const status = c.req.query('status');
    let sql = 'SELECT * FROM subscriptions WHERE user_id = ?';
    const params: (string | number)[] = [auth.user.id];
    if (status) {
      sql += ' AND status = ?';
      params.push(status);
    }
    sql += ' ORDER BY next_charge_date ASC, name ASC';
    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
    return jsonWithEtag(c, { subscriptions: rows.map(toSubscription) });
  });

  app.get('/calendar', (c) => {
    const auth = c.get('auth');
    const parsedMonth = parseMonthParam(c.req.query('month'));
    if (!parsedMonth) {
      return c.json({ error: 'Invalid month format, expected YYYY-MM' }, 400);
    }

    const { ym, year, month } = parsedMonth;
    const totalDays = daysInMonth(year, month);
    const rows = db
      .prepare('SELECT * FROM subscriptions WHERE user_id = ?')
      .all(auth.user.id) as Record<string, unknown>[];
    const subs = rows.map(toSubscription);

    const buckets: CalendarDayBucket[] = [];
    for (let day = 1; day <= totalDays; day++) {
      buckets.push({
        day,
        date: formatYmd(year, month, day),
        total_eur: 0,
        items: [],
      });
    }

    let cashflowEur = 0;
    let monthlyEquivalentEur = 0;
    let activeCount = 0;

    for (const sub of subs) {
      if (sub.status === 'active' || sub.status === 'trial') {
        activeCount++;
        monthlyEquivalentEur += toMonthlyEquivalentEur(
          sub.amount_eur,
          sub.billing_cycle,
          sub.custom_interval_days
        );
      }

      const chargeDays = getChargeDaysInMonth(sub, year, month);
      for (const day of chargeDays) {
        const bucket = buckets[day - 1];
        if (!bucket) continue;
        bucket.items.push({
          id: sub.id,
          name: sub.name,
          logo_slug: sub.logo_slug,
          domain: sub.domain,
          color: sub.color,
          amount_eur: sub.amount_eur,
          amount_original: sub.amount_original,
          currency: sub.currency,
          billing_cycle: sub.billing_cycle,
          status: sub.status,
        });
        bucket.total_eur = roundEur(bucket.total_eur + sub.amount_eur);
        cashflowEur += sub.amount_eur;
      }
    }

    const response: SubscriptionCalendarResponse = {
      month: ym,
      days_in_month: totalDays,
      cashflow_eur: roundEur(cashflowEur),
      monthly_equivalent_eur: roundEur(monthlyEquivalentEur),
      active_count: activeCount,
      days: buckets,
    };

    return c.json(response);
  });

  app.get('/summary', (c) => {
    const auth = c.get('auth');
    const parsedMonth = parseMonthParam(c.req.query('month'));
    if (!parsedMonth) {
      return c.json({ error: 'Invalid month format, expected YYYY-MM' }, 400);
    }

    const { ym, year, month } = parsedMonth;
    const rows = db
      .prepare('SELECT * FROM subscriptions WHERE user_id = ?')
      .all(auth.user.id) as Record<string, unknown>[];
    const subs = rows.map(toSubscription);

    let cashflowMonthEur = 0;
    let monthlyEquivalentEur = 0;
    let activeCount = 0;
    let trialCount = 0;
    const upcoming7d = [];
    const upcoming30d = [];
    const categoryMap = new Map<string, { monthly_eur: number; count: number }>();

    const now = new Date();
    for (const sub of subs) {
      if (sub.status === 'active') activeCount++;
      if (sub.status === 'trial') trialCount++;

      if (sub.status === 'active' || sub.status === 'trial') {
        const monthlyEq = toMonthlyEquivalentEur(
          sub.amount_eur,
          sub.billing_cycle,
          sub.custom_interval_days
        );
        monthlyEquivalentEur += monthlyEq;

        const chargeDays = getChargeDaysInMonth(sub, year, month);
        cashflowMonthEur += chargeDays.length * sub.amount_eur;

        const d = daysUntil(sub.next_charge_date, now);
        if (d >= 0 && d <= 7) upcoming7d.push(sub);
        if (d >= 0 && d <= 30) upcoming30d.push(sub);

        const cat = sub.category?.trim() || 'Sin categoría';
        const prev = categoryMap.get(cat) ?? { monthly_eur: 0, count: 0 };
        categoryMap.set(cat, {
          monthly_eur: roundEur(prev.monthly_eur + monthlyEq),
          count: prev.count + 1,
        });
      }
    }

    const byCategory = Array.from(categoryMap.entries())
      .map(([category, stats]) => ({ category, ...stats }))
      .sort((a, b) => b.monthly_eur - a.monthly_eur);

    const response: SubscriptionSummaryResponse = {
      month: ym,
      cashflow_month_eur: roundEur(cashflowMonthEur),
      monthly_equivalent_eur: roundEur(monthlyEquivalentEur),
      yearly_projected_eur: roundEur(monthlyEquivalentEur * 12),
      active_count: activeCount,
      trial_count: trialCount,
      upcoming_7d: upcoming7d.sort((a, b) => a.next_charge_date.localeCompare(b.next_charge_date)),
      upcoming_30d: upcoming30d.sort((a, b) => a.next_charge_date.localeCompare(b.next_charge_date)),
      by_category: byCategory,
    };

    return c.json(response);
  });

  app.post('/import/preview', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = importPreviewSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid import preview payload', details: parsed.error.flatten() }, 400);
    }

    const items =
      parsed.data.mode === 'csv'
        ? parseCsvImport(parsed.data.content)
        : parseEmailsJsonImport(parsed.data.content);

    return c.json({ items });
  });

  app.post('/import/confirm', async (c) => {
    const auth = c.get('auth');
    const body = await c.req.json().catch(() => null);
    const parsed = importConfirmSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid import confirm payload', details: parsed.error.flatten() }, 400);
    }

    const now = new Date().toISOString();
    const stmt = db.prepare(
      `INSERT INTO subscriptions (
        user_id, name, logo_slug, domain, color, category,
        amount_original, currency, amount_eur, billing_cycle, custom_interval_days,
        billing_day, next_charge_date, remind_days_before, source, status, notes,
        last_notified_for_date, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
    );

    const createdIds: number[] = [];
    for (const item of parsed.data.items) {
      const amountEur = item.amount_eur ?? convertToEur(item.amount_original, item.currency);
      const billingDay = item.billing_day ?? parseYmd(item.next_charge_date).day;
      const res = stmt.run(
        auth.user.id,
        item.name,
        item.logo_slug ?? null,
        item.domain ?? null,
        item.color ?? null,
        item.category ?? null,
        item.amount_original,
        item.currency,
        amountEur,
        item.billing_cycle,
        item.custom_interval_days ?? null,
        billingDay,
        item.next_charge_date,
        item.remind_days_before,
        item.source,
        item.status,
        item.notes ?? null,
        now,
        now
      );
      createdIds.push(Number(res.lastInsertRowid));
    }

    const created = createdIds.map((id) =>
      toSubscription(
        db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id) as Record<string, unknown>
      )
    );

    return c.json({ subscriptions: created, count: created.length }, 201);
  });

  app.post('/', async (c) => {
    const auth = c.get('auth');
    const body = await c.req.json().catch(() => null);
    const parsed = createSubscriptionSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid subscription payload', details: parsed.error.flatten() }, 400);
    }

    const data = parsed.data;
    const amountEur = data.amount_eur ?? convertToEur(data.amount_original, data.currency);
    const billingDay = data.billing_day ?? parseYmd(data.next_charge_date).day;
    const now = new Date().toISOString();

    const result = db
      .prepare(
        `INSERT INTO subscriptions (
          user_id, name, logo_slug, domain, color, category,
          amount_original, currency, amount_eur, billing_cycle, custom_interval_days,
          billing_day, next_charge_date, remind_days_before, source, status, notes,
          last_notified_for_date, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
      )
      .run(
        auth.user.id,
        data.name,
        data.logo_slug ?? null,
        data.domain ?? null,
        data.color ?? null,
        data.category ?? null,
        data.amount_original,
        data.currency,
        amountEur,
        data.billing_cycle,
        data.custom_interval_days ?? null,
        billingDay,
        data.next_charge_date,
        data.remind_days_before,
        data.source,
        data.status,
        data.notes ?? null,
        now,
        now
      );

    const created = db
      .prepare('SELECT * FROM subscriptions WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as Record<string, unknown>;
    return c.json({ subscription: toSubscription(created) }, 201);
  });

  app.patch('/:id', async (c) => {
    const auth = c.get('auth');
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Invalid subscription id' }, 400);
    }

    const existingRow = db
      .prepare('SELECT * FROM subscriptions WHERE id = ? AND user_id = ?')
      .get(id, auth.user.id) as Record<string, unknown> | undefined;
    if (!existingRow) {
      return c.json({ error: 'Subscription not found' }, 404);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = updateSubscriptionSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid subscription update', details: parsed.error.flatten() }, 400);
    }

    const existing = toSubscription(existingRow);
    const data = parsed.data;
    const amountOriginal = data.amount_original ?? existing.amount_original;
    const currency = data.currency ?? existing.currency;
    const amountEur =
      data.amount_eur !== undefined
        ? data.amount_eur
        : data.amount_original !== undefined || data.currency !== undefined
          ? convertToEur(amountOriginal, currency)
          : existing.amount_eur;
    const nextChargeDate = data.next_charge_date ?? existing.next_charge_date;
    const billingDay =
      data.billing_day ??
      (data.next_charge_date ? parseYmd(data.next_charge_date).day : existing.billing_day);
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE subscriptions
       SET name = ?, logo_slug = ?, domain = ?, color = ?, category = ?,
           amount_original = ?, currency = ?, amount_eur = ?, billing_cycle = ?,
           custom_interval_days = ?, billing_day = ?, next_charge_date = ?,
           remind_days_before = ?, source = ?, status = ?, notes = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      data.name ?? existing.name,
      data.logo_slug !== undefined ? data.logo_slug : existing.logo_slug,
      data.domain !== undefined ? data.domain : existing.domain,
      data.color !== undefined ? data.color : existing.color,
      data.category !== undefined ? data.category : existing.category,
      amountOriginal,
      currency,
      amountEur,
      data.billing_cycle ?? existing.billing_cycle,
      data.custom_interval_days !== undefined
        ? data.custom_interval_days
        : existing.custom_interval_days,
      billingDay,
      nextChargeDate,
      data.remind_days_before ?? existing.remind_days_before,
      data.source ?? existing.source,
      data.status ?? existing.status,
      data.notes !== undefined ? data.notes : existing.notes,
      now,
      id,
      auth.user.id
    );

    const updated = db
      .prepare('SELECT * FROM subscriptions WHERE id = ? AND user_id = ?')
      .get(id, auth.user.id) as Record<string, unknown>;
    return c.json({ subscription: toSubscription(updated) });
  });

  app.delete('/:id', (c) => {
    const auth = c.get('auth');
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Invalid subscription id' }, 400);
    }

    const result = db
      .prepare('DELETE FROM subscriptions WHERE id = ? AND user_id = ?')
      .run(id, auth.user.id);
    if (Number(result.changes) === 0) {
      return c.json({ error: 'Subscription not found' }, 404);
    }
    return c.json({ ok: true });
  });

  return app;
}
