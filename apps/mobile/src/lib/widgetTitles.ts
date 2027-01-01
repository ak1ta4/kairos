import type { Reminder } from '../types';

export function widgetTitles(rows: Reminder[]): string[] {
  const deadline = (value: string | null) => {
    if (!value) return Infinity;
    const time = Date.parse(value.length === 10 ? value + 'T00:00:00' : value);
    return Number.isFinite(time) ? time : Infinity;
  };
  return rows
    .filter(r => !r.done && r.show_in_feed && r.text.trim())
    .sort((a, b) => deadline(a.due_at) - deadline(b.due_at)
      || Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id)
    .slice(0, 2)
    .map(r => r.text.trim().split(/[\r\n]/, 1)[0].trim());
}
