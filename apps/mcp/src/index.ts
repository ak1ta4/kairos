#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  billingCycleSchema,
  subscriptionSourceSchema,
  subscriptionStatusSchema,
  type Subscription,
} from '@kairos/shared';

const API_URL = (process.env.KAIROS_API_URL || 'http://127.0.0.1:3080').replace(/\/+$/, '');
const MCP_TOKEN = (process.env.KAIROS_MCP_TOKEN || '').trim();

interface ApiCallOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
}

async function kairosRequest<T = unknown>(path: string, options: ApiCallOptions = {}): Promise<T> {
  if (!MCP_TOKEN) {
    throw new Error(
      'KAIROS_MCP_TOKEN is not set. Create an "mcp" scoped API token in Kairos (Settings -> API Tokens) and pass it via the KAIROS_MCP_TOKEN environment variable.',
    );
  }

  const url = `${API_URL}${path.startsWith('/') ? path : `/${path}`}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${MCP_TOKEN}`,
    Accept: 'application/json',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Could not reach Kairos API at ${API_URL}: ${message}`);
  }

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (res.status === 401) {
    throw new Error(
      'Kairos API returned 401 Unauthorized. Check that KAIROS_MCP_TOKEN is valid and has not been revoked.',
    );
  }

  if (res.status === 403) {
    const detail =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : 'Forbidden';
    throw new Error(
      `Kairos API returned 403 Forbidden (${detail}). Ensure your token has the required scope (mcp / admin for wake_pc) and is not blocked by reverse proxy rules.`,
    );
  }

  if (!res.ok) {
    const detail =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : text || res.statusText;
    throw new Error(`Kairos API error (${res.status} ${res.statusText}): ${detail}`);
  }

  return parsed as T;
}

function okResult(data: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function errorResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: `Error: ${message}`,
      },
    ],
  };
}

function extractArray<T>(payload: unknown, key: string): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (typeof payload === 'object' && payload !== null && key in payload) {
    const value = (payload as Record<string, unknown>)[key];
    if (Array.isArray(value)) return value as T[];
  }
  return [];
}

const server = new McpServer({
  name: 'kairos-mcp',
  version: '0.1.0',
});

// 1. list_subscriptions
server.tool(
  'list_subscriptions',
  'List the owner subscriptions in Kairos, optionally filtered by status.',
  {
    status: subscriptionStatusSchema.optional().describe('Optional filter: active, trial, paused, or cancelled'),
  },
  async ({ status }) => {
    try {
      const qs = status ? `?status=${encodeURIComponent(status)}` : '';
      const data = await kairosRequest(`/api/subscriptions${qs}`);
      return okResult(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

// 2. get_monthly_summary_eur
server.tool(
  'get_monthly_summary_eur',
  'Get the monthly subscription summary in EUR (cashflow, monthly equivalent, yearly projection, and breakdown by category).',
  {},
  async () => {
    try {
      const data = await kairosRequest('/api/subscriptions/summary');
      return okResult(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

// 3. get_upcoming_charges
server.tool(
  'get_upcoming_charges',
  'Get active and trial subscriptions with a charge due within the next N days (default 14).',
  {
    days: z.number().int().min(1).max(365).default(14).describe('Lookahead window in days (1-365, default 14)'),
  },
  async ({ days }) => {
    try {
      const raw = await kairosRequest<unknown>('/api/subscriptions');
      const all = extractArray<Subscription>(raw, 'subscriptions');

      const now = new Date();
      const todayYmd = now.toISOString().slice(0, 10);
      const end = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
      const endYmd = end.toISOString().slice(0, 10);

      const upcoming = all
        .filter(
          (sub) =>
            (sub.status === 'active' || sub.status === 'trial') &&
            typeof sub.next_charge_date === 'string' &&
            sub.next_charge_date >= todayYmd &&
            sub.next_charge_date <= endYmd,
        )
        .sort((a, b) => a.next_charge_date.localeCompare(b.next_charge_date));

      const total_eur = Number(
        upcoming.reduce((acc, sub) => acc + (Number(sub.amount_eur) || 0), 0).toFixed(2),
      );

      return okResult({
        window_days: days,
        from: todayYmd,
        to: endYmd,
        count: upcoming.length,
        total_eur,
        items: upcoming,
      });
    } catch (err) {
      return errorResult(err);
    }
  },
);

// 4. add_or_update_subscription
server.tool(
  'add_or_update_subscription',
  'Create a new subscription (omit id) or update an existing subscription (provide id).',
  {
    id: z.number().int().positive().optional().describe('Existing subscription ID to update. Omit to create a new one.'),
    name: z.string().trim().min(1).max(120).optional().describe('Service name (required when creating)'),
    logo_slug: z.string().trim().max(80).nullable().optional(),
    domain: z.string().trim().max(120).nullable().optional(),
    color: z.string().trim().max(24).nullable().optional(),
    category: z.string().trim().max(60).nullable().optional(),
    amount_original: z.number().positive().max(100000).optional().describe('Amount in original currency (required when creating)'),
    currency: z.string().trim().min(3).max(3).optional().describe('3-letter ISO currency code, e.g. EUR, USD'),
    amount_eur: z.number().positive().max(100000).optional().describe('Amount in EUR (auto-computed if omitted)'),
    billing_cycle: billingCycleSchema.optional().describe('monthly, yearly, weekly, or custom'),
    custom_interval_days: z.number().int().min(1).max(730).nullable().optional(),
    billing_day: z.number().int().min(1).max(31).optional(),
    next_charge_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD')
      .optional()
      .describe('Next charge date in YYYY-MM-DD (required when creating)'),
    remind_days_before: z.number().int().min(0).max(60).optional(),
    source: subscriptionSourceSchema.optional(),
    status: subscriptionStatusSchema.optional(),
    notes: z.string().max(1000).nullable().optional(),
  },
  async (input) => {
    try {
      const { id, ...fields } = input;
      const body = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));

      if (id !== undefined) {
        if (Object.keys(body).length === 0) {
          throw new Error('Provide at least one field to update.');
        }
        const data = await kairosRequest(`/api/subscriptions/${id}`, {
          method: 'PATCH',
          body,
        });
        return okResult(data);
      }

      if (!fields.name || fields.amount_original === undefined || !fields.next_charge_date) {
        throw new Error(
          'Creating a subscription requires name, amount_original, and next_charge_date (YYYY-MM-DD).',
        );
      }

      const data = await kairosRequest('/api/subscriptions', {
        method: 'POST',
        body,
      });
      return okResult(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

// 5. list_reminders
server.tool(
  'list_reminders',
  'List reminders for the owner in Kairos.',
  {
    include_done: z.boolean().optional().default(false).describe('Include completed reminders (default false)'),
  },
  async ({ include_done }) => {
    try {
      const qs = include_done ? '' : '?done=false';
      const data = await kairosRequest(`/api/reminders${qs}`);
      return okResult(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

// 6. create_reminder
server.tool(
  'create_reminder',
  'Create a new reminder in Kairos (optionally visible in the single-text feed for Mado/Arch/Wallpaper).',
  {
    text: z.string().trim().min(1).max(280).describe('Reminder text'),
    due_at: z.string().trim().max(40).nullable().optional().describe('Optional due date/time (YYYY-MM-DD or ISO)'),
    priority: z.number().int().min(1).max(5).optional().default(3).describe('Priority from 1 (low) to 5 (high)'),
    show_in_feed: z.boolean().optional().default(true).describe('Show in /api/feed/text (default true)'),
  },
  async ({ text, due_at, priority, show_in_feed }) => {
    try {
      const data = await kairosRequest('/api/reminders', {
        method: 'POST',
        body: {
          text,
          due_at: due_at ?? null,
          priority,
          show_in_feed,
        },
      });
      return okResult(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

// 7. wake_pc
server.tool(
  'wake_pc',
  'Send a Wake-on-LAN (WoL) magic packet from the homelab to wake the main PC (admin only).',
  {},
  async () => {
    try {
      const data = await kairosRequest('/api/control/wol', {
        method: 'POST',
      });
      return okResult(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('Fatal error starting @kairos/mcp:', err);
  process.exit(1);
});
