import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyReorderSuccess,
  rollbackReorderPositions,
  shouldApplyRemindersLoad,
} from '../src/lib/reminderSync.ts';

const reminder = (id, extra = {}) => ({
  id,
  user_id: 1,
  subscription_id: null,
  text: `Aviso ${id}`,
  due_at: null,
  done: false,
  show_in_feed: true,
  priority: 3,
  position: id - 1,
  created_at: '2027-01-01T10:00:00.000Z',
  updated_at: '2027-01-01T10:00:00.000Z',
  ...extra,
});

test('web protege refreshTick frente a reordenaciones en vuelo y GET obsoletos', () => {
  // Reorder in flight -> refreshTick/GET must not overwrite optimistic order.
  assert.equal(
    shouldApplyRemindersLoad({
      sessionActive: true,
      loadId: 2,
      latestLoadId: 2,
      startedVersion: 3,
      currentVersion: 3,
      reorderInFlight: 1,
    }),
    false
  );

  // GET started before reorder resolved after reorder -> discard.
  assert.equal(
    shouldApplyRemindersLoad({
      sessionActive: true,
      loadId: 1,
      latestLoadId: 1,
      startedVersion: 2,
      currentVersion: 3,
      reorderInFlight: 0,
    }),
    false
  );

  // Fresh load after reorder finishes -> apply.
  assert.equal(
    shouldApplyRemindersLoad({
      sessionActive: true,
      loadId: 3,
      latestLoadId: 3,
      startedVersion: 4,
      currentVersion: 4,
      reorderInFlight: 0,
    }),
    true
  );

  // Inactive session / unmounted -> discard.
  assert.equal(
    shouldApplyRemindersLoad({
      sessionActive: false,
      loadId: 3,
      latestLoadId: 3,
      startedVersion: 4,
      currentVersion: 4,
      reorderInFlight: 0,
    }),
    false
  );
});

test('web rollback de PUT fallido revierte solo posiciones y respeta datos más nuevos', () => {
  const previous = [
    reminder(1, { position: 0, text: 'Original 1' }),
    reminder(2, { position: 1, text: 'Original 2' }),
  ];

  // Subcase A: no concurrent update -> positions restored.
  const optimistic = [
    reminder(1, { position: 1, text: 'Original 1' }),
    reminder(2, { position: 0, text: 'Original 2' }),
  ];
  const rolledBack = rollbackReorderPositions(optimistic, previous, 2, 1);
  assert.deepEqual(
    rolledBack.map((r) => ({ id: r.id, position: r.position })),
    [
      { id: 1, position: 0 },
      { id: 2, position: 1 },
    ]
  );

  // Subcase B: local edit + new item arrived while PUT was in flight -> keep them, revert only positions.
  const withLocalUpdates = [
    reminder(1, { position: 1, text: 'Editado 1', done: true }),
    reminder(2, { position: 0, text: 'Original 2' }),
    reminder(3, { position: 2, text: 'Nuevo 3' }),
  ];
  const mergedRollback = rollbackReorderPositions(withLocalUpdates, previous, 2, 1);
  assert.deepEqual(
    mergedRollback.map((r) => ({
      id: r.id,
      position: r.position,
      text: r.text,
      done: r.done,
    })),
    [
      { id: 1, position: 0, text: 'Editado 1', done: true },
      { id: 2, position: 1, text: 'Original 2', done: false },
      { id: 3, position: 2, text: 'Nuevo 3', done: false },
    ]
  );

  // Subcase C: newer server snapshot arrived (latestServerVersion > moveVersion) -> do not revert.
  const newerServer = [
    reminder(1, { position: 0, text: 'Servidor nuevo 1' }),
    reminder(2, { position: 1, text: 'Servidor nuevo 2' }),
  ];
  assert.equal(rollbackReorderPositions(newerServer, previous, 2, 3), newerServer);
});

test('web PUT exitoso fusiona solo posiciones si hubo ediciones locales concurrentes', () => {
  const saved = [
    reminder(1, { position: 1, text: 'Viejo 1' }),
    reminder(2, { position: 0, text: 'Viejo 2' }),
  ];
  // No concurrent mutation -> replace with authoritative server list.
  assert.equal(applyReorderSuccess([reminder(1)], saved, 2, 2), saved);

  // Concurrent local edit -> keep edited text and new item, apply saved positions.
  const current = [
    reminder(1, { position: 1, text: 'Editado 1' }),
    reminder(2, { position: 0, text: 'Viejo 2' }),
    reminder(3, { position: 2, text: 'Nuevo 3' }),
  ];
  assert.deepEqual(
    applyReorderSuccess(current, saved, 2, 3).map((r) => ({
      id: r.id,
      position: r.position,
      text: r.text,
    })),
    [
      { id: 1, position: 1, text: 'Editado 1' },
      { id: 2, position: 0, text: 'Viejo 2' },
      { id: 3, position: 2, text: 'Nuevo 3' },
    ]
  );
});
