import type { SqlDriver, SqlStatement } from './driver';
import { BUSINESS_TABLES, SCHEMA_VERSION, ensureSchema } from './schema';
import { sortFoods } from './history';
import { customGoals } from './goals';
import { searchRecords, type SearchHit } from './search';
import { BUILTIN_FOODS, FOOD_SEED_VERSION, builtinFoodId } from './foods-seed';
import {
  legacyDateToLogical, legacyEventDateToLogical, sleepLogicalDate,
} from './logicalDay';
import {
  DEFAULT_BACKUP,
  DEFAULT_GOALS,
  DEFAULT_LEDGER,
  DEFAULT_PROFILE,
  DEFAULT_REMINDER,
  EMPTY_HEALTH_VITALS,
  SCREEN_CATEGORIES,
  type ActivityLevel,
  type Aim,
  type AppCategoryOverride,
  type BackupSettings,
  type CardioSession,
  type DayCompletion,
  type EventEntry,
  type Feeling,
  type ExportData,
  type Food,
  type GoalPlan,
  type Goals,
  type HealthDay,
  type ImportedExercise,
  type LedgerSettings,
  type MealEntry,
  type MealType,
  type Profile,
  type Reflection,
  type ReminderSettings,
  type ScreenCategory,
  type MealTemplate,
  type ScreenDay,
  type SnackSlot,
  type StrengthTemplate,
  type StrengthSession,
  type WeightEntry,
} from './types';

export function newId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  // 兜底：时间 + 随机数拼 UUID 形状（老 WebView 无 randomUUID 时）
  const hex = (n: number) =>
    Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${(8 + Math.floor(Math.random() * 4)).toString(16)}${hex(3)}-${hex(12)}`;
}

// ---- 行映射小工具（驱动返回 unknown，统一在此收窄）----
type Row = Record<string, unknown>;
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0));
const numOrNull = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v);
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const strOrNull = (v: unknown): string | null =>
  v === null || v === undefined ? null : String(v);
function parseJson<T>(v: unknown, fallback: T): T {
  if (v === null || v === undefined) return fallback;
  if (typeof v !== 'string') return v as T;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
}

const MEAL_ORDER = `CASE meal WHEN 'breakfast' THEN 0 WHEN 'lunch' THEN 1 WHEN 'dinner' THEN 2 ELSE 3 END`;

function rowToFood(r: Row): Food {
  return {
    id: str(r.id), name: str(r.name),
    kcal: num(r.kcal), p: num(r.p), c: num(r.c), f: num(r.f), fib: num(r.fib),
    servingGrams: numOrNull(r.serving_grams), lastGrams: numOrNull(r.last_grams),
    category: str(r.category) || '我的',
    builtin: num(r.builtin) !== 0,
    seedVersion: num(r.seed_version),
    userModified: num(r.user_modified) !== 0,
    useCount: num(r.use_count),
    lastUsedAt: numOrNull(r.last_used_at),
    createdAt: num(r.created_at),
  };
}
function rowToEntry(r: Row): MealEntry {
  return {
    id: str(r.id), date: str(r.date), meal: str(r.meal) as MealType,
    snackSlot: strOrNull(r.snack_slot) as SnackSlot | null,
    foodId: strOrNull(r.food_id), foodName: str(r.food_name), grams: num(r.grams),
    kcal: num(r.kcal), p: num(r.p), c: num(r.c), f: num(r.f), fib: num(r.fib),
    createdAt: num(r.created_at),
  };
}
function rowToWeight(r: Row): WeightEntry {
  return { id: str(r.id), date: str(r.date), kg: num(r.kg), note: str(r.note) };
}
const toFeeling = (v: unknown): Feeling | null =>
  v === 'good' || v === 'ok' || v === 'bad' ? v : null;
function rowToEvent(r: Row): EventEntry {
  return {
    id: str(r.id), date: str(r.date), time: str(r.time),
    title: str(r.title), detail: str(r.detail), tag: str(r.tag),
    feeling: toFeeling(r.feeling),
  };
}
function rowToReflection(r: Row): Reflection {
  return {
    date: str(r.date), q1: str(r.q1), q2: str(r.q2), q3: str(r.q3),
    feeling: toFeeling(r.feeling),
    updatedAt: num(r.updated_at),
  };
}
function rowToStrength(r: Row): StrengthSession {
  return {
    id: str(r.id), date: str(r.date),
    parts: parseJson<string[]>(r.parts, []),
    exercises: parseJson<StrengthSession['exercises']>(r.exercises, []),
    createdAt: num(r.created_at),
  };
}
function rowToCardio(r: Row): CardioSession {
  return {
    id: str(r.id), date: str(r.date), type: str(r.type), minutes: num(r.minutes),
    distanceKm: numOrNull(r.distance_km), floors: numOrNull(r.floors),
    createdAt: num(r.created_at),
  };
}
function rowToHealth(r: Row): HealthDay {
  return {
    date: str(r.date), steps: numOrNull(r.steps), activeKcal: numOrNull(r.active_kcal),
    sleepMinutes: numOrNull(r.sleep_minutes),
    sleepStart: strOrNull(r.sleep_start), sleepEnd: strOrNull(r.sleep_end),
    stages: parseJson<HealthDay['stages']>(r.stages, null),
    stepsOrigin: strOrNull(r.steps_origin),
    activeOrigin: strOrNull(r.active_origin),
    sleepOrigin: strOrNull(r.sleep_origin),
    distanceMeters: numOrNull(r.distance_meters),
    elevationGainedMeters: numOrNull(r.elevation_gained_meters),
    restingHeartRate: numOrNull(r.resting_heart_rate),
    heartRateMin: numOrNull(r.heart_rate_min),
    heartRateMax: numOrNull(r.heart_rate_max),
    heartRateSamples: numOrNull(r.heart_rate_samples),
    spo2Avg: numOrNull(r.spo2_avg),
    spo2Min: numOrNull(r.spo2_min),
    spo2Samples: numOrNull(r.spo2_samples),
    distanceOrigin: strOrNull(r.distance_origin),
    vitalsOrigin: strOrNull(r.vitals_origin),
    syncedAt: num(r.synced_at),
  };
}

function rowToImported(r: Row): ImportedExercise {
  return {
    id: str(r.id), date: str(r.date),
    start: str(r.start_at), end: str(r.end_at),
    type: str(r.type), exerciseType: num(r.exercise_type),
    minutes: num(r.minutes),
    distanceMeters: numOrNull(r.distance_meters),
    elevationGainedMeters: numOrNull(r.elevation_gained_meters),
    avgSpeedMps: numOrNull(r.avg_speed_mps),
    maxSpeedMps: numOrNull(r.max_speed_mps),
    activeKcal: numOrNull(r.active_kcal),
    avgHeartRate: numOrNull(r.avg_heart_rate),
    maxHeartRate: numOrNull(r.max_heart_rate),
    routePoints: numOrNull(r.route_points),
    routeStart: strOrNull(r.route_start),
    routeEnd: strOrNull(r.route_end),
    origin: str(r.origin),
    merged: num(r.merged) !== 0,
    ignored: num(r.ignored) !== 0,
    syncedAt: num(r.synced_at),
  };
}

function rowToDayCompletion(r: Row): DayCompletion {
  return { date: str(r.date), completedAt: num(r.completed_at) };
}

function rowToStrengthTemplate(r: Row): StrengthTemplate {
  return {
    id: str(r.id), name: str(r.name),
    parts: parseJson<string[]>(r.parts, []),
    exercises: parseJson<StrengthTemplate['exercises']>(r.exercises, []),
    createdAt: num(r.created_at), updatedAt: num(r.updated_at),
  };
}
function rowToMealTemplate(r: Row): MealTemplate {
  return {
    id: str(r.id), name: str(r.name),
    meal: str(r.meal) as MealType,
    snackSlot: strOrNull(r.snack_slot) as SnackSlot | null,
    items: parseJson<MealTemplate['items']>(r.items, []),
    createdAt: num(r.created_at), updatedAt: num(r.updated_at),
  };
}

// ---- 插入语句构造（add* 与 importAll 共用，保证列序一致）----
const foodInsert = (f: Food, lastUsedAt?: number | null): SqlStatement => ({
  sql: `INSERT INTO foods(id,name,kcal,p,c,f,fib,serving_grams,last_grams,last_used_at,created_at,
          category,builtin,seed_version,user_modified,use_count)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  params: [f.id, f.name, f.kcal, f.p, f.c, f.f, f.fib, f.servingGrams, f.lastGrams,
    lastUsedAt !== undefined ? lastUsedAt : f.lastUsedAt,
    f.createdAt, f.category, f.builtin ? 1 : 0, f.seedVersion, f.userModified ? 1 : 0,
    f.useCount],
});
const strengthTemplateInsert = (t: StrengthTemplate): SqlStatement => ({
  sql: `INSERT INTO strength_templates(id,name,parts,exercises,created_at,updated_at)
        VALUES(?,?,?,?,?,?)`,
  params: [t.id, t.name, JSON.stringify(t.parts), JSON.stringify(t.exercises),
    t.createdAt, t.updatedAt],
});
const mealTemplateInsert = (t: MealTemplate): SqlStatement => ({
  sql: `INSERT INTO meal_templates(id,name,meal,snack_slot,items,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?)`,
  params: [t.id, t.name, t.meal, t.snackSlot, JSON.stringify(t.items),
    t.createdAt, t.updatedAt],
});
const entryInsert = (e: MealEntry): SqlStatement => ({
  sql: `INSERT INTO meal_entries(id,date,meal,snack_slot,food_id,food_name,grams,kcal,p,c,f,fib,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  params: [e.id, e.date, e.meal, e.snackSlot, e.foodId, e.foodName, e.grams, e.kcal, e.p, e.c, e.f, e.fib, e.createdAt],
});
const weightInsert = (w: WeightEntry): SqlStatement => ({
  sql: `INSERT INTO weights(id,date,kg,note) VALUES(?,?,?,?)`,
  params: [w.id, w.date, w.kg, w.note],
});
const eventInsert = (e: EventEntry): SqlStatement => ({
  sql: `INSERT INTO events(id,date,time,title,detail,tag,feeling) VALUES(?,?,?,?,?,?,?)`,
  params: [e.id, e.date, e.time, e.title, e.detail, e.tag, e.feeling ?? null],
});
const reflectionInsert = (r: Reflection): SqlStatement => ({
  sql: `INSERT INTO reflections(date,q1,q2,q3,feeling,updated_at) VALUES(?,?,?,?,?,?)`,
  params: [r.date, r.q1, r.q2, r.q3, r.feeling ?? null, r.updatedAt],
});
const strengthInsert = (s: StrengthSession): SqlStatement => ({
  sql: `INSERT INTO strength_sessions(id,date,parts,exercises,created_at) VALUES(?,?,?,?,?)`,
  params: [s.id, s.date, JSON.stringify(s.parts), JSON.stringify(s.exercises), s.createdAt],
});
const cardioInsert = (s: CardioSession): SqlStatement => ({
  sql: `INSERT INTO cardio_sessions(id,date,type,minutes,distance_km,floors,created_at)
        VALUES(?,?,?,?,?,?,?)`,
  params: [s.id, s.date, s.type, s.minutes, s.distanceKm, s.floors, s.createdAt],
});
/**
 * 健康日 upsert：null 不覆盖已有非空（任一字段同口径，含 2.0.0 新字段）——
 * 分项同步（先步数后心率）互不擦除。来源列随其数值走：数值为空时保留旧来源。
 */
const healthUpsert = (d: HealthDay): SqlStatement => ({
  sql: `INSERT INTO health_days(date,steps,active_kcal,sleep_minutes,sleep_start,sleep_end,stages,
          steps_origin,active_origin,sleep_origin,
          distance_meters,elevation_gained_meters,resting_heart_rate,
          heart_rate_min,heart_rate_max,heart_rate_samples,
          spo2_avg,spo2_min,spo2_samples,distance_origin,vitals_origin,synced_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(date) DO UPDATE SET
          steps=COALESCE(excluded.steps, health_days.steps),
          active_kcal=COALESCE(excluded.active_kcal, health_days.active_kcal),
          sleep_minutes=COALESCE(excluded.sleep_minutes, health_days.sleep_minutes),
          sleep_start=COALESCE(excluded.sleep_start, health_days.sleep_start),
          sleep_end=COALESCE(excluded.sleep_end, health_days.sleep_end),
          stages=COALESCE(excluded.stages, health_days.stages),
          distance_meters=COALESCE(excluded.distance_meters, health_days.distance_meters),
          elevation_gained_meters=COALESCE(excluded.elevation_gained_meters, health_days.elevation_gained_meters),
          resting_heart_rate=COALESCE(excluded.resting_heart_rate, health_days.resting_heart_rate),
          heart_rate_min=COALESCE(excluded.heart_rate_min, health_days.heart_rate_min),
          heart_rate_max=COALESCE(excluded.heart_rate_max, health_days.heart_rate_max),
          heart_rate_samples=COALESCE(excluded.heart_rate_samples, health_days.heart_rate_samples),
          spo2_avg=COALESCE(excluded.spo2_avg, health_days.spo2_avg),
          spo2_min=COALESCE(excluded.spo2_min, health_days.spo2_min),
          spo2_samples=COALESCE(excluded.spo2_samples, health_days.spo2_samples),
          steps_origin=CASE WHEN excluded.steps IS NOT NULL
            THEN COALESCE(excluded.steps_origin, health_days.steps_origin)
            ELSE health_days.steps_origin END,
          active_origin=CASE WHEN excluded.active_kcal IS NOT NULL
            THEN COALESCE(excluded.active_origin, health_days.active_origin)
            ELSE health_days.active_origin END,
          sleep_origin=CASE WHEN excluded.sleep_minutes IS NOT NULL
            THEN COALESCE(excluded.sleep_origin, health_days.sleep_origin)
            ELSE health_days.sleep_origin END,
          distance_origin=CASE WHEN excluded.distance_meters IS NOT NULL
              OR excluded.elevation_gained_meters IS NOT NULL
            THEN COALESCE(excluded.distance_origin, health_days.distance_origin)
            ELSE health_days.distance_origin END,
          vitals_origin=CASE WHEN excluded.resting_heart_rate IS NOT NULL
              OR excluded.heart_rate_min IS NOT NULL OR excluded.spo2_avg IS NOT NULL
            THEN COALESCE(excluded.vitals_origin, health_days.vitals_origin)
            ELSE health_days.vitals_origin END,
          synced_at=excluded.synced_at`,
  params: [
    d.date, d.steps ?? null, d.activeKcal ?? null, d.sleepMinutes ?? null,
    d.sleepStart ?? null, d.sleepEnd ?? null,
    d.stages ? JSON.stringify(d.stages) : null,
    d.stepsOrigin ?? null, d.activeOrigin ?? null, d.sleepOrigin ?? null,
    d.distanceMeters ?? null, d.elevationGainedMeters ?? null,
    d.restingHeartRate ?? null, d.heartRateMin ?? null, d.heartRateMax ?? null,
    d.heartRateSamples ?? null, d.spo2Avg ?? null, d.spo2Min ?? null,
    d.spo2Samples ?? null, d.distanceOrigin ?? null, d.vitalsOrigin ?? null,
    d.syncedAt,
  ],
});

const importedParams = (x: ImportedExercise): (string | number | null)[] => [
  x.id, x.date, x.start, x.end, x.type, x.exerciseType ?? 0, x.minutes,
  x.distanceMeters ?? null, x.elevationGainedMeters ?? null,
  x.avgSpeedMps ?? null, x.maxSpeedMps ?? null, x.activeKcal ?? null,
  x.avgHeartRate ?? null, x.maxHeartRate ?? null, x.routePoints ?? null,
  x.routeStart ?? null, x.routeEnd ?? null, x.origin ?? '',
  x.merged ? 1 : 0, x.ignored ? 1 : 0, x.syncedAt,
];
const IMPORTED_COLS = `id,date,start_at,end_at,type,exercise_type,minutes,
  distance_meters,elevation_gained_meters,avg_speed_mps,max_speed_mps,active_kcal,
  avg_heart_rate,max_heart_rate,route_points,route_start,route_end,origin,
  merged,ignored,synced_at`;
const importedInsert = (x: ImportedExercise): SqlStatement => ({
  sql: `INSERT INTO imported_exercise(${IMPORTED_COLS})
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  params: importedParams(x),
});
/** 同步 upsert：按 HC 记录 id 幂等；保留用户 ignored（不进 UPDATE 列表）。 */
const importedUpsert = (x: ImportedExercise): SqlStatement => ({
  sql: `INSERT INTO imported_exercise(${IMPORTED_COLS})
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET
          date=excluded.date, start_at=excluded.start_at, end_at=excluded.end_at,
          type=excluded.type, exercise_type=excluded.exercise_type,
          minutes=excluded.minutes, distance_meters=excluded.distance_meters,
          elevation_gained_meters=excluded.elevation_gained_meters,
          avg_speed_mps=excluded.avg_speed_mps, max_speed_mps=excluded.max_speed_mps,
          active_kcal=excluded.active_kcal, avg_heart_rate=excluded.avg_heart_rate,
          max_heart_rate=excluded.max_heart_rate, route_points=excluded.route_points,
          route_start=excluded.route_start, route_end=excluded.route_end,
          origin=excluded.origin, merged=excluded.merged, synced_at=excluded.synced_at`,
  params: importedParams(x),
});
const dayCompletionInsert = (c: DayCompletion): SqlStatement => ({
  sql: `INSERT INTO day_completions(date,completed_at) VALUES(?,?)`,
  params: [c.date, c.completedAt],
});

/**
 * 锻炼类型归一（merged 判定用）：手动有氧类型只有 爬楼/跑步/快走/骑行/自定义，
 * 导入类型是 HC 中文名（可能带 室内/户外 等前缀）。归到同一大类才算相近。
 */
export function exerciseKind(type: string): string {
  const t = (type ?? '').trim();
  if (/跑/.test(t)) return 'run';
  if (/骑|自行车/.test(t)) return 'ride';
  if (/爬楼|楼梯/.test(t)) return 'stairs';
  if (/快走|步行|走路|健走/.test(t)) return 'walk';
  if (/力量|举重|器械/.test(t)) return 'strength';
  return `other:${t}`;
}

/**
 * 导入锻炼是否与手动记录为同一次（merged 判定，纯函数）。
 * 手动记录无起止时刻（只有落库日），按同日 + 类型相近判定：
 * 跑步/骑行/快走/爬楼 与同日同类手动有氧合并；力量类与同日手动力量合并；
 * 其他类型仅与同日同名手动有氧合并。不同日/不同类不合并（宁可多计不误吞）。
 */
export function isMergedWithManual(
  imported: Pick<ImportedExercise, 'date' | 'type'>,
  manual: { cardio: CardioSession[]; strength: StrengthSession[] },
): boolean {
  const kind = exerciseKind(imported.type);
  if (kind === 'strength') {
    return manual.strength.some((s) => s.date === imported.date);
  }
  return manual.cardio.some(
    (s) => s.date === imported.date && exerciseKind(s.type) === kind,
  );
}
const goalsStatement = (g: Goals): SqlStatement => settingStatement('goals', g);
const settingStatement = (key: string, value: unknown): SqlStatement => ({
  sql: `INSERT INTO settings(key,value) VALUES(?,?)
        ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
  params: [key, JSON.stringify(value)],
});

export class Repo {
  constructor(private driver: SqlDriver) {}

  /** 建表/迁移 + 内置食物播种。App 启动时调用一次。 */
  async init(): Promise<void> {
    await ensureSchema(this.driver);
    await this.ensureBuiltinFoods();
  }

  /**
   * 内置食物播种：meta.food_seed_version < 当前种子版本时执行。
   * 缺失的插入；已存在且未被用户修改的更新到新种子值；用户改过的保留。
   * 同版本内用户删除的内置食物不复活。
   */
  async ensureBuiltinFoods(force = false): Promise<void> {
    const rows = await this.driver.query(
      `SELECT value FROM meta WHERE key='food_seed_version'`);
    const seeded = rows.length ? Number(rows[0].value) || 0 : 0;
    if (!force && seeded >= FOOD_SEED_VERSION) return;
    const now = Date.now();
    const statements: SqlStatement[] = BUILTIN_FOODS.map((seed) => ({
      sql: `INSERT INTO foods(id,name,kcal,p,c,f,fib,serving_grams,last_grams,last_used_at,created_at,
              category,builtin,seed_version,user_modified)
            VALUES(?,?,?,?,?,?,?,?,NULL,NULL,?,?,1,?,0)
            ON CONFLICT(id) DO UPDATE SET
              name=excluded.name, kcal=excluded.kcal, p=excluded.p, c=excluded.c,
              f=excluded.f, fib=excluded.fib, serving_grams=excluded.serving_grams,
              category=excluded.category, seed_version=excluded.seed_version
            WHERE foods.user_modified=0`,
      params: [builtinFoodId(seed.name), seed.name, seed.kcal, seed.p, seed.c, seed.f, seed.fib,
        seed.servingGrams, now, seed.category, FOOD_SEED_VERSION],
    }));
    statements.push({
      sql: `INSERT INTO meta(key,value) VALUES('food_seed_version',?)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
      params: [String(FOOD_SEED_VERSION)],
    });
    await this.driver.batch(statements);
  }

  // ---- 食物库 ----
  /** 常吃+最近排序（使用次数为主、最近加成为辅，见 history.sortFoods）。 */
  async listFoods(): Promise<Food[]> {
    const rows = await this.driver.query(`SELECT * FROM foods`);
    return sortFoods(rows.map(rowToFood));
  }

  /**
   * 新增自定义食物（P1-6 保存后立即可搜）：
   * 名称去首尾空白、分类为空回退「我的」（否则「我的」分类筛不到）；
   * 插入后立即回读落库行并返回完整 Food，回读不到直接抛错——
   * 调用方拿到成功返回时，listFoods() 必然已包含该食物。
   */
  async addFood(
    f: Omit<Food, 'id' | 'createdAt' | 'category' | 'builtin' | 'seedVersion' | 'userModified'
      | 'useCount' | 'lastUsedAt'>
      & Partial<Pick<Food, 'category'>>,
  ): Promise<Food> {
    const food: Food = {
      builtin: false, seedVersion: 0, userModified: false,
      useCount: 0, lastUsedAt: null,
      ...f,
      name: (f.name ?? '').trim(),
      category: (f.category ?? '').trim() || '我的',
      id: newId(), createdAt: Date.now(),
    };
    if (!food.name) throw new Error('食物名称不能为空');
    const s = foodInsert(food);
    await this.driver.exec(s.sql, s.params);
    const rows = await this.driver.query(`SELECT * FROM foods WHERE id=?`, [food.id]);
    if (!rows.length) throw new Error('食物保存失败：落库后回读不到');
    return rowToFood(rows[0]);
  }

  /**
   * 按餐次语境的常吃（P3-5）：该餐次历史记入次数排序（同次数最近用的在前）；
   * 该餐次无任何历史时回退全局常吃（use_count 排序）。
   * 已删食物不出现（JOIN foods）。
   */
  async frequentFoodsForMeal(
    meal: MealType, limit = 20,
  ): Promise<{ food: Food; count: number }[]> {
    const lim = Math.max(1, Math.floor(limit) || 20);
    const rows = await this.driver.query(
      `SELECT f.*, COUNT(e.id) AS meal_count, MAX(e.created_at) AS meal_last
       FROM meal_entries e JOIN foods f ON f.id = e.food_id
       WHERE e.meal = ?
       GROUP BY f.id
       ORDER BY meal_count DESC, meal_last DESC
       LIMIT ?`,
      [meal, lim],
    );
    if (rows.length) {
      return rows.map((r) => ({ food: rowToFood(r), count: num(r.meal_count) }));
    }
    const global = await this.driver.query(
      `SELECT * FROM foods WHERE use_count > 0
       ORDER BY use_count DESC, last_used_at DESC LIMIT ?`,
      [lim],
    );
    const foods = global.length ? global.map(rowToFood) : (await this.listFoods()).slice(0, lim);
    return foods.map((food) => ({ food, count: food.useCount }));
  }

  async updateFood(f: Food): Promise<void> {
    await this.driver.exec(
      `UPDATE foods SET name=?, kcal=?, p=?, c=?, f=?, fib=?, serving_grams=?, last_grams=?,
         category=?, user_modified=1
       WHERE id=?`,
      [(f.name ?? '').trim() || f.name, f.kcal, f.p, f.c, f.f, f.fib,
        f.servingGrams, f.lastGrams, (f.category ?? '').trim() || '我的', f.id],
    );
  }

  /** 删食物不影响历史餐记录（快照完整，foodId 悬空无害）。 */
  async deleteFood(id: string): Promise<void> {
    await this.driver.exec(`DELETE FROM foods WHERE id=?`, [id]);
  }

  // ---- 饮食记录 ----
  async entriesForDate(date: string): Promise<MealEntry[]> {
    const rows = await this.driver.query(
      `SELECT * FROM meal_entries WHERE date=? ORDER BY ${MEAL_ORDER}, snack_slot, created_at`,
      [date],
    );
    return rows.map(rowToEntry);
  }

  /** 含首尾两日。 */
  async entriesBetween(from: string, to: string): Promise<MealEntry[]> {
    const rows = await this.driver.query(
      `SELECT * FROM meal_entries WHERE date>=? AND date<=?
       ORDER BY date, ${MEAL_ORDER}, snack_slot, created_at`,
      [from, to],
    );
    return rows.map(rowToEntry);
  }

  /** 记一餐；同时更新对应食物的 lastGrams/lastUsedAt（同一批次）。 */
  async addEntry(e: Omit<MealEntry, 'id' | 'createdAt'>): Promise<MealEntry> {
    const entry: MealEntry = { ...e, id: newId(), createdAt: Date.now() };
    const statements: SqlStatement[] = [entryInsert(entry)];
    if (entry.foodId) {
      statements.push({
        sql: `UPDATE foods SET last_grams=?, last_used_at=?, use_count=use_count+1 WHERE id=?`,
        params: [entry.grams, entry.createdAt, entry.foodId],
      });
    }
    await this.driver.batch(statements);
    return entry;
  }

  /**
   * 删餐次条目：同时回退对应食物 use_count（P3-8，不小于 0）。
   * 条目不存在则无操作（不误减次数）。
   */
  async deleteEntry(id: string): Promise<void> {
    const rows = await this.driver.query(
      `SELECT food_id FROM meal_entries WHERE id=?`, [id]);
    if (!rows.length) return;
    const foodId = strOrNull(rows[0].food_id);
    const statements: SqlStatement[] = [
      { sql: `DELETE FROM meal_entries WHERE id=?`, params: [id] },
    ];
    if (foodId) {
      statements.push({
        sql: `UPDATE foods SET use_count=MAX(use_count-1, 0) WHERE id=?`,
        params: [foodId],
      });
    }
    await this.driver.batch(statements);
  }

  /** deleteEntry 别名（SPEC 2.0.0 契约名）。 */
  async deleteMealEntry(id: string): Promise<void> {
    return this.deleteEntry(id);
  }

  // ---- 体重 ----
  async weightsBetween(from: string, to: string): Promise<WeightEntry[]> {
    const rows = await this.driver.query(
      `SELECT * FROM weights WHERE date>=? AND date<=? ORDER BY date`,
      [from, to],
    );
    return rows.map(rowToWeight);
  }

  async latestWeight(): Promise<WeightEntry | null> {
    const rows = await this.driver.query(`SELECT * FROM weights ORDER BY date DESC LIMIT 1`);
    return rows.length ? rowToWeight(rows[0]) : null;
  }

  /** 一天一条：同日重复录入覆盖 kg/note，保留原 id。 */
  async upsertWeight(date: string, kg: number, note = ''): Promise<void> {
    await this.driver.exec(
      `INSERT INTO weights(id,date,kg,note) VALUES(?,?,?,?)
       ON CONFLICT(date) DO UPDATE SET kg=excluded.kg, note=excluded.note`,
      [newId(), date, kg, note],
    );
  }

  async deleteWeight(id: string): Promise<void> {
    await this.driver.exec(`DELETE FROM weights WHERE id=?`, [id]);
  }

  // ---- 事件 ----
  async eventsForDate(date: string): Promise<EventEntry[]> {
    const rows = await this.driver.query(
      `SELECT * FROM events WHERE date=? ORDER BY time, rowid`,
      [date],
    );
    return rows.map(rowToEvent);
  }

  async eventsBetween(from: string, to: string): Promise<EventEntry[]> {
    const rows = await this.driver.query(
      `SELECT * FROM events WHERE date>=? AND date<=? ORDER BY date, time, rowid`,
      [from, to],
    );
    return rows.map(rowToEvent);
  }

  async addEvent(e: Omit<EventEntry, 'id'>): Promise<EventEntry> {
    const event: EventEntry = { ...e, id: newId() };
    const s = eventInsert(event);
    await this.driver.exec(s.sql, s.params);
    return event;
  }

  async updateEvent(e: EventEntry): Promise<void> {
    await this.driver.exec(
      `UPDATE events SET date=?, time=?, title=?, detail=?, tag=?, feeling=? WHERE id=?`,
      [e.date, e.time, e.title, e.detail, e.tag, e.feeling ?? null, e.id],
    );
  }

  async deleteEvent(id: string): Promise<void> {
    await this.driver.exec(`DELETE FROM events WHERE id=?`, [id]);
  }

  // ---- 反思 ----
  async reflectionForDate(date: string): Promise<Reflection | null> {
    const rows = await this.driver.query(`SELECT * FROM reflections WHERE date=?`, [date]);
    return rows.length ? rowToReflection(rows[0]) : null;
  }

  async reflectionsBetween(from: string, to: string): Promise<Reflection[]> {
    const rows = await this.driver.query(
      `SELECT * FROM reflections WHERE date>=? AND date<=? ORDER BY date`, [from, to]);
    return rows.map(rowToReflection);
  }

  /**
   * 保存反思；体感与三问全空时等同删除（P1-1 清空保存即清除，不留空行）。
   */
  async saveReflection(r: Reflection): Promise<void> {
    if (!r.feeling && !r.q1.trim() && !r.q2.trim() && !r.q3.trim()) {
      await this.deleteReflection(r.date);
      return;
    }
    const s: SqlStatement = {
      sql: `INSERT INTO reflections(date,q1,q2,q3,feeling,updated_at) VALUES(?,?,?,?,?,?)
            ON CONFLICT(date) DO UPDATE SET q1=excluded.q1, q2=excluded.q2,
              q3=excluded.q3, feeling=excluded.feeling, updated_at=excluded.updated_at`,
      params: [r.date, r.q1, r.q2, r.q3, r.feeling ?? null, r.updatedAt || Date.now()],
    };
    await this.driver.exec(s.sql, s.params);
  }

  /** 删除某日反思（P1-1）；不存在则无操作。 */
  async deleteReflection(date: string): Promise<void> {
    await this.driver.exec(`DELETE FROM reflections WHERE date=?`, [date]);
  }

  // ---- 完成今日记录标记（2.0.0 真状态，可撤销）----
  async getDayCompletion(date: string): Promise<DayCompletion | null> {
    const rows = await this.driver.query(
      `SELECT * FROM day_completions WHERE date=?`, [date]);
    return rows.length ? rowToDayCompletion(rows[0]) : null;
  }

  /**
   * 标记/撤销完成：completed=true 落库（已标记则保留首次完成时间，幂等）；
   * false 删除标记。
   */
  async setDayCompleted(date: string, completed: boolean): Promise<void> {
    if (!completed) {
      await this.driver.exec(`DELETE FROM day_completions WHERE date=?`, [date]);
      return;
    }
    await this.driver.exec(
      `INSERT INTO day_completions(date,completed_at) VALUES(?,?)
       ON CONFLICT(date) DO NOTHING`,
      [date, Date.now()],
    );
  }

  /** 含首尾两日，按日期排序。 */
  async listDayCompletions(from: string, to: string): Promise<DayCompletion[]> {
    const rows = await this.driver.query(
      `SELECT * FROM day_completions WHERE date>=? AND date<=? ORDER BY date`,
      [from, to],
    );
    return rows.map(rowToDayCompletion);
  }

  // ---- 导入锻炼（Health Connect 同步，2.0.0）----
  /**
   * 批量 upsert 导入锻炼：按 HC 记录 id 幂等（重复同步不增行），
   * 保留用户 ignored；merged 按同日手动记录重新判定（手动补记/删除后下次同步自动修正）。
   */
  async upsertImportedExercise(list: ImportedExercise[]): Promise<void> {
    if (!list.length) return;
    const dates = list.map((x) => x.date).sort();
    const [cardio, strength] = await Promise.all([
      this.cardioBetween(dates[0], dates[dates.length - 1]),
      this.strengthBetween(dates[0], dates[dates.length - 1]),
    ]);
    const statements = list.map((x) => importedUpsert({
      ...x, merged: isMergedWithManual(x, { cardio, strength }),
    }));
    await this.driver.batch(statements);
  }

  /** 含首尾两日，按日期/开始时刻排序（含 merged/ignored，展示层决定呈现）。 */
  async listImportedExercise(from: string, to: string): Promise<ImportedExercise[]> {
    const rows = await this.driver.query(
      `SELECT * FROM imported_exercise WHERE date>=? AND date<=?
       ORDER BY date, start_at, id`,
      [from, to],
    );
    return rows.map(rowToImported);
  }

  /** 用户忽略/取消忽略一条导入锻炼（同步不覆盖此标记）。 */
  async setImportedIgnored(id: string, ignored: boolean): Promise<void> {
    await this.driver.exec(
      `UPDATE imported_exercise SET ignored=? WHERE id=?`,
      [ignored ? 1 : 0, id],
    );
  }

  // ---- 力量训练 ----
  async strengthForDate(date: string): Promise<StrengthSession[]> {
    const rows = await this.driver.query(
      `SELECT * FROM strength_sessions WHERE date=? ORDER BY created_at`,
      [date],
    );
    return rows.map(rowToStrength);
  }

  async strengthBetween(from: string, to: string): Promise<StrengthSession[]> {
    const rows = await this.driver.query(
      `SELECT * FROM strength_sessions WHERE date>=? AND date<=? ORDER BY date, created_at`,
      [from, to],
    );
    return rows.map(rowToStrength);
  }

  async addStrength(s: Omit<StrengthSession, 'id' | 'createdAt'>): Promise<StrengthSession> {
    const session: StrengthSession = { ...s, id: newId(), createdAt: Date.now() };
    const st = strengthInsert(session);
    await this.driver.exec(st.sql, st.params);
    return session;
  }

  async deleteStrength(id: string): Promise<void> {
    await this.driver.exec(`DELETE FROM strength_sessions WHERE id=?`, [id]);
  }

  // ---- 有氧 ----
  async cardioForDate(date: string): Promise<CardioSession[]> {
    const rows = await this.driver.query(
      `SELECT * FROM cardio_sessions WHERE date=? ORDER BY created_at`,
      [date],
    );
    return rows.map(rowToCardio);
  }

  async cardioBetween(from: string, to: string): Promise<CardioSession[]> {
    const rows = await this.driver.query(
      `SELECT * FROM cardio_sessions WHERE date>=? AND date<=? ORDER BY date, created_at`,
      [from, to],
    );
    return rows.map(rowToCardio);
  }

  async addCardio(s: Omit<CardioSession, 'id' | 'createdAt'>): Promise<CardioSession> {
    const session: CardioSession = { ...s, id: newId(), createdAt: Date.now() };
    const st = cardioInsert(session);
    await this.driver.exec(st.sql, st.params);
    return session;
  }

  async deleteCardio(id: string): Promise<void> {
    await this.driver.exec(`DELETE FROM cardio_sessions WHERE id=?`, [id]);
  }

  // ---- 训练模板 / 餐模板 ----
  async listStrengthTemplates(): Promise<StrengthTemplate[]> {
    const rows = await this.driver.query(
      `SELECT * FROM strength_templates ORDER BY updated_at DESC`);
    return rows.map(rowToStrengthTemplate);
  }
  async addStrengthTemplate(
    t: Omit<StrengthTemplate, 'id' | 'createdAt' | 'updatedAt'>,
  ): Promise<StrengthTemplate> {
    const now = Date.now();
    const full: StrengthTemplate = { ...t, id: newId(), createdAt: now, updatedAt: now };
    const st = strengthTemplateInsert(full);
    await this.driver.exec(st.sql, st.params);
    return full;
  }
  async deleteStrengthTemplate(id: string): Promise<void> {
    await this.driver.exec(`DELETE FROM strength_templates WHERE id=?`, [id]);
  }
  /** 全部力量历史（复制上次/动作历史用，个人数据量小全量查）。 */
  async allStrength(): Promise<StrengthSession[]> {
    const rows = await this.driver.query(
      `SELECT * FROM strength_sessions ORDER BY date DESC, created_at DESC`);
    return rows.map(rowToStrength);
  }

  async listMealTemplates(): Promise<MealTemplate[]> {
    const rows = await this.driver.query(
      `SELECT * FROM meal_templates ORDER BY updated_at DESC`);
    return rows.map(rowToMealTemplate);
  }
  async addMealTemplate(
    t: Omit<MealTemplate, 'id' | 'createdAt' | 'updatedAt'>,
  ): Promise<MealTemplate> {
    const now = Date.now();
    const full: MealTemplate = { ...t, id: newId(), createdAt: now, updatedAt: now };
    const st = mealTemplateInsert(full);
    await this.driver.exec(st.sql, st.params);
    return full;
  }
  async deleteMealTemplate(id: string): Promise<void> {
    await this.driver.exec(`DELETE FROM meal_templates WHERE id=?`, [id]);
  }
  /** 一键把餐模板加入指定日期的模板餐次，返回加入条数。 */
  async applyMealTemplate(template: MealTemplate, date: string): Promise<number> {
    for (const item of template.items) {
      await this.addEntry({
        date, meal: template.meal, snackSlot: template.snackSlot,
        foodId: item.foodId, foodName: item.foodName, grams: item.grams,
        kcal: item.kcal, p: item.p, c: item.c, f: item.f, fib: item.fib,
      });
    }
    return template.items.length;
  }

  /**
   * 复制某日整天饮食到目标日：只补目标日还没记的餐次（不重复、不覆盖），
   * 返回复制条数。1.3.0「复制昨天整天」一键用。
   */
  async copyDayMeals(fromDate: string, toDate: string): Promise<number> {
    const [src, dst] = await Promise.all([
      this.entriesForDate(fromDate), this.entriesForDate(toDate),
    ]);
    const dstMeals = new Set(dst.map((e) => e.meal));
    let n = 0;
    for (const e of src) {
      if (dstMeals.has(e.meal)) continue;
      const { id: _id, createdAt: _createdAt, ...rest } = e;
      await this.addEntry({ ...rest, date: toDate });
      n++;
    }
    return n;
  }

  /** 累计有记录的天数（洞察冷启动分阶段用）：各表日期并集。 */
  async recordedDayCount(): Promise<number> {
    const rows = await this.driver.query(
      `SELECT COUNT(*) AS n FROM (
         SELECT date FROM meal_entries UNION SELECT date FROM strength_sessions
         UNION SELECT date FROM cardio_sessions UNION SELECT date FROM reflections
         UNION SELECT date FROM events UNION SELECT date FROM weights
         UNION SELECT date FROM health_days
           WHERE steps IS NOT NULL OR sleep_minutes IS NOT NULL
         UNION SELECT date FROM screen_days WHERE total_minutes > 0
         UNION SELECT date FROM imported_exercise WHERE ignored=0
       )`);
    return rows.length ? num(rows[0].n) : 0;
  }

  /** 全文搜索 + 标签筛选（全量加载后纯函数过滤，个人数据量无压力）。 */
  async search(query: string, tag = ''): Promise<SearchHit[]> {
    const [events, reflections, entries, strength, cardio] = await Promise.all([
      this.eventsBetween('0000-01-01', '9999-12-31'),
      this.reflectionsBetween('0000-01-01', '9999-12-31'),
      this.entriesBetween('0000-01-01', '9999-12-31'),
      this.allStrength(),
      this.cardioBetween('0000-01-01', '9999-12-31'),
    ]);
    return searchRecords({ events, reflections, entries, strength, cardio }, query, tag);
  }

  // ---- 健康同步（Health Connect）----
  async healthBetween(from: string, to: string): Promise<HealthDay[]> {
    const rows = await this.driver.query(
      `SELECT * FROM health_days WHERE date>=? AND date<=? ORDER BY date`,
      [from, to],
    );
    return rows.map(rowToHealth);
  }

  /** 按日 upsert（重复同步覆盖同日数据）。 */
  async upsertHealthDays(days: HealthDay[]): Promise<void> {
    if (!days.length) return;
    await this.driver.batch(days.map(healthUpsert));
  }

  // ---- 屏幕时间快照 ----
  /** 某日快照（无则 null）。 */
  async screenDay(date: string): Promise<ScreenDay | null> {
    const days = await this.screenBetween(date, date);
    return days[0] ?? null;
  }

  async screenBetween(from: string, to: string): Promise<ScreenDay[]> {
    const dayRows = await this.driver.query(
      `SELECT * FROM screen_days WHERE date>=? AND date<=? ORDER BY date`, [from, to]);
    if (!dayRows.length) return [];
    const appRows = await this.driver.query(
      `SELECT * FROM screen_apps WHERE date>=? AND date<=? ORDER BY date, minutes DESC`,
      [from, to]);
    const appsByDate = new Map<string, ScreenDay['apps']>();
    for (const r of appRows) {
      const d = str(r.date);
      if (!appsByDate.has(d)) appsByDate.set(d, []);
      appsByDate.get(d)!.push({
        packageName: str(r.package_name), label: str(r.label),
        category: (SCREEN_CATEGORIES.includes(str(r.category) as ScreenCategory)
          ? str(r.category) : '其他') as ScreenCategory,
        minutes: num(r.minutes),
      });
    }
    return dayRows.map((r) => {
      const hours = parseJson<number[]>(r.hours, []);
      return {
        date: str(r.date),
        totalMinutes: num(r.total_minutes),
        apps: appsByDate.get(str(r.date)) ?? [],
        hours: Array.from({ length: 24 }, (_, i) => Number(hours[i]) || 0),
        updatedAt: num(r.updated_at),
      };
    });
  }

  /**
   * 按日整表替换快照（补算近 7 天时逐日覆盖）。
   * 用户锁定的分类在此强制套用：自动分类/同步永远盖不掉用户改过的归属。
   */
  async upsertScreenDays(days: ScreenDay[]): Promise<void> {
    if (!days.length) return;
    const locked = await this.appCategoryOverrides();
    days = days.map((d) => ({
      ...d,
      apps: d.apps.map((a) => locked.has(a.packageName)
        ? { ...a, category: locked.get(a.packageName)! } : a),
    }));
    const statements: SqlStatement[] = [];
    for (const d of days) {
      statements.push(
        { sql: `DELETE FROM screen_apps WHERE date=?`, params: [d.date] },
        {
          sql: `INSERT INTO screen_days(date,total_minutes,hours,updated_at) VALUES(?,?,?,?)
                ON CONFLICT(date) DO UPDATE SET total_minutes=excluded.total_minutes,
                  hours=excluded.hours, updated_at=excluded.updated_at`,
          params: [d.date, d.totalMinutes, JSON.stringify(d.hours), d.updatedAt],
        },
        ...d.apps.map((a) => ({
          sql: `INSERT INTO screen_apps(date,package_name,label,category,minutes)
                VALUES(?,?,?,?,?)`,
          params: [d.date, a.packageName, a.label, a.category, a.minutes] as (string | number | null)[],
        })),
      );
    }
    await this.driver.batch(statements);
  }

  /** 已锁定的用户分类（自动分类不得覆盖）。旧数据 locked 默认 1。 */
  async appCategoryOverrides(): Promise<Map<string, ScreenCategory>> {
    const rows = await this.driver.query(
      `SELECT * FROM app_categories WHERE locked=1`);
    const map = new Map<string, ScreenCategory>();
    for (const r of rows) {
      if (SCREEN_CATEGORIES.includes(str(r.category) as ScreenCategory)) {
        map.set(str(r.package_name), str(r.category) as ScreenCategory);
      }
    }
    return map;
  }

  /** 用户改 App 归属：落库并锁定，同步更新已有快照里的分类。 */
  async setAppCategory(packageName: string, category: ScreenCategory): Promise<void> {
    await this.driver.batch([
      {
        sql: `INSERT INTO app_categories(package_name,category,updated_at,locked) VALUES(?,?,?,1)
              ON CONFLICT(package_name) DO UPDATE SET category=excluded.category,
                updated_at=excluded.updated_at, locked=1`,
        params: [packageName, category, Date.now()],
      },
      {
        sql: `UPDATE screen_apps SET category=? WHERE package_name=?`,
        params: [category, packageName],
      },
    ]);
  }

  /** 解锁分类：删除用户归属，已有快照恢复自动分类（调用方传入自动分类结果）。 */
  async clearAppCategory(packageName: string, autoCategory: ScreenCategory): Promise<void> {
    await this.driver.batch([
      { sql: `DELETE FROM app_categories WHERE package_name=?`, params: [packageName] },
      {
        sql: `UPDATE screen_apps SET category=? WHERE package_name=?`,
        params: [autoCategory, packageName],
      },
    ]);
  }

  /** 健康缓存最近同步时间（无缓存为 null）。 */
  async healthLastSyncedAt(): Promise<number | null> {
    const rows = await this.driver.query(
      `SELECT MAX(synced_at) AS m FROM health_days`);
    return rows.length ? numOrNull(rows[0].m) : null;
  }

  // ---- 目标 ----
  async getGoals(): Promise<Goals> {
    const rows = await this.driver.query(`SELECT value FROM settings WHERE key='goals'`);
    if (!rows.length) return { ...DEFAULT_GOALS };
    const parsed = parseJson<Partial<Goals>>(rows[0].value, {});
    const pick = (v: unknown, dflt: number) =>
      typeof v === 'number' && Number.isFinite(v) ? v : dflt;
    return {
      kcal: pick(parsed.kcal, DEFAULT_GOALS.kcal),
      p: pick(parsed.p, DEFAULT_GOALS.p),
      c: pick(parsed.c, DEFAULT_GOALS.c),
      f: pick(parsed.f, DEFAULT_GOALS.f),
      fib: pick(parsed.fib, DEFAULT_GOALS.fib),
    };
  }

  async saveGoals(g: Goals): Promise<void> {
    const s = goalsStatement(g);
    await this.driver.exec(s.sql, s.params);
  }

  // ---- 档案 / 目标计划 / 提醒 / 备份（settings JSON，只存本地）----
  private async getSetting<T>(key: string): Promise<T | null> {
    const rows = await this.driver.query(`SELECT value FROM settings WHERE key=?`, [key]);
    if (!rows.length) return null;
    return parseJson<T | null>(rows[0].value, null);
  }
  private async saveSetting(key: string, value: unknown): Promise<void> {
    const s = settingStatement(key, value);
    await this.driver.exec(s.sql, s.params);
  }

  async getProfile(): Promise<Profile> {
    const p = await this.getSetting<Partial<Profile>>('profile');
    return { ...DEFAULT_PROFILE, ...(p ?? {}) };
  }
  async saveProfile(p: Profile): Promise<void> {
    await this.saveSetting('profile', p);
  }

  async listGoalPlans(): Promise<GoalPlan[]> {
    const plans = await this.getSetting<GoalPlan[]>('goal_plans');
    return Array.isArray(plans) ? plans : [];
  }
  /**
   * 无计划但已有体重时，按默认倍数（蛋白1.8/碳水2.5/脂肪0.6/纤维14）
   * 生成首个计划并立即生效——设置里看到的默认值与今日页一致，不必先点保存。
   * 已有计划或无体重返回 null，不覆盖用户设置。
   */
  async ensureDefaultGoalPlan(date: string, weightKg: number | null): Promise<GoalPlan | null> {
    if (!weightKg || !(weightKg > 0)) return null;
    const plans = await this.listGoalPlans();
    if (plans.length) return null;
    return this.addGoalPlan({
      effectiveDate: date, mode: 'custom', aim: 'maintain', weightKg,
      proteinPerKg: 1.8, carbPerKg: 2.5, fatPerKg: 0.6, fiberPer1000: 14,
      baseGoals: customGoals({
        weightKg, proteinPerKg: 1.8, carbPerKg: 2.5, fatPerKg: 0.6, fiberPer1000: 14,
      }),
      ledger: { ...DEFAULT_LEDGER },
    });
  }
  /** 保存新计划版本（version 自增），历史计划保留不改写。 */
  async addGoalPlan(plan: Omit<GoalPlan, 'id' | 'version' | 'createdAt'>): Promise<GoalPlan> {
    const plans = await this.listGoalPlans();
    const full: GoalPlan = {
      ...plan,
      id: newId(),
      version: plans.reduce((m, p) => Math.max(m, p.version), 0) + 1,
      createdAt: Date.now(),
    };
    plans.push(full);
    await this.driver.batch([
      settingStatement('goal_plans', plans),
      goalsStatement(full.baseGoals), // 旧版 goals 同步为最新基础目标（导出兼容）
    ]);
    return full;
  }

  async getReminder(): Promise<ReminderSettings> {
    const r = await this.getSetting<Partial<ReminderSettings>>('reminder');
    return { ...DEFAULT_REMINDER, ...(r ?? {}) };
  }
  async saveReminder(r: ReminderSettings): Promise<void> {
    await this.saveSetting('reminder', r);
  }

  async getBackup(): Promise<BackupSettings> {
    const b = await this.getSetting<Partial<BackupSettings>>('backup');
    return { ...DEFAULT_BACKUP, ...(b ?? {}) };
  }
  async saveBackup(b: BackupSettings): Promise<void> {
    await this.saveSetting('backup', b);
  }

  // ---- 全量操作 ----
  /**
   * 清空全部业务数据（含目标设置，恢复默认）。
   * 内置食物保留并恢复种子值（可恢复）；自定义食物删除。
   */
  async clearAll(): Promise<void> {
    const statements: SqlStatement[] = BUSINESS_TABLES
      .filter((t) => t !== 'foods')
      .map((t) => ({ sql: `DELETE FROM ${t}` }));
    statements.push({ sql: `DELETE FROM foods WHERE builtin=0` });
    await this.driver.batch(statements);
    // 内置恢复种子值（含用户改过的），并补回被删的内置
    await this.driver.exec(`UPDATE foods SET user_modified=0, last_grams=NULL, last_used_at=NULL, use_count=0 WHERE builtin=1`);
    await this.ensureBuiltinFoods(true);
  }

  /** 各表条数，键名与 ExportData.tables 一致（不含 goals）。 */
  async counts(): Promise<Record<string, number>> {
    const spec: [string, string][] = [
      ['foods', 'foods'], ['mealEntries', 'meal_entries'], ['weights', 'weights'],
      ['events', 'events'], ['reflections', 'reflections'], ['strength', 'strength_sessions'],
      ['cardio', 'cardio_sessions'], ['healthDays', 'health_days'], ['screenDays', 'screen_days'],
      ['strengthTemplates', 'strength_templates'], ['mealTemplates', 'meal_templates'],
      ['importedExercise', 'imported_exercise'], ['dayCompletions', 'day_completions'],
    ];
    const out: Record<string, number> = {};
    for (const [key, table] of spec) {
      // 健康/屏幕天数只算有实际数据的天（同步写入的空日不计，避免 30 天误解）
      const where = key === 'healthDays'
        ? ` WHERE steps IS NOT NULL OR sleep_minutes IS NOT NULL OR active_kcal IS NOT NULL
            OR distance_meters IS NOT NULL OR resting_heart_rate IS NOT NULL
            OR spo2_avg IS NOT NULL`
        : key === 'screenDays' ? ' WHERE total_minutes > 0' : '';
      const rows = await this.driver.query(`SELECT COUNT(*) AS n FROM ${table}${where}`);
      out[key] = num(rows[0]?.n);
    }
    return out;
  }

  async exportAll(): Promise<ExportData> {
    const q = async <T>(sql: string, map: (r: Row) => T): Promise<T[]> =>
      (await this.driver.query(sql)).map(map);
    const [foods, mealEntries, weights, events, reflections, strength, cardio, healthDays,
      screenDays, appCategories, goals, profile, goalPlans, reminder, backup,
      strengthTemplates, mealTemplates, importedExercise, dayCompletions] =
      await Promise.all([
        q(`SELECT * FROM foods ORDER BY created_at`, rowToFood),
        q(`SELECT * FROM meal_entries ORDER BY date, ${MEAL_ORDER}, snack_slot, created_at`, rowToEntry),
        q(`SELECT * FROM weights ORDER BY date`, rowToWeight),
        q(`SELECT * FROM events ORDER BY date, time, rowid`, rowToEvent),
        q(`SELECT * FROM reflections ORDER BY date`, rowToReflection),
        q(`SELECT * FROM strength_sessions ORDER BY date, created_at`, rowToStrength),
        q(`SELECT * FROM cardio_sessions ORDER BY date, created_at`, rowToCardio),
        q(`SELECT * FROM health_days ORDER BY date`, rowToHealth),
        this.screenBetween('0000-01-01', '9999-12-31'),
        q(`SELECT * FROM app_categories ORDER BY package_name`, (r) => ({
          packageName: str(r.package_name),
          category: str(r.category) as ScreenCategory,
          updatedAt: num(r.updated_at),
          locked: num(r.locked) !== 0,
        })),
        this.getGoals(),
        this.getProfile(),
        this.listGoalPlans(),
        this.getReminder(),
        this.getBackup(),
        this.listStrengthTemplates(),
        this.listMealTemplates(),
        q(`SELECT * FROM imported_exercise ORDER BY date, start_at, id`, rowToImported),
        q(`SELECT * FROM day_completions ORDER BY date`, rowToDayCompletion),
      ]);
    let timezone = 'UTC';
    try {
      timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      /* 保持 UTC */
    }
    return {
      app: 'riji',
      schemaVersion: SCHEMA_VERSION as 6,
      exportedAt: new Date().toISOString(),
      timezone,
      tables: {
        foods, mealEntries, weights, events, reflections, strength, cardio, healthDays,
        screenDays, appCategories, goals, profile, goalPlans, reminder, backup,
        strengthTemplates, mealTemplates, importedExercise, dayCompletions,
      },
    };
  }

  /**
   * 全量导入：先完整校验（不合法抛错、现有数据原样不动），
   * 再在同一批次内清空并写入（驱动 batch 保证原子）。
   */
  async importAll(data: ExportData): Promise<void> {
    const validated = validateExportData(data); // 校验失败在此抛错，未触碰数据库
    const sourceVersion = validated.sourceVersion;
    // 旧备份按日历日落库：导入时迁移到凌晨4点逻辑日，与库内迁移同一口径
    const tables = sourceVersion < 5
      ? migrateLegacyTables(validated.tables) : validated.tables;

    // 食物的 lastUsedAt 不在导出结构里，按餐记录的最近 createdAt 还原排序
    const lastUsed = new Map<string, number>();
    for (const e of tables.mealEntries) {
      if (e.foodId) {
        const prev = lastUsed.get(e.foodId);
        if (prev === undefined || e.createdAt > prev) lastUsed.set(e.foodId, e.createdAt);
      }
    }

    const statements: SqlStatement[] = [
      ...BUSINESS_TABLES.map((t) => ({ sql: `DELETE FROM ${t}` })),
      ...tables.foods.map((f) => foodInsert(f,
        Math.max(lastUsed.get(f.id) ?? 0, f.lastUsedAt ?? 0) || null)),
      ...tables.mealEntries.map(entryInsert),
      ...tables.weights.map(weightInsert),
      ...tables.events.map(eventInsert),
      ...tables.reflections.map(reflectionInsert),
      ...tables.strength.map(strengthInsert),
      ...tables.cardio.map(cardioInsert),
      ...tables.healthDays.map(healthUpsert),
      ...tables.screenDays.flatMap((d) => [
        {
          sql: `INSERT INTO screen_days(date,total_minutes,hours,updated_at) VALUES(?,?,?,?)`,
          params: [d.date, d.totalMinutes, JSON.stringify(d.hours), d.updatedAt] as (string | number | null)[],
        },
        ...d.apps.map((a) => ({
          sql: `INSERT INTO screen_apps(date,package_name,label,category,minutes) VALUES(?,?,?,?,?)`,
          params: [d.date, a.packageName, a.label, a.category, a.minutes] as (string | number | null)[],
        })),
      ]),
      ...tables.appCategories.map((o) => ({
        sql: `INSERT INTO app_categories(package_name,category,updated_at,locked) VALUES(?,?,?,?)`,
        params: [o.packageName, o.category, o.updatedAt, o.locked ? 1 : 0] as (string | number | null)[],
      })),
      goalsStatement(tables.goals),
      settingStatement('profile', tables.profile),
      settingStatement('goal_plans', tables.goalPlans),
      settingStatement('reminder', tables.reminder),
      settingStatement('backup', tables.backup),
      ...tables.strengthTemplates.map(strengthTemplateInsert),
      ...tables.mealTemplates.map(mealTemplateInsert),
      ...tables.importedExercise.map(importedInsert),
      ...tables.dayCompletions.map(dayCompletionInsert),
    ];
    await this.driver.batch(statements);
    if (sourceVersion < 2) {
      // 旧版备份没有内置食物：导入后播种补齐
      await this.ensureBuiltinFoods(true);
    }
  }
}

// ---- 导入校验 ----
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MEALS: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const SLOTS: SnackSlot[] = ['morning', 'afternoon', 'evening'];

function fail(msg: string): never {
  throw new Error(`导入数据不合法：${msg}`);
}
function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function reqStr(v: unknown, field: string): string {
  if (typeof v !== 'string') fail(`${field} 应为字符串`);
  return v as string;
}
function reqNum(v: unknown, field: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${field} 应为有限数字`);
  return v as number;
}
function optNum(v: unknown, field: string): number | null {
  if (v === null || v === undefined) return null;
  return reqNum(v, field);
}
function optStr(v: unknown, field: string): string | null {
  if (v === null || v === undefined) return null;
  return reqStr(v, field);
}
function reqDate(v: unknown, field: string): string {
  const s = reqStr(v, field);
  if (!DATE_RE.test(s)) fail(`${field} 应为 YYYY-MM-DD，实际为 ${s}`);
  return s;
}
function reqArray(v: unknown, field: string): Record<string, unknown>[] {
  if (!Array.isArray(v)) fail(`${field} 应为数组`);
  return (v as unknown[]).map((item, i) => {
    if (!isObj(item)) fail(`${field}[${i}] 应为对象`);
    return item;
  });
}
function clampInt(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Math.round(v)));
}
function checkUnique(values: string[], field: string): void {
  const seen = new Set<string>();
  for (const v of values) {
    if (!v) fail(`${field} 存在空值`);
    if (seen.has(v)) fail(`${field} 存在重复值 ${v}`);
    seen.add(v);
  }
}

/** 校验并规整 ExportData；任何不合法都抛错，调用方尚未写库。 */
export function validateExportData(
  data: unknown,
): { tables: ExportData['tables']; sourceVersion: number } {
  if (!isObj(data)) fail('顶层应为对象');
  if (data.app !== 'riji') fail(`app 应为 "riji"，实际为 ${JSON.stringify(data.app)}`);
  if (![1, 2, 3, 4, 5, SCHEMA_VERSION].includes(data.schemaVersion as number)) {
    fail(`schemaVersion 应为 1、2、3、4、5 或 ${SCHEMA_VERSION}，实际为 ${JSON.stringify(data.schemaVersion)}`);
  }
  const sourceVersion = data.schemaVersion as number;
  if (!isObj(data.tables)) fail('缺少 tables 对象');
  const t = data.tables;

  const foods: Food[] = reqArray(t.foods, 'tables.foods').map((r, i) => ({
    id: reqStr(r.id, `foods[${i}].id`),
    name: reqStr(r.name, `foods[${i}].name`),
    kcal: reqNum(r.kcal, `foods[${i}].kcal`), p: reqNum(r.p, `foods[${i}].p`),
    c: reqNum(r.c, `foods[${i}].c`), f: reqNum(r.f, `foods[${i}].f`),
    fib: reqNum(r.fib, `foods[${i}].fib`),
    servingGrams: optNum(r.servingGrams, `foods[${i}].servingGrams`),
    lastGrams: optNum(r.lastGrams, `foods[${i}].lastGrams`),
    category: typeof r.category === 'string' && r.category ? r.category : '我的',
    builtin: r.builtin === true,
    seedVersion: typeof r.seedVersion === 'number' ? r.seedVersion : 0,
    userModified: r.userModified === true,
    useCount: typeof r.useCount === 'number' && r.useCount > 0 ? Math.floor(r.useCount) : 0,
    lastUsedAt: optNum(r.lastUsedAt, `foods[${i}].lastUsedAt`),
    createdAt: reqNum(r.createdAt, `foods[${i}].createdAt`),
  }));
  checkUnique(foods.map((f) => f.id), 'foods.id');

  const mealEntries: MealEntry[] = reqArray(t.mealEntries, 'tables.mealEntries').map((r, i) => {
    const meal = reqStr(r.meal, `mealEntries[${i}].meal`) as MealType;
    if (!MEALS.includes(meal)) fail(`mealEntries[${i}].meal 不合法：${meal}`);
    const snackSlot = optStr(r.snackSlot, `mealEntries[${i}].snackSlot`) as SnackSlot | null;
    if (snackSlot !== null && !SLOTS.includes(snackSlot)) {
      fail(`mealEntries[${i}].snackSlot 不合法：${snackSlot}`);
    }
    return {
      id: reqStr(r.id, `mealEntries[${i}].id`),
      date: reqDate(r.date, `mealEntries[${i}].date`),
      meal, snackSlot,
      foodId: optStr(r.foodId, `mealEntries[${i}].foodId`),
      foodName: reqStr(r.foodName, `mealEntries[${i}].foodName`),
      grams: reqNum(r.grams, `mealEntries[${i}].grams`),
      kcal: reqNum(r.kcal, `mealEntries[${i}].kcal`), p: reqNum(r.p, `mealEntries[${i}].p`),
      c: reqNum(r.c, `mealEntries[${i}].c`), f: reqNum(r.f, `mealEntries[${i}].f`),
      fib: reqNum(r.fib, `mealEntries[${i}].fib`),
      createdAt: reqNum(r.createdAt, `mealEntries[${i}].createdAt`),
    };
  });
  checkUnique(mealEntries.map((e) => e.id), 'mealEntries.id');

  const weights: WeightEntry[] = reqArray(t.weights, 'tables.weights').map((r, i) => ({
    id: reqStr(r.id, `weights[${i}].id`),
    date: reqDate(r.date, `weights[${i}].date`),
    kg: reqNum(r.kg, `weights[${i}].kg`),
    note: r.note === undefined ? '' : reqStr(r.note, `weights[${i}].note`),
  }));
  checkUnique(weights.map((w) => w.id), 'weights.id');
  checkUnique(weights.map((w) => w.date), 'weights.date');

  const events: EventEntry[] = reqArray(t.events, 'tables.events').map((r, i) => ({
    id: reqStr(r.id, `events[${i}].id`),
    date: reqDate(r.date, `events[${i}].date`),
    time: r.time === undefined ? '' : reqStr(r.time, `events[${i}].time`),
    title: reqStr(r.title, `events[${i}].title`),
    detail: r.detail === undefined ? '' : reqStr(r.detail, `events[${i}].detail`),
    tag: r.tag === undefined ? '' : reqStr(r.tag, `events[${i}].tag`),
    feeling: toFeeling(r.feeling),
  }));
  checkUnique(events.map((e) => e.id), 'events.id');

  const reflections: Reflection[] = reqArray(t.reflections, 'tables.reflections').map((r, i) => ({
    date: reqDate(r.date, `reflections[${i}].date`),
    q1: r.q1 === undefined ? '' : reqStr(r.q1, `reflections[${i}].q1`),
    q2: r.q2 === undefined ? '' : reqStr(r.q2, `reflections[${i}].q2`),
    q3: r.q3 === undefined ? '' : reqStr(r.q3, `reflections[${i}].q3`),
    feeling: toFeeling(r.feeling),
    updatedAt: reqNum(r.updatedAt, `reflections[${i}].updatedAt`),
  }));
  checkUnique(reflections.map((r) => r.date), 'reflections.date');

  const strength: StrengthSession[] = reqArray(t.strength, 'tables.strength').map((r, i) => {
    if (!Array.isArray(r.parts) || !r.parts.every((x) => typeof x === 'string')) {
      fail(`strength[${i}].parts 应为字符串数组`);
    }
    if (!Array.isArray(r.exercises)) fail(`strength[${i}].exercises 应为数组`);
    const exercises = (r.exercises as unknown[]).map((ex, j) => {
      if (!isObj(ex)) fail(`strength[${i}].exercises[${j}] 应为对象`);
      if (!Array.isArray(ex.sets)) fail(`strength[${i}].exercises[${j}].sets 应为数组`);
      return {
        name: reqStr(ex.name, `strength[${i}].exercises[${j}].name`),
        part: reqStr(ex.part, `strength[${i}].exercises[${j}].part`),
        sets: (ex.sets as unknown[]).map((s, k) => {
          if (!isObj(s)) fail(`strength[${i}].exercises[${j}].sets[${k}] 应为对象`);
          return {
            weightKg: optNum(s.weightKg, `strength[${i}].exercises[${j}].sets[${k}].weightKg`),
            reps: reqNum(s.reps, `strength[${i}].exercises[${j}].sets[${k}].reps`),
          };
        }),
      };
    });
    return {
      id: reqStr(r.id, `strength[${i}].id`),
      date: reqDate(r.date, `strength[${i}].date`),
      parts: r.parts as string[],
      exercises,
      createdAt: reqNum(r.createdAt, `strength[${i}].createdAt`),
    };
  });
  checkUnique(strength.map((s) => s.id), 'strength.id');

  const cardio: CardioSession[] = reqArray(t.cardio, 'tables.cardio').map((r, i) => ({
    id: reqStr(r.id, `cardio[${i}].id`),
    date: reqDate(r.date, `cardio[${i}].date`),
    type: reqStr(r.type, `cardio[${i}].type`),
    minutes: reqNum(r.minutes, `cardio[${i}].minutes`),
    distanceKm: optNum(r.distanceKm, `cardio[${i}].distanceKm`),
    floors: optNum(r.floors, `cardio[${i}].floors`),
    createdAt: reqNum(r.createdAt, `cardio[${i}].createdAt`),
  }));
  checkUnique(cardio.map((s) => s.id), 'cardio.id');

  const healthDays: HealthDay[] = reqArray(t.healthDays, 'tables.healthDays').map((r, i) => {
    let stages: HealthDay['stages'] = null;
    if (r.stages !== null && r.stages !== undefined) {
      if (!Array.isArray(r.stages)) fail(`healthDays[${i}].stages 应为数组或 null`);
      stages = (r.stages as unknown[]).map((s, j) => {
        if (!isObj(s)) fail(`healthDays[${i}].stages[${j}] 应为对象`);
        return {
          stage: reqStr(s.stage, `healthDays[${i}].stages[${j}].stage`),
          start: reqStr(s.start, `healthDays[${i}].stages[${j}].start`),
          end: reqStr(s.end, `healthDays[${i}].stages[${j}].end`),
        };
      });
    }
    return {
      date: reqDate(r.date, `healthDays[${i}].date`),
      steps: optNum(r.steps, `healthDays[${i}].steps`),
      activeKcal: optNum(r.activeKcal, `healthDays[${i}].activeKcal`),
      sleepMinutes: optNum(r.sleepMinutes, `healthDays[${i}].sleepMinutes`),
      sleepStart: optStr(r.sleepStart, `healthDays[${i}].sleepStart`),
      sleepEnd: optStr(r.sleepEnd, `healthDays[${i}].sleepEnd`),
      stages,
      stepsOrigin: optStr(r.stepsOrigin, `healthDays[${i}].stepsOrigin`),
      activeOrigin: optStr(r.activeOrigin, `healthDays[${i}].activeOrigin`),
      sleepOrigin: optStr(r.sleepOrigin, `healthDays[${i}].sleepOrigin`),
      // 2.0.0 新字段：旧版备份缺失时 optNum/optStr 给 null
      distanceMeters: optNum(r.distanceMeters, `healthDays[${i}].distanceMeters`),
      elevationGainedMeters: optNum(r.elevationGainedMeters, `healthDays[${i}].elevationGainedMeters`),
      restingHeartRate: optNum(r.restingHeartRate, `healthDays[${i}].restingHeartRate`),
      heartRateMin: optNum(r.heartRateMin, `healthDays[${i}].heartRateMin`),
      heartRateMax: optNum(r.heartRateMax, `healthDays[${i}].heartRateMax`),
      heartRateSamples: optNum(r.heartRateSamples, `healthDays[${i}].heartRateSamples`),
      spo2Avg: optNum(r.spo2Avg, `healthDays[${i}].spo2Avg`),
      spo2Min: optNum(r.spo2Min, `healthDays[${i}].spo2Min`),
      spo2Samples: optNum(r.spo2Samples, `healthDays[${i}].spo2Samples`),
      distanceOrigin: optStr(r.distanceOrigin, `healthDays[${i}].distanceOrigin`),
      vitalsOrigin: optStr(r.vitalsOrigin, `healthDays[${i}].vitalsOrigin`),
      syncedAt: reqNum(r.syncedAt, `healthDays[${i}].syncedAt`),
    };
  });
  checkUnique(healthDays.map((d) => d.date), 'healthDays.date');

  const reqCategory = (v: unknown, field: string): ScreenCategory => {
    const c = reqStr(v, field);
    if (!SCREEN_CATEGORIES.includes(c as ScreenCategory)) fail(`${field} 不合法：${c}`);
    return c as ScreenCategory;
  };
  const screenDays: ScreenDay[] = (t.screenDays === undefined
    ? [] : reqArray(t.screenDays, 'tables.screenDays')).map((r, i) => {
    if (!Array.isArray(r.apps)) fail(`screenDays[${i}].apps 应为数组`);
    if (!Array.isArray(r.hours)) fail(`screenDays[${i}].hours 应为数组`);
    return {
      date: reqDate(r.date, `screenDays[${i}].date`),
      totalMinutes: reqNum(r.totalMinutes, `screenDays[${i}].totalMinutes`),
      apps: (r.apps as unknown[]).map((a, j) => {
        if (!isObj(a)) fail(`screenDays[${i}].apps[${j}] 应为对象`);
        return {
          packageName: reqStr(a.packageName, `screenDays[${i}].apps[${j}].packageName`),
          label: reqStr(a.label, `screenDays[${i}].apps[${j}].label`),
          category: reqCategory(a.category, `screenDays[${i}].apps[${j}].category`),
          minutes: reqNum(a.minutes, `screenDays[${i}].apps[${j}].minutes`),
        };
      }),
      hours: Array.from({ length: 24 }, (_, h) =>
        typeof (r.hours as unknown[])[h] === 'number' ? (r.hours as number[])[h] : 0),
      updatedAt: reqNum(r.updatedAt, `screenDays[${i}].updatedAt`),
    };
  });
  checkUnique(screenDays.map((d) => d.date), 'screenDays.date');

  const appCategories: AppCategoryOverride[] = (t.appCategories === undefined
    ? [] : reqArray(t.appCategories, 'tables.appCategories')).map((r, i) => ({
    packageName: reqStr(r.packageName, `appCategories[${i}].packageName`),
    category: reqCategory(r.category, `appCategories[${i}].category`),
    updatedAt: reqNum(r.updatedAt, `appCategories[${i}].updatedAt`),
    locked: r.locked !== false,
  }));
  checkUnique(appCategories.map((o) => o.packageName), 'appCategories.packageName');

  if (!isObj(t.goals)) fail('tables.goals 应为对象');
  const goals: Goals = {
    kcal: reqNum(t.goals.kcal, 'goals.kcal'), p: reqNum(t.goals.p, 'goals.p'),
    c: reqNum(t.goals.c, 'goals.c'), f: reqNum(t.goals.f, 'goals.f'),
    fib: reqNum(t.goals.fib, 'goals.fib'),
  };

  // v3 新字段：旧版备份缺失时给默认值；goals 合成一个远古生效计划保留历史目标
  const reqGoals = (v: unknown, field: string): Goals => {
    if (!isObj(v)) fail(`${field} 应为对象`);
    const o = v as Record<string, unknown>;
    return {
      kcal: reqNum(o.kcal, `${field}.kcal`), p: reqNum(o.p, `${field}.p`),
      c: reqNum(o.c, `${field}.c`), f: reqNum(o.f, `${field}.f`),
      fib: reqNum(o.fib, `${field}.fib`),
    };
  };
  const ACTIVITY_LEVELS: ActivityLevel[] = ['sedentary', 'light', 'moderate', 'active'];
  const AIMS: Aim[] = ['gain', 'lose', 'maintain'];
  let profile: Profile = { ...DEFAULT_PROFILE };
  if (t.profile !== undefined) {
    if (!isObj(t.profile)) fail('tables.profile 应为对象');
    const p = t.profile;
    profile = {
      heightCm: optNum(p.heightCm, 'profile.heightCm'),
      age: optNum(p.age, 'profile.age'),
      sex: p.sex === 'male' || p.sex === 'female' ? p.sex : null,
      activity: ACTIVITY_LEVELS.includes(p.activity as ActivityLevel)
        ? p.activity as ActivityLevel : 'light',
    };
  }
  let goalPlans: GoalPlan[] = [];
  if (t.goalPlans !== undefined) {
    goalPlans = reqArray(t.goalPlans, 'tables.goalPlans').map((r, i) => {
      const ledgerRaw = isObj(r.ledger) ? r.ledger : {};
      const ledger: LedgerSettings = {
        ...DEFAULT_LEDGER,
        ...(ledgerRaw as Partial<LedgerSettings>),
        mode: ledgerRaw.mode === 'static' ? 'static' : 'adaptive',
        aim: AIMS.includes(ledgerRaw.aim as Aim) ? ledgerRaw.aim as Aim : 'maintain',
      };
      return {
        id: reqStr(r.id, `goalPlans[${i}].id`),
        version: reqNum(r.version, `goalPlans[${i}].version`),
        effectiveDate: reqDate(r.effectiveDate, `goalPlans[${i}].effectiveDate`),
        mode: r.mode === 'recommended' ? 'recommended' as const : 'custom' as const,
        aim: AIMS.includes(r.aim as Aim) ? r.aim as Aim : 'maintain',
        weightKg: optNum(r.weightKg, `goalPlans[${i}].weightKg`),
        proteinPerKg: reqNum(r.proteinPerKg, `goalPlans[${i}].proteinPerKg`),
        carbPerKg: reqNum(r.carbPerKg, `goalPlans[${i}].carbPerKg`),
        fatPerKg: reqNum(r.fatPerKg, `goalPlans[${i}].fatPerKg`),
        fiberPer1000: reqNum(r.fiberPer1000, `goalPlans[${i}].fiberPer1000`),
        baseGoals: reqGoals(r.baseGoals, `goalPlans[${i}].baseGoals`),
        ledger,
        createdAt: reqNum(r.createdAt, `goalPlans[${i}].createdAt`),
      };
    });
    checkUnique(goalPlans.map((p) => p.id), 'goalPlans.id');
  }
  if (!goalPlans.length && sourceVersion < 3) {
    goalPlans = [{
      id: 'legacy-goals-plan', version: 1, effectiveDate: '1970-01-01',
      mode: 'custom', aim: 'maintain', weightKg: null,
      proteinPerKg: 0, carbPerKg: 0, fatPerKg: 0, fiberPer1000: 14,
      baseGoals: goals, ledger: { ...DEFAULT_LEDGER }, createdAt: 0,
    }];
  }
  let reminder: ReminderSettings = { ...DEFAULT_REMINDER };
  if (t.reminder !== undefined) {
    if (!isObj(t.reminder)) fail('tables.reminder 应为对象');
    reminder = {
      enabled: t.reminder.enabled === true,
      hour: clampInt(reqNum(t.reminder.hour, 'reminder.hour'), 0, 23),
      minute: clampInt(reqNum(t.reminder.minute, 'reminder.minute'), 0, 59),
    };
  }
  let backup: BackupSettings = { ...DEFAULT_BACKUP };
  if (t.backup !== undefined) {
    if (!isObj(t.backup)) fail('tables.backup 应为对象');
    backup = {
      period: t.backup.period === 'weekly' || t.backup.period === 'monthly'
        ? t.backup.period : 'off',
      lastExportAt: optNum(t.backup.lastExportAt, 'backup.lastExportAt'),
    };
  }

  // v4 模板：旧版备份缺失时为空数组
  const reqExercises = (v: unknown, field: string) => {
    if (!Array.isArray(v)) fail(`${field} 应为数组`);
    return (v as unknown[]).map((ex, j) => {
      if (!isObj(ex)) fail(`${field}[${j}] 应为对象`);
      if (!Array.isArray(ex.sets)) fail(`${field}[${j}].sets 应为数组`);
      return {
        name: reqStr(ex.name, `${field}[${j}].name`),
        part: reqStr(ex.part, `${field}[${j}].part`),
        sets: (ex.sets as unknown[]).map((set, k) => {
          if (!isObj(set)) fail(`${field}[${j}].sets[${k}] 应为对象`);
          return {
            weightKg: optNum(set.weightKg, `${field}[${j}].sets[${k}].weightKg`),
            reps: reqNum(set.reps, `${field}[${j}].sets[${k}].reps`),
          };
        }),
      };
    });
  };
  const strengthTemplates: StrengthTemplate[] = (t.strengthTemplates === undefined
    ? [] : reqArray(t.strengthTemplates, 'tables.strengthTemplates')).map((r, i) => {
    if (!Array.isArray(r.parts) || !r.parts.every((x) => typeof x === 'string')) {
      fail(`strengthTemplates[${i}].parts 应为字符串数组`);
    }
    return {
      id: reqStr(r.id, `strengthTemplates[${i}].id`),
      name: reqStr(r.name, `strengthTemplates[${i}].name`),
      parts: r.parts as string[],
      exercises: reqExercises(r.exercises, `strengthTemplates[${i}].exercises`),
      createdAt: reqNum(r.createdAt, `strengthTemplates[${i}].createdAt`),
      updatedAt: reqNum(r.updatedAt, `strengthTemplates[${i}].updatedAt`),
    };
  });
  checkUnique(strengthTemplates.map((x) => x.id), 'strengthTemplates.id');
  const mealTemplates: MealTemplate[] = (t.mealTemplates === undefined
    ? [] : reqArray(t.mealTemplates, 'tables.mealTemplates')).map((r, i) => {
    const meal = reqStr(r.meal, `mealTemplates[${i}].meal`) as MealType;
    if (!MEALS.includes(meal)) fail(`mealTemplates[${i}].meal 不合法：${meal}`);
    const snackSlot = optStr(r.snackSlot, `mealTemplates[${i}].snackSlot`) as SnackSlot | null;
    if (snackSlot !== null && !SLOTS.includes(snackSlot)) {
      fail(`mealTemplates[${i}].snackSlot 不合法：${snackSlot}`);
    }
    if (!Array.isArray(r.items)) fail(`mealTemplates[${i}].items 应为数组`);
    return {
      id: reqStr(r.id, `mealTemplates[${i}].id`),
      name: reqStr(r.name, `mealTemplates[${i}].name`),
      meal, snackSlot,
      items: (r.items as unknown[]).map((item, j) => {
        if (!isObj(item)) fail(`mealTemplates[${i}].items[${j}] 应为对象`);
        const f = `mealTemplates[${i}].items[${j}]`;
        return {
          foodId: optStr(item.foodId, `${f}.foodId`),
          foodName: reqStr(item.foodName, `${f}.foodName`),
          grams: reqNum(item.grams, `${f}.grams`),
          kcal: reqNum(item.kcal, `${f}.kcal`), p: reqNum(item.p, `${f}.p`),
          c: reqNum(item.c, `${f}.c`), f: reqNum(item.f, `${f}.f`),
          fib: reqNum(item.fib, `${f}.fib`),
        };
      }),
      createdAt: reqNum(r.createdAt, `mealTemplates[${i}].createdAt`),
      updatedAt: reqNum(r.updatedAt, `mealTemplates[${i}].updatedAt`),
    };
  });
  checkUnique(mealTemplates.map((x) => x.id), 'mealTemplates.id');

  // v6 新表：旧版备份缺失时为空数组
  const importedExercise: ImportedExercise[] = (t.importedExercise === undefined
    ? [] : reqArray(t.importedExercise, 'tables.importedExercise')).map((r, i) => {
    const f = `importedExercise[${i}]`;
    return {
      id: reqStr(r.id, `${f}.id`),
      date: reqDate(r.date, `${f}.date`),
      start: reqStr(r.start, `${f}.start`),
      end: reqStr(r.end, `${f}.end`),
      type: reqStr(r.type, `${f}.type`),
      exerciseType: typeof r.exerciseType === 'number' ? r.exerciseType : 0,
      minutes: reqNum(r.minutes, `${f}.minutes`),
      distanceMeters: optNum(r.distanceMeters, `${f}.distanceMeters`),
      elevationGainedMeters: optNum(r.elevationGainedMeters, `${f}.elevationGainedMeters`),
      avgSpeedMps: optNum(r.avgSpeedMps, `${f}.avgSpeedMps`),
      maxSpeedMps: optNum(r.maxSpeedMps, `${f}.maxSpeedMps`),
      activeKcal: optNum(r.activeKcal, `${f}.activeKcal`),
      avgHeartRate: optNum(r.avgHeartRate, `${f}.avgHeartRate`),
      maxHeartRate: optNum(r.maxHeartRate, `${f}.maxHeartRate`),
      routePoints: optNum(r.routePoints, `${f}.routePoints`),
      routeStart: optStr(r.routeStart, `${f}.routeStart`),
      routeEnd: optStr(r.routeEnd, `${f}.routeEnd`),
      origin: typeof r.origin === 'string' ? r.origin : '',
      merged: r.merged === true,
      ignored: r.ignored === true,
      syncedAt: reqNum(r.syncedAt, `${f}.syncedAt`),
    };
  });
  checkUnique(importedExercise.map((x) => x.id), 'importedExercise.id');

  const dayCompletions: DayCompletion[] = (t.dayCompletions === undefined
    ? [] : reqArray(t.dayCompletions, 'tables.dayCompletions')).map((r, i) => ({
    date: reqDate(r.date, `dayCompletions[${i}].date`),
    completedAt: reqNum(r.completedAt, `dayCompletions[${i}].completedAt`),
  }));
  checkUnique(dayCompletions.map((x) => x.date), 'dayCompletions.date');

  return {
    tables: {
      foods, mealEntries, weights, events, reflections, strength, cardio, healthDays,
      screenDays, appCategories, goals, profile, goalPlans, reminder, backup,
      strengthTemplates, mealTemplates, importedExercise, dayCompletions,
    },
    sourceVersion,
  };
}

/**
 * 旧版备份（schema<5）导入迁移：与库内 v4->v5 同一口径。
 * 饮食/力量/有氧按 createdAt、事件按 time、反思按 updatedAt（撞日合并）、
 * 睡眠按起床逻辑日搬移；体重/屏幕无时刻信息不迁移。
 */
export function migrateLegacyTables(
  tables: ExportData['tables'],
): ExportData['tables'] {
  const mealEntries = tables.mealEntries.map((e) => ({
    ...e, date: legacyDateToLogical(e.date, e.createdAt),
  }));
  const strength = tables.strength.map((x) => ({
    ...x, date: legacyDateToLogical(x.date, x.createdAt),
  }));
  const cardio = tables.cardio.map((x) => ({
    ...x, date: legacyDateToLogical(x.date, x.createdAt),
  }));
  const events = tables.events.map((e) => ({
    ...e, date: legacyEventDateToLogical(e.date, e.time),
  }));
  const reflByDate = new Map<string, Reflection>();
  for (const r of tables.reflections) {
    const next = legacyDateToLogical(r.date, r.updatedAt);
    const incoming = { ...r, date: next };
    const cur = reflByDate.get(next);
    if (!cur) reflByDate.set(next, incoming);
    else if (next !== r.date) {
      reflByDate.set(next, {
        ...cur,
        q1: cur.q1 || incoming.q1, q2: cur.q2 || incoming.q2,
        q3: cur.q3 || incoming.q3, feeling: cur.feeling ?? incoming.feeling,
        updatedAt: Math.max(cur.updatedAt, incoming.updatedAt),
      });
    } else {
      reflByDate.set(next, {
        ...incoming,
        q1: incoming.q1 || cur.q1, q2: incoming.q2 || cur.q2,
        q3: incoming.q3 || cur.q3, feeling: incoming.feeling ?? cur.feeling,
        updatedAt: Math.max(cur.updatedAt, incoming.updatedAt),
      });
    }
  }
  const healthByDate = new Map<string, HealthDay>();
  for (const d of tables.healthDays) healthByDate.set(d.date, { ...d });
  for (const d of tables.healthDays) {
    const target = sleepLogicalDate(d.sleepEnd);
    if (!target || target === d.date || d.sleepMinutes == null) continue;
    const src = healthByDate.get(d.date)!;
    const dst = healthByDate.get(target) ?? {
      date: target, steps: null, activeKcal: null, sleepMinutes: null,
      sleepStart: null, sleepEnd: null, stages: null,
      stepsOrigin: null, activeOrigin: null, sleepOrigin: null,
      ...EMPTY_HEALTH_VITALS,
      syncedAt: d.syncedAt,
    };
    if ((dst.sleepMinutes ?? -1) < d.sleepMinutes) {
      dst.sleepMinutes = d.sleepMinutes;
      dst.sleepStart = d.sleepStart;
      dst.sleepEnd = d.sleepEnd;
      dst.stages = d.stages;
      dst.sleepOrigin = d.sleepOrigin;
    }
    src.sleepMinutes = null;
    src.sleepStart = null;
    src.sleepEnd = null;
    src.stages = null;
    src.sleepOrigin = null;
    healthByDate.set(target, dst);
  }
  return {
    ...tables,
    mealEntries, strength, cardio, events,
    reflections: [...reflByDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1)),
    healthDays: [...healthByDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1)),
  };
}
