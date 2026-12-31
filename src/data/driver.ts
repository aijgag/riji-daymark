import { Capacitor } from '@capacitor/core';
import { RijiDb, type SqlParam, type SqlStatement } from '../plugins/db';

export type { SqlParam, SqlStatement };

/**
 * SQL 驱动抽象：原生走 RijiDb 插件（真 SQLite 落库），
 * 网页开发/自动测试走 sql.js（真实 SQLite WASM），仓库层跑同一套 SQL。
 */
export interface SqlDriver {
  exec(sql: string, params?: SqlParam[]): Promise<void>;
  query(sql: string, params?: SqlParam[]): Promise<Record<string, unknown>[]>;
  /** 批量执行，须原子：任一失败整体回滚（sql.js 侧用事务保证，原生侧由插件保证）。 */
  batch(statements: SqlStatement[]): Promise<void>;
}

function nativeDriver(): SqlDriver {
  return {
    async exec(sql, params) {
      await RijiDb.exec({ sql, params: params ?? [] });
    },
    async query(sql, params) {
      const { rows } = await RijiDb.query({ sql, params: params ?? [] });
      return rows;
    },
    async batch(statements) {
      await RijiDb.execBatch({
        statements: statements.map((s) => ({ sql: s.sql, params: s.params ?? [] })),
      });
    },
  };
}

const LS_KEY = 'riji-db-v1';

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  } catch {
    return false;
  }
}

export interface SqlJsDriverOptions {
  /** 显式传入 wasm 二进制（Node 测试可直接读文件传入）；不传则用 ?url 引入的地址。 */
  wasmBinary?: ArrayBuffer | Uint8Array;
  /** 是否把数据库字节持久化到 localStorage（默认：有 localStorage 就持久化）。 */
  persist?: boolean;
}

/**
 * sql.js 驱动（网页/测试）。数据库字节以 base64 存 localStorage['riji-db-v1']，
 * 每次写后保存；Node 测试环境无 localStorage 时跳过持久化（纯内存库）。
 */
export async function createSqlJsDriver(options: SqlJsDriverOptions = {}): Promise<SqlDriver> {
  const initSqlJs = (await import('sql.js')).default;
  let wasmUrl: string | undefined;
  if (!options.wasmBinary) {
    try {
      // Vite 把 wasm 作为静态资源打包，?url 拿到其地址；Node 环境此导入会失败，走 sql.js 默认定位。
      wasmUrl = (await import('sql.js/dist/sql-wasm.wasm?url')).default;
    } catch {
      wasmUrl = undefined;
    }
  }
  const SQL = await initSqlJs(
    options.wasmBinary
      ? { wasmBinary: options.wasmBinary as ArrayBuffer }
      : wasmUrl
        ? { locateFile: () => wasmUrl as string }
        : undefined,
  );

  const persist = options.persist ?? hasLocalStorage();
  let initial: Uint8Array | undefined;
  if (persist) {
    try {
      const saved = localStorage.getItem(LS_KEY);
      if (saved) initial = base64ToBytes(saved);
    } catch {
      initial = undefined; // 存档损坏则开新库，不阻断启动
    }
  }
  const db = new SQL.Database(initial);

  const save = () => {
    if (!persist) return;
    try {
      localStorage.setItem(LS_KEY, bytesToBase64(db.export()));
    } catch {
      // 配额满等情况静默失败：内存库仍可用，网页侧本就是开发/预览用途
    }
  };

  const run = (sql: string, params?: SqlParam[]) => {
    db.run(sql, params ?? []);
  };

  return {
    async exec(sql, params) {
      run(sql, params);
      save();
    },
    async query(sql, params) {
      const stmt = db.prepare(sql);
      try {
        if (params && params.length) stmt.bind(params);
        const rows: Record<string, unknown>[] = [];
        while (stmt.step()) rows.push(stmt.getAsObject() as Record<string, unknown>);
        return rows;
      } finally {
        stmt.free();
      }
    },
    async batch(statements) {
      db.run('BEGIN');
      try {
        for (const s of statements) run(s.sql, s.params);
        db.run('COMMIT');
      } catch (e) {
        try {
          db.run('ROLLBACK');
        } catch {
          /* 已无事务可回滚时忽略 */
        }
        throw e;
      }
      save();
    },
  };
}

let cached: Promise<SqlDriver> | null = null;

/** 按平台创建驱动（单例：避免网页侧多实例互相覆盖 localStorage 存档）。 */
export function createDriver(): Promise<SqlDriver> {
  if (!cached) {
    cached = Capacitor.isNativePlatform()
      ? Promise.resolve(nativeDriver())
      : createSqlJsDriver();
    // 创建失败不缓存，允许下次重试
    cached.catch(() => {
      cached = null;
    });
  }
  return cached;
}
