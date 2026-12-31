import Database from 'better-sqlite3-multiple-ciphers';

export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface StatementSync {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): RunResult;
}

export interface DatabaseOptions {
  encryptionKey?: string;
  readonly?: boolean;
  fileMustExist?: boolean;
}

export const SQLCIPHER_CIPHER = 'sqlcipher';
export const SQLCIPHER_LEGACY = 4;
const DATABASE_KEY_PATTERN = /^[0-9a-fA-F]{64}$/;

/**
 * Valida la clave maestra: exactamente 64 caracteres hexadecimales (32 bytes).
 * El mensaje de error nunca incluye el valor recibido.
 */
export function validateEncryptionKey(rawKey: string | undefined): string {
  if (rawKey === undefined) {
    throw new Error(
      'KAIROS_DB_KEY no está definida; la base de datos en disco debe abrirse cifrada.'
    );
  }
  const key = rawKey.trim();
  if (!DATABASE_KEY_PATTERN.test(key)) {
    throw new Error(
      'KAIROS_DB_KEY debe tener exactamente 64 caracteres hexadecimales (32 bytes).'
    );
  }
  return key;
}

function pragmaScalar(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    return pragmaScalar(value[0]);
  }
  if (value !== null && typeof value === 'object') {
    const first = Object.values(value as Record<string, unknown>)[0];
    return first === undefined || first === null ? undefined : String(first);
  }
  return value === undefined || value === null ? undefined : String(value);
}

/**
 * Envoltorio compatible con `node:sqlite` sobre `better-sqlite3-multiple-ciphers`.
 * En disco selecciona explícitamente SQLCipher v4 (compatible con
 * `PRAGMA cipher = 'sqlcipher'` + `PRAGMA legacy = 4` + `PRAGMA key = '<64 hex>'`)
 * y mantiene los temporales en memoria. `:memory:` se usa sin cifrado porque no
 * toca disco.
 */
export class DatabaseSync {
  private readonly inner: Database.Database;
  readonly path: string;

  constructor(dbPath: string, options: DatabaseOptions = {}) {
    const isMemory = dbPath === ':memory:';
    const key = isMemory ? undefined : validateEncryptionKey(options.encryptionKey);

    let db: Database.Database | undefined;
    try {
      db = new Database(dbPath, {
        readonly: options.readonly ?? false,
        fileMustExist: options.fileMustExist ?? false,
      });

      // Evita que SQLite escriba temporales en claro en disco.
      db.pragma('temp_store = MEMORY');

      if (!isMemory) {
        // Orden exacto para compatibilidad con bases SQLCipher v4 (legacy=4).
        db.pragma(`cipher = '${SQLCIPHER_CIPHER}'`);
        db.pragma(`legacy = ${SQLCIPHER_LEGACY}`);
        if (
          pragmaScalar(db.pragma('cipher')) !== SQLCIPHER_CIPHER ||
          pragmaScalar(db.pragma('legacy')) !== String(SQLCIPHER_LEGACY)
        ) {
          throw new Error('No se pudo activar el cifrado SQLCipher v4.');
        }

        const escapedKey = key!.replace(/'/g, "''");
        db.pragma(`key = '${escapedKey}'`);

        // Fuerza la derivación/validación de la clave y detecta bases SQLite en claro.
        db.prepare('SELECT count(*) AS count FROM sqlite_master').get();
      }
    } catch (error) {
      if (db?.open) {
        try {
          db.close();
        } catch {
          // La base ya está inutilizable; se devuelve el error saneado de abajo.
        }
      }
      if (isMemory) {
        throw error;
      }
      throw new Error(
        'No se pudo abrir la base de datos cifrada: clave incorrecta, archivo inexistente o corrupto, o base SQLite en claro sin migrar.'
      );
    }

    if (!db) {
      throw new Error('No se pudo inicializar la base de datos.');
    }
    this.inner = db;
    this.path = dbPath;
  }

  prepare(sql: string): StatementSync {
    return this.inner.prepare(sql) as unknown as StatementSync;
  }

  exec(sql: string): void {
    this.inner.exec(sql);
  }

  pragma(source: string, options?: Database.PragmaOptions): unknown {
    return this.inner.pragma(source, options);
  }

  close(): void {
    if (this.inner.open) {
      this.inner.close();
    }
  }
}
