import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import {
  isSameMobileSession,
  rollbackReorderPositions,
  shouldApplyRemindersLoad,
  syncLocalNotificationsForSession,
} from '../src/lib/reminderSync.ts';

function loadTranspiled(relPath, mocks) {
  const source = readFileSync(new URL(relPath, import.meta.url), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('exports', 'module', 'require', '__DEV__', js);
  fn(
    mod.exports,
    mod,
    (id) => {
      if (id in mocks) return mocks[id];
      throw new Error(`Unexpected require: ${id}`);
    },
    false
  );
  return mod.exports;
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createAsyncStorageMock() {
  const data = new Map();
  return {
    getAllKeys: async () => Array.from(data.keys()),
    multiRemove: async (keys) => {
      for (const k of keys) data.delete(k);
    },
    getItem: async (k) => (data.has(k) ? data.get(k) : null),
    setItem: async (k, v) => {
      data.set(k, v);
    },
  };
}

function loadMobileSessionStack({ secureStoreOverrides = {} } = {}) {
  const storage = createAsyncStorageMock();
  const secureData = new Map();
  const secureStore = {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'after_first_unlock',
    getItemAsync: async (k) => (secureData.has(k) ? secureData.get(k) : null),
    setItemAsync: async (k, v) => {
      secureData.set(k, v);
    },
    deleteItemAsync: async (k) => {
      secureData.delete(k);
    },
    ...secureStoreOverrides,
  };
  const cacheMod = loadTranspiled('../src/lib/cache.ts', {
    '@react-native-async-storage/async-storage': storage,
  });
  const apiMod = loadTranspiled('../src/lib/api.ts', {
    'expo-secure-store': secureStore,
    '@react-native-async-storage/async-storage': storage,
    './cache': cacheMod,
    './notifications': { cancelScheduledNotifications: async () => {} },
    './widget': {
      widgetSessions: new WeakMap(),
      clearWidgetSnapshot: async () => {},
    },
    './widgetTitles': { widgetRows: (rows) => rows },
  });
  return { cacheMod, apiMod, secureStore, secureData };
}

test('cache descarta escrituras tardías de la sesión A tras clearAll (A -> B)', async () => {
  const { cacheMod } = loadMobileSessionStack();
  const { cache } = cacheMod;

  const epochA = cache.getEpoch();
  const remindersA = [{ id: 1, text: 'Secreto A', position: 0 }];
  await cache.setReminders(remindersA, epochA);
  assert.deepEqual(await cache.getReminders(), remindersA);

  // Logout clears synchronously and bumps epoch before async cleanup completes.
  const clearing = cache.clearAll();
  const epochB = cache.getEpoch();
  assert.notEqual(epochB, epochA);

  // Failed PUT rollback from A tries to repopulate reminders/summary/subs.
  await cache.setReminders(remindersA, epochA);
  await cache.setSummary('2027-01', { upcoming_7d: [{ id: 99 }] }, epochA);
  await cache.setSubscriptions([{ id: 99 }], epochA);
  await clearing;

  assert.equal(await cache.getReminders(), null);
  assert.equal(await cache.getSummary('2027-01'), null);
  assert.equal(await cache.getSubscriptions(), null);

  // Session B can still write normally using epochB.
  const remindersB = [{ id: 2, text: 'Aviso B', position: 0 }];
  await cache.setReminders(remindersB, epochB);
  assert.deepEqual(await cache.getReminders(), remindersB);
});

test('api impide enviar un reorder en cola de sesión A con credenciales de sesión B', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, auth: init?.headers?.Authorization ?? null, body: init?.body });
    return {
      ok: true,
      status: 200,
      json: async () => ({ reminders: [] }),
    };
  };

  try {
    const { apiMod, cacheMod } = loadMobileSessionStack();
    const { api, setStoredServerUrl, setStoredToken, getSessionSnapshot, clearSessionData } =
      apiMod;

    await setStoredServerUrl('https://avalon.example');
    await setStoredToken('token-user-A');
    const snapshotA = getSessionSnapshot();
    const epochCacheA = cacheMod.cache.getEpoch();

    // Valid move in session A uses token-user-A.
    await api.reorderReminders([1, 2], snapshotA);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].auth, 'Bearer token-user-A');

    // Logout A -> login B on the same server.
    await clearSessionData();
    await setStoredToken('token-user-B');
    const epochCacheB = cacheMod.cache.getEpoch();
    assert.notEqual(epochCacheB, epochCacheA);

    // Queued second move from A must NOT be sent with B's token.
    await assert.rejects(
      () => api.reorderReminders([2, 1], snapshotA),
      (err) => err && err.status === 409
    );
    assert.equal(calls.length, 1);

    // Session B's own move succeeds with token-user-B.
    const snapshotB = getSessionSnapshot();
    await api.reorderReminders([10, 20], snapshotB);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].auth, 'Bearer token-user-B');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('api cancela reorder si la sesión cambia durante un await previo a fetch', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, auth: init?.headers?.Authorization ?? null });
    return {
      ok: true,
      status: 200,
      json: async () => ({ reminders: [] }),
    };
  };

  const gate = createDeferred();
  let holdNextGet = false;
  const secureData = new Map();

  try {
    const { apiMod } = loadMobileSessionStack({
      secureStoreOverrides: {
        getItemAsync: async (k) => {
          if (holdNextGet) {
            holdNextGet = false;
            await gate.promise;
          }
          return secureData.has(k) ? secureData.get(k) : null;
        },
        setItemAsync: async (k, v) => {
          secureData.set(k, v);
        },
        deleteItemAsync: async (k) => {
          secureData.delete(k);
        },
      },
    });
    const { api, setStoredServerUrl, setStoredToken, getSessionSnapshot, clearSessionData } =
      apiMod;

    await setStoredServerUrl('https://avalon.example');
    await setStoredToken('token-A');
    const snapshotA = getSessionSnapshot();

    // Pause request while reading server URL / token.
    holdNextGet = true;
    const inflightA = api.reorderReminders([3, 4], snapshotA);

    // Switch session A -> B while inflightA is suspended before fetch.
    await clearSessionData();
    await setStoredToken('token-B');
    gate.resolve();

    await assert.rejects(
      () => inflightA,
      (err) => err && err.status === 409
    );
    assert.equal(calls.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('móvil descarta GET tardío tras reordenación o cambio de sesión', () => {
  const base = { userId: 1, apiEpoch: 2, cacheEpoch: 1 };
  assert.equal(isSameMobileSession(base, { ...base }, true), true);
  assert.equal(isSameMobileSession(base, { ...base }, false), false);
  assert.equal(isSameMobileSession(base, { ...base, userId: 2 }, true), false);
  assert.equal(isSameMobileSession(base, { ...base, apiEpoch: 3 }, true), false);
  assert.equal(isSameMobileSession(base, { ...base, cacheEpoch: 2 }, true), false);

  // GET started at version 4, move bumped currentVersion to 5 -> discard GET.
  assert.equal(
    shouldApplyRemindersLoad({
      sessionActive: true,
      loadId: 1,
      latestLoadId: 1,
      startedVersion: 4,
      currentVersion: 5,
      pendingReorders: 0,
    }),
    false
  );

  // GET started while a reorder is still queued/in-flight -> discard GET.
  assert.equal(
    shouldApplyRemindersLoad({
      sessionActive: true,
      loadId: 2,
      latestLoadId: 2,
      startedVersion: 5,
      currentVersion: 5,
      pendingReorders: 1,
    }),
    false
  );

  // Older load superseded by newer load -> discard.
  assert.equal(
    shouldApplyRemindersLoad({
      sessionActive: true,
      loadId: 1,
      latestLoadId: 2,
      startedVersion: 5,
      currentVersion: 5,
      pendingReorders: 0,
    }),
    false
  );

  // Fresh load in active session with no pending reorders -> apply.
  assert.equal(
    shouldApplyRemindersLoad({
      sessionActive: true,
      loadId: 2,
      latestLoadId: 2,
      startedVersion: 5,
      currentVersion: 5,
      pendingReorders: 0,
    }),
    true
  );

  // GET started DURING an in-flight PUT (startedVersion = 2 = optimistic version).
  // PUT succeeds and bumps currentVersion to 3 while pendingReorders drops to 0.
  // The stale GET must be discarded so it cannot restore the pre-PUT server order.
  assert.equal(
    shouldApplyRemindersLoad({
      sessionActive: true,
      loadId: 3,
      latestLoadId: 3,
      startedVersion: 2,
      currentVersion: 3,
      pendingReorders: 0,
    }),
    false
  );
});

test('móvil rollback de PUT fallido restaura solo posiciones y conserva altas, borrados y ediciones', () => {
  const previous = [
    { id: 1, text: 'A', done: false, position: 0 },
    { id: 2, text: 'B', done: false, position: 1 },
    { id: 3, text: 'C', done: false }, // undefined position falls back to index 2
  ];

  // Optimistic reorder moved 3 -> 0, 1 -> 1, 2 -> 2.
  // Concurrently: item 1 edited, item 2 deleted, item 4 added.
  const current = [
    { id: 3, text: 'C', done: false, position: 0 },
    { id: 1, text: 'A editado', done: true, position: 1 },
    { id: 4, text: 'Nuevo 4', done: false, position: 3 },
  ];

  const restored = rollbackReorderPositions(current, previous, 2, 1);
  assert.deepEqual(restored, [
    { id: 1, text: 'A editado', done: true, position: 0 },
    { id: 3, text: 'C', done: false, position: 2 },
    { id: 4, text: 'Nuevo 4', done: false, position: 3 },
  ]);

  // Intermediate PUT #1 succeeded (dataVersion bumped, serverLoadVersion untouched)
  // and PUT #2 failed -> serverLoadVersion (1) <= moveVersion (3), so rollback still runs.
  const plan1 = [
    { id: 2, text: 'B', done: false, position: 0 },
    { id: 1, text: 'A', done: false, position: 1 },
  ];
  const afterMove2WithEdit = [
    { id: 1, text: 'A editado', done: false, position: 0 },
    { id: 2, text: 'B', done: false, position: 1 },
  ];
  assert.deepEqual(rollbackReorderPositions(afterMove2WithEdit, plan1, 3, 1), [
    { id: 2, text: 'B', done: false, position: 0 },
    { id: 1, text: 'A editado', done: false, position: 1 },
  ]);

  // Newer server GET snapshot superseded moveVersion -> do not revert.
  assert.equal(rollbackReorderPositions(current, previous, 2, 4), current);
});

test('cache de suscripciones (calendar/expenses/subscriptions) descarta escrituras tardías A -> B', async () => {
  const { cacheMod } = loadMobileSessionStack();
  const { cache } = cacheMod;

  const epochA = cache.getEpoch();
  await cache.setCalendar('2027-01', { days: [{ day: 1, owner: 'A' }] }, epochA);
  await cache.setExpenses('2027-01', { expenses: [{ id: 1 }], total_eur: 10 }, epochA);
  await cache.setSubscriptions([{ id: 1, name: 'Sub A' }], epochA);

  const clearing = cache.clearAll();
  const epochB = cache.getEpoch();
  assert.notEqual(epochB, epochA);

  // Late responses from A must not repopulate B's cache.
  await cache.setCalendar('2027-01', { days: [{ day: 1, owner: 'A' }] }, epochA);
  await cache.setExpenses('2027-01', { expenses: [{ id: 1 }], total_eur: 10 }, epochA);
  await cache.setSubscriptions([{ id: 1, name: 'Sub A' }], epochA);
  await clearing;

  assert.equal(await cache.getCalendar('2027-01'), null);
  assert.equal(await cache.getExpenses('2027-01'), null);
  assert.equal(await cache.getSubscriptions(), null);

  // Session B writes with epochB succeed normally.
  await cache.setCalendar('2027-01', { days: [{ day: 2, owner: 'B' }] }, epochB);
  await cache.setExpenses('2027-01', { expenses: [{ id: 2 }], total_eur: 20 }, epochB);
  await cache.setSubscriptions([{ id: 2, name: 'Sub B' }], epochB);
  assert.deepEqual(await cache.getCalendar('2027-01'), { days: [{ day: 2, owner: 'B' }] });
  assert.deepEqual(await cache.getExpenses('2027-01'), {
    expenses: [{ id: 2 }],
    total_eur: 20,
  });
  assert.deepEqual(await cache.getSubscriptions(), [{ id: 2, name: 'Sub B' }]);
});

test('notifications aborta programación rezagada tras logout sin borrar avisos de B', async () => {
  const permGate = createDeferred();
  const enteredScheduleA = createDeferred();
  const scheduleGateA = createDeferred();
  let holdPerm = false;
  let holdNextSchedule = false;
  let nextId = 1;
  const active = new Map();
  const cancelledIds = [];
  let cancelAllCount = 0;

  const expoNotifications = {
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationHandler: () => {},
    getPermissionsAsync: async () => {
      if (holdPerm) {
        holdPerm = false;
        await permGate.promise;
      }
      return { granted: true };
    },
    requestPermissionsAsync: async () => ({ granted: true }),
    cancelAllScheduledNotificationsAsync: async () => {
      cancelAllCount += 1;
      active.clear();
    },
    cancelScheduledNotificationAsync: async (id) => {
      cancelledIds.push(id);
      active.delete(id);
    },
    scheduleNotificationAsync: async (req) => {
      const id = `notif-${nextId++}`;
      const body = req.content.body;
      if (holdNextSchedule) {
        holdNextSchedule = false;
        enteredScheduleA.resolve();
        await scheduleGateA.promise;
      }
      active.set(id, body);
      return id;
    },
  };

  const notifMod = loadTranspiled('../src/lib/notifications.ts', {
    'expo-notifications': expoNotifications,
  });

  const subsA = [
    {
      id: 1,
      name: 'Sub secreta A',
      amount_eur: 7.5,
      status: 'active',
      next_charge_date: '2030-01-15',
      remind_days_before: 1,
    },
  ];
  const remsA = [
    {
      id: 10,
      text: 'Recordatorio secreto A',
      done: false,
      due_at: '2030-01-10T10:00:00.000Z',
    },
  ];
  const subsB = [
    {
      id: 2,
      name: 'Sub nueva B',
      amount_eur: 19.99,
      status: 'active',
      next_charge_date: '2030-02-15',
      remind_days_before: 1,
    },
  ];
  const remsB = [
    {
      id: 20,
      text: 'Recordatorio nuevo B',
      done: false,
      due_at: '2030-02-10T10:00:00.000Z',
    },
  ];

  // Case 1: logout happens while awaiting notification permissions.
  const epochA1 = notifMod.getNotificationEpoch();
  const seqA1 = notifMod.beginNotificationSync();
  holdPerm = true;
  const run1 = notifMod.scheduleLocalNotifications(subsA, remsA, seqA1, undefined, epochA1);
  await notifMod.cancelScheduledNotifications();
  permGate.resolve();
  const res1 = await run1;
  assert.equal(res1.cancelled, true);
  assert.equal(res1.scheduledCount, 0);
  assert.equal(active.size, 0);

  // Case 2: A is mid-scheduleNotificationAsync, logout occurs, B queues its
  // own schedule in scheduleChain, then A's IPC resolves. A must cancel ONLY
  // its own ID and must NEVER call cancelAll or delete B's notifications.
  const epochA2 = notifMod.getNotificationEpoch();
  const seqA2 = notifMod.beginNotificationSync();
  holdNextSchedule = true;
  const runA = notifMod.scheduleLocalNotifications(subsA, remsA, seqA2, undefined, epochA2);
  await enteredScheduleA.promise;

  // Logout A -> login B -> B queues its notification schedule.
  await notifMod.cancelScheduledNotifications();
  const epochB = notifMod.getNotificationEpoch();
  const seqB = notifMod.beginNotificationSync();
  const runB = notifMod.scheduleLocalNotifications(subsB, remsB, seqB, undefined, epochB);

  // Now A's suspended scheduleNotificationAsync resolves with notif-1.
  scheduleGateA.resolve();
  const [resA, resB] = await Promise.all([runA, runB]);
  assert.equal(resA.cancelled, true);
  assert.equal(resA.scheduledCount, 0);
  assert.equal(resB.cancelled, undefined);
  assert.equal(resB.scheduledCount, 2);

  // Only A's own ID was cancelled by A's abort; B's notifications remain intact.
  assert.deepEqual(cancelledIds, ['notif-1']);
  const remainingBodies = Array.from(active.values());
  assert.equal(remainingBodies.length, 2);
  assert.ok(remainingBodies.some((b) => b.includes('19.99')));
  assert.ok(remainingBodies.some((b) => b.includes('Recordatorio nuevo B')));
  assert.equal(
    remainingBodies.some((b) => b.includes('7.50') || b.includes('Recordatorio secreto A')),
    false
  );
  assert.ok(cancelAllCount >= 1);

  // Case 3: isSessionValid() returning false prevents scheduling immediately.
  const res3 = await notifMod.scheduleLocalNotifications(
    subsA,
    remsA,
    notifMod.beginNotificationSync(),
    () => false,
    notifMod.getNotificationEpoch()
  );
  assert.equal(res3.cancelled, true);
  assert.equal(res3.scheduledCount, 0);
  assert.equal(active.size, 2);
});

test('SettingsScreen captura sesión antes de los GET y no programa avisos de A bajo sesión B', async () => {
  const subsGate = createDeferred();
  const remsGate = createDeferred();
  let current = { userId: 1, apiEpoch: 1, cacheEpoch: 1 };
  let notifEpoch = 1;
  let syncSeq = 0;
  let scheduleCalls = 0;

  const syncPromise = syncLocalNotificationsForSession({
    fetchSubscriptions: () => subsGate.promise,
    fetchReminders: () => remsGate.promise,
    captureSession: () => ({ ...current }),
    isSessionValid: (guard) => isSameMobileSession(guard, current, true),
    beginSyncSeq: () => ++syncSeq,
    getNotificationEpoch: () => notifEpoch,
    schedule: async () => {
      scheduleCalls += 1;
      return { permissionGranted: true, scheduledCount: 1 };
    },
  });

  // Logout A -> login B while A's GET requests are still in flight.
  current = { userId: 2, apiEpoch: 3, cacheEpoch: 2 };
  notifEpoch = 2;

  subsGate.resolve([{ id: 1, name: 'Sub A' }]);
  remsGate.resolve([{ id: 10, text: 'Aviso A' }]);

  const outcome = await syncPromise;
  assert.deepEqual(outcome, { status: 'cancelled' });
  assert.equal(scheduleCalls, 0);
});

test('desmontar SettingsScreen sin logout ni cambio de epoch completa la programación de la misma cuenta', async () => {
  const scheduleGate = createDeferred();
  let holdFirstSchedule = true;
  let mounted = true;
  const sessionState = { userId: 1, apiEpoch: 1, cacheEpoch: 1 };
  let nextId = 1;
  const active = new Map();
  const cancelledIds = [];

  const expoNotifications = {
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationHandler: () => {},
    getPermissionsAsync: async () => ({ granted: true }),
    requestPermissionsAsync: async () => ({ granted: true }),
    cancelAllScheduledNotificationsAsync: async () => {
      active.clear();
    },
    cancelScheduledNotificationAsync: async (id) => {
      cancelledIds.push(id);
      active.delete(id);
    },
    scheduleNotificationAsync: async (req) => {
      const id = `notif-${nextId++}`;
      if (holdFirstSchedule) {
        holdFirstSchedule = false;
        await scheduleGate.promise;
      }
      active.set(id, req.content.body);
      return id;
    },
  };

  const notifMod = loadTranspiled('../src/lib/notifications.ts', {
    'expo-notifications': expoNotifications,
  });

  const subs = [
    {
      id: 1,
      name: 'Sub A',
      amount_eur: 12.5,
      status: 'active',
      next_charge_date: '2030-01-15',
      remind_days_before: 1,
    },
  ];
  const rems = [
    {
      id: 10,
      text: 'Aviso A',
      done: false,
      due_at: '2030-01-10T10:00:00.000Z',
    },
  ];

  // Caller separates session validity (independent of mount) from UI updates.
  const isSessionValid = (guard) => isSameMobileSession(guard, sessionState, true);
  const isUiCurrent = (guard) => mounted && isSessionValid(guard);

  const syncPromise = syncLocalNotificationsForSession({
    fetchSubscriptions: async () => subs,
    fetchReminders: async () => rems,
    captureSession: () => ({ ...sessionState }),
    isSessionValid,
    beginSyncSeq: () => notifMod.beginNotificationSync(),
    getNotificationEpoch: () => notifMod.getNotificationEpoch(),
    schedule: (s, r, expectedSeq, checkValid, expectedSessionEpoch) =>
      notifMod.scheduleLocalNotifications(
        s,
        r,
        expectedSeq,
        checkValid,
        expectedSessionEpoch
      ),
  });

  // Wait until scheduleNotificationAsync is suspended mid-run.
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();

  // Navigate away from SettingsScreen (unmounts component), NO logout / NO epoch change.
  mounted = false;
  scheduleGate.resolve();

  const outcome = await syncPromise;
  assert.deepEqual(outcome, { status: 'scheduled', scheduledCount: 2 });
  assert.equal(cancelledIds.length, 0);
  assert.equal(active.size, 2);
  // Caller suppresses setState/Alert/Haptics because UI is unmounted.
  assert.equal(isUiCurrent(sessionState), false);
});

test('sincronización cruzada RemindersScreen vs SettingsScreen descarta GET antiguo de A sin borrar avisos de B', async () => {
  const getAGate = createDeferred();
  let nextId = 1;
  const active = new Map();
  let cancelAllCount = 0;

  const expoNotifications = {
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationHandler: () => {},
    getPermissionsAsync: async () => ({ granted: true }),
    requestPermissionsAsync: async () => ({ granted: true }),
    cancelAllScheduledNotificationsAsync: async () => {
      cancelAllCount += 1;
      active.clear();
    },
    cancelScheduledNotificationAsync: async (id) => {
      active.delete(id);
    },
    scheduleNotificationAsync: async (req) => {
      const id = `notif-${nextId++}`;
      active.set(id, req.content.body);
      return id;
    },
  };

  const notifMod = loadTranspiled('../src/lib/notifications.ts', {
    'expo-notifications': expoNotifications,
  });

  const session = { userId: 1, apiEpoch: 1, cacheEpoch: 1 };
  const isSessionValid = (guard) => isSameMobileSession(guard, session, true);

  const oldSubs = [
    {
      id: 1,
      name: 'Sub vieja',
      amount_eur: 7.25,
      status: 'active',
      next_charge_date: '2030-01-15',
      remind_days_before: 1,
    },
  ];
  const oldRems = [
    {
      id: 10,
      text: 'Aviso viejo',
      done: false,
      due_at: '2030-01-10T10:00:00.000Z',
    },
  ];
  const newSubs = [
    {
      id: 2,
      name: 'Sub actualizada',
      amount_eur: 15.0,
      status: 'active',
      next_charge_date: '2030-03-15',
      remind_days_before: 1,
    },
  ];
  const newRems = [
    {
      id: 20,
      text: 'Aviso editado nuevo',
      done: false,
      due_at: '2030-03-10T10:00:00.000Z',
    },
  ];

  // Sync A (RemindersScreen) begins and suspends on its GET.
  const sessionEpochA = notifMod.getNotificationEpoch();
  const seqA = notifMod.beginNotificationSync();
  const syncAPromise = getAGate.promise.then((subs) =>
    notifMod.scheduleLocalNotifications(
      subs,
      oldRems,
      seqA,
      () => isSessionValid(session),
      sessionEpochA
    )
  );

  // Sync B (SettingsScreen) starts via syncLocalNotificationsForSession,
  // reserves a newer syncSeq, and commits the updated list.
  const outcomeB = await syncLocalNotificationsForSession({
    fetchSubscriptions: async () => newSubs,
    fetchReminders: async () => newRems,
    captureSession: () => ({ ...session }),
    isSessionValid,
    beginSyncSeq: () => notifMod.beginNotificationSync(),
    getNotificationEpoch: () => notifMod.getNotificationEpoch(),
    schedule: (s, r, expectedSeq, checkValid, expectedSessionEpoch) =>
      notifMod.scheduleLocalNotifications(
        s,
        r,
        expectedSeq,
        checkValid,
        expectedSessionEpoch
      ),
  });
  assert.deepEqual(outcomeB, { status: 'scheduled', scheduledCount: 2 });
  const cancelAllAfterB = cancelAllCount;

  // Now Sync A's stale GET resolves with old data. Because seqA < lastCommittedSeq,
  // Sync A aborts BEFORE cancelAllScheduledNotificationsAsync or any schedule call.
  getAGate.resolve(oldSubs);
  const outcomeA = await syncAPromise;
  assert.equal(outcomeA.cancelled, true);
  assert.equal(outcomeA.scheduledCount, 0);
  assert.equal(cancelAllCount, cancelAllAfterB);

  const bodies = Array.from(active.values());
  assert.equal(bodies.length, 2);
  assert.ok(bodies.some((b) => b.includes('15.00')));
  assert.ok(bodies.some((b) => b.includes('Aviso editado nuevo')));
  assert.equal(
    bodies.some((b) => b.includes('7.25') || b.includes('Aviso viejo')),
    false
  );
});

test('iniciar sync B cuyo GET falla mientras sync A programa #1 no aborta ni borra los avisos de A', async () => {
  const enteredSchedule = createDeferred();
  const scheduleGate = createDeferred();
  let holdFirstSchedule = true;
  let nextId = 1;
  const active = new Map();
  const cancelledIds = [];

  const expoNotifications = {
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationHandler: () => {},
    getPermissionsAsync: async () => ({ granted: true }),
    requestPermissionsAsync: async () => ({ granted: true }),
    cancelAllScheduledNotificationsAsync: async () => {
      active.clear();
    },
    cancelScheduledNotificationAsync: async (id) => {
      cancelledIds.push(id);
      active.delete(id);
    },
    scheduleNotificationAsync: async (req) => {
      const id = `notif-${nextId++}`;
      if (holdFirstSchedule) {
        holdFirstSchedule = false;
        enteredSchedule.resolve();
        await scheduleGate.promise;
      }
      active.set(id, req.content.body);
      return id;
    },
  };

  const notifMod = loadTranspiled('../src/lib/notifications.ts', {
    'expo-notifications': expoNotifications,
  });

  const session = { userId: 1, apiEpoch: 1, cacheEpoch: 1 };
  const isSessionValid = (guard) => isSameMobileSession(guard, session, true);

  const subsA = [
    {
      id: 1,
      name: 'Sub A',
      amount_eur: 11.0,
      status: 'active',
      next_charge_date: '2030-01-15',
      remind_days_before: 1,
    },
  ];
  const remsA = [
    {
      id: 10,
      text: 'Aviso A #2',
      done: false,
      due_at: '2030-01-10T10:00:00.000Z',
    },
  ];

  // Sync A cancels previous notifications and suspends while scheduling #1.
  const syncAPromise = syncLocalNotificationsForSession({
    fetchSubscriptions: async () => subsA,
    fetchReminders: async () => remsA,
    captureSession: () => ({ ...session }),
    isSessionValid,
    beginSyncSeq: () => notifMod.beginNotificationSync(),
    getNotificationEpoch: () => notifMod.getNotificationEpoch(),
    schedule: (s, r, expectedSeq, checkValid, expectedSessionEpoch) =>
      notifMod.scheduleLocalNotifications(
        s,
        r,
        expectedSeq,
        checkValid,
        expectedSessionEpoch
      ),
  });

  // Wait until Sync A is definitely inside scheduleNotificationAsync for #1.
  await enteredSchedule.promise;

  // Sync B calls beginNotificationSync() (advances syncSeq, NOT sessionEpoch),
  // then its GET fails.
  await assert.rejects(() =>
    syncLocalNotificationsForSession({
      fetchSubscriptions: async () => {
        throw new Error('network down');
      },
      fetchReminders: async () => remsA,
      captureSession: () => ({ ...session }),
      isSessionValid,
      beginSyncSeq: () => notifMod.beginNotificationSync(),
      getNotificationEpoch: () => notifMod.getNotificationEpoch(),
      schedule: (s, r, expectedSeq, checkValid, expectedSessionEpoch) =>
        notifMod.scheduleLocalNotifications(
          s,
          r,
          expectedSeq,
          checkValid,
          expectedSessionEpoch
        ),
    })
  );

  // Sync A must finish scheduling BOTH #1 and #2 intact with zero cancellations.
  scheduleGate.resolve();
  const outcomeA = await syncAPromise;
  assert.deepEqual(outcomeA, { status: 'scheduled', scheduledCount: 2 });
  assert.equal(cancelledIds.length, 0);
  const bodies = Array.from(active.values());
  assert.equal(bodies.length, 2);
  assert.ok(bodies.some((b) => b.includes('11.00')));
  assert.ok(bodies.some((b) => b.includes('Aviso A #2')));
});
