import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Run the shipped client logic against isolated native storage and transport doubles.
function start(secure, plain, keychainAvailable = true) {
  const calls = [];
  const deps = {
    'expo-secure-store': {
      async getItemAsync(k) {
        if (!keychainAvailable) throw Error('Keychain unavailable');
        return secure.get(k) ?? null;
      },
      async setItemAsync(k, v) {
        if (!keychainAvailable) throw Error('Keychain unavailable');
        secure.set(k, v);
      },
      async deleteItemAsync(k) {
        if (!keychainAvailable) throw Error('Keychain unavailable');
        secure.delete(k);
      },
    },
    '@react-native-async-storage/async-storage': {
      async getAllKeys() { return [...plain.keys()]; },
      async getItem(k) { return plain.get(k) ?? null; },
      async setItem(k, v) { plain.set(k, v); },
      async multiRemove(keys) { keys.forEach(k => plain.delete(k)); },
    },
    './notifications': { async cancelScheduledNotifications() {} },
  };
  function load(name) {
    const source = readFileSync(new URL('../../apps/mobile/src/lib/' + name + '.ts', import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    });
    const exports = {};
    runInNewContext(outputText, {
      exports, require: id => deps[id], __DEV__: false, AbortController, setTimeout, clearTimeout,
      fetch: async (url, options) => {
        calls.push({ url, options });
        return Response.json({ user: { username: 'test' }, token: 'fixture-session' });
      },
    });
    return exports;
  }
  deps['./cache'] = load('cache');
  return { ...load('api'), ...deps['./cache'], calls };
}

test('móvil sin Keychain limpia datos antiguos y usa memoria y HTTPS', async () => {
  const plain = new Map([
    ['@kairos_kv:kairos_auth_token', 'previous'], ['kairos_cache_v1:reminders', 'old'],
    ['kairos:devices:v1', 'old'], ['unrelated', 'keep'],
  ]);
  const secure = new Map();
  const client = start(secure, plain, false);
  assert.equal(await client.getStoredToken(), null);
  assert.deepEqual([...plain.keys()], ['unrelated']);
  await assert.rejects(client.api.login('http://test.invalid', 'x', 'test'));
  assert.equal(client.calls.length, 0);
  await client.api.login('https://test.invalid', 'x', 'test');
  await client.cache.setNote({ text: 'private-note' });
  assert.equal((await client.cache.getNote()).text, 'private-note');
  await client.api.getMe();
  assert.equal(client.calls[0].options.headers.Authorization, undefined);
  assert.equal(client.calls[1].options.headers.Authorization, 'Bearer fixture-session');
  assert.equal(client.calls[1].options.credentials, 'omit');
  assert.doesNotMatch(JSON.stringify([...plain]), /fixture-session|private-note/);
  assert.equal(await start(secure, plain, false).getStoredToken(), null);
  await client.api.logout();
  assert.equal(await client.cache.getNote(), null);
  assert.equal(await client.getStoredToken(), null);
});

test('móvil con Keychain solo reutiliza la sesión para su servidor', async () => {
  const plain = new Map();
  const secure = new Map([['kairos_auth_token', 'legacy-unbound']]);
  const first = start(secure, plain);
  assert.equal(await first.getStoredToken(), null);
  assert.equal(secure.has('kairos_auth_token'), false);
  await first.api.login('https://test.invalid', 'x', 'test');
  const second = start(secure, plain);
  assert.equal(await second.getStoredToken(), 'fixture-session');
  await second.cache.setDevices([{ id: 'private-device' }]);
  await second.setStoredServerUrl('https://other.invalid');
  assert.equal(await second.getStoredToken(), null);
  assert.equal(await second.cache.getDevices(), null);
  assert.equal(secure.has('kairos_session_v1'), false);
  await second.api.login('https://other.invalid', 'x', 'test');
  secure.set('kairos_server_url', 'https://test.invalid');
  assert.equal(await start(secure, plain).getStoredToken(), null);
});
