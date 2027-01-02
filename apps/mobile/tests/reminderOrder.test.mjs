import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dueDateToLocalYMD,
  formatLocalYMD,
  formatShortLocalYMD,
  getCalendarMonthCells,
  isReminderSortMode,
  moveReminderInOrder,
  moveVisibleReminder,
  defaultReminderDate,
  orderReminders,
  reminderSortModeStorageKey,
  shiftLocalYMD,
  shiftMonth,
  todayLocalYMD,
} from '../src/lib/reminderOrder.ts';

const reminder = (id, extra = {}) => ({
  id,
  user_id: 1,
  subscription_id: null,
  text: `Aviso ${id}`,
  due_at: null,
  done: false,
  show_in_feed: true,
  priority: 3,
  created_at: '2027-01-01T10:00:00.000Z',
  updated_at: '2027-01-01T10:00:00.000Z',
  ...extra,
});

test('fechas locales exactas sin desfase UTC y fecha opcional', () => {
  assert.equal(formatLocalYMD(new Date(2027, 0, 1)), '2027-01-01');
  assert.equal(todayLocalYMD(new Date(2027, 11, 31, 23, 30)), '2027-12-31');
  assert.equal(shiftLocalYMD('2027-03-28', 1), '2027-03-29');
  assert.equal(shiftLocalYMD('2027-01-31', 1), '2027-02-01');
  assert.equal(dueDateToLocalYMD('2027-02-03'), '2027-02-03');
  assert.equal(dueDateToLocalYMD(null), null);
  assert.equal(dueDateToLocalYMD('2027-02-30'), null);
  assert.equal(formatShortLocalYMD('2027-02-03', '2027-01-01'), '3 feb');
  assert.equal(formatShortLocalYMD('2028-02-03', '2027-01-01'), '3 feb 2028');
});

test('calendario mensual empieza en lunes y navega meses', () => {
  const cells = getCalendarMonthCells(2027, 0);
  assert.equal(cells.length, 35);
  assert.deepEqual(cells.slice(0, 4), [null, null, null, null]);
  assert.equal(cells[4].ymd, '2027-01-01');
  assert.equal(cells[34].ymd, '2027-01-31');
  assert.deepEqual(shiftMonth(2027, 0, -1), { year: 2026, monthIndex: 11 });
  assert.deepEqual(shiftMonth(2027, 11, 1), { year: 2028, monthIndex: 0 });
});

test('orden automatico por prioridad y manual por posicion sin mutar', () => {
  const rows = [
    reminder(1, { priority: 5, position: 2, due_at: '2027-01-03' }),
    reminder(2, { priority: 1, position: 0, due_at: '2027-01-05' }),
    reminder(3, { priority: 3, position: 1, due_at: '2027-01-01' }),
    reminder(4, { priority: 5, position: 3, done: true }),
  ];
  assert.deepEqual(
    orderReminders(rows, 'priority').map((r) => r.id),
    [1, 3, 2, 4]
  );
  assert.deepEqual(
    orderReminders(rows, 'manual').map((r) => r.id),
    [2, 3, 1, 4]
  );
  assert.deepEqual(rows.map((r) => r.id), [1, 2, 3, 4]);
});

test('mover en modo manual reordena visibles y conserva el resto', () => {
  const rows = [
    reminder(1, { position: 0 }),
    reminder(2, { position: 1 }),
    reminder(3, { position: 2 }),
    reminder(4, { position: 3, done: true }),
  ];
  const visible = orderReminders(rows, 'manual').filter((r) => !r.done);
  const plan = moveReminderInOrder(rows, visible, 1, 1);
  assert.ok(plan);
  assert.deepEqual(plan.ids, [2, 1, 3, 4]);
  assert.deepEqual(plan.reminders.map((r) => r.position), [0, 1, 2, 3]);
  assert.equal(moveReminderInOrder(rows, visible, 3, 1), null);
  assert.equal(moveReminderInOrder(rows, visible, 1, -1), null);
  const all = orderReminders(rows, 'manual');
  assert.equal(moveReminderInOrder(rows, all, 3, 1), null);
  assert.equal(moveReminderInOrder(rows, all, 4, -1), null);
});

test('modo por usuario y servidor normalizado', () => {
  assert.ok(isReminderSortMode('manual'));
  assert.ok(isReminderSortMode('priority'));
  assert.equal(isReminderSortMode('otro'), false);
  const a = reminderSortModeStorageKey('https://kairos.example/', 7);
  const b = reminderSortModeStorageKey('https://kairos.example', 7);
  const otherUser = reminderSortModeStorageKey('https://kairos.example', 8);
  const otherServer = reminderSortModeStorageKey('https://otro.example', 7);
  assert.equal(a, b);
  assert.notEqual(a, otherUser);
  assert.notEqual(a, otherServer);
});

test('un aviso nuevo empieza sin vencimiento', () => {
  assert.equal(defaultReminderDate(), null);
});

test('arrastre entre posiciones visibles conserva huecos y grupos', () => {
  const rows = [1, 2, 3, 4, 5, 6].map(id => reminder(id, { position: id - 1, done: id >= 5 }));
  const visible = rows.filter(r => r.id !== 2 && !r.done);
  assert.deepEqual(moveVisibleReminder(rows, visible, 0, 2)?.ids, [3, 2, 4, 1, 5, 6]);
  assert.deepEqual(moveVisibleReminder(rows, visible, 2, 0)?.ids, [4, 2, 1, 3, 5, 6]);
  assert.deepEqual(moveVisibleReminder(rows, rows.slice(4), 1, 0)?.ids, [1, 2, 3, 4, 6, 5]);
  assert.equal(moveVisibleReminder(rows, rows, 0, 5), null);
  assert.equal(moveVisibleReminder(rows, rows, 0, 0), null);
  assert.equal(moveVisibleReminder(rows, rows, -1, 0), null);
});
