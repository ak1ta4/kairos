import type { Reminder } from '../types';

export type ReminderSortMode = 'manual' | 'priority';
export type ReminderListFilter = 'pending' | 'all' | 'done';

export type PositionedReminder = Reminder & { position?: number | null };

const MONTHS_SHORT = [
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
] as const;

const MONTHS_LONG = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
] as const;

export interface CalendarDayCell {
  ymd: string;
  day: number;
}

export interface ReorderPlan<T extends Reminder> {
  reminders: T[];
  ids: number[];
}

export function isReminderSortMode(value: unknown): value is ReminderSortMode {
  return value === 'manual' || value === 'priority';
}

export function reminderSortModeStorageKey(
  serverUrl: string,
  userId: number
): string {
  const normalized = serverUrl.trim().replace(/\/+$/, '');
  return `kairos.reminderSortMode.v1:${encodeURIComponent(normalized)}:${userId}`;
}

export function formatLocalYMD(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function todayLocalYMD(now: Date = new Date()): string {
  return formatLocalYMD(now);
}

export function parseLocalYMD(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  date.setHours(12, 0, 0, 0);
  return date;
}

export function isValidLocalYMD(value: string | null | undefined): value is string {
  return parseLocalYMD(value) !== null;
}

export function shiftLocalYMD(ymd: string, days: number): string {
  const base = parseLocalYMD(ymd) ?? new Date();
  base.setDate(base.getDate() + days);
  return formatLocalYMD(base);
}

// Keeps calendar dates exact (YYYY-MM-DD stays local) while turning full ISO
// timestamps into the local calendar day they represent.
export function dueDateToLocalYMD(
  dueAt: string | null | undefined
): string | null {
  if (!dueAt) return null;
  const trimmed = dueAt.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return isValidLocalYMD(trimmed) ? trimmed : null;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return formatLocalYMD(parsed);
}

export function formatShortLocalYMD(
  ymd: string,
  referenceYMD: string = todayLocalYMD()
): string {
  const date = parseLocalYMD(ymd);
  if (!date) return ymd;
  const reference = parseLocalYMD(referenceYMD);
  const base = `${date.getDate()} ${MONTHS_SHORT[date.getMonth()]}`;
  if (reference && reference.getFullYear() !== date.getFullYear()) {
    return `${base} ${date.getFullYear()}`;
  }
  return base;
}

export function formatMonthTitle(year: number, monthIndex: number): string {
  return `${MONTHS_LONG[monthIndex] ?? ''} ${year}`.trim();
}

export function shiftMonth(
  year: number,
  monthIndex: number,
  delta: number
): { year: number; monthIndex: number } {
  const date = new Date(year, monthIndex + delta, 1);
  return { year: date.getFullYear(), monthIndex: date.getMonth() };
}

export function getCalendarMonthCells(
  year: number,
  monthIndex: number
): Array<CalendarDayCell | null> {
  const first = new Date(year, monthIndex, 1);
  const offset = (first.getDay() + 6) % 7; // Monday-first week
  const totalDays = new Date(year, monthIndex + 1, 0).getDate();
  const cells: Array<CalendarDayCell | null> = [];
  for (let i = 0; i < offset; i += 1) cells.push(null);
  for (let day = 1; day <= totalDays; day += 1) {
    cells.push({
      day,
      ymd: formatLocalYMD(new Date(year, monthIndex, day)),
    });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function manualPosition(item: Reminder, fallbackIndex: number): number {
  const position = (item as PositionedReminder).position;
  return typeof position === 'number' && Number.isFinite(position)
    ? position
    : fallbackIndex;
}

export function filterReminders<T extends Reminder>(
  reminders: T[],
  filter: ReminderListFilter
): T[] {
  if (filter === 'pending') return reminders.filter((r) => !r.done);
  if (filter === 'done') return reminders.filter((r) => r.done);
  return reminders.slice();
}

export function orderReminders<T extends Reminder>(
  reminders: T[],
  mode: ReminderSortMode
): T[] {
  const indexed = reminders.map((item, index) => ({ item, index }));
  indexed.sort((a, b) => {
    if (a.item.done !== b.item.done) return a.item.done ? 1 : -1;
    if (mode === 'priority') {
      if (b.item.priority !== a.item.priority) {
        return b.item.priority - a.item.priority;
      }
      const dueDiff = (dueDateToLocalYMD(a.item.due_at) ?? '9999').localeCompare(
        dueDateToLocalYMD(b.item.due_at) ?? '9999'
      );
      if (dueDiff !== 0) return dueDiff;
    }
    const posDiff =
      manualPosition(a.item, a.index) - manualPosition(b.item, b.index);
    if (posDiff !== 0) return posDiff;
    if (b.item.priority !== a.item.priority) {
      return b.item.priority - a.item.priority;
    }
    const dueDiff = (a.item.due_at ?? '9999').localeCompare(
      b.item.due_at ?? '9999'
    );
    if (dueDiff !== 0) return dueDiff;
    if (a.item.id !== b.item.id) return b.item.id - a.item.id;
    return a.index - b.index;
  });
  return indexed.map(({ item }) => item);
}

// Moves a reminder one visible slot in manual mode. The full order (including
// hidden-by-filter items) is reindexed and returned so PUT /reorder keeps a
// single persistent positions sequence.
export function moveReminderInOrder<T extends Reminder>(
  reminders: T[],
  visibleReminders: T[],
  id: number,
  direction: -1 | 1
): ReorderPlan<T> | null {
  const visibleIndex = visibleReminders.findIndex((r) => r.id === id);
  if (visibleIndex < 0) return null;
  return moveVisibleReminder(reminders, visibleReminders, visibleIndex, visibleIndex + direction);
}

export const defaultReminderDate = (): string | null => null;

// Refill only visible slots, so even a filter hiding intermediate rows is safe.
export function moveVisibleReminder<T extends Reminder>(
  reminders: T[], visible: T[], from: number, to: number
): ReorderPlan<T> | null {
  if (from === to || !visible[from] || !visible[to]) return null;
  const group = visible[from].done;
  if (visible.slice(Math.min(from, to), Math.max(from, to) + 1).some(r => r.done !== group)) return null;
  const full = orderReminders(reminders, 'manual');
  const ids = new Set(visible.map(r => r.id));
  const slots = full.filter(r => ids.has(r.id));
  if (slots.length !== visible.length || slots.some((r, i) => r.id !== visible[i].id)) return null;
  const [moved] = slots.splice(from, 1);
  slots.splice(to, 0, moved);
  let index = 0;
  const next = full.map(r => ids.has(r.id) ? slots[index++] : r);
  const positioned = next.map(
    (item, index) => ({ ...item, position: index } as T)
  );
  return {
    reminders: positioned,
    ids: positioned.map((item) => item.id),
  };
}
