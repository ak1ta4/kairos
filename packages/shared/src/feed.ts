import type { FeedResponse, Reminder, Subscription } from './types.js';
import { daysUntil } from './finance.js';

export interface FormatFeedOptions {
  maxChars?: number;
  separator?: string;
  now?: Date;
}

/**
 * Builds the single-line feed consumed by Mado notch, Arch bar, Wallpaper Engine and mobile widgets.
 */
export function buildSingleTextFeed(
  reminders: Reminder[],
  subscriptions: Subscription[],
  options: FormatFeedOptions = {}
): FeedResponse {
  const maxChars = options.maxChars ?? 140;
  const separator = options.separator ?? ' · ';
  const now = options.now ?? new Date();

  const items: FeedResponse['items'] = [];

  for (const r of reminders) {
    if (r.done || !r.show_in_feed) continue;
    items.push({
      kind: 'reminder',
      id: r.id,
      label: r.text,
      due_at: r.due_at,
      priority: r.priority,
    });
  }

  for (const s of subscriptions) {
    if (s.status !== 'active' && s.status !== 'trial') continue;
    const d = daysUntil(s.next_charge_date, now);
    if (d >= 0 && d <= Math.max(1, s.remind_days_before)) {
      const when = d === 0 ? 'hoy' : d === 1 ? 'mañana' : `en ${d}d`;
      const tag = s.status === 'trial' ? ' [Trial]' : '';
      items.push({
        kind: 'subscription',
        id: s.id,
        label: `${s.name}${tag} ${s.amount_eur.toFixed(2)}€ (${when})`,
        due_at: s.next_charge_date,
        priority: d <= 1 ? 5 : 4,
      });
    }
  }

  items.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (a.due_at && b.due_at) return a.due_at.localeCompare(b.due_at);
    if (a.due_at) return -1;
    if (b.due_at) return 1;
    return a.id - b.id;
  });

  if (items.length === 0) {
    return {
      text: 'Sin avisos pendientes',
      items: [],
      updated_at: now.toISOString(),
    };
  }

  let text = '';
  for (const item of items) {
    const candidate = text ? `${text}${separator}${item.label}` : item.label;
    if (candidate.length <= maxChars) {
      text = candidate;
    } else if (!text) {
      text = item.label.slice(0, Math.max(1, maxChars - 1)) + '…';
      break;
    } else {
      break;
    }
  }

  return {
    text,
    items,
    updated_at: now.toISOString(),
  };
}
