import type { DatabaseSync } from '../sqlite.js';
import { Hono } from 'hono';
import {
  convertToEur,
  createExpenseSchema,
  quickExpenseSchema,
  roundEur,
  type ExpenseSource,
} from '@kairos/shared';
import { requireAuth, type AppEnv } from '../auth.js';
import { toQuickExpense } from '../db.js';
import { jsonWithEtag } from '../etag.js';

const MONTH_YM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function currentMonthYm(now = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function todayYmd(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function parseMonthParam(monthParam?: string): string | null {
  const ym = monthParam === undefined || monthParam === '' ? currentMonthYm() : monthParam;
  if (!MONTH_YM_RE.test(ym)) return null;
  return ym;
}

const EXPLICIT_CATEGORY_KEYWORDS: Array<{ re: RegExp; category: string }> = [
  { re: /^supermercados?$/i, category: 'Supermercado' },
  { re: /^caf[eé]s?$/i, category: 'Café' },
  { re: /^transportes?$/i, category: 'Transporte' },
  { re: /^comidas?$/i, category: 'Comida' },
  { re: /^salud$/i, category: 'Salud' },
  { re: /^compras?$/i, category: 'Compras' },
  { re: /^ocio$/i, category: 'Ocio' },
  { re: /^hogar$/i, category: 'Hogar' },
  { re: /^otros?$/i, category: 'Otros' },
];

export function inferExpenseCategory(text: string): string {
  const normalized = text.trim();
  if (!normalized) return 'Otros';

  if (/mercadona|lidl|carrefour|aldi|\bdia\b|super|consum|eroski|alcampo|hipercor/i.test(normalized)) {
    return 'Supermercado';
  }
  if (/caf[eé]|starbucks|cafeter/i.test(normalized)) {
    return 'Café';
  }
  if (/glovo|uber\s*eats|just\s*eat|mcdonald|burger|restaurante|\bbar\b|pizza|kebab|comida|cena|tapas/i.test(normalized)) {
    return 'Comida';
  }
  if (/uber|cabify|metro|\bbus\b|gasolina|repsol|cepsa|renfe|taxi|parking|transporte/i.test(normalized)) {
    return 'Transporte';
  }
  if (/farmacia|m[eé]dico|dentista|salud|cl[ií]nica/i.test(normalized)) {
    return 'Salud';
  }
  if (/amazon|zara|ikea|mediamarkt|pccomponentes|aliexpress|decathlon|compras/i.test(normalized)) {
    return 'Compras';
  }
  return 'Otros';
}

function detectCurrency(raw: string, explicitCurrency?: string): string {
  if (explicitCurrency && /^[A-Za-z]{3}$/.test(explicitCurrency.trim())) {
    return explicitCurrency.trim().toUpperCase();
  }
  const upper = raw.toUpperCase();
  if (upper.includes('$') || /\bUSD\b/.test(upper)) return 'USD';
  if (upper.includes('£') || /\bGBP\b/.test(upper)) return 'GBP';
  if (upper.includes('€') || /\bEUR\b/.test(upper)) return 'EUR';
  return 'EUR';
}

function parseLocalizedNumber(numRaw: string): number | null {
  const cleaned = numRaw.trim();
  if (!cleaned) return null;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');
  let normalized = cleaned;

  if (hasComma && hasDot) {
    // Whichever appears last is the decimal separator
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      normalized = `${parts[0]}.${parts[1]}`;
    } else if (parts.length > 2) {
      normalized = cleaned.replace(/,/g, '');
    } else {
      normalized = cleaned.replace(',', '.');
    }
  } else if (hasDot) {
    const parts = cleaned.split('.');
    if (parts.length > 2) {
      normalized = cleaned.replace(/\./g, '');
    }
  }

  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0 || value > 100_000) return null;
  return roundEur(value);
}

export function parseStructuredAmount(
  raw: number | string,
  explicitCurrency?: string
): { amount: number; currency: string } | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0 || raw > 100_000) return null;
    return {
      amount: roundEur(raw),
      currency: detectCurrency('', explicitCurrency),
    };
  }

  const trimmed = raw.trim();
  if (!trimmed || /(?:^|[\s€$£])-\s*\d/.test(trimmed)) return null;

  const match = /(?:\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d{1,2})?/.exec(trimmed);
  if (!match) return null;

  const amount = parseLocalizedNumber(match[0]);
  if (amount === null) return null;

  return {
    amount,
    currency: detectCurrency(trimmed, explicitCurrency),
  };
}

export function parseQuickExpenseText(
  text: string,
  overrides: { currency?: string; category?: string } = {}
): { merchant: string; amount_original: number; currency: string; category: string } | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Match optional leading currency, number, optional trailing currency
  const tokenRe =
    /(?:^|(?<=\s))(?:(-)\s*)?(?:(€|\$|£|EUR|USD|GBP)\s*)?((?:\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d{1,2})?)(?:\s*(€|\$|£|EUR|USD|GBP))?(?=$|\s|[.,;:!?)])/i;
  const match = tokenRe.exec(trimmed);
  if (!match) return null;

  // Reject negative amounts
  if (match[1] === '-') return null;

  const amount = parseLocalizedNumber(match[3]);
  if (amount === null) return null;

  const currencyToken = match[2] || match[4] || '';
  const currency = detectCurrency(currencyToken || trimmed, overrides.currency);

  const before = trimmed.slice(0, match.index).trim();
  const after = trimmed.slice(match.index + match[0].length).trim();
  const rawRemainder = `${before} ${after}`
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-:,.;]+|[\s\-:,.;]+$/g, '')
    .trim();

  const words = rawRemainder ? rawRemainder.split(/\s+/) : [];
  let explicitTextCategory: string | undefined;

  if (words.length >= 2) {
    const lastWord = words[words.length - 1];
    const matchedCat = EXPLICIT_CATEGORY_KEYWORDS.find((entry) => entry.re.test(lastWord));
    if (matchedCat) {
      explicitTextCategory = matchedCat.category;
      words.pop();
    }
  }

  let merchant = words.join(' ').trim();
  if (!merchant) {
    merchant = 'Gasto rápido';
  } else {
    merchant = merchant.charAt(0).toUpperCase() + merchant.slice(1);
  }

  const category =
    (overrides.category && overrides.category.trim()) ||
    explicitTextCategory ||
    inferExpenseCategory(`${merchant} ${rawRemainder}`);

  return {
    merchant: merchant.slice(0, 120),
    amount_original: amount,
    currency,
    category,
  };
}

export function createExpensesRoutes(db: DatabaseSync): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/', requireAuth(db, ['full', 'mcp']), (c) => {
    const auth = c.get('auth');
    const ym = parseMonthParam(c.req.query('month'));
    if (!ym) {
      return c.json({ error: 'Invalid month format, expected YYYY-MM' }, 400);
    }

    const rows = db
      .prepare(
        `SELECT * FROM expenses
         WHERE user_id = ? AND expense_date >= ? AND expense_date <= ?
         ORDER BY expense_date DESC, id DESC`
      )
      .all(auth.user.id, `${ym}-01`, `${ym}-31`) as Record<string, unknown>[];

    const expenses = rows.map(toQuickExpense);
    const totalEur = roundEur(expenses.reduce((sum, item) => sum + item.amount_eur, 0));

    return jsonWithEtag(c, {
      month: ym,
      total_eur: totalEur,
      expenses,
    });
  });

  app.post('/', requireAuth(db, ['full', 'mcp']), async (c) => {
    const auth = c.get('auth');
    const body = await c.req.json().catch(() => null);
    const parsed = createExpenseSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid expense payload', details: parsed.error.flatten() }, 400);
    }

    const data = parsed.data;
    const amountEur = data.amount_eur ?? convertToEur(data.amount_original, data.currency);
    const expenseDate = data.expense_date ?? todayYmd();
    const now = new Date().toISOString();

    const result = db
      .prepare(
        `INSERT INTO expenses (
          user_id, merchant, amount_original, currency, amount_eur,
          category, expense_date, source, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        auth.user.id,
        data.merchant,
        roundEur(data.amount_original),
        data.currency,
        roundEur(amountEur),
        data.category,
        expenseDate,
        data.source,
        data.notes ?? null,
        now
      );

    const created = db
      .prepare('SELECT * FROM expenses WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as Record<string, unknown>;
    return c.json({ expense: toQuickExpense(created) }, 201);
  });

  app.post('/quick', requireAuth(db, ['expense', 'full', 'mcp']), async (c) => {
    const auth = c.get('auth');
    const body = await c.req.json().catch(() => null);
    const parsed = quickExpenseSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid quick expense payload', details: parsed.error.flatten() }, 400);
    }

    const data = parsed.data;
    let merchant: string;
    let amountOriginal: number;
    let currency: string;
    let category: string;
    let source: ExpenseSource;

    if (data.merchant && data.amount !== undefined) {
      const parsedAmount = parseStructuredAmount(data.amount, data.currency);
      if (!parsedAmount) {
        return c.json({ error: 'Could not extract a valid positive amount' }, 400);
      }
      merchant = data.merchant.trim();
      amountOriginal = parsedAmount.amount;
      currency = parsedAmount.currency;
      category = (data.category && data.category.trim()) || inferExpenseCategory(merchant);
      source = data.source ?? (auth.scope === 'expense' ? 'apple_pay' : 'shortcut');
    } else if (data.text) {
      const parsedText = parseQuickExpenseText(data.text, {
        currency: data.currency,
        category: data.category,
      });
      if (!parsedText) {
        return c.json({ error: 'Could not extract a valid positive amount from text' }, 400);
      }
      merchant = parsedText.merchant;
      amountOriginal = parsedText.amount_original;
      currency = parsedText.currency;
      category = parsedText.category;
      source = data.source ?? (auth.scope === 'expense' ? 'shortcut' : 'manual');
    } else {
      return c.json({ error: 'Provide either text or merchant and amount' }, 400);
    }

    const amountEur = convertToEur(amountOriginal, currency);
    const expenseDate = data.expense_date ?? todayYmd();
    const now = new Date().toISOString();

    const result = db
      .prepare(
        `INSERT INTO expenses (
          user_id, merchant, amount_original, currency, amount_eur,
          category, expense_date, source, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        auth.user.id,
        merchant,
        amountOriginal,
        currency,
        amountEur,
        category,
        expenseDate,
        source,
        data.notes ?? null,
        now
      );

    const created = db
      .prepare('SELECT * FROM expenses WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as Record<string, unknown>;
    return c.json({ expense: toQuickExpense(created) }, 201);
  });

  app.delete('/:id', requireAuth(db, ['full', 'mcp']), (c) => {
    const auth = c.get('auth');
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Invalid expense id' }, 400);
    }

    const result = db
      .prepare('DELETE FROM expenses WHERE id = ? AND user_id = ?')
      .run(id, auth.user.id);
    if (Number(result.changes) === 0) {
      return c.json({ error: 'Expense not found' }, 404);
    }
    return c.json({ ok: true });
  });

  return app;
}
