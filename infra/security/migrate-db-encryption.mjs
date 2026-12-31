#!/usr/bin/env node
// Run as the service user. Only snapshot and verify support a live database.
import Database from 'better-sqlite3-multiple-ciphers';
import { createHash } from 'node:crypto';
import { serialize } from 'node:v8';
import {
  chmodSync, closeSync, constants, copyFileSync, existsSync, fsyncSync, lstatSync,
  mkdtempSync, openSync, readFileSync, renameSync, rmSync, statfsSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

process.umask(0o077);
const [mode, input, output, ...extra] = process.argv.slice(2);
if (!['encrypt', 'decrypt', 'verify', 'snapshot'].includes(mode) || !input || extra.length ||
    (mode === 'snapshot') !== Boolean(output)) {
  throw Error('Uso: migrate-db-encryption.mjs encrypt|decrypt|verify|snapshot BASE [DESTINO_SNAPSHOT]');
}
const dbPath = resolve(input);
const dir = dirname(dbPath);
const cred = process.env.CREDENTIALS_DIRECTORY;
const file = cred ? join(cred, 'kairos-db-key') : process.env.KAIROS_DB_KEY_FILE;
const key = (file ? readFileSync(file, 'utf8') : process.env.KAIROS_DB_KEY || '').trim();
if (!/^[0-9a-fA-F]{64}$/.test(key)) throw Error('Hace falta una clave de 64 hex.');
const stat = lstatSync(dbPath);
if (!stat.isFile() || !stat.size || stat.nlink !== 1) throw Error('Origen ausente, vacío o enlazado.');

function open(path, encrypted, readonly = false) {
  const db = new Database(path, { fileMustExist: true, readonly, timeout: 5000 });
  db.pragma('temp_store=MEMORY');
  if (encrypted) {
    db.pragma("cipher='sqlcipher'");
    db.pragma('legacy=4');
    db.pragma("key='" + key + "'");
  }
  return db;
}

function check(db) {
  if (db.pragma('integrity_check', { simple: true }) !== 'ok' ||
      db.pragma('foreign_key_check').length) throw Error('Integridad o relaciones incorrectas.');
  const hash = createHash('sha256');
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").pluck().all();
  if (!tables.includes('users') || !tables.includes('reminders')) throw Error('Base ajena a Kairos.');
  for (const sql of [
    'PRAGMA user_version', 'PRAGMA application_id',
    'SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name',
    ...tables.map(t => 'SELECT * FROM "' + t.replaceAll('"', '""') + '" NOT INDEXED'),
  ]) {
    hash.update(serialize(sql));
    for (const row of db.prepare(sql).safeIntegers().raw().iterate()) hash.update(serialize(row));
  }
  return hash.digest('hex');
}

function verify(path, encrypted, expected) {
  const db = open(path, encrypted, true);
  try {
    if (check(db) !== expected) throw Error('No coinciden esquema o filas.');
  } finally { db.close(); }
}

function sync(path) {
  const fd = openSync(path, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function copy(source, target) {
  copyFileSync(source, target, constants.COPYFILE_EXCL);
  chmodSync(target, 0o600);
  sync(target);
}

function snapshot(db) {
  // A checkpoint alone leaves a race with other writers. Check WAL again
  // under the SQLite writer lock and retry if a transaction got there first.
  for (let attempt = 0; attempt < 4; attempt++) {
    if (db.pragma('wal_checkpoint(TRUNCATE)')[0].busy) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (existsSync(dbPath + '-wal') && lstatSync(dbPath + '-wal').size) continue;
      const expected = check(db);
      copy(dbPath, output);
      try { verify(output, true, expected); }
      catch (e) { rmSync(output); throw e; }
      sync(dirname(output));
      return;
    } finally { db.exec('ROLLBACK'); }
  }
  throw Error('WAL ocupado. Reintentar más tarde.');
}

function convert(db, encrypt) {
  if (statfsSync('/dev/shm').type !== 0x01021994) throw Error('Se requiere tmpfs en /dev/shm.');
  if (db.pragma('wal_checkpoint(TRUNCATE)')[0].busy ||
      db.pragma('journal_mode=DELETE', { simple: true }) !== 'delete') throw Error('Base ocupada.');
  db.pragma('locking_mode=EXCLUSIVE');
  db.exec('BEGIN EXCLUSIVE; COMMIT');
  for (const suffix of ['-wal', '-shm']) {
    if (existsSync(dbPath + suffix)) throw Error('Hay auxiliares activos. Detener servicio.');
  }
  const expected = check(db);
  const work = mkdtempSync('/dev/shm/kairos-');
  const tmp = join(work, 'copy');
  const backup = mkdtempSync(join(dir, 'rollback-'));
  const saved = join(backup, 'kairos.sqlite');
  const stage = join(backup, '.stage');
  try {
    copy(dbPath, tmp);
    const target = open(tmp, !encrypt);
    try {
      if (encrypt) {
        target.pragma("cipher='sqlcipher'");
        target.pragma('legacy=4');
      }
      target.pragma("rekey='" + (encrypt ? key : '') + "'");
    } finally { target.close(); }
    verify(tmp, encrypt, expected);
    copy(encrypt ? tmp : dbPath, saved);
    verify(saved, true, expected);
    sync(backup);
    sync(dir);
    copy(encrypt ? saved : tmp, stage);
    verify(stage, encrypt, expected);
    renameSync(stage, dbPath);
    sync(dir);
    console.log('Copia cifrada verificada:', saved);
  } finally {
    rmSync(work, { recursive: true, force: true });
    rmSync(stage, { force: true });
  }
}

const src = open(dbPath, mode !== 'encrypt', mode === 'verify');
try {
  if (mode === 'verify') check(src);
  else if (mode === 'snapshot') snapshot(src);
  else convert(src, mode === 'encrypt');
  console.log(mode, 'OK');
} finally { src.close(); }
