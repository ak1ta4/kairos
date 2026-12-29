import { z } from 'zod';

export const userRoleSchema = z.enum(['admin', 'user']);
export const billingCycleSchema = z.enum(['monthly', 'yearly', 'weekly', 'custom']);
export const subscriptionStatusSchema = z.enum(['active', 'trial', 'paused', 'cancelled']);
export const subscriptionSourceSchema = z.enum(['manual', 'email', 'csv']);
export const tokenScopeSchema = z.enum(['feed', 'mcp', 'wol', 'expense', 'full']);
export const expenseSourceSchema = z.enum(['manual', 'apple_pay', 'shortcut', 'ai']);

export const updatePreferencesSchema = z.object({
  shortcut_order: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
  pinned_shortcuts: z.array(z.string().trim().min(1).max(80)).max(32).optional(),
});

export const createExpenseSchema = z.object({
  merchant: z.string().trim().min(1).max(120),
  amount_original: z.number().positive().max(100000),
  currency: z.string().trim().toUpperCase().min(3).max(3).default('EUR'),
  amount_eur: z.number().positive().max(100000).optional(),
  category: z.string().trim().min(1).max(60).default('Otros'),
  expense_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  source: expenseSourceSchema.default('manual'),
  notes: z.string().max(500).nullable().optional(),
});

export const quickExpenseSchema = z.object({
  text: z.string().trim().min(2).max(300).optional(),
  merchant: z.string().trim().min(1).max(120).optional(),
  amount: z.union([z.number().positive(), z.string().min(1)]).optional(),
  currency: z.string().trim().toUpperCase().min(3).max(3).optional(),
  category: z.string().trim().max(60).optional(),
  expense_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  source: expenseSourceSchema.optional(),
  notes: z.string().max(500).nullable().optional(),
});

export const loginSchema = z.object({
  username: z.string().trim().min(2).max(64),
  password: z.string().min(4).max(128),
  totp_code: z.string().trim().length(6).optional(),
  device_id: z.string().trim().min(1).max(128).optional(),
  device_label: z.string().trim().min(1).max(120).optional(),
});

export const createUserSchema = z.object({
  username: z.string().trim().min(2).max(64).regex(/^[a-zA-Z0-9._-]+$/),
  password: z.string().min(8).max(128),
  role: userRoleSchema.default('user'),
  ai_daily_limit: z.number().int().min(0).max(500).default(25),
});

export const changePasswordSchema = z.object({
  current_password: z.string().min(1),
  new_password: z.string().min(8).max(128),
});

export const createSubscriptionSchema = z.object({
  name: z.string().trim().min(1).max(120),
  logo_slug: z.string().trim().max(80).nullable().optional(),
  domain: z.string().trim().max(120).nullable().optional(),
  color: z.string().trim().max(24).nullable().optional(),
  category: z.string().trim().max(60).nullable().optional(),
  amount_original: z.number().positive().max(100000),
  currency: z.string().trim().toUpperCase().min(3).max(3).default('EUR'),
  amount_eur: z.number().positive().max(100000).optional(),
  billing_cycle: billingCycleSchema.default('monthly'),
  custom_interval_days: z.number().int().min(1).max(730).nullable().optional(),
  billing_day: z.number().int().min(1).max(31).optional(),
  next_charge_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  remind_days_before: z.number().int().min(0).max(60).default(3),
  source: subscriptionSourceSchema.default('manual'),
  status: subscriptionStatusSchema.default('active'),
  notes: z.string().max(1000).nullable().optional(),
});

export const updateSubscriptionSchema = createSubscriptionSchema.partial();

export const createReminderSchema = z.object({
  text: z.string().trim().min(1).max(300),
  due_at: z.string().trim().max(40).nullable().optional(),
  done: z.boolean().optional().default(false),
  show_in_feed: z.boolean().optional().default(true),
  priority: z.number().int().min(1).max(5).optional().default(3),
  position: z.number().int().min(0).max(10000).optional(),
  subscription_id: z.number().int().positive().nullable().optional(),
});

export const updateReminderSchema = createReminderSchema.partial();

export const reorderRemindersSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(500),
});

export const createTokenSchema = z.object({
  name: z.string().trim().min(1).max(80),
  scope: tokenScopeSchema,
});

export const aiAskSchema = z.object({
  question: z.string().trim().min(2).max(1000),
});

export const importPreviewSchema = z.object({
  mode: z.enum(['csv', 'emails_json']),
  content: z.string().min(1).max(500_000),
});

export const importConfirmSchema = z.object({
  items: z.array(createSubscriptionSchema).min(1).max(200),
});
