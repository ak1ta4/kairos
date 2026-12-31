import { readFileSync } from 'node:fs';
import type { DatabaseSync } from '../sqlite.js';
import { Hono } from 'hono';
import {
  aiAskSchema,
  roundEur,
  toMonthlyEquivalentEur,
  type AiAskResponse,
  type AiStatusResponse,
} from '@kairos/shared';
import { requireAuth, type AppEnv } from '../auth.js';
import { toQuickExpense, toReminder, toSubscription } from '../db.js';

export interface AiConfig {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  provider?: string;
  fallbackBaseUrl?: string;
  fallbackApiKey?: string;
  fallbackModel?: string;
  fallbackProvider?: string;
  ollamaKeepAlive?: string;
  homelabSnapshotPath?: string;
  fetchImpl?: typeof fetch;
}

function todayYmd(): string {
  return new Date().toISOString().slice(0, 10);
}

function currentMonthYm(): string {
  return new Date().toISOString().slice(0, 7);
}

export function stripThinkTags(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();
}

export function isLocalUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host === '0.0.0.0' ||
      host.startsWith('127.')
    );
  } catch {
    return false;
  }
}

function isOllamaTarget(url: string, provider: string): boolean {
  return url.includes('11434') || provider.toLowerCase().includes('ollama');
}

function buildHomelabSummary(snapshotPath: string): string | undefined {
  try {
    const raw = readFileSync(snapshotPath, 'utf8');
    const snap = JSON.parse(raw) as Record<string, unknown>;
    if (!snap || typeof snap !== 'object' || Array.isArray(snap)) return undefined;

    const lines: string[] = [];

    const mem = snap.memoria as Record<string, unknown> | undefined;
    if (mem && typeof mem.ram_total_mib === 'number' && typeof mem.ram_usada_mib === 'number' && mem.ram_total_mib > 0) {
      const pct = Math.round((mem.ram_usada_mib / mem.ram_total_mib) * 100);
      lines.push(`RAM: ${pct}% (${Math.round(mem.ram_usada_mib)}/${Math.round(mem.ram_total_mib)} MiB)`);
    }

    const discos = snap.discos as Array<Record<string, unknown>> | undefined;
    if (Array.isArray(discos) && discos.length > 0) {
      const diskSummary = discos
        .slice(0, 4)
        .map((d) => `${String(d.punto ?? '?')}: ${Number(d.pct ?? 0).toFixed(0)}%`)
        .join(', ');
      lines.push(`Discos: ${diskSummary}`);
    }

    const gpu = snap.gpu as Record<string, unknown> | undefined;
    if (gpu && typeof gpu.temp_c === 'number') {
      const uso = typeof gpu.uso_pct === 'number' ? `, uso ${gpu.uso_pct}%` : '';
      lines.push(`GPU: ${gpu.temp_c}°C${uso}`);
    }

    const docker = snap.docker as Record<string, unknown> | undefined;
    if (docker && typeof docker.running === 'number' && typeof docker.total === 'number') {
      const unhealthy = typeof docker.unhealthy === 'number' && docker.unhealthy > 0 ? `, unhealthy ${docker.unhealthy}` : '';
      lines.push(`Docker: ${docker.running}/${docker.total} running${unhealthy}`);
    }

    const host = snap.host as Record<string, unknown> | undefined;
    if (host && Array.isArray(host.load_avg) && host.load_avg.length > 0) {
      const load = host.load_avg
        .slice(0, 3)
        .map((v) => Number(v).toFixed(2))
        .join(' ');
      lines.push(`Load: ${load}`);
    }

    return lines.length > 0 ? lines.slice(0, 5).join('\n') : undefined;
  } catch {
    return undefined;
  }
}

function buildCompactContext(
  db: DatabaseSync,
  userId: number,
  isAdmin: boolean,
  homelabSnapshotPath: string
): string {
  const subs = (
    db
      .prepare(
        `SELECT * FROM subscriptions
         WHERE user_id = ? AND status IN ('active', 'trial')
         ORDER BY next_charge_date ASC`
      )
      .all(userId) as Record<string, unknown>[]
  ).map(toSubscription);

  const ym = currentMonthYm();
  const expenseRows = db
    .prepare(
      `SELECT * FROM expenses
       WHERE user_id = ? AND expense_date >= ? AND expense_date <= ?
       ORDER BY expense_date DESC, id DESC`
    )
    .all(userId, `${ym}-01`, `${ym}-31`) as Record<string, unknown>[];
  const monthExpenses = expenseRows.map(toQuickExpense);
  const expensesTotalEur = roundEur(monthExpenses.reduce((sum, e) => sum + e.amount_eur, 0));

  const reminders = (
    db
      .prepare(
        'SELECT * FROM reminders WHERE user_id = ? AND done = 0 ORDER BY priority DESC, due_at ASC'
      )
      .all(userId) as Record<string, unknown>[]
  ).map(toReminder);

  const noteRow = db
    .prepare('SELECT text, pinned FROM quick_notes WHERE user_id = ?')
    .get(userId) as { text?: string; pinned?: number } | undefined;
  const pinnedNote =
    noteRow && Boolean(noteRow.pinned) && typeof noteRow.text === 'string' && noteRow.text.trim()
      ? noteRow.text.trim().slice(0, 200)
      : undefined;

  const homelab = isAdmin ? buildHomelabSummary(homelabSnapshotPath) : undefined;

  const compact: {
    today: string;
    subscriptions: Array<Record<string, unknown>>;
    expenses_month: {
      ym: string;
      total_eur: number;
      count: number;
      recent: Array<Record<string, unknown>>;
    };
    reminders: Array<Record<string, unknown>>;
    quick_note?: string;
    homelab?: string;
  } = {
    today: todayYmd(),
    subscriptions: subs.slice(0, 25).map((s) => ({
      n: s.name,
      eur: s.amount_eur,
      mo: toMonthlyEquivalentEur(s.amount_eur, s.billing_cycle, s.custom_interval_days),
      c: s.billing_cycle,
      next: s.next_charge_date,
      st: s.status,
      cat: s.category ?? undefined,
    })),
    expenses_month: {
      ym,
      total_eur: expensesTotalEur,
      count: monthExpenses.length,
      recent: monthExpenses.slice(0, 10).map((e) => ({
        m: e.merchant.slice(0, 40),
        eur: e.amount_eur,
        cat: e.category,
        d: e.expense_date,
      })),
    },
    reminders: reminders.slice(0, 12).map((r) => ({
      t: r.text.slice(0, 80),
      due: r.due_at ?? undefined,
      p: r.priority,
    })),
    ...(pinnedNote ? { quick_note: pinnedNote } : {}),
    ...(homelab ? { homelab } : {}),
  };

  const MAX_BYTES = 2450;
  let serialized = JSON.stringify(compact);
  while (serialized.length > MAX_BYTES && compact.subscriptions.length > 5) {
    compact.subscriptions.pop();
    serialized = JSON.stringify(compact);
  }
  while (serialized.length > MAX_BYTES && compact.expenses_month.recent.length > 3) {
    compact.expenses_month.recent.pop();
    serialized = JSON.stringify(compact);
  }
  while (serialized.length > MAX_BYTES && compact.reminders.length > 3) {
    compact.reminders.pop();
    serialized = JSON.stringify(compact);
  }
  return serialized.slice(0, MAX_BYTES);
}

interface ResolvedAiConfig {
  primaryUrl: string;
  primaryKey: string;
  primaryModel: string;
  primaryProvider: string;
  primaryConfigured: boolean;
  fallbackUrl: string;
  fallbackKey: string;
  fallbackModel: string;
  fallbackProvider: string;
  fallbackConfigured: boolean;
  ollamaKeepAlive: string;
  homelabSnapshotPath: string;
}

function resolveAiConfig(config: AiConfig): ResolvedAiConfig {
  const primaryUrl = (config.baseUrl ?? process.env.AI_BASE_URL ?? '').trim();
  const primaryKey = (config.apiKey ?? process.env.AI_API_KEY ?? '').trim();
  const primaryModel = (config.model ?? process.env.AI_MODEL ?? 'gemini-2.5-flash').trim();
  const primaryProvider = (
    config.provider ??
    process.env.AI_PROVIDER_NAME ??
    process.env.AI_PROVIDER ??
    'gemini-free'
  ).trim();

  const fallbackUrl = (
    config.fallbackBaseUrl ??
    process.env.AI_FALLBACK_BASE_URL ??
    'http://127.0.0.1:11434/v1'
  ).trim();
  const fallbackKey = (config.fallbackApiKey ?? process.env.AI_FALLBACK_API_KEY ?? '').trim();
  const fallbackModel = (config.fallbackModel ?? process.env.AI_FALLBACK_MODEL ?? 'qwen3:4b').trim();
  const fallbackProvider = (
    config.fallbackProvider ??
    process.env.AI_FALLBACK_PROVIDER_NAME ??
    process.env.AI_FALLBACK_PROVIDER ??
    'ollama-local'
  ).trim();
  const ollamaKeepAlive = (config.ollamaKeepAlive ?? process.env.AI_OLLAMA_KEEP_ALIVE ?? '1m').trim();
  const homelabSnapshotPath = (
    config.homelabSnapshotPath ??
    process.env.HOMELAB_SNAPSHOT_PATH ??
    '/var/lib/homelab-estado/snapshot.json'
  ).trim();

  const primaryConfigured = Boolean(primaryUrl && (isLocalUrl(primaryUrl) || primaryKey.length > 0));
  const fallbackConfigured = Boolean(
    fallbackUrl && (isLocalUrl(fallbackUrl) || fallbackKey.length > 0)
  );

  return {
    primaryUrl,
    primaryKey,
    primaryModel,
    primaryProvider,
    primaryConfigured,
    fallbackUrl,
    fallbackKey,
    fallbackModel,
    fallbackProvider,
    fallbackConfigured,
    ollamaKeepAlive,
    homelabSnapshotPath,
  };
}

async function callOpenAiCompatible(
  fetchImpl: typeof fetch,
  url: string,
  apiKey: string | undefined,
  model: string,
  systemPrompt: string,
  question: string,
  extraBody?: Record<string, unknown>
): Promise<{ ok: true; answer: string } | { ok: false; status: number; message: string }> {
  const endpoint = `${url.replace(/\/+$/, '')}/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 450,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: question },
        ],
        ...extraBody,
      }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { ok: false, status: res.status, message: text || `HTTP ${res.status}` };
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawAnswer = data.choices?.[0]?.message?.content ?? '';
    const answer = stripThinkTags(rawAnswer);
    if (!answer) {
      return { ok: false, status: 502, message: 'Empty AI response' };
    }
    return { ok: true, answer };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      message: err instanceof Error ? err.message : 'Network error',
    };
  }
}

function getUsageToday(db: DatabaseSync, userId: number, dateYmd: string): number {
  const row = db
    .prepare('SELECT count FROM ai_usage WHERE user_id = ? AND date_ymd = ?')
    .get(userId, dateYmd) as { count: number } | undefined;
  return row ? Number(row.count) : 0;
}

function preparePromptAndBody(
  url: string,
  provider: string,
  model: string,
  baseSystemPrompt: string,
  ollamaKeepAlive: string
): { systemPrompt: string; extraBody?: Record<string, unknown> } {
  const isOllama = isOllamaTarget(url, provider);
  const isQwen3 = /qwen3/i.test(model);
  if (!isOllama) {
    return { systemPrompt: baseSystemPrompt };
  }
  const extraBody: Record<string, unknown> = {
    keep_alive: ollamaKeepAlive,
    ...(isQwen3 ? { think: false } : {}),
  };
  const systemPrompt = isQwen3 ? `${baseSystemPrompt}\n/no_think` : baseSystemPrompt;
  return { systemPrompt, extraBody };
}

export function createAiRoutes(db: DatabaseSync, config: AiConfig = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', requireAuth(db, ['full', 'mcp']));

  app.get('/status', (c) => {
    const auth = c.get('auth');
    const resolved = resolveAiConfig(config);
    const usedToday = getUsageToday(db, auth.user.id, todayYmd());
    const available = resolved.primaryConfigured || resolved.fallbackConfigured;

    const status: AiStatusResponse = {
      available,
      primary_configured: resolved.primaryConfigured,
      fallback_configured: resolved.fallbackConfigured,
      active_provider: resolved.primaryConfigured
        ? resolved.primaryProvider
        : resolved.fallbackConfigured
          ? resolved.fallbackProvider
          : 'none',
      active_model: resolved.primaryConfigured
        ? resolved.primaryModel
        : resolved.fallbackConfigured
          ? resolved.fallbackModel
          : '',
      usage: {
        used_today: usedToday,
        daily_limit: auth.user.ai_daily_limit,
        remaining: Math.max(0, auth.user.ai_daily_limit - usedToday),
      },
    };

    return c.json(status);
  });

  app.post('/ask', async (c) => {
    const auth = c.get('auth');
    const body = await c.req.json().catch(() => null);
    const parsed = aiAskSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid AI question payload', details: parsed.error.flatten() }, 400);
    }

    const dateYmd = todayYmd();
    const usedToday = getUsageToday(db, auth.user.id, dateYmd);

    if (usedToday >= auth.user.ai_daily_limit) {
      return c.json(
        {
          error: 'Daily AI limit reached',
          usage: {
            used_today: usedToday,
            daily_limit: auth.user.ai_daily_limit,
            remaining: 0,
          },
        },
        429
      );
    }

    const resolved = resolveAiConfig(config);
    if (!resolved.primaryConfigured && !resolved.fallbackConfigured) {
      return c.json({ error: 'No AI provider configured' }, 503);
    }

    const fetchImpl = config.fetchImpl ?? globalThis.fetch;
    const contextJson = buildCompactContext(
      db,
      auth.user.id,
      auth.user.role === 'admin',
      resolved.homelabSnapshotPath
    );
    const displayName = auth.user.username;
    const baseSystemPrompt =
      `Eres Kairos, un asistente personal. El usuario con el que hablas se llama "${displayName}". ` +
      `Cuando saludes o te dirijas a él/ella, usa su nombre ("${displayName}") y NUNCA le llames Kairos (Kairos eres tú). ` +
      'Responde en español de forma breve, directa y útil usando SOLO el JSON de contexto del usuario.\n' +
      `Contexto: ${contextJson}`;

    let usedFallback = false;
    let provider = resolved.primaryProvider;
    let model = resolved.primaryModel;
    let result: { ok: true; answer: string } | { ok: false; status: number; message: string };

    if (resolved.primaryConfigured) {
      const primaryArgs = preparePromptAndBody(
        resolved.primaryUrl,
        resolved.primaryProvider,
        resolved.primaryModel,
        baseSystemPrompt,
        resolved.ollamaKeepAlive
      );
      result = await callOpenAiCompatible(
        fetchImpl,
        resolved.primaryUrl,
        resolved.primaryKey || undefined,
        resolved.primaryModel,
        primaryArgs.systemPrompt,
        parsed.data.question,
        primaryArgs.extraBody
      );

      if (
        !result.ok &&
        resolved.fallbackConfigured &&
        (result.status === 429 ||
          result.status === 0 ||
          result.status >= 500 ||
          result.status === 401 ||
          result.status === 403)
      ) {
        usedFallback = true;
        provider = resolved.fallbackProvider;
        model = resolved.fallbackModel;
        const fallbackArgs = preparePromptAndBody(
          resolved.fallbackUrl,
          resolved.fallbackProvider,
          resolved.fallbackModel,
          baseSystemPrompt,
          resolved.ollamaKeepAlive
        );
        result = await callOpenAiCompatible(
          fetchImpl,
          resolved.fallbackUrl,
          resolved.fallbackKey || undefined,
          resolved.fallbackModel,
          fallbackArgs.systemPrompt,
          parsed.data.question,
          fallbackArgs.extraBody
        );
      }
    } else {
      // Primary external API has no API key configured -> skip directly to fallback
      usedFallback = true;
      provider = resolved.fallbackProvider;
      model = resolved.fallbackModel;
      const fallbackArgs = preparePromptAndBody(
        resolved.fallbackUrl,
        resolved.fallbackProvider,
        resolved.fallbackModel,
        baseSystemPrompt,
        resolved.ollamaKeepAlive
      );
      result = await callOpenAiCompatible(
        fetchImpl,
        resolved.fallbackUrl,
        resolved.fallbackKey || undefined,
        resolved.fallbackModel,
        fallbackArgs.systemPrompt,
        parsed.data.question,
        fallbackArgs.extraBody
      );
    }

    if (!result.ok) {
      return c.json({ error: 'AI provider unavailable', detail: result.message }, 502);
    }

    db.prepare(
      `INSERT INTO ai_usage (user_id, date_ymd, count)
       VALUES (?, ?, 1)
       ON CONFLICT(user_id, date_ymd) DO UPDATE SET count = count + 1`
    ).run(auth.user.id, dateYmd);

    const newUsedToday = usedToday + 1;
    const response: AiAskResponse = {
      answer: result.answer,
      provider,
      model,
      used_fallback: usedFallback,
      usage: {
        used_today: newUsedToday,
        daily_limit: auth.user.ai_daily_limit,
        remaining: Math.max(0, auth.user.ai_daily_limit - newUsedToday),
      },
    };

    return c.json(response);
  });

  return app;
}
