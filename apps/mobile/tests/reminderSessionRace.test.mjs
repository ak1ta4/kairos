import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import {
  isSameMobileSession,
  shouldApplyRemindersLoad,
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
});
