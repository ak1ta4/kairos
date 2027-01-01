import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

test('la sesión queda fuera del JSON y un cambio de cuenta o servidor impide publicar', async () => {
  const calls = [];
  const native = {
    writeSnapshot: async (...args) => { calls.push(args); return true; },
    clearSnapshot: async () => true,
    hasSnapshot: async () => true,
  };
  let session = 'test-session';
  let origin = 'https://test.invalid';
  const api = { getStoredToken: async () => session, getStoredServerUrl: async () => origin };
  const source = readFileSync(new URL('../src/lib/widget.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const widget = {};
  new Function('exports', 'require', js)(widget, name => {
    if (name === './api') return api;
    if (name === 'react-native') return { NativeModules: { KairosWidgetBridge: native } };
    throw new Error(name);
  });
  const snapshot = {
    updated_at: '2027-01-01',
    homelab: { online: false, cpu_load: 0, ram_pct: 0, ram_used_gb: 0, ram_total_gb: 0,
      docker_running: 0, docker_total: 0 },
    spending: { month: '2027-01', total_eur: 0, subs_count: 0, upcoming: [] },
    reminders: { feed_text: '', pending_count: 1, items: [], lock_rows: [
      { id: 8, revision: 'v1', title: 'Título\nDetalle', due_at: '2027-01-02', session, origin },
    ] },
  };
  widget.widgetSessions.set(snapshot, { session, origin });
  await widget.saveWidgetSnapshot(snapshot);
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls[0][0]).reminders.lock_rows,
    [{ id: 8, revision: 'v1', title: 'Título', due_at: '2027-01-02' }]);
  assert.ok(!calls[0][0].includes(session) && !calls[0][0].includes(origin));
  session = 'other';
  await widget.saveWidgetSnapshot(snapshot);
  session = 'test-session';
  origin = 'https://other.invalid';
  await widget.saveWidgetSnapshot(snapshot);
  origin = 'https://test.invalid';
  const refresh = widget.saveWidgetSnapshot(snapshot);
  await widget.clearWidgetSnapshot();
  await refresh;
  assert.equal(calls.length, 1);
});
