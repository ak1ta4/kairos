import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3-multiple-ciphers';

test('migración offline, snapshot online y vuelta con escrituras posteriores', {
  skip: process.platform !== 'linux',
}, () => {
  const dir = mkdtempSync(join(tmpdir(), 'kairos-rehearsal-'));
  const file = join(dir, 'fixture.sqlite');
  const snapshot = join(dir, 'snapshot.sqlite');
  const key = '23456789abcdef01'.repeat(4);
  const run = (mode, input, password = key, ...args) => execFileSync(process.execPath, [
    fileURLToPath(new URL('./migrate-db-encryption.mjs', import.meta.url)), mode, input, ...args,
  ], { env: { KAIROS_DB_KEY: password }, stdio: 'pipe' });
  try {
    const source = new DatabaseSync(file);
    source.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA user_version=9;
      CREATE TABLE users(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE);
      CREATE TABLE reminders(id INTEGER PRIMARY KEY, detail BLOB, owner INTEGER REFERENCES users(id));
      INSERT INTO users(name) VALUES ('usuario ficticio');
      INSERT INTO reminders VALUES (42, randomblob(512), 1);
    `);
    source.close();
    run('encrypt', file);
    const raw = readFileSync(file);
    assert.ok(!raw.includes('usuario ficticio'));
    assert.throws(() => run('decrypt', file, '0'.repeat(64)));
    assert.deepEqual(readFileSync(file), raw);
    assert.throws(() => run('encrypt', file));
    const live = new Database(file);
    live.pragma('cipher=sqlcipher');
    live.pragma('legacy=4');
    live.pragma("key='" + key + "'");
    live.pragma('journal_mode=WAL');
    live.exec("INSERT INTO users(name) VALUES ('usuario posterior')");
    run('snapshot', file, key, snapshot);
    live.close();
    for (const path of [snapshot, file]) {
      run('verify', path);
      run('decrypt', path);
      const restored = new DatabaseSync(path, { readOnly: true });
      assert.equal(restored.prepare('PRAGMA user_version').get().user_version, 9);
      assert.equal(restored.prepare('SELECT name FROM users WHERE id=2').get().name, 'usuario posterior');
      assert.equal(restored.prepare('SELECT length(detail) AS size FROM reminders').get().size, 512);
      restored.close();
    }
    for (const name of readdirSync(dir).filter(n => n.startsWith('rollback-'))) {
      run('verify', join(dir, name, 'kairos.sqlite'));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
