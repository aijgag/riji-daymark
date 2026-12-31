import type { SqlDriver, SqlStatement } from './driver';
import {
  legacyDateToLogical, legacyEventDateToLogical, sleepLogicalDate,
} from './logicalDay';

/**
 * SQLite 表结构与迁移。meta 表存 schema_version，当前为 6（v2：食物分类/内置标记 + 屏幕快照三表；v3：档案/目标计划/提醒/备份存 settings；v4：训练/餐模板两表 + foods.use_count；v5：体感速记 + 健康每项数据源 + 屏幕分类锁定 + 凌晨4点逻辑日历史迁移；v6：health_days 加距离/爬升/心率/血氧列 + imported_exercise 导入锻炼表 + day_completions 完成标记表）。
 * 日期字段 TEXT 'YYYY-MM-DD'（字典序即时间序）；复杂结构（exercises/parts/stages）存 JSON 文本。
 * foods.last_used_at 为内部排序字段，不暴露在 Food 类型里。
 */
export const SCHEMA_VERSION = 6;

export const CREATE_TABLES: string[] = [
  `CREATE TABLE IF NOT EXISTS meta (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS foods (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     kcal REAL NOT NULL,
     p REAL NOT NULL,
     c REAL NOT NULL,
     f REAL NOT NULL,
     fib REAL NOT NULL,
     serving_grams REAL,
     last_grams REAL,
     last_used_at INTEGER,
     created_at INTEGER NOT NULL,
     category TEXT NOT NULL DEFAULT '我的',
     builtin INTEGER NOT NULL DEFAULT 0,
     seed_version INTEGER NOT NULL DEFAULT 0,
     user_modified INTEGER NOT NULL DEFAULT 0,
     use_count INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS meal_entries (
     id TEXT PRIMARY KEY,
     date TEXT NOT NULL,
     meal TEXT NOT NULL,
     snack_slot TEXT,
     food_id TEXT,
     food_name TEXT NOT NULL,
     grams REAL NOT NULL,
     kcal REAL NOT NULL,
     p REAL NOT NULL,
     c REAL NOT NULL,
     f REAL NOT NULL,
     fib REAL NOT NULL,
     created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS weights (
     id TEXT PRIMARY KEY,
     date TEXT NOT NULL UNIQUE,
     kg REAL NOT NULL,
     note TEXT NOT NULL DEFAULT ''
   )`,
  `CREATE TABLE IF NOT EXISTS events (
     id TEXT PRIMARY KEY,
     date TEXT NOT NULL,
     time TEXT NOT NULL DEFAULT '',
     title TEXT NOT NULL,
     detail TEXT NOT NULL DEFAULT '',
     tag TEXT NOT NULL DEFAULT '',
     feeling TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS reflections (
     date TEXT PRIMARY KEY,
     q1 TEXT NOT NULL DEFAULT '',
     q2 TEXT NOT NULL DEFAULT '',
     q3 TEXT NOT NULL DEFAULT '',
     feeling TEXT,
     updated_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS strength_sessions (
     id TEXT PRIMARY KEY,
     date TEXT NOT NULL,
     parts TEXT NOT NULL DEFAULT '[]',
     exercises TEXT NOT NULL DEFAULT '[]',
     created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS cardio_sessions (
     id TEXT PRIMARY KEY,
     date TEXT NOT NULL,
     type TEXT NOT NULL,
     minutes REAL NOT NULL,
     distance_km REAL,
     floors REAL,
     created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS health_days (
     date TEXT PRIMARY KEY,
     steps INTEGER,
     active_kcal REAL,
     sleep_minutes REAL,
     sleep_start TEXT,
     sleep_end TEXT,
     stages TEXT,
     steps_origin TEXT,
     active_origin TEXT,
     sleep_origin TEXT,
     distance_meters REAL,
     elevation_gained_meters REAL,
     resting_heart_rate REAL,
     heart_rate_min REAL,
     heart_rate_max REAL,
     heart_rate_samples INTEGER,
     spo2_avg REAL,
     spo2_min REAL,
     spo2_samples INTEGER,
     distance_origin TEXT,
     vitals_origin TEXT,
     synced_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS imported_exercise (
     id TEXT PRIMARY KEY,
     date TEXT NOT NULL,
     start_at TEXT NOT NULL,
     end_at TEXT NOT NULL,
     type TEXT NOT NULL,
     exercise_type INTEGER NOT NULL DEFAULT 0,
     minutes REAL NOT NULL,
     distance_meters REAL,
     elevation_gained_meters REAL,
     avg_speed_mps REAL,
     max_speed_mps REAL,
     active_kcal REAL,
     avg_heart_rate REAL,
     max_heart_rate REAL,
     route_points INTEGER,
     route_start TEXT,
     route_end TEXT,
     origin TEXT NOT NULL DEFAULT '',
     merged INTEGER NOT NULL DEFAULT 0,
     ignored INTEGER NOT NULL DEFAULT 0,
     synced_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS day_completions (
     date TEXT PRIMARY KEY,
     completed_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS screen_days (
     date TEXT PRIMARY KEY,
     total_minutes REAL NOT NULL,
     hours TEXT NOT NULL DEFAULT '[]',
     updated_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS screen_apps (
     date TEXT NOT NULL,
     package_name TEXT NOT NULL,
     label TEXT NOT NULL,
     category TEXT NOT NULL,
     minutes REAL NOT NULL,
     PRIMARY KEY(date, package_name)
   )`,
  `CREATE TABLE IF NOT EXISTS app_categories (
     package_name TEXT PRIMARY KEY,
     category TEXT NOT NULL,
     updated_at INTEGER NOT NULL,
     locked INTEGER NOT NULL DEFAULT 1
   )`,
  `CREATE TABLE IF NOT EXISTS strength_templates (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     parts TEXT NOT NULL DEFAULT '[]',
     exercises TEXT NOT NULL DEFAULT '[]',
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS meal_templates (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     meal TEXT NOT NULL,
     snack_slot TEXT,
     items TEXT NOT NULL DEFAULT '[]',
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS settings (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`,
];

export const CREATE_INDEXES: string[] = [
  `CREATE INDEX IF NOT EXISTS idx_meal_entries_date ON meal_entries(date)`,
  `CREATE INDEX IF NOT EXISTS idx_meal_entries_date_meal ON meal_entries(date, meal)`,
  `CREATE INDEX IF NOT EXISTS idx_weights_date ON weights(date)`,
  `CREATE INDEX IF NOT EXISTS idx_events_date ON events(date)`,
  `CREATE INDEX IF NOT EXISTS idx_strength_date ON strength_sessions(date)`,
  `CREATE INDEX IF NOT EXISTS idx_cardio_date ON cardio_sessions(date)`,
  `CREATE INDEX IF NOT EXISTS idx_foods_last_used ON foods(last_used_at)`,
  `CREATE INDEX IF NOT EXISTS idx_imported_exercise_date ON imported_exercise(date)`,
];

/** 全部业务表（clearAll / importAll 清空范围；meta 保留）。 */
export const BUSINESS_TABLES = [
  'foods',
  'meal_entries',
  'weights',
  'events',
  'reflections',
  'strength_sessions',
  'cardio_sessions',
  'health_days',
  'screen_days',
  'screen_apps',
  'app_categories',
  'strength_templates',
  'meal_templates',
  'imported_exercise',
  'day_completions',
  'settings',
] as const;

/**
 * v4 -> v5 历史数据逻辑日迁移（凌晨 4 点切）：
 * - 饮食/力量/有氧：按 created_at 真实时刻判定，00:00–03:59 且落库日=日历日则归前一天；
 * - 事件：按 time 判定；反思：按 updated_at 判定，撞日则合并（已有内容优先、空缺补齐）；
 * - 睡眠：按起床时刻逻辑日搬移睡眠字段，步数/热量留在原日（无时刻信息不臆测）；
 * - 体重/屏幕历史快照无可靠时刻信息，不迁移（屏幕近 7 天会在下次同步按逻辑日重算覆盖）。
 * 全部语句同批次原子执行；只在版本 <5 时跑一次。
 */
async function logicalDayMigration(driver: SqlDriver): Promise<SqlStatement[]> {
  const out: SqlStatement[] = [];
  const str = (v: unknown) => (v == null ? '' : String(v));
  const num = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0));

  for (const table of ['meal_entries', 'strength_sessions', 'cardio_sessions']) {
    const rows = await driver.query(`SELECT id, date, created_at FROM ${table}`);
    for (const r of rows) {
      const next = legacyDateToLogical(str(r.date), num(r.created_at));
      if (next !== str(r.date)) {
        out.push({ sql: `UPDATE ${table} SET date=? WHERE id=?`, params: [next, str(r.id)] });
      }
    }
  }
  const eventRows = await driver.query(`SELECT id, date, time FROM events`);
  for (const r of eventRows) {
    const next = legacyEventDateToLogical(str(r.date), str(r.time));
    if (next !== str(r.date)) {
      out.push({ sql: `UPDATE events SET date=? WHERE id=?`, params: [next, str(r.id)] });
    }
  }
  // 反思撞日合并：先全量读出，在内存里合并后整表重写受影响日期
  const reflRows = await driver.query(`SELECT date, q1, q2, q3, updated_at FROM reflections`);
  const byDate = new Map<string, { q1: string; q2: string; q3: string; updatedAt: number }>();
  let reflChanged = false;
  for (const r of reflRows) {
    const date = str(r.date);
    const next = legacyDateToLogical(date, num(r.updated_at));
    if (next !== date) reflChanged = true;
    const cur = byDate.get(next);
    const incoming = { q1: str(r.q1), q2: str(r.q2), q3: str(r.q3), updatedAt: num(r.updated_at) };
    if (!cur) byDate.set(next, incoming);
    else {
      // 原属该日的内容优先（先到者若是迁移来的则后到原属者覆盖空缺与冲突）
      const merged = {
        q1: incoming.q1 || cur.q1, q2: incoming.q2 || cur.q2,
        q3: incoming.q3 || cur.q3, updatedAt: Math.max(cur.updatedAt, incoming.updatedAt),
      };
      // 若 incoming 是迁移来的（next!==date），冲突时保留 cur
      byDate.set(next, next !== date
        ? { q1: cur.q1 || incoming.q1, q2: cur.q2 || incoming.q2,
            q3: cur.q3 || incoming.q3, updatedAt: merged.updatedAt }
        : merged);
    }
  }
  if (reflChanged) {
    out.push({ sql: `DELETE FROM reflections` });
    for (const [date, r] of byDate) {
      out.push({
        sql: `INSERT INTO reflections(date,q1,q2,q3,updated_at) VALUES(?,?,?,?,?)`,
        params: [date, r.q1, r.q2, r.q3, r.updatedAt],
      });
    }
  }
  // 睡眠搬移：起床逻辑日 != 落库日时，把睡眠字段搬到目标日（目标已有更长睡眠则保留目标）
  const healthRows = await driver.query(
    `SELECT date, sleep_minutes, sleep_start, sleep_end, stages, synced_at FROM health_days
     WHERE sleep_end IS NOT NULL`);
  const sleepByDate = new Map<string, number>();
  for (const r of healthRows) sleepByDate.set(str(r.date), num(r.sleep_minutes));
  for (const r of healthRows) {
    const date = str(r.date);
    const target = sleepLogicalDate(str(r.sleep_end) || null);
    if (!target || target === date) continue;
    const minutes = num(r.sleep_minutes);
    out.push({
      sql: `UPDATE health_days SET sleep_minutes=NULL, sleep_start=NULL,
              sleep_end=NULL, stages=NULL WHERE date=?`,
      params: [date],
    });
    if ((sleepByDate.get(target) ?? -1) < minutes) {
      out.push({
        sql: `INSERT INTO health_days(date,sleep_minutes,sleep_start,sleep_end,stages,synced_at)
              VALUES(?,?,?,?,?,?)
              ON CONFLICT(date) DO UPDATE SET sleep_minutes=excluded.sleep_minutes,
                sleep_start=excluded.sleep_start, sleep_end=excluded.sleep_end,
                stages=excluded.stages`,
        params: [target, minutes, str(r.sleep_start) || null, str(r.sleep_end) || null,
          r.stages == null ? null : str(r.stages), num(r.synced_at)],
      });
      sleepByDate.set(target, minutes);
    }
  }
  return out;
}

/**
 * 建表 + 迁移到当前版本。幂等，可每次启动调用。
 * 未来版本在此按 current 逐级升级；高于当前版本（旧 App 打开新库）直接抛错，避免写坏数据。
 */
export async function ensureSchema(driver: SqlDriver): Promise<void> {
  await driver.exec(CREATE_TABLES[0]); // meta 先行，才能读版本
  const rows = await driver.query(`SELECT value FROM meta WHERE key = 'schema_version'`);
  const current = rows.length ? Number(rows[0].value) || 0 : 0;
  if (current > SCHEMA_VERSION) {
    throw new Error(`数据库版本 ${current} 高于本 App 支持的 ${SCHEMA_VERSION}，请升级 App`);
  }
  if (current < SCHEMA_VERSION) {
    // 先建齐缺失的表（迁移查询要读它们），再加列+迁移+写版本号（同一批次原子）
    await driver.batch([
      ...CREATE_TABLES.slice(1).map((sql) => ({ sql })),
      ...CREATE_INDEXES.map((sql) => ({ sql })),
    ]);
    const statements: SqlStatement[] = [];
    if (current >= 1) {
      // 旧库加列（新表已由 CREATE IF NOT EXISTS 建好）。
      // SQLite 无 ADD COLUMN IF NOT EXISTS，先查 pragma 再决定。
      const addCols: [string, string, string][] = [
        ['foods', 'category', `ALTER TABLE foods ADD COLUMN category TEXT NOT NULL DEFAULT '我的'`],
        ['foods', 'builtin', `ALTER TABLE foods ADD COLUMN builtin INTEGER NOT NULL DEFAULT 0`],
        ['foods', 'seed_version', `ALTER TABLE foods ADD COLUMN seed_version INTEGER NOT NULL DEFAULT 0`],
        ['foods', 'user_modified', `ALTER TABLE foods ADD COLUMN user_modified INTEGER NOT NULL DEFAULT 0`],
        ['foods', 'use_count', `ALTER TABLE foods ADD COLUMN use_count INTEGER NOT NULL DEFAULT 0`],
        ['events', 'feeling', `ALTER TABLE events ADD COLUMN feeling TEXT`],
        ['reflections', 'feeling', `ALTER TABLE reflections ADD COLUMN feeling TEXT`],
        ['health_days', 'steps_origin', `ALTER TABLE health_days ADD COLUMN steps_origin TEXT`],
        ['health_days', 'active_origin', `ALTER TABLE health_days ADD COLUMN active_origin TEXT`],
        ['health_days', 'sleep_origin', `ALTER TABLE health_days ADD COLUMN sleep_origin TEXT`],
        // v6：小米十项健康新列（旧行默认 NULL）；imported_exercise/day_completions
        // 两张新表由上面的 CREATE TABLE IF NOT EXISTS 建好，v5->v6 与全新库一致。
        ['health_days', 'distance_meters', `ALTER TABLE health_days ADD COLUMN distance_meters REAL`],
        ['health_days', 'elevation_gained_meters', `ALTER TABLE health_days ADD COLUMN elevation_gained_meters REAL`],
        ['health_days', 'resting_heart_rate', `ALTER TABLE health_days ADD COLUMN resting_heart_rate REAL`],
        ['health_days', 'heart_rate_min', `ALTER TABLE health_days ADD COLUMN heart_rate_min REAL`],
        ['health_days', 'heart_rate_max', `ALTER TABLE health_days ADD COLUMN heart_rate_max REAL`],
        ['health_days', 'heart_rate_samples', `ALTER TABLE health_days ADD COLUMN heart_rate_samples INTEGER`],
        ['health_days', 'spo2_avg', `ALTER TABLE health_days ADD COLUMN spo2_avg REAL`],
        ['health_days', 'spo2_min', `ALTER TABLE health_days ADD COLUMN spo2_min REAL`],
        ['health_days', 'spo2_samples', `ALTER TABLE health_days ADD COLUMN spo2_samples INTEGER`],
        ['health_days', 'distance_origin', `ALTER TABLE health_days ADD COLUMN distance_origin TEXT`],
        ['health_days', 'vitals_origin', `ALTER TABLE health_days ADD COLUMN vitals_origin TEXT`],
        ['app_categories', 'locked', `ALTER TABLE app_categories ADD COLUMN locked INTEGER NOT NULL DEFAULT 1`],
      ];
      const colsByTable = new Map<string, Set<string>>();
      for (const [table, name, sql] of addCols) {
        if (!colsByTable.has(table)) {
          const cols = await driver.query(`PRAGMA table_info(${table})`);
          colsByTable.set(table, new Set(cols.map((r) => String(r.name))));
        }
        if (!colsByTable.get(table)!.has(name)) statements.push({ sql });
      }
    }
    if (current >= 1 && current < 5) {
      statements.push(...await logicalDayMigration(driver));
    }
    statements.push({
      sql: `INSERT INTO meta(key, value) VALUES('schema_version', ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      params: [String(SCHEMA_VERSION)],
    });
    await driver.batch(statements);
  }
}
