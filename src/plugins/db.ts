import { registerPlugin } from '@capacitor/core';

/**
 * 原生 SQLite 插件（Android 侧 Java + SQLiteOpenHelper 实现，插件名 RijiDb）。
 * TS 仓库层在原生与网页（sql.js）上跑同一套 SQL，见 src/data/driver.ts。
 * params 只允许 string | number | null，布尔/对象由调用方先转换（JSON 文本等）。
 */
export type SqlParam = string | number | null;

export interface SqlStatement {
  sql: string;
  params?: SqlParam[];
}

export interface RijiDbPlugin {
  /** 执行单条写语句（INSERT/UPDATE/DELETE/DDL 等）。 */
  exec(options: { sql: string; params?: SqlParam[] }): Promise<void>;
  /** 执行查询，rows 为列名 -> 值 的对象数组。 */
  query(options: { sql: string; params?: SqlParam[] }): Promise<{ rows: Record<string, unknown>[] }>;
  /** 批量执行（导入/清空等）；原生侧应在同一事务内执行，失败整体回滚。 */
  execBatch(options: { statements: SqlStatement[] }): Promise<void>;
}

export const RijiDb = registerPlugin<RijiDbPlugin>('RijiDb');
