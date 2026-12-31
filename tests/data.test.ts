/**
 * 数据层正式测试（vitest + sql.js 真实 SQLite，仓库层与原生共用同一套 SQL）。
 * 覆盖：空库、CRUD、营养快照、导出→清空→导入往返一致、非法导入不破坏数据、
 * Markdown/CSV 导出、聚合纯函数。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createSqlJsDriver } from '../src/data/driver';
import { Repo } from '../src/data/repo';
import { toMarkdown, toCsv } from '../src/data/exporters';
import { sumEntries, mealTotals, completeness, movingAverage } from '../src/data/aggregate';
import { BUILTIN_FOODS } from '../src/data/foods-seed';
import { applyCategories, categorizeApp, categoryTotals, friendlyAppLabel } from '../src/data/screen';

const wasmBinary = readFileSync(
  new URL('../node_modules/sql.js/dist/sql-wasm.wasm', import.meta.url),
);

async function freshRepo(): Promise<Repo> {
  const repo = new Repo(await createSqlJsDriver({ wasmBinary, persist: false } as never));
  await repo.init();
  return repo;
}

describe('数据层', () => {
  let repo: Repo;
  beforeEach(async () => { repo = await freshRepo(); });

  it('空库起步：内置37食物已播种、其余计数为零、默认目标', async () => {
    const counts = await repo.counts();
    expect(counts.foods).toBe(37);
    expect(BUILTIN_FOODS).toHaveLength(37);
    expect(Object.entries(counts).filter(([k]) => k !== 'foods')
      .every(([, n]) => n === 0)).toBe(true);
    expect(await repo.getGoals()).toEqual({ kcal: 2100, p: 150, c: 230, f: 60, fib: 30 });
    const foods = await repo.listFoods();
    expect(foods.every((f) => f.builtin)).toBe(true);
    expect(foods.find((f) => f.name === '大豆分离蛋白')?.p).toBe(90);
  });

  it('内置食物：用户修改不被种子覆盖，删除同版本不复活，清空恢复种子', async () => {
    const egg = (await repo.listFoods()).find((f) => f.name === '鸡蛋')!;
    await repo.updateFood({ ...egg, kcal: 999 });
    await repo.ensureBuiltinFoods(true);
    expect((await repo.listFoods()).find((f) => f.name === '鸡蛋')?.kcal).toBe(999);

    const milk = (await repo.listFoods()).find((f) => f.name === '牛奶')!;
    await repo.deleteFood(milk.id);
    await repo.init(); // 同种子版本重启不复活
    expect((await repo.listFoods()).some((f) => f.name === '牛奶')).toBe(false);

    await repo.addFood({
      name: '自制酱', kcal: 100, p: 1, c: 2, f: 3, fib: 0,
      servingGrams: null, lastGrams: null,
    });
    await repo.clearAll();
    const foods = await repo.listFoods();
    expect(foods).toHaveLength(37);
    expect(foods.find((f) => f.name === '鸡蛋')?.kcal).toBe(144);
    expect(foods.some((f) => f.name === '自制酱')).toBe(false);
  });

  it('屏幕快照：落库/读取/分类归属改后同步历史', async () => {
    const apps = applyCategories([
      { packageName: 'com.tencent.mm', label: '微信', minutes: 60 },
      { packageName: 'com.ss.android.ugc.aweme', label: '抖音', minutes: 90 },
      { packageName: 'com.unknown.app', label: '未知', minutes: 10 },
    ]);
    expect(apps[0].category).toBe('娱乐');
    expect(categorizeApp('com.tencent.mm')).toBe('社交');
    expect(categorizeApp('com.ss.android.ugc.aweme')).toBe('娱乐');
    expect(categorizeApp('com.greenpoint.android.mc10086.activity')).toBe('工具');
    // 包名存量缓存显示中文名兜底
    expect(friendlyAppLabel('com.ss.android.ugc.aweme', 'com.ss.android.ugc.aweme')).toBe('抖音');
    expect(friendlyAppLabel('com.tencent.mm', 'com.tencent.mm')).toBe('微信');
    expect(friendlyAppLabel('com.greenpoint.android.mc10086.activity',
      'com.greenpoint.android.mc10086.activity')).toBe('中国移动');
    expect(friendlyAppLabel('com.tencent.mm', '微信')).toBe('微信');
    const relabeled = applyCategories([
      { packageName: 'com.ss.android.ugc.aweme', label: 'com.ss.android.ugc.aweme', minutes: 207 },
    ]);
    expect(relabeled[0].label).toBe('抖音');
    expect(relabeled[0].category).toBe('娱乐');
    expect(categoryTotals(apps)[0]).toEqual({ category: '娱乐', minutes: 90 });

    await repo.upsertScreenDays([{
      date: '2026-12-30', totalMinutes: 160, apps,
      hours: Array.from({ length: 24 }, (_, i) => (i === 21 ? 45 : 0)),
      updatedAt: 1,
    }]);
    const day = await repo.screenDay('2026-12-30');
    expect(day?.totalMinutes).toBe(160);
    expect(day?.hours[21]).toBe(45);
    expect(day?.apps).toHaveLength(3);

    await repo.setAppCategory('com.unknown.app', '学习');
    const after = await repo.screenDay('2026-12-30');
    expect(after?.apps.find((a) => a.packageName === 'com.unknown.app')?.category)
      .toBe('学习');
    expect((await repo.appCategoryOverrides()).get('com.unknown.app')).toBe('学习');

    // 补算覆盖同日不残留旧 App
    await repo.upsertScreenDays([{
      date: '2026-12-30', totalMinutes: 5,
      apps: [{ packageName: 'com.tencent.mm', label: '微信', category: '社交', minutes: 5 }],
      hours: new Array(24).fill(0), updatedAt: 2,
    }]);
    expect((await repo.screenDay('2026-12-30'))?.apps).toHaveLength(1);
  });

  it('健康缓存：空值同步不覆盖已有数据', async () => {
    await repo.upsertHealthDays([{
      date: '2026-12-30', steps: 8000, activeKcal: 300, sleepMinutes: 420,
      sleepStart: null, sleepEnd: null, stages: null, syncedAt: 1,
    }]);
    await repo.upsertHealthDays([{
      date: '2026-12-30', steps: null, activeKcal: null, sleepMinutes: 430,
      sleepStart: null, sleepEnd: null, stages: null, syncedAt: 2,
    }]);
    const day = (await repo.healthBetween('2026-12-30', '2026-12-30'))[0];
    expect(day.steps).toBe(8000);
    expect(day.sleepMinutes).toBe(430);
    expect(await repo.healthLastSyncedAt()).toBe(2);
  });

  it('记餐含营养快照，改食物库不改写历史', async () => {
    const food = await repo.addFood({
      name: '大豆分离蛋白', kcal: 360, p: 90, c: 2, f: 1, fib: 0,
      servingGrams: 40, lastGrams: null,
    });
    const entry = await repo.addEntry({
      date: '2026-12-30', meal: 'breakfast', snackSlot: null,
      foodId: food.id, foodName: food.name, grams: 40,
      kcal: 144, p: 36, c: 0.8, f: 0.4, fib: 0,
    });
    const fresh = (await repo.listFoods())[0];
    await repo.updateFood({ ...fresh, kcal: 999, p: 1 });
    const entries = await repo.entriesForDate('2026-12-30');
    expect(entries).toHaveLength(1);
    expect(entries[0].kcal).toBe(144);
    expect(entries[0].p).toBe(36);
    expect(sumEntries(entries).kcal).toBe(144);
    expect(mealTotals(entries).breakfast.entries[0].id).toBe(entry.id);
    // lastGrams 回写
    expect((await repo.listFoods())[0].lastGrams).toBe(40);
  });

  it('体重同日覆盖、事件/反思/力量/有氧 CRUD', async () => {
    await repo.upsertWeight('2026-12-30', 73.5, '晨起');
    await repo.upsertWeight('2026-12-30', 73.2, '');
    const ws = await repo.weightsBetween('2026-12-01', '2026-12-31');
    expect(ws).toHaveLength(1);
    expect(ws[0].kg).toBe(73.2);

    const ev = await repo.addEvent({ date: '2026-12-30', time: '15:00', title: '定版 0.2.0', detail: '', tag: '学习' });
    expect(await repo.eventsForDate('2026-12-30')).toHaveLength(1);
    await repo.deleteEvent(ev.id);
    expect(await repo.eventsForDate('2026-12-30')).toHaveLength(0);

    await repo.saveReflection({ date: '2026-12-30', q1: '好', q2: '学到', q3: '明天', updatedAt: 0 });
    expect((await repo.reflectionForDate('2026-12-30'))?.q2).toBe('学到');

    await repo.addStrength({
      date: '2026-12-30', parts: ['背'],
      exercises: [{ name: '高位下拉', part: '背', sets: [{ weightKg: 55, reps: 10 }, { weightKg: null, reps: 8 }] }],
    });
    await repo.addCardio({ date: '2026-12-30', type: '爬楼', minutes: 30, distanceKm: null, floors: 60 });
    expect(await repo.strengthForDate('2026-12-30')).toHaveLength(1);
    expect((await repo.cardioForDate('2026-12-30'))[0].floors).toBe(60);
  });

  it('导出 → 清空 → 导入往返一致', async () => {
    const food = await repo.addFood({
      name: '自制,面包"全麦"\n版', kcal: 265, p: 9, c: 48, f: 4, fib: 5,
      servingGrams: null, lastGrams: null,
    });
    await repo.addEntry({
      date: '2026-12-30', meal: 'snack', snackSlot: 'afternoon',
      foodId: food.id, foodName: food.name, grams: 80,
      kcal: 212, p: 7.2, c: 38.4, f: 3.2, fib: 4,
    });
    await repo.upsertWeight('2026-12-30', 73.2, '');
    await repo.upsertHealthDays([{
      date: '2026-12-30', steps: 6420, activeKcal: 312, sleepMinutes: 432,
      sleepStart: '2026-12-29T23:48:00+08:00', sleepEnd: '2026-12-30T07:00:00+08:00',
      stages: [{ stage: 'DEEP', start: '2026-12-30T00:10:00+08:00', end: '2026-12-30T01:40:00+08:00' }],
      syncedAt: 123,
    }]);
    await repo.saveGoals({ kcal: 2000, p: 160, c: 200, f: 55, fib: 28 });

    const exported = await repo.exportAll();
    expect(exported.app).toBe('riji');
    expect(exported.schemaVersion).toBe(6);

    await repo.clearAll();
    const afterClear = await repo.counts();
    expect(afterClear.foods).toBe(37); // 内置保留
    expect(Object.entries(afterClear).filter(([k]) => k !== 'foods')
      .every(([, n]) => n === 0)).toBe(true);
    expect((await repo.getGoals()).kcal).toBe(2100);

    await repo.importAll(exported);
    const reExported = await repo.exportAll();
    expect(reExported.tables).toEqual(exported.tables);
  });

  it('非法导入抛错且现有数据不变', async () => {
    await repo.upsertWeight('2026-12-30', 73.2, '');
    const good = await repo.exportAll();
    await expect(repo.importAll({ ...good, app: 'other' } as never)).rejects.toThrow();
    await expect(repo.importAll({ ...good, schemaVersion: 99 } as never)).rejects.toThrow();
    const dup = structuredClone(good);
    dup.tables.weights.push({ ...dup.tables.weights[0], id: 'x' });
    await expect(repo.importAll(dup)).rejects.toThrow();
    expect((await repo.weightsBetween('2026-12-01', '2026-12-31'))[0].kg).toBe(73.2);
  });

  it('旧版 v1 备份导入兼容且补内置食物', async () => {
    const v2 = await repo.exportAll();
    const v1 = structuredClone(v2) as never as Record<string, unknown>;
    v1.schemaVersion = 1;
    const tables = v1.tables as Record<string, unknown>;
    tables.foods = (v2.tables.foods.filter((f) => !f.builtin) as unknown[]);
    delete tables.screenDays;
    delete tables.appCategories;
    await repo.importAll(v1 as never);
    expect((await repo.listFoods()).filter((f) => f.builtin)).toHaveLength(37);
  });

  it('Markdown / CSV 导出可读且转义正确', async () => {
    const food = await repo.addFood({
      name: '自制,面包"全麦"', kcal: 265, p: 9, c: 48, f: 4, fib: 5,
      servingGrams: null, lastGrams: null,
    });
    await repo.addEntry({
      date: '2026-12-30', meal: 'breakfast', snackSlot: null,
      foodId: food.id, foodName: food.name, grams: 80,
      kcal: 212, p: 7.2, c: 38.4, f: 3.2, fib: 4,
    });
    const data = await repo.exportAll();
    const md = toMarkdown(data);
    expect(md).toContain('2026-12-30');
    expect(md).toContain('早餐');
    const csvs = toCsv(data);
    expect(csvs.length).toBeGreaterThanOrEqual(3);
    const mealCsv = csvs.find((c) => c.filename.includes('meal'))!;
    expect(mealCsv.content).toContain('"自制,面包""全麦"""');
  });
});

describe('聚合纯函数', () => {
  it('completeness 核心三件 / movingAverage', () => {
    // 吃练想齐 = 100，自动项（睡眠/屏幕）与事件/体重不计努力分
    expect(completeness({
      hasMeal: true, hasWeight: false, hasExercise: true, hasEvent: false,
      hasReflection: true, hasSleep: false, hasScreen: false,
    })).toBe(100);
    expect(completeness({
      hasMeal: true, hasWeight: true, hasExercise: false, hasEvent: true,
      hasReflection: false, hasSleep: true, hasScreen: true,
    })).toBe(33);
    expect(movingAverage([1, null, 3], 2)).toEqual([1, 1, 3]);
    expect(movingAverage([null, null], 7)).toEqual([null, null]);
  });
});
