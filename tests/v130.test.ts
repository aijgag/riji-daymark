/**
 * 1.3.0 减负专项单测：凌晨4点逻辑日（含历史迁移）、手表优先数据源、
 * 三档体感速记、屏幕分类锁定、洞察冷启动分阶段、复制昨天整天、
 * 提醒只在没记时响、核心三件完整度、数据往返。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createSqlJsDriver } from '../src/data/driver';
import { Repo, migrateLegacyTables } from '../src/data/repo';
import {
  logicalDateOf, logicalDateOfIso, sleepLogicalDate,
  legacyDateToLogical, legacyEventDateToLogical,
} from '../src/data/logicalDay';
import { originPriority, pickByOrigin, pickSleepSession } from '../src/data/healthSource';
import { insightStage, credibilityOf, buildInsights } from '../src/data/insights';
import { reminderShouldFire, recordedDateForReminder } from '../src/data/reminderLogic';
import { coreCompleteness } from '../src/data/aggregate';
import { buildDayFacts, type DayFacts } from '../src/data/trends';
import { applyCategories, categorizeApp } from '../src/data/screen';
import { nextAction } from '../src/components/hero';
import type { ExportData } from '../src/data/types';

const wasmBinary = readFileSync(
  new URL('../node_modules/sql.js/dist/sql-wasm.wasm', import.meta.url),
);
async function freshRepo(): Promise<Repo> {
  const repo = new Repo(await createSqlJsDriver({ wasmBinary, persist: false } as never));
  await repo.init();
  return repo;
}
const at = (y: number, m: number, d: number, h: number, min = 0) =>
  new Date(y, m - 1, d, h, min).getTime();

describe('凌晨4点逻辑日', () => {
  it('03:59 归前一天，04:00 归当天', () => {
    expect(logicalDateOf(new Date(2026, 11, 31, 3, 59))).toBe('2026-12-30');
    expect(logicalDateOf(new Date(2026, 11, 31, 4, 0))).toBe('2026-12-31');
    expect(logicalDateOf(new Date(2026, 11, 31, 0, 0))).toBe('2026-12-30');
    expect(logicalDateOf(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31');
  });
  it('跨月跨年边界', () => {
    expect(logicalDateOf(new Date(2027, 0, 1, 2, 0))).toBe('2026-12-31');
    expect(logicalDateOf(new Date(2027, 0, 1, 4, 0))).toBe('2027-01-01');
    expect(logicalDateOf(new Date(2026, 2, 1, 1, 0))).toBe('2026-02-28');
    expect(logicalDateOf(new Date(2024, 2, 1, 1, 0))).toBe('2024-02-29'); // 闰年
  });
  it('睡眠按起床逻辑日', () => {
    expect(sleepLogicalDate('2026-12-31T07:00:00')).toBe('2026-12-31');
    // 本地时区解析：构造本地时间 ISO 无偏移
    expect(logicalDateOfIso('2026-12-31T03:59:00')).toBe('2026-12-30');
    expect(logicalDateOfIso('2026-12-31T04:00:00')).toBe('2026-12-31');
    expect(sleepLogicalDate(null)).toBeNull();
  });
  it('历史迁移判定：落库日与时刻日历日一致才迁', () => {
    expect(legacyDateToLogical('2026-12-31', at(2026, 12, 31, 1, 30))).toBe('2026-12-30');
    expect(legacyDateToLogical('2026-12-31', at(2026, 12, 31, 12, 0))).toBe('2026-12-31');
    // 补记异日：时刻在次日凌晨但落库日是前一天，不再往前迁
    expect(legacyDateToLogical('2026-12-30', at(2026, 12, 31, 1, 30))).toBe('2026-12-30');
    expect(legacyEventDateToLogical('2026-12-31', '02:15')).toBe('2026-12-30');
    expect(legacyEventDateToLogical('2026-12-31', '21:00')).toBe('2026-12-31');
    expect(legacyEventDateToLogical('2026-12-31', '')).toBe('2026-12-31');
  });
  it('凌晨 hero 补昨晚晚餐/反思，不催早餐', () => {
    const base = {
      breakfast: false, lunch: false, dinner: false, snack: false,
      weight: false, exercise: false, reflection: false,
    };
    expect(nextAction(new Date(2026, 11, 31, 1, 0), base).kind).toBe('dinner');
    expect(nextAction(new Date(2026, 11, 31, 1, 0),
      { ...base, dinner: true }).kind).toBe('reflect');
    expect(nextAction(new Date(2026, 11, 31, 8, 0), base).kind).toBe('breakfast');
  });
});

describe('历史数据迁移 v4->v5（真实 SQLite）', () => {
  it('凌晨记录归前一天，反思撞日合并，睡眠搬移，白天记录不动', async () => {
    const driver = await createSqlJsDriver({ wasmBinary, persist: false } as never);
    // 手工造 v4 库（旧表结构无 feeling/origin/locked）
    await driver.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    await driver.exec(`INSERT INTO meta VALUES('schema_version','4')`);
    await driver.exec(`CREATE TABLE foods (id TEXT PRIMARY KEY, name TEXT, kcal REAL, p REAL, c REAL, f REAL, fib REAL, serving_grams REAL, last_grams REAL, last_used_at INTEGER, created_at INTEGER, category TEXT DEFAULT '我的', builtin INTEGER DEFAULT 0, seed_version INTEGER DEFAULT 0, user_modified INTEGER DEFAULT 0, use_count INTEGER DEFAULT 0)`);
    await driver.exec(`CREATE TABLE meal_entries (id TEXT PRIMARY KEY, date TEXT, meal TEXT, snack_slot TEXT, food_id TEXT, food_name TEXT, grams REAL, kcal REAL, p REAL, c REAL, f REAL, fib REAL, created_at INTEGER)`);
    await driver.exec(`CREATE TABLE strength_sessions (id TEXT PRIMARY KEY, date TEXT, parts TEXT, exercises TEXT, created_at INTEGER)`);
    await driver.exec(`CREATE TABLE cardio_sessions (id TEXT PRIMARY KEY, date TEXT, type TEXT, minutes REAL, distance_km REAL, floors REAL, created_at INTEGER)`);
    await driver.exec(`CREATE TABLE events (id TEXT PRIMARY KEY, date TEXT, time TEXT, title TEXT, detail TEXT, tag TEXT)`);
    await driver.exec(`CREATE TABLE reflections (date TEXT PRIMARY KEY, q1 TEXT, q2 TEXT, q3 TEXT, updated_at INTEGER)`);
    await driver.exec(`CREATE TABLE health_days (date TEXT PRIMARY KEY, steps INTEGER, active_kcal REAL, sleep_minutes REAL, sleep_start TEXT, sleep_end TEXT, stages TEXT, synced_at INTEGER)`);
    await driver.exec(`CREATE TABLE weights (id TEXT PRIMARY KEY, date TEXT UNIQUE, kg REAL, note TEXT)`);
    await driver.exec(`CREATE TABLE screen_days (date TEXT PRIMARY KEY, total_minutes REAL, hours TEXT, updated_at INTEGER)`);
    await driver.exec(`CREATE TABLE screen_apps (date TEXT, package_name TEXT, label TEXT, category TEXT, minutes REAL, PRIMARY KEY(date,package_name))`);
    await driver.exec(`CREATE TABLE app_categories (package_name TEXT PRIMARY KEY, category TEXT, updated_at INTEGER)`);
    await driver.exec(`CREATE TABLE strength_templates (id TEXT PRIMARY KEY, name TEXT, parts TEXT, exercises TEXT, created_at INTEGER, updated_at INTEGER)`);
    await driver.exec(`CREATE TABLE meal_templates (id TEXT PRIMARY KEY, name TEXT, meal TEXT, snack_slot TEXT, items TEXT, created_at INTEGER, updated_at INTEGER)`);
    await driver.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)`);
    // 凌晨 1 点记的晚餐（旧版落 12-31）应迁到 12-30；中午午餐不动
    await driver.exec(`INSERT INTO meal_entries VALUES('e1','2026-12-31','dinner',NULL,NULL,'夜宵',100,500,30,50,10,5,?)`,
      [at(2026, 12, 31, 1, 0)]);
    await driver.exec(`INSERT INTO meal_entries VALUES('e2','2026-12-31','lunch',NULL,NULL,'午餐',100,600,40,60,10,5,?)`,
      [at(2026, 12, 31, 12, 0)]);
    await driver.exec(`INSERT INTO events VALUES('v1','2027-01-01','00:30','跨年夜','', '社交')`);
    // 反思：12-30 已有 q1，12-31 凌晨写的（q3）迁回 12-30 合并
    await driver.exec(`INSERT INTO reflections VALUES('2026-12-30','白天写的','','',?)`,
      [at(2026, 12, 30, 21, 0)]);
    await driver.exec(`INSERT INTO reflections VALUES('2026-12-31','','','明天早睡',?)`,
      [at(2026, 12, 31, 1, 30)]);
    // 睡眠 12-31 03:30 醒（旧版落 12-31）应搬到 12-30，步数留在 12-31
    const sleepEnd = new Date(2026, 11, 31, 3, 30).toISOString();
    await driver.exec(`INSERT INTO health_days VALUES('2026-12-31',8000,300,420,NULL,?,NULL,1)`,
      [sleepEnd]);

    const repo = new Repo(driver);
    await repo.init();
    expect((await repo.entriesForDate('2026-12-30')).map((e) => e.foodName)).toEqual(['夜宵']);
    expect((await repo.entriesForDate('2026-12-31')).map((e) => e.foodName)).toEqual(['午餐']);
    expect((await repo.eventsForDate('2026-12-31')).map((e) => e.title)).toEqual(['跨年夜']);
    const refl = await repo.reflectionForDate('2026-12-30');
    expect(refl?.q1).toBe('白天写的');
    expect(refl?.q3).toBe('明天早睡');
    expect(await repo.reflectionForDate('2026-12-31')).toBeNull();
    const h30 = (await repo.healthBetween('2026-12-30', '2026-12-30'))[0];
    const h31 = (await repo.healthBetween('2026-12-31', '2026-12-31'))[0];
    expect(h30?.sleepMinutes).toBe(420);
    expect(h31?.sleepMinutes).toBeNull();
    expect(h31?.steps).toBe(8000);
    // 幂等：再 init 不重复迁移
    await repo.init();
    expect((await repo.entriesForDate('2026-12-30'))).toHaveLength(1);
  });

  it('旧备份导入迁移逻辑日（migrateLegacyTables）', () => {
    const tables = {
      foods: [], weights: [], screenDays: [], appCategories: [],
      goals: { kcal: 1, p: 1, c: 1, f: 1, fib: 1 },
      profile: { heightCm: null, age: null, sex: null, activity: 'light' },
      goalPlans: [], reminder: { enabled: false, hour: 21, minute: 30 },
      backup: { period: 'off', lastExportAt: null },
      strengthTemplates: [], mealTemplates: [],
      mealEntries: [{
        id: 'e', date: '2027-01-01', meal: 'dinner', snackSlot: null, foodId: null,
        foodName: '夜宵', grams: 1, kcal: 1, p: 1, c: 1, f: 1, fib: 1,
        createdAt: at(2027, 1, 1, 2, 0),
      }],
      events: [], reflections: [], strength: [], cardio: [], healthDays: [],
    } as unknown as ExportData['tables'];
    expect(migrateLegacyTables(tables).mealEntries[0].date).toBe('2026-12-31');
  });
});

describe('手表优先数据源', () => {
  it('华为 > 其他穿戴 > 未知 > 手机', () => {
    expect(originPriority('com.huawei.health')).toBe(0);
    expect(originPriority('com.mi.health')).toBe(0);
    expect(originPriority('com.unknown.app')).toBe(2);
    expect(originPriority('com.android.healthconnect.phone')).toBe(3);
  });
  it('有手表源用手表（哪怕手机数值大），手表为0回退手机', () => {
    expect(pickByOrigin({
      'com.huawei.health': 8000, 'com.android.healthconnect.phone': 12000,
    })).toEqual({ origin: 'com.huawei.health', value: 8000 });
    expect(pickByOrigin({
      'com.huawei.health': 0, 'com.android.healthconnect.phone': 5000,
    })).toEqual({ origin: 'com.android.healthconnect.phone', value: 5000 });
    expect(pickByOrigin({})).toBeNull();
  });
  it('睡眠：手表主睡眠优先，手表午睡不盖整夜', () => {
    expect(pickSleepSession([
      { origin: 'com.android.healthconnect.phone', minutes: 450 },
      { origin: 'com.huawei.health', minutes: 420 },
    ])?.origin).toBe('com.huawei.health');
    expect(pickSleepSession([
      { origin: 'com.android.healthconnect.phone', minutes: 450 },
      { origin: 'com.huawei.health', minutes: 30 },
    ])?.origin).toBe('com.android.healthconnect.phone');
  });
});

describe('核心三件 + 体感 + 分类锁定 + 复制整天（落库）', () => {
  let repo: Repo;
  beforeEach(async () => { repo = await freshRepo(); });

  it('核心三件：吃练想齐完整，自动项不计', () => {
    const c = coreCompleteness({
      hasMeal: true, hasExercise: true, hasReflection: true,
      hasWeight: false, hasEvent: false, hasSleep: false, hasScreen: false,
    });
    expect(c).toMatchObject({ done: 3, complete: true, pct: 100 });
    expect(coreCompleteness({
      hasMeal: false, hasExercise: false, hasReflection: false,
      hasWeight: true, hasEvent: true, hasSleep: true, hasScreen: true,
    }).pct).toBe(0);
  });

  it('只点体感也算反思完成，并计入核心三件与往返', async () => {
    await repo.saveReflection({
      date: '2026-12-30', q1: '', q2: '', q3: '', feeling: 'good', updatedAt: 1,
    });
    const days = buildDayFacts({
      from: '2026-12-30', to: '2026-12-30', entries: [], plans: [], weights: [],
      health: [], screen: [], events: [],
      reflections: [await repo.reflectionForDate('2026-12-30')].filter(Boolean) as never,
      strength: [], cardio: [],
    });
    expect(days[0].coreDone).toBe(1);
    expect(days[0].cats).toContain('reflection');
    const exported = await repo.exportAll();
    expect(exported.schemaVersion).toBe(6);
    expect(exported.tables.reflections[0].feeling).toBe('good');
    await repo.clearAll();
    await repo.importAll(exported);
    expect((await repo.reflectionForDate('2026-12-30'))?.feeling).toBe('good');
  });

  it('事件只点体感可存，标题可空', async () => {
    const ev = await repo.addEvent({
      date: '2026-12-30', time: '22:00', title: '', detail: '', tag: '其他', feeling: 'bad',
    });
    expect(ev.feeling).toBe('bad');
    expect((await repo.eventsForDate('2026-12-30'))[0].title).toBe('');
  });

  it('屏幕分类改后锁定：同步覆盖不掉，解锁恢复自动', async () => {
    await repo.setAppCategory('com.tencent.mm', '工具'); // 微信自动是社交，用户改工具
    expect((await repo.appCategoryOverrides()).get('com.tencent.mm')).toBe('工具');
    // 模拟自动同步传入自动分类（社交），落库应仍是锁定的工具
    await repo.upsertScreenDays([{
      date: '2026-12-30', totalMinutes: 60,
      apps: applyCategories([{ packageName: 'com.tencent.mm', label: '微信', minutes: 60 }]),
      hours: new Array(24).fill(0), updatedAt: 1,
    }]);
    expect((await repo.screenDay('2026-12-30'))?.apps[0].category).toBe('工具');
    await repo.clearAppCategory('com.tencent.mm', categorizeApp('com.tencent.mm'));
    expect((await repo.appCategoryOverrides()).has('com.tencent.mm')).toBe(false);
    expect((await repo.screenDay('2026-12-30'))?.apps[0].category).toBe('社交');
  });

  it('复制昨天整天：只补没记的餐次，不重复', async () => {
    const mk = (date: string, meal: 'breakfast' | 'lunch' | 'dinner', name: string) =>
      repo.addEntry({
        date, meal, snackSlot: null, foodId: null, foodName: name, grams: 100,
        kcal: 500, p: 30, c: 50, f: 10, fib: 5,
      });
    await mk('2026-12-29', 'breakfast', '鸡蛋');
    await mk('2026-12-29', 'lunch', '鸡胸');
    await mk('2026-12-29', 'dinner', '米饭');
    await mk('2026-12-30', 'lunch', '今天午餐');
    expect(await repo.copyDayMeals('2026-12-29', '2026-12-30')).toBe(2);
    const today = await repo.entriesForDate('2026-12-30');
    expect(today.map((e) => e.foodName).sort()).toEqual(['今天午餐', '米饭', '鸡蛋']);
    expect(await repo.copyDayMeals('2026-12-29', '2026-12-30')).toBe(0);
  });

  it('健康每项来源落库，空同步不覆盖来源', async () => {
    await repo.upsertHealthDays([{
      date: '2026-12-30', steps: 8000, activeKcal: 300, sleepMinutes: 420,
      sleepStart: null, sleepEnd: null, stages: null,
      stepsOrigin: 'com.huawei.health', activeOrigin: 'com.huawei.health',
      sleepOrigin: 'com.huawei.health', syncedAt: 1,
    }]);
    await repo.upsertHealthDays([{
      date: '2026-12-30', steps: null, activeKcal: null, sleepMinutes: null,
      sleepStart: null, sleepEnd: null, stages: null,
      stepsOrigin: null, activeOrigin: null, sleepOrigin: null, syncedAt: 2,
    }]);
    const day = (await repo.healthBetween('2026-12-30', '2026-12-30'))[0];
    expect(day.steps).toBe(8000);
    expect(day.stepsOrigin).toBe('com.huawei.health');
    expect(day.sleepOrigin).toBe('com.huawei.health');
  });

  it('体重近7天口径', () => {
    const days = buildDayFacts({
      from: '2026-12-30', to: '2026-12-31', entries: [], plans: [],
      weights: [{ id: 'w', date: '2026-12-24', kg: 72, note: '' }],
      health: [], screen: [], events: [], reflections: [], strength: [], cardio: [],
    });
    expect(days[0].weightRecent7).toBe(true);  // 12-24 在 12-30 的近7天内
    expect(days[1].weightRecent7).toBe(false); // 12-31 已超
  });
});

describe('洞察冷启动分阶段 + 可信度', () => {
  it('阶段边界 7/8/29/30', () => {
    expect(insightStage(1)).toBe('collecting');
    expect(insightStage(7)).toBe('collecting');
    expect(insightStage(8)).toBe('calibrating');
    expect(insightStage(29)).toBe('calibrating');
    expect(insightStage(30)).toBe('advising');
    expect(credibilityOf(3)).toBe('低');
    expect(credibilityOf(5)).toBe('中');
    expect(credibilityOf(14)).toBe('高');
  });
  it('收集期不点名短板、不说可能有关', () => {
    const mkDay = (date: string, over: Partial<DayFacts>): DayFacts => ({
      date, kcal: 1500, p: 50, c: 1, f: 1, fib: 1, kcalGoal: 2000, proteinGoal: 140,
      weightKg: null, sleepMinutes: 300, steps: null, screenMinutes: 400,
      strengthCount: 0, cardioCount: 0, cats: ['food', 'sleep', 'screen'],
      coreDone: 1, coreComplete: false, weightRecent7: false,
      autoSleep: true, autoScreen: true, completeness: 33, ...over,
    });
    const days = Array.from({ length: 7 }, (_, i) =>
      mkDay(`2026-12-${String(24 + i).padStart(2, '0')}`, {}));
    const lines = buildInsights({
      days, entries: [], strength: [], periodLabel: '本周', totalRecordedDays: 5,
    });
    expect(lines[0]).toContain('收集期');
    expect(lines.some((l) => l.includes('主要差在'))).toBe(false);
    expect(lines.some((l) => l.includes('可能有关'))).toBe(false);
    expect(lines.some((l) => l.includes('样本') && l.includes('可信度'))).toBe(true);
  });
});

describe('提醒只在没记时响', () => {
  it('默认关闭不响；开启后反思记了不响、没记才响', () => {
    const off = { enabled: false, hour: 21, minute: 30 };
    const on = { enabled: true, hour: 21, minute: 30 };
    const done = {
      date: '2026-12-30', q1: '', q2: '', q3: '', feeling: 'ok' as const, updatedAt: 1,
    };
    expect(reminderShouldFire(off, null)).toBe(false);
    expect(reminderShouldFire(on, null)).toBe(true);
    expect(reminderShouldFire(on, done)).toBe(false);
    expect(recordedDateForReminder('2026-12-30', done)).toBe('2026-12-30');
    expect(recordedDateForReminder('2026-12-30', null)).toBeNull();
  });
});
