import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { aiAskSchema, toMonthlyEquivalentEur, type AiAskResponse } from '@kairos/shared';
import { requireAuth, type AppEnv } from '../auth.js';
import { toReminder, toSubscription } from '../db.js';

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
  fetchImpl?: typeof fetch;
}

function todayYmd(): string {
  return new Date().toISOString().slice(0, 10);
}

function buildCompactContext(db: DatabaseSync, userId: number): string {
  const subs = (
    db
      .prepare('SELECT * FROM subscriptions WHERE user_id = ? ORDER BY next_charge_date ASC')
      .all(userId) as Record<string, unknown>[]
  ).map(toSubscription);

  const reminders = (
    db
      .prepare('SELECT * FROM reminders WHERE user_id = ? AND done = 0 ORDER BY priority DESC, due_at ASC')
      .all(userId) as Record<string, unknown>[]
  ).map(toReminder);

  const compact = {
    today: todayYmd(),
    subscriptions: subs.slice(0, 30).map((s) => ({
      n: s.name,
      eur: s.amount_eur,
      mo: toMonthlyEquivalentEur(s.amount_eur, s.billing_cycle, s.custom_interval_days),
      c: s.billing_cycle,
      next: s.next_charge_date,
      st: s.status,
      cat: s.category ?? undefined,
    })),
    reminders: reminders.slice(0, 15).map((r) => ({
      t: r.text.slice(0, 80),
      due: r.due_at ?? undefined,
      p: r.priority,
    })),
  };

  let serialized = JSON.stringify(compact);
  while (serialized.length > 1950 && compact.subscriptions.length > 5) {
    compact.subscriptions.pop();
    serialized = JSON.stringify(compact);
  }
  while (serialized.length > 1950 && compact.reminders.length > 3) {
    compact.reminders.pop();
    serialized = JSON.stringify(compact);
  }
  return serialized.slice(0, 1950);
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
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 400,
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
    const answer = data.choices?.[0]?.message?.content?.trim();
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

export function createAiRoutes(db: DatabaseSync, config: AiConfig = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', requireAuth(db, ['full', 'mcp']));

  app.post('/ask', async (c) => {
    const auth = c.get('auth');
    const body = await c.req.json().catch(() => null);
    const parsed = aiAskSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid AI question payload', details: parsed.error.flatten() }, 400);
    }

    const dateYmd = todayYmd();
    const usageRow = db
      .prepare('SELECT count FROM ai_usage WHERE user_id = ? AND date_ymd = ?')
      .get(auth.user.id, dateYmd) as { count: number } | undefined;
    const usedToday = usageRow ? Number(usageRow.count) : 0;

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

    const fetchImpl = config.fetchImpl ?? globalThis.fetch;
    const primaryUrl = config.baseUrl ?? process.env.AI_BASE_URL ?? 'https://api.groq.com/openai/v1';
    const primaryKey = config.apiKey ?? process.env.AI_API_KEY;
    const primaryModel = config.model ?? process.env.AI_MODEL ?? 'llama-3.1-8b-instant';
    const primaryProvider = config.provider ?? process.env.AI_PROVIDER ?? 'primary';

    const fallbackUrl =
      config.fallbackBaseUrl ?? process.env.AI_FALLBACK_BASE_URL ?? 'http://127.0.0.1:11434/v1';
    const fallbackKey = config.fallbackApiKey ?? process.env.AI_FALLBACK_API_KEY;
    const fallbackModel = config.fallbackModel ?? process.env.AI_FALLBACK_MODEL ?? 'qwen2.5:3b';
    const fallbackProvider = config.fallbackProvider ?? process.env.AI_FALLBACK_PROVIDER ?? 'ollama';
    const ollamaKeepAlive = config.ollamaKeepAlive ?? process.env.AI_OLLAMA_KEEP_ALIVE ?? '2m';

    const contextJson = buildCompactContext(db, auth.user.id);
    const systemPrompt =
      'Eres el asistente financiero personal de Kairos. Responde de forma breve y clara usando SOLO el JSON de contexto del usuario.\n' +
      `Contexto: ${contextJson}`;

    let usedFallback = false;
    let provider = primaryProvider;
    let model = primaryModel;

    let result = await callOpenAiCompatible(
      fetchImpl,
      primaryUrl,
      primaryKey,
      primaryModel,
      systemPrompt,
      parsed.data.question
    );

    if (!result.ok && (result.status === 429 || result.status === 0 || result.status >= 500)) {
      usedFallback = true;
      provider = fallbackProvider;
      model = fallbackModel;
      const isOllama =
        fallbackUrl.includes('11434') || fallbackProvider.toLowerCase().includes('ollama');
      result = await callOpenAiCompatible(
        fetchImpl,
        fallbackUrl,
        fallbackKey,
        fallbackModel,
        systemPrompt,
        parsed.data.question,
        isOllama ? { keep_alive: ollamaKeepAlive } : undefined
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
