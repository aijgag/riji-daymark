/**
 * 2.0.0 数据/逻辑层专项单测：
 * schema v6 迁移（v5->v6 + 全新库）、ExportData v6 导入兼容 1-5、
 * 反思删除/完成标记/导入锻炼幂等+merged 判定/餐次常吃/use_count 回退、
 * hero 时段收口、叙事按时刻收口、洞察两行+弱相关过滤+生命体征、
 * 小米手表优先、Markdown/CSV 新数据、体重近 7 天口径、数据往返。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createSqlJsDriver } from '../src/data/driver';
import {
  Repo, exerciseKind, isMergedWithManual, validateExportData,
} from '../src/data/repo';
import { SCHEMA_VERSION } from '../src/data/schema';
import {
  EMPTY_HEALTH_VITALS,
  type ExportData, type HealthDay, type ImportedExercise, type MealEntry,
} from '../src/data/types';
import { nextAction, type HeroState } from '../src/components/hero';
import { dayNarrative } from '../src/data/narrative';
import { buildInsightItems, buildInsights } from '../src/data/insights';
import {
  buildDayFacts, correlations, recentWeight, summarizeDays, vitalsSeries,
  type DayFacts,
} from '../src/data/trends';
import {
  isWatchOrigin, originPriority, pickByOrigin, pickSleepSession,
} from '../src/data/healthSource';
import { toCsv, toMarkdown } from '../src/data/exporters';

const wasmBinary = readFileSync(
  new URL('../node_modules/sql.js/dist/sql-wasm.wasm', import.meta.url),
);
async function freshRepo(): Promise<Repo> {
  const repo = new Repo(await createSqlJsDriver({ wasmBinary, persist: false } as never));
  await repo.init();
  return repo;
}

const health = (over: Partial<HealthDay> = {}): HealthDay => ({
  date: '2026-12-30', steps: 8000, activeKcal: 300, sleepMinutes: 420,
  sleepStart: null, sleepEnd: null, stages: null,
  stepsOrigin: 'com.mi.health', activeOrigin: 'com.mi.health',
  sleepOrigin: 'com.mi.health',
  ...EMPTY_HEALTH_VITALS, syncedAt: 1, ...over,
});
const imported = (over: Partial<ImportedExercise> = {}): ImportedExercise => ({
  id: 'hc-1', date: '2026-12-30',
  start: '2026-12-30T07:00:00+08:00', end: '2026-12-30T07:30:00+08:00',
  type: '跑步', exerciseType: 56, minutes: 30,
  distanceMeters: 5200, elevationGainedMeters: 40,
  avgSpeedMps: 2.9, maxSpeedMps: 3.5, activeKcal: 320,
  avgHeartRate: 145, maxHeartRate: 168,
  routePoints: 120, routeStart: '2026-12-30T07:00:00+08:00',
  routeEnd: '2026-12-30T07:30:00+08:00',
  origin: 'com.mi.health', merged: false, ignored: false, syncedAt: 1,
  ...over,
});
const entry = (over: Partial<MealEntry> = {}): MealEntry => ({
  id: 'e1', date: '2026-12-30', meal: 'lunch', snackSlot: null, foodId: null,
  foodName: '测试餐', grams: 100, kcal: 500, p: 30, c: 50, f: 10, fib: 5,
  createdAt: 1, ...over,
});

describe('schema v6 与导出版本', () => {
  it('全新库 schema 6，导出含新表且为空', async () => {
    expect(SCHEMA_VERSION).toBe(6);
    const repo = await freshRepo();
    const out = await repo.exportAll();
    expect(out.schemaVersion).toBe(6);
    expect(out.tables.importedExercise).toEqual([]);
    expect(out.tables.dayCompletions).toEqual([]);
    const counts = await repo.counts();
    expect(counts.importedExercise).toBe(0);
    expect(counts.dayCompletions).toBe(0);
  });

  it('v5 库迁移到 v6：旧健康行保留、新字段 null、新表可用、重复 init 幂等', async () => {
    const driver = await createSqlJsDriver({ wasmBinary, persist: false } as never);
    await driver.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    await driver.exec(`INSERT INTO meta VALUES('schema_version','5')`);
    await driver.exec(`CREATE TABLE health_days (
      date TEXT PRIMARY KEY, steps INTEGER, active_kcal REAL, sleep_minutes REAL,
      sleep_start TEXT, sleep_end TEXT, stages TEXT, steps_origin TEXT,
      active_origin TEXT, sleep_origin TEXT, synced_at INTEGER NOT NULL)`);
    await driver.exec(
      `INSERT INTO health_days VALUES('2026-12-29',9000,350,430,NULL,NULL,NULL,
        'com.huawei.health',NULL,NULL,7)`);
    const repo = new Repo(driver);
    await repo.init();
    const day = (await repo.healthBetween('2026-12-29', '2026-12-29'))[0];
    expect(day.steps).toBe(9000);
    expect(day.stepsOrigin).toBe('com.huawei.health');
    expect(day.distanceMeters).toBeNull();
    expect(day.restingHeartRate).toBeNull();
    expect(day.spo2Avg).toBeNull();
    expect(day.vitalsOrigin).toBeNull();
    // 新表/新列立即可写
    await repo.upsertImportedExercise([imported()]);
    await repo.setDayCompleted('2026-12-30', true);
    await repo.upsertHealthDays([health({ restingHeartRate: 58 })]);
    expect((await repo.listImportedExercise('2026-12-30', '2026-12-30'))).toHaveLength(1);
    expect(await repo.getDayCompletion('2026-12-30')).not.toBeNull();
    // 重复启动不报错、数据不丢
    await new Repo(driver).init();
    expect((await repo.healthBetween('2026-12-29', '2026-12-29'))[0].steps).toBe(9000);
  });

  it('旧版 schema5 备份导入：新表默认空、健康新字段 null、再导出为 v6', async () => {
    const repo = await freshRepo();
    await repo.upsertHealthDays([health({ restingHeartRate: 58, distanceMeters: 6000 })]);
    const v6 = await repo.exportAll();
    const v5 = structuredClone(v6) as unknown as Record<string, unknown>;
    v5.schemaVersion = 5;
    const tables = v5.tables as Record<string, unknown>;
    delete tables.importedExercise;
    delete tables.dayCompletions;
    for (const d of tables.healthDays as Record<string, unknown>[]) {
      delete d.distanceMeters; delete d.restingHeartRate; delete d.spo2Avg;
      delete d.distanceOrigin; delete d.vitalsOrigin;
    }
    await repo.importAll(v5 as never);
    const out = await repo.exportAll();
    expect(out.schemaVersion).toBe(6);
    expect(out.tables.importedExercise).toEqual([]);
    expect(out.tables.dayCompletions).toEqual([]);
    expect(out.tables.healthDays[0].steps).toBe(8000);
    expect(out.tables.healthDays[0].restingHeartRate).toBeNull();
    expect(() => validateExportData({ ...v6, schemaVersion: 7 })).toThrow();
  });
});

describe('Repo 新方法', () => {
  it('反思可删除，空保存等同删除，只点体感可保存', async () => {
    const repo = await freshRepo();
    await repo.saveReflection({
      date: '2026-12-30', q1: '', q2: '', q3: '', feeling: 'ok', updatedAt: 1,
    });
    expect((await repo.reflectionForDate('2026-12-30'))?.feeling).toBe('ok');
    // 取消体感后空保存 -> 清除（P1-1）
    await repo.saveReflection({
      date: '2026-12-30', q1: '', q2: '', q3: '', feeling: null, updatedAt: 2,
    });
    expect(await repo.reflectionForDate('2026-12-30')).toBeNull();
    await repo.saveReflection({
      date: '2026-12-30', q1: '有字', q2: '', q3: '', feeling: null, updatedAt: 3,
    });
    await repo.deleteReflection('2026-12-30');
    expect(await repo.reflectionForDate('2026-12-30')).toBeNull();
    await repo.deleteReflection('2026-12-30'); // 不存在不报错
  });

  it('完成标记：设置/幂等保留首次时间/撤销/区间列表', async () => {
    const repo = await freshRepo();
    expect(await repo.getDayCompletion('2026-12-30')).toBeNull();
    await repo.setDayCompleted('2026-12-30', true);
    const first = await repo.getDayCompletion('2026-12-30');
    expect(first?.date).toBe('2026-12-30');
    await repo.setDayCompleted('2026-12-30', true);
    expect((await repo.getDayCompletion('2026-12-30'))?.completedAt)
      .toBe(first?.completedAt);
    await repo.setDayCompleted('2026-12-31', true);
    expect((await repo.listDayCompletions('2026-12-01', '2026-12-31'))
      .map((c) => c.date)).toEqual(['2026-12-30', '2026-12-31']);
    await repo.setDayCompleted('2026-12-30', false);
    expect(await repo.getDayCompletion('2026-12-30')).toBeNull();
  });

  it('导入锻炼幂等 upsert + ignored 保留 + merged 判定', async () => {
    const repo = await freshRepo();
    await repo.upsertImportedExercise([imported()]);
    await repo.upsertImportedExercise([imported({ minutes: 35, syncedAt: 2 })]);
    let list = await repo.listImportedExercise('2026-12-30', '2026-12-30');
    expect(list).toHaveLength(1);
    expect(list[0].minutes).toBe(35);
    expect(list[0].merged).toBe(false);
    // 忽略后重复同步不覆盖 ignored
    await repo.setImportedIgnored('hc-1', true);
    await repo.upsertImportedExercise([imported({ minutes: 36, syncedAt: 3 })]);
    list = await repo.listImportedExercise('2026-12-30', '2026-12-30');
    expect(list[0].ignored).toBe(true);
    expect(list[0].minutes).toBe(36);
    await repo.setImportedIgnored('hc-1', false);
    // 同日手动跑步 -> 下次同步判定 merged
    await repo.addCardio({
      date: '2026-12-30', type: '跑步', minutes: 30, distanceKm: 5, floors: null,
    });
    await repo.upsertImportedExercise([imported({ syncedAt: 4 })]);
    list = await repo.listImportedExercise('2026-12-30', '2026-12-30');
    expect(list[0].merged).toBe(true);
    // 不同类型不合并
    await repo.upsertImportedExercise([imported({ id: 'hc-2', type: '骑行' })]);
    const ride = (await repo.listImportedExercise('2026-12-30', '2026-12-30'))
      .find((x) => x.id === 'hc-2');
    expect(ride?.merged).toBe(false);
  });

  it('merged 纯函数：类型归一与同日判定', () => {
    expect(exerciseKind('室内跑步')).toBe('run');
    expect(exerciseKind('步行')).toBe('walk');
    expect(exerciseKind('爬楼梯')).toBe('stairs');
    expect(exerciseKind('力量训练')).toBe('strength');
    const cardio = [{
      id: 'c', date: '2026-12-30', type: '快走', minutes: 20,
      distanceKm: null, floors: null, createdAt: 1,
    }];
    const strength = [{
      id: 's', date: '2026-12-30', parts: ['胸'], exercises: [], createdAt: 1,
    }];
    expect(isMergedWithManual({ date: '2026-12-30', type: '步行' },
      { cardio, strength: [] })).toBe(true);
    expect(isMergedWithManual({ date: '2026-12-31', type: '步行' },
      { cardio, strength: [] })).toBe(false);
    expect(isMergedWithManual({ date: '2026-12-30', type: '力量训练' },
      { cardio: [], strength })).toBe(true);
    expect(isMergedWithManual({ date: '2026-12-30', type: '游泳' },
      { cardio, strength })).toBe(false);
  });

  it('删餐次条目回退 use_count 且不小于 0（deleteMealEntry 别名）', async () => {
    const repo = await freshRepo();
    const food = await repo.addFood({
      name: '鸡蛋', kcal: 144, p: 13, c: 1, f: 9, fib: 0,
      servingGrams: 50, lastGrams: null,
    });
    const e1 = await repo.addEntry({
      date: '2026-12-30', meal: 'breakfast', snackSlot: null, foodId: food.id,
      foodName: food.name, grams: 50, kcal: 72, p: 6.5, c: 0.5, f: 4.5, fib: 0,
    });
    expect((await repo.listFoods()).find((f) => f.id === food.id)?.useCount).toBe(1);
    await repo.deleteMealEntry(e1.id);
    expect((await repo.listFoods()).find((f) => f.id === food.id)?.useCount).toBe(0);
    await repo.deleteEntry(e1.id); // 已删不误减
    expect((await repo.listFoods()).find((f) => f.id === food.id)?.useCount).toBe(0);
  });

  it('自定义食物保存后立即可搜（P1-6）：回读完整、分类回退、名称去空白', async () => {
    const repo = await freshRepo();
    const saved = await repo.addFood({
      name: '  自制蛋白棒 ', kcal: 400, p: 30, c: 40, f: 12, fib: 5,
      servingGrams: 60, lastGrams: null, category: '',
    });
    expect(saved.name).toBe('自制蛋白棒');
    expect(saved.category).toBe('我的');
    expect(saved.useCount).toBe(0);
    const list = await repo.listFoods();
    expect(list.some((f) => f.id === saved.id)).toBe(true);
    expect(list.filter((f) => f.name.includes('蛋白棒'))).toHaveLength(1);
    expect(list.filter((f) => f.category === '我的').some((f) => f.id === saved.id))
      .toBe(true);
  });

  it('frequentFoodsForMeal 按餐次历史排序，无历史回退全局常吃', async () => {
    const repo = await freshRepo();
    const mk = async (name: string) => repo.addFood({
      name, kcal: 100, p: 10, c: 10, f: 1, fib: 1, servingGrams: null, lastGrams: null,
    });
    const [a, b, c] = [await mk('甲'), await mk('乙'), await mk('丙')];
    const add = (food: typeof a, meal: MealEntry['meal']) => repo.addEntry({
      date: '2026-12-30', meal, snackSlot: null, foodId: food.id,
      foodName: food.name, grams: 100, kcal: 100, p: 10, c: 10, f: 1, fib: 1,
    });
    await add(a, 'breakfast'); await add(a, 'breakfast'); await add(a, 'breakfast');
    await add(b, 'breakfast');
    for (let i = 0; i < 5; i++) await add(c, 'lunch');
    const breakfast = await repo.frequentFoodsForMeal('breakfast', 10);
    expect(breakfast.map((x) => [x.food.name, x.count])).toEqual([['甲', 3], ['乙', 1]]);
    // 加餐无历史 -> 全局常吃（丙 5 次居首）
    const snack = await repo.frequentFoodsForMeal('snack', 2);
    expect(snack.map((x) => x.food.name)).toEqual(['丙', '甲']);
  });

  it('health upsert null 不覆盖非空新字段与来源', async () => {
    const repo = await freshRepo();
    await repo.upsertHealthDays([health({
      distanceMeters: 6000, elevationGainedMeters: 80, restingHeartRate: 58,
      heartRateMin: 52, heartRateMax: 150, heartRateSamples: 900,
      spo2Avg: 97, spo2Min: 93, spo2Samples: 40,
      distanceOrigin: 'com.mi.health', vitalsOrigin: 'com.mi.health',
    })]);
    await repo.upsertHealthDays([health({
      steps: 9000, stepsOrigin: 'com.mi.health', syncedAt: 2,
    })]);
    const day = (await repo.healthBetween('2026-12-30', '2026-12-30'))[0];
    expect(day.steps).toBe(9000);
    expect(day.distanceMeters).toBe(6000);
    expect(day.restingHeartRate).toBe(58);
    expect(day.spo2Avg).toBe(97);
    expect(day.vitalsOrigin).toBe('com.mi.health');
    // 新值可覆盖旧值
    await repo.upsertHealthDays([health({ restingHeartRate: 57, syncedAt: 3 })]);
    expect((await repo.healthBetween('2026-12-30', '2026-12-30'))[0].restingHeartRate)
      .toBe(57);
  });

  it('counts/clearAll 覆盖新表', async () => {
    const repo = await freshRepo();
    await repo.upsertImportedExercise([imported()]);
    await repo.setDayCompleted('2026-12-30', true);
    const counts = await repo.counts();
    expect(counts.importedExercise).toBe(1);
    expect(counts.dayCompletions).toBe(1);
    await repo.clearAll();
    const after = await repo.counts();
    expect(after.importedExercise).toBe(0);
    expect(after.dayCompletions).toBe(0);
    expect(after.foods).toBeGreaterThan(0); // 内置保留
  });

  it('复制昨天：只补未记餐次、不重复', async () => {
    const repo = await freshRepo();
    const add = (date: string, meal: MealEntry['meal'], name: string) =>
      repo.addEntry({
        date, meal, snackSlot: null, foodId: null, foodName: name,
        grams: 100, kcal: 100, p: 1, c: 1, f: 1, fib: 1,
      });
    await add('2026-12-29', 'breakfast', '粥');
    await add('2026-12-29', 'lunch', '饭');
    await add('2026-12-30', 'lunch', '面');
    expect(await repo.copyDayMeals('2026-12-29', '2026-12-30')).toBe(1);
    const today = await repo.entriesForDate('2026-12-30');
    expect(today.map((e) => e.foodName).sort()).toEqual(['面', '粥'].sort());
    expect(await repo.copyDayMeals('2026-12-29', '2026-12-30')).toBe(0);
  });

  it('目标计划保存版本自增且导出往返保留', async () => {
    const repo = await freshRepo();
    const plan = {
      effectiveDate: '2026-12-30', mode: 'custom' as const, aim: 'maintain' as const,
      weightKg: 73, proteinPerKg: 1.8, carbPerKg: 2.5, fatPerKg: 0.6,
      fiberPer1000: 14,
      baseGoals: { kcal: 2000, p: 131, c: 183, f: 44, fib: 28 },
      ledger: {
        mode: 'adaptive' as const, aim: 'maintain' as const, adaptiveCoef: 0.5,
        adaptiveCapKcal: 400, coefRunRide: 0.7, coefWalkStairs: 0.6,
        coefStrength: 0.5, staticCapKcal: 600, minKcal: 1500, fatFloorPerKg: 0.6,
      },
    };
    expect((await repo.addGoalPlan(plan)).version).toBe(1);
    expect((await repo.addGoalPlan({ ...plan, effectiveDate: '2026-12-31' })).version)
      .toBe(2);
    const out = await repo.exportAll();
    await repo.clearAll();
    await repo.importAll(out);
    expect((await repo.listGoalPlans()).map((p) => p.version)).toEqual([1, 2]);
  });
});

describe('hero 时段收口（P1-2）', () => {
  const base: HeroState = {
    breakfast: false, lunch: false, dinner: false, snack: false,
    weight: false, exercise: false, reflection: false,
  };
  const at = (h: number, min = 0) => new Date(2026, 11, 31, h, min);

  it('午餐已记、反思未记：不催加餐，先核心三件', () => {
    const a = nextAction(at(11, 56), {
      ...base, breakfast: true, lunch: true, weight: true,
    });
    expect(a.kind).toBe('exercise');
  });

  it('加餐永不优先于核心三件', () => {
    expect(nextAction(at(8), { ...base, breakfast: true, weight: true }).kind)
      .toBe('exercise');
    expect(nextAction(at(15), {
      ...base, breakfast: true, lunch: true, dinner: true,
      weight: true, exercise: true,
    }).kind).toBe('reflect');
  });

  it('已记餐次不催：晚餐已记的下午不说下一件晚餐，午餐已记的上午不说下一件午餐', () => {
    const afternoon = nextAction(at(15), {
      ...base, breakfast: true, lunch: true, dinner: true,
      weight: true, exercise: true,
    });
    expect(afternoon.kind).not.toBe('dinner');
    const morning = nextAction(at(9), {
      ...base, breakfast: true, lunch: true, weight: true, exercise: true,
    });
    expect(morning.kind).toBe('dinner');
    expect(morning.title).toContain('晚餐');
  });

  it('中午反思提前记完不宣告记完', () => {
    const noon = nextAction(at(12, 20), {
      breakfast: true, lunch: true, dinner: true, snack: true,
      weight: true, exercise: true, reflection: true,
    });
    expect(noon.title).not.toContain('记完了');
    expect(noon.coreComplete).toBe(true);
    const noonNoExercise = nextAction(at(12, 20), {
      breakfast: true, lunch: true, dinner: true, snack: false,
      weight: true, exercise: false, reflection: true,
    });
    expect(noonNoExercise.kind).toBe('exercise');
  });

  it('done 时段：晚间全齐可记完；核心齐过晚餐时段可记完；19 点核心齐但晚餐未记先催晚餐', () => {
    expect(nextAction(at(18), {
      breakfast: true, lunch: true, dinner: true, snack: false,
      weight: true, exercise: false, reflection: true,
    }).kind).toBe('done');
    expect(nextAction(at(20, 30), {
      ...base, lunch: true, exercise: true, reflection: true,
    }).kind).toBe('done');
    expect(nextAction(at(19), {
      ...base, lunch: true, exercise: true, reflection: true,
    }).kind).toBe('dinner');
    // 凌晨逻辑昨晚：核心齐即记完，未记晚餐先补晚餐
    expect(nextAction(at(1), {
      ...base, dinner: true, exercise: true, reflection: true,
    }).kind).toBe('done');
    expect(nextAction(at(1), base).kind).toBe('dinner');
  });

  it('dayCompleted 显示已完成可撤销态', () => {
    const a = nextAction(at(9), { ...base, dayCompleted: true });
    expect(a.kind).toBe('done');
    expect(a.completed).toBe(true);
    expect(a.canUndo).toBe(true);
    expect(a.button).toContain('撤销');
  });
});

describe('叙事按当前时刻收口（P1-2）', () => {
  const goals = { kcal: 2000, p: 140, c: 210, f: 56, fib: 28 };
  const entries = [
    entry({ id: 'b', meal: 'breakfast', kcal: 400, fib: 3 }),
    entry({ id: 'l', meal: 'lunch', kcal: 600, fib: 4 }),
    entry({ id: 'd', meal: 'dinner', kcal: 700, fib: 4 }),
  ];
  const input = {
    sleepMinutes: null, steps: null, weightKg: null, entries, goals,
    strength: [], cardio: [], screenMinutes: null, events: [], reflection: null,
  };

  it('中午：未来晚餐不计入、不下短板结论', () => {
    const text = dayNarrative({
      ...input, date: '2026-12-31', now: new Date(2026, 11, 31, 12, 0),
    });
    expect(text).toContain('吃了 1000 kcal');
    expect(text).not.toContain('短板');
    expect(text).not.toContain('达标');
  });

  it('过晚餐时段：全天汇总并下短板结论', () => {
    const text = dayNarrative({
      ...input, date: '2026-12-31', now: new Date(2026, 11, 31, 21, 0),
    });
    expect(text).toContain('吃了 1700 kcal');
    expect(text).toContain('短板');
  });

  it('历史日叙事不变（传 now 也不收口）；不传 now 不变', () => {
    const hist = dayNarrative({
      ...input, date: '2026-12-30', now: new Date(2026, 11, 31, 12, 0),
    });
    expect(hist).toContain('吃了 1700 kcal');
    expect(hist).toContain('短板');
    expect(dayNarrative(input)).toContain('短板');
  });

  it('上午：午餐/晚餐预记不计入', () => {
    const text = dayNarrative({
      ...input, date: '2026-12-31', now: new Date(2026, 11, 31, 8, 0),
    });
    expect(text).toContain('吃了 400 kcal');
  });
});

describe('洞察两行 + 相关性弱过滤 + 生命体征', () => {
  const mkDays = (n: number, fn: (i: number) => Partial<DayFacts>): DayFacts[] =>
    Array.from({ length: n }, (_, i) => {
      const d = new Date(2026, 0, 1 + i);
      const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return {
        date: s, kcal: null, p: null, c: null, f: null, fib: null,
        kcalGoal: null, proteinGoal: null, weightKg: null, sleepMinutes: null,
        steps: null, screenMinutes: null, strengthCount: 0, cardioCount: 0,
        importedExerciseCount: 0, importedMinutes: 0,
        restingHeartRate: null, spo2Avg: null, spo2Min: null,
        distanceMeters: null, elevationGainedMeters: null,
        cats: [], coreDone: 0, coreComplete: false, weightRecent7: false,
        weightRecent7Kg: null, autoSleep: false, autoScreen: false,
        completeness: 0, ...fn(i),
      };
    });

  it('洞察条目结构化 title/stats，文本为两行', () => {
    const days = buildDayFacts({
      from: '2026-12-28', to: '2026-12-30',
      entries: [entry({ date: '2026-12-28', p: 100 }), entry({ date: '2026-12-29', p: 150 })],
      plans: [{
        id: 'p', version: 1, effectiveDate: '2026-12-01', mode: 'custom',
        aim: 'maintain', weightKg: 70, proteinPerKg: 2, carbPerKg: 3,
        fatPerKg: 0.8, fiberPer1000: 14,
        baseGoals: { kcal: 2000, p: 140, c: 210, f: 56, fib: 28 },
        ledger: {
          mode: 'adaptive', aim: 'maintain', adaptiveCoef: 0.5,
          adaptiveCapKcal: 400, coefRunRide: 0.7, coefWalkStairs: 0.6,
          coefStrength: 0.5, staticCapKcal: 600, minKcal: 1500, fatFloorPerKg: 0.6,
        }, createdAt: 1,
      }],
      weights: [], health: [], screen: [], events: [], reflections: [],
      strength: [], cardio: [],
    });
    const items = buildInsightItems({
      days, entries: [], strength: [], periodLabel: '本周', totalRecordedDays: 40,
    });
    expect(items[0].title).toContain('蛋白质');
    expect(items[0].title).not.toContain('样本');
    expect(items[0].stats).toContain('样本');
    expect(items[0].stats).toContain('可信度');
    const lines = buildInsights({
      days, entries: [], strength: [], periodLabel: '本周', totalRecordedDays: 40,
    });
    expect(lines[0]).toBe(`${items[0].title}\n${items[0].stats}`);
  });

  it('|r|<0.2 弱相关不展示；强相关两行 title/stats', () => {
    const weak = mkDays(40, (i) => ({
      sleepMinutes: 360 + (i % 5) * 30,
      screenMinutes: 200 + (i % 5) * 40,
    }));
    const [w] = correlations(weak);
    expect(w.n).toBe(39);
    expect(w.r).not.toBeNull();
    expect(Math.abs(w.r!)).toBeLessThan(0.2);
    expect(w.eligible).toBe(false);
    expect(w.title).toBe('');
    expect(w.text).toBe('');

    const strong = mkDays(40, (i) => ({
      sleepMinutes: 360 + (i % 10) * 12,
      screenMinutes: 320 - (((i - 1) % 10 + 10) % 10) * 15,
    }));
    const [s] = correlations(strong);
    expect(s.eligible).toBe(true);
    expect(s.title).toContain('可能有关');
    expect(s.title).not.toContain('r=');
    expect(s.stats).toContain('r=');
    expect(s.stats).toContain('样本 39 天');
    expect(s.text).toBe(`${s.title}\n${s.stats}`);
  });

  it('静息心率/血氧/导入锻炼洞察有数据才出', () => {
    const healthDays = Array.from({ length: 7 }, (_, i) => health({
      date: `2026-12-${24 + i}`, restingHeartRate: 56 + i,
      spo2Avg: 97, spo2Min: 92,
    }));
    const days = buildDayFacts({
      from: '2026-12-24', to: '2026-12-30', entries: [], plans: [],
      weights: [], health: healthDays, screen: [], events: [],
      reflections: [], strength: [], cardio: [],
      importedExercise: [imported({ date: '2026-12-30' })],
    });
    const items = buildInsightItems({
      days, entries: [], strength: [], periodLabel: '本周', totalRecordedDays: 40,
    });
    expect(items.some((x) => x.title.includes('静息心率平均 59 次/分'))).toBe(true);
    expect(items.some((x) => x.title.includes('夜间血氧平均 97%')
      && x.title.includes('最低 92%'))).toBe(true);
    expect(items.some((x) => x.title.includes('手表导入锻炼 1 次'))).toBe(true);

    const empty = buildDayFacts({
      from: '2026-12-24', to: '2026-12-30',
      entries: [entry({ date: '2026-12-30' })], plans: [], weights: [],
      health: [], screen: [], events: [], reflections: [], strength: [], cardio: [],
    });
    const emptyItems = buildInsightItems({
      days: empty, entries: [], strength: [], periodLabel: '本周',
      totalRecordedDays: 40,
    });
    expect(emptyItems.some((x) => x.title.includes('静息心率'))).toBe(false);
    expect(emptyItems.some((x) => x.title.includes('血氧'))).toBe(false);
    expect(emptyItems.some((x) => x.title.includes('导入锻炼'))).toBe(false);
  });
});

describe('趋势口径：体重近7天 / 生命体征 / 导入锻炼统计', () => {
  it('recentWeight 近 7 天边界', () => {
    const weights = [{ date: '2026-12-24', kg: 73.5 }, { date: '2026-12-20', kg: 74 }];
    expect(recentWeight(weights, '2026-12-30')?.kg).toBe(73.5); // 6 天前
    expect(recentWeight(weights, '2026-12-30')?.ageDays).toBe(6);
    expect(recentWeight([{ date: '2026-12-23', kg: 73 }], '2026-12-30')).toBeNull();
    expect(recentWeight([], '2026-12-30')).toBeNull();
  });

  it('本周无体重但近 7 天有：weightRecent7Kg 给最近值（P1-8）', () => {
    const days = buildDayFacts({
      from: '2026-12-28', to: '2026-12-30', entries: [], plans: [],
      weights: [{ id: 'w', date: '2026-12-25', kg: 73.2, note: '' }],
      health: [], screen: [], events: [], reflections: [], strength: [], cardio: [],
    });
    expect(days.every((d) => d.weightKg === null)).toBe(true);
    expect(days[2].weightRecent7).toBe(true);
    expect(days[2].weightRecent7Kg).toBe(73.2);
    expect(summarizeDays(days).weightRecent7Kg).toBe(73.2);
    expect(summarizeDays(days).weightLast).toBeNull();
  });

  it('导入锻炼计入运动统计，merged/ignored 不重复计', () => {
    const days = buildDayFacts({
      from: '2026-12-30', to: '2026-12-30',
      entries: [entry({})], plans: [], weights: [], health: [], screen: [],
      events: [],
      reflections: [{
        date: '2026-12-30', q1: '好', q2: '', q3: '', feeling: null, updatedAt: 1,
      }],
      strength: [], cardio: [],
      importedExercise: [
        imported({ id: 'a', minutes: 30 }),
        imported({ id: 'b', minutes: 20, merged: true }),
        imported({ id: 'c', minutes: 10, ignored: true }),
      ],
    });
    expect(days[0].importedExerciseCount).toBe(1);
    expect(days[0].importedMinutes).toBe(30);
    expect(days[0].cats).toContain('exercise');
    expect(days[0].coreDone).toBe(3); // 吃+练（导入）+想
    const s = summarizeDays(days);
    expect(s.importedExerciseCount).toBe(1);
    expect(s.exerciseCount).toBe(1);
  });

  it('生命体征趋势序列与汇总', () => {
    const healthDays = Array.from({ length: 8 }, (_, i) => health({
      date: `2026-12-${23 + i}`, restingHeartRate: 60 - i, spo2Avg: 96 + (i % 2),
      distanceMeters: 5000, elevationGainedMeters: 50,
    }));
    const days = buildDayFacts({
      from: '2026-12-23', to: '2026-12-30', entries: [], plans: [],
      weights: [], health: healthDays, screen: [], events: [],
      reflections: [], strength: [], cardio: [],
    });
    const series = vitalsSeries(days);
    expect(series).toHaveLength(8);
    expect(series[0]).toEqual({
      date: '2026-12-23', restingHeartRate: 60, spo2Avg: 96,
    });
    const s = summarizeDays(days);
    expect(s.avgRestingHeartRate).toBeCloseTo(56.5);
    expect(s.restingHeartRateDays).toBe(8);
    expect(s.avgSpo2).toBeCloseTo(96.5);
    expect(s.restingHeartRateTrend?.delta).toBeLessThan(0);
    expect(s.totalDistanceMeters).toBe(40000);
    expect(s.totalElevationGainedMeters).toBe(400);
  });
});

describe('小米手表优先（0 级）', () => {
  it('华为/小米国内/小米国际同为 0 级', () => {
    expect(originPriority('com.huawei.health')).toBe(0);
    expect(originPriority('com.mi.health')).toBe(0);
    expect(originPriority('com.xiaomi.wearable')).toBe(0);
    expect(isWatchOrigin('com.mi.health')).toBe(true);
    expect(originPriority('com.samsung.android.app.shealth')).toBe(1);
    expect(originPriority('com.android.healthconnect.phone')).toBe(3);
  });

  it('小米源数值更小也优先于手机源；小米主睡眠不被手机午睡盖掉', () => {
    expect(pickByOrigin({ 'com.mi.health': 6000, 'com.android.healthconnect.phone': 9000 }))
      .toEqual({ origin: 'com.mi.health', value: 6000 });
    const picked = pickSleepSession([
      { origin: 'com.mi.health', minutes: 420 },
      { origin: 'com.android.healthconnect.phone', minutes: 30 },
    ]);
    expect(picked?.origin).toBe('com.mi.health');
  });
});

describe('导出新数据与数据往返', () => {
  async function seeded(): Promise<{ repo: Repo; data: ExportData }> {
    const repo = await freshRepo();
    await repo.upsertHealthDays([health({
      distanceMeters: 6200, elevationGainedMeters: 85, restingHeartRate: 58,
      heartRateMin: 52, heartRateMax: 168, heartRateSamples: 900,
      spo2Avg: 97, spo2Min: 93, spo2Samples: 40,
      distanceOrigin: 'com.mi.health', vitalsOrigin: 'com.mi.health',
    })]);
    await repo.addCardio({
      date: '2026-12-30', type: '跑步', minutes: 30, distanceKm: 5.2, floors: null,
    });
    await repo.upsertImportedExercise([
      imported(), // 与手动跑步合并
      imported({
        id: 'hc-2', type: '骑行', minutes: 45, distanceMeters: 15000,
        routePoints: null,
      }),
    ]);
    await repo.setDayCompleted('2026-12-30', true);
    await repo.addEntry({
      date: '2026-12-30', meal: 'lunch', snackSlot: null, foodId: null,
      foodName: '米饭', grams: 200, kcal: 600, p: 12, c: 90, f: 10, fib: 3,
    });
    return { repo, data: await repo.exportAll() };
  }

  it('Markdown 含导入锻炼/心率血氧/距离爬升/完成标记，洞察两行', async () => {
    const { data } = await seeded();
    const md = toMarkdown(data);
    expect(md).toContain('已完成今日记录');
    expect(md).toContain('导入 · 小米运动健康');
    expect(md).toContain('已与手动记录合并');
    expect(md).toContain('含路线 · 120 个轨迹点');
    expect(md).toContain('静息心率 58 次/分');
    expect(md).toContain('夜间血氧平均 97%');
    expect(md).toContain('距离 6.2 km');
    expect(md).toContain('爬升 85 m');
    // 洞察统计行独立成行（缩进），不与结论同行括号紧跟
    const insightLines = md.split('\n').filter((l) => l.includes('样本'));
    expect(insightLines.length).toBeGreaterThan(0);
    expect(insightLines.every((l) => l.startsWith('  样本'))).toBe(true);
  });

  it('CSV 新表与 health_days 新列：表头与行数核对', async () => {
    const { data } = await seeded();
    const csvs = toCsv(data);
    const byName = new Map(csvs.map((c) => [c.filename, c.content]));
    expect(byName.has('imported_exercise.csv')).toBe(true);
    expect(byName.has('day_completions.csv')).toBe(true);

    const healthCsv = byName.get('health_days.csv')!.trim().split('\n');
    expect(healthCsv).toHaveLength(2); // 表头 + 1 行
    for (const col of ['distance_meters', 'elevation_gained_meters',
      'resting_heart_rate', 'spo2_avg', 'distance_origin', 'vitals_origin']) {
      expect(healthCsv[0]).toContain(col);
    }
    expect(healthCsv[1]).toContain('6200');
    expect(healthCsv[1]).toContain('com.mi.health');

    const impCsv = byName.get('imported_exercise.csv')!.trim().split('\n');
    expect(impCsv).toHaveLength(3); // 表头 + 2 行
    expect(impCsv[0]).toContain('route_points');
    expect(impCsv[0]).toContain('merged');
    expect(impCsv.some((l) => l.startsWith('hc-1,') && l.includes(',1,0,'))).toBe(true);

    const compCsv = byName.get('day_completions.csv')!.trim().split('\n');
    expect(compCsv).toHaveLength(2);
    expect(compCsv[0]).toBe('date,completed_at');
    expect(compCsv[1]).toContain('2026-12-30');
  });

  it('全量往返：新字段/新表导入导出不丢，导入覆盖与清空', async () => {
    const { repo, data } = await seeded();
    expect(data.tables.importedExercise).toHaveLength(2);
    expect(data.tables.importedExercise[0].merged).toBe(true);
    expect(data.tables.dayCompletions).toHaveLength(1);
    await repo.clearAll();
    expect((await repo.counts()).importedExercise).toBe(0);
    await repo.importAll(data);
    const again = await repo.exportAll();
    expect(again.tables).toEqual(data.tables);
    // 覆盖导入：再导入空数据后新表清空
    const empty = await (await freshRepo()).exportAll();
    await repo.importAll(empty);
    expect((await repo.counts()).importedExercise).toBe(0);
    expect((await repo.counts()).dayCompletions).toBe(0);
  });
});
