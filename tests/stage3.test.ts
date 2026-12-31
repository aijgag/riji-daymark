/**
 * 第三阶段单测：趋势汇总/相关性护栏/搜索标签/模板/食物排序/动作历史/
 * schema v4 迁移与导出导入兼容（旧备份 v1-v3 可导入）。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createSqlJsDriver } from '../src/data/driver';
import { Repo } from '../src/data/repo';
import {
  buildDayFacts, summarizeDays, correlations, pearson, trendDelta, shiftMonths,
  type DayFacts,
} from '../src/data/trends';
import { searchRecords } from '../src/data/search';
import {
  sortFoods, lastStrengthForParts, exerciseHistory, exerciseNames,
  strengthToDraft, entriesToTemplateItems,
} from '../src/data/history';
import { DEFAULT_LEDGER, type Food, type GoalPlan } from '../src/data/types';

const wasmBinary = readFileSync(
  new URL('../node_modules/sql.js/dist/sql-wasm.wasm', import.meta.url),
);
async function freshRepo(): Promise<Repo> {
  const repo = new Repo(await createSqlJsDriver({ wasmBinary, persist: false } as never));
  await repo.init();
  return repo;
}

const plan = (effectiveDate: string, kcal: number, p: number, version = 1): GoalPlan => ({
  id: `plan-${version}`, version, effectiveDate, mode: 'custom', aim: 'maintain',
  weightKg: 70, proteinPerKg: 2, carbPerKg: 3, fatPerKg: 0.8, fiberPer1000: 14,
  baseGoals: { kcal, p, c: 210, f: 56, fib: 28 },
  ledger: { ...DEFAULT_LEDGER }, createdAt: version,
});
const entry = (date: string, kcal: number, p: number) => ({
  id: `e-${date}-${kcal}`, date, meal: 'lunch' as const, snackSlot: null,
  foodId: null, foodName: '测试餐', grams: 100,
  kcal, p, c: 50, f: 10, fib: 5, createdAt: 1,
});
const emptyRange = {
  weights: [], health: [], screen: [], events: [], reflections: [],
  strength: [], cardio: [],
};

describe('趋势汇总纯函数', () => {
  it('达标率按各日当时计划算，历史不被新计划改写', () => {
    const days = buildDayFacts({
      from: '2026-12-01', to: '2026-12-03',
      entries: [entry('2026-12-01', 2000, 140), entry('2026-12-02', 2000, 140),
        entry('2026-12-03', 2600, 140)],
      // 12-03 起新计划热量 2600、蛋白 160：旧日子仍按 2000/140 判定
      plans: [plan('2026-12-01', 2000, 140, 1), plan('2026-12-03', 2600, 160, 2)],
      ...emptyRange,
    });
    const s = summarizeDays(days);
    expect(s.goalDays).toBe(3);
    expect(s.proteinHitDays).toBe(2); // 前两天 140≥140 达标，第三天 140<160 不达标
    expect(s.kcalHitDays).toBe(3); // 各按当时目标 ±10%
    expect(s.avgKcal).toBeCloseTo(2200);
    expect(s.avgProtein).toBe(140);
  });

  it('无记录日不计入均值（null≠0），完整度核心三件（吃/练/想，自动项不计）', () => {
    const days = buildDayFacts({
      from: '2026-12-01', to: '2026-12-02',
      entries: [entry('2026-12-01', 2000, 100)],
      plans: [],
      ...emptyRange,
      health: [{
        date: '2026-12-01', steps: 8000, activeKcal: null, sleepMinutes: 420,
        sleepStart: null, sleepEnd: null, stages: null, syncedAt: 1,
      }],
      screen: [{
        date: '2026-12-01', totalMinutes: 180, apps: [],
        hours: new Array(24).fill(0), updatedAt: 1,
      }],
      events: [{ id: 'ev1', date: '2026-12-01', time: '', title: '事', detail: '', tag: '工作' }],
    });
    const s = summarizeDays(days);
    expect(s.avgKcal).toBe(2000); // 不是 1000
    expect(s.avgSleep).toBe(420);
    expect(s.avgSteps).toBe(8000);
    expect(s.avgScreen).toBe(180);
    // 饮食+事件+睡眠+屏幕：核心只算吃 = 1/3（事件/自动项不计努力分）
    expect(days[0].cats).toEqual(['food', 'event', 'sleep', 'screen']);
    expect(days[0].coreDone).toBe(1);
    expect(days[0].completeness).toBe(33);
    expect(days[1].completeness).toBe(0);
    expect(s.completenessAvg).toBe(17); // (33+0)/2 四舍五入
    expect(s.recordedDays).toBe(1);
  });

  it('体重变化取首末，单次记录不给变化', () => {
    const mk = (weights: { date: string; kg: number }[]) => summarizeDays(buildDayFacts({
      from: '2026-12-01', to: '2026-12-07', entries: [], plans: [], ...emptyRange,
      weights: weights.map((w, i) => ({ id: `w${i}`, note: '', ...w })),
    }));
    expect(mk([{ date: '2026-12-01', kg: 72 }, { date: '2026-12-07', kg: 71.4 }]).weightDelta)
      .toBeCloseTo(-0.6);
    expect(mk([{ date: '2026-12-01', kg: 72 }]).weightDelta).toBeNull();
  });

  it('trendDelta 前后半段对比，样本不足返回 null', () => {
    expect(trendDelta([400, 420, 440, 460])?.delta).toBe(40);
    expect(trendDelta([400, null, 440])).toBeNull();
    expect(trendDelta([null, null, null, null])).toBeNull();
  });

  it('shiftMonths 上月今日/去年今日含月末钳制', () => {
    expect(shiftMonths('2026-12-30', -1)).toBe('2026-11-30');
    expect(shiftMonths('2026-12-30', -12)).toBe('2025-12-30');
    expect(shiftMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(shiftMonths('2024-03-31', -1)).toBe('2024-02-29');
  });
});

describe('相关性护栏', () => {
  const day = (date: string, over: Partial<DayFacts>): DayFacts => ({
    date, kcal: null, p: null, c: null, f: null, fib: null,
    kcalGoal: null, proteinGoal: null, weightKg: null, sleepMinutes: null,
    steps: null, screenMinutes: null, strengthCount: 0, cardioCount: 0,
    cats: [], coreDone: 0, coreComplete: false, weightRecent7: false, autoSleep: false, autoScreen: false, completeness: 0, ...over,
  });
  const series = (n: number, fn: (i: number) => Partial<DayFacts>): DayFacts[] =>
    Array.from({ length: n }, (_, i) => {
      const d = new Date(2026, 0, 1 + i);
      const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return day(s, fn(i));
    });

  it('pearson 基本正确性与退化情况', () => {
    expect(pearson([[1, 2], [2, 4], [3, 6]])).toBeCloseTo(1);
    expect(pearson([[1, 6], [2, 4], [3, 2]])).toBeCloseTo(-1);
    expect(pearson([[1, 1], [1, 2], [1, 3]])).toBeNull(); // x 无波动
    expect(pearson([[1, 2], [2, 4]])).toBeNull(); // 样本太少
  });

  it('n<30 不给结论（r 为 null、文案为空），但报样本量', () => {
    const days = series(20, (i) => ({
      sleepMinutes: 400 + i * 5, screenMinutes: 300 - i * 5,
    }));
    const [r] = correlations(days);
    expect(r.key).toBe('sleep-screen');
    expect(r.n).toBe(19);
    expect(r.eligible).toBe(false);
    expect(r.r).toBeNull();
    expect(r.text).toBe('');
  });

  it('n≥30 给结论：可能有关 + 样本量 + r，方向正确', () => {
    // 睡得越久次日屏幕越少：强负相关
    const days = series(40, (i) => ({
      sleepMinutes: 360 + (i % 10) * 12,
      screenMinutes: 320 - (((i - 1) % 10 + 10) % 10) * 15, // 与前一晚睡眠对齐
      steps: 5000 + (i % 7) * 800,
      kcal: 2000 + (i % 5) * 100,
      weightKg: 72 + i * 0.01,
    }));
    const results = correlations(days);
    expect(results).toHaveLength(4);
    const first = results[0];
    expect(first.n).toBe(39);
    expect(first.eligible).toBe(true);
    expect(first.r!).toBeLessThan(-0.9);
    expect(first.text).toContain('可能有关');
    expect(first.text).toContain('样本 39 天');
    // 摄入↔次日体重变化：体重恒定增量 → 变化无波动 → 不给结论
    const kw = results.find((x) => x.key === 'kcal-weight')!;
    expect(kw.n).toBe(39);
    expect(kw.eligible).toBe(false);
  });
});

describe('全文搜索 + 标签筛选', () => {
  const input = {
    events: [
      { id: '1', date: '2026-12-01', time: '', title: '项目上线', detail: '顺利', tag: '工作' },
      { id: '2', date: '2026-12-05', time: '', title: '跑步比赛', detail: '', tag: '运动' },
    ],
    reflections: [{ date: '2026-12-03', q1: '项目推进不错', q2: '', q3: '', updatedAt: 1 }],
    entries: [{ ...entry('2026-12-04', 300, 30), foodName: '鸡胸肉（熟）' }],
    strength: [{
      id: 's1', date: '2026-12-02', parts: ['背'], createdAt: 1,
      exercises: [{ name: '高位下拉', part: '背', sets: [{ weightKg: 55, reps: 10 }] }],
    }],
    cardio: [{
      id: 'c1', date: '2026-12-06', type: '爬楼', minutes: 30,
      distanceKm: null, floors: 60, createdAt: 1,
    }],
  };

  it('关键词跨四类命中，按日期倒序', () => {
    const hits = searchRecords(input, '项目');
    expect(hits.map((h) => h.kind)).toEqual(['reflection', 'event']);
    expect(searchRecords(input, '鸡胸')[0].kind).toBe('food');
    expect(searchRecords(input, '高位')[0].kind).toBe('exercise');
    expect(searchRecords(input, '爬楼')[0].title).toContain('30 分钟');
    expect(searchRecords(input, '不存在的词')).toEqual([]);
    expect(searchRecords(input, '')).toEqual([]);
  });

  it('标签筛选只看该标签事件，关键词可空可叠加', () => {
    expect(searchRecords(input, '', '工作').map((h) => h.title)).toEqual(['项目上线']);
    expect(searchRecords(input, '项目', '运动')).toEqual([]);
    expect(searchRecords(input, '', '财务')).toEqual([]);
  });
});

describe('食物排序 / 训练历史纯函数', () => {
  const food = (name: string, useCount: number, lastUsedAt: number | null, createdAt = 0): Food => ({
    id: name, name, kcal: 100, p: 10, c: 10, f: 5, fib: 2,
    servingGrams: null, lastGrams: null, category: '我的', builtin: false,
    seedVersion: 0, userModified: false, useCount, lastUsedAt, createdAt,
  });
  it('次数为主、最近为辅、未用垫底', () => {
    const now = 100 * 86400000;
    const sorted = sortFoods([
      food('未用新', 0, null, 90), food('常用旧', 5, now - 60 * 86400000),
      food('常用新', 5, now), food('最常用', 9, now - 90 * 86400000),
      food('未用旧', 0, null, 10),
    ], now);
    expect(sorted.map((f) => f.name)).toEqual(
      ['最常用', '常用新', '常用旧', '未用新', '未用旧']);
  });

  const sessions = [
    {
      id: 'a', date: '2026-12-01', parts: ['背'], createdAt: 1,
      exercises: [{ name: '高位下拉', part: '背', sets: [{ weightKg: 50, reps: 10 }, { weightKg: 50, reps: 8 }] }],
    },
    {
      id: 'b', date: '2026-12-08', parts: ['腿'], createdAt: 2,
      exercises: [{ name: '深蹲', part: '腿', sets: [{ weightKg: 80, reps: 5 }] }],
    },
    {
      id: 'c', date: '2026-12-15', parts: ['背', '手臂'], createdAt: 3,
      exercises: [
        { name: '高位下拉', part: '背', sets: [{ weightKg: 55, reps: 10 }] },
        { name: '引体向上', part: '背', sets: [{ weightKg: null, reps: 6 }] },
      ],
    },
  ];
  it('复制上次同部位：交集匹配、不含当天、取最近', () => {
    expect(lastStrengthForParts(sessions, ['背'], '2026-12-20')?.id).toBe('c');
    expect(lastStrengthForParts(sessions, ['背'], '2026-12-15')?.id).toBe('a');
    expect(lastStrengthForParts(sessions, ['胸'], '2026-12-20')).toBeNull();
    expect(lastStrengthForParts(sessions, [], '2026-12-20')?.id).toBe('c');
  });
  it('动作历史：倒序、容量与最大负重、自重处理', () => {
    const rows = exerciseHistory(sessions, '高位下拉');
    expect(rows.map((r) => r.date)).toEqual(['2026-12-15', '2026-12-01']);
    expect(rows[1].volume).toBe(50 * 18);
    expect(rows[0].maxWeightKg).toBe(55);
    expect(exerciseHistory(sessions, '引体向上')[0].maxWeightKg).toBeNull();
    expect(exerciseNames(sessions)).toEqual(['高位下拉', '引体向上', '深蹲']);
  });
  it('模板草稿预填重量次数', () => {
    const draft = strengthToDraft(sessions[2]);
    expect(draft.parts).toEqual(['背', '手臂']);
    expect(draft.exs[0].sets).toEqual([{ w: '55', reps: '10' }]);
    expect(draft.exs[1].sets).toEqual([{ w: '', reps: '6' }]);
  });
});

describe('模板与使用统计落库', () => {
  let repo: Repo;
  beforeEach(async () => { repo = await freshRepo(); });

  it('记餐累加 useCount/lastUsedAt，listFoods 常吃在前', async () => {
    const foods = await repo.listFoods();
    const egg = foods.find((f) => f.name === '鸡蛋')!;
    const milk = foods.find((f) => f.name === '牛奶')!;
    const add = (f: Food) => repo.addEntry({
      date: '2026-12-30', meal: 'breakfast', snackSlot: null, foodId: f.id,
      foodName: f.name, grams: 50, kcal: 72, p: 6, c: 1, f: 5, fib: 0,
    });
    await add(egg); await add(egg); await add(milk);
    const after = await repo.listFoods();
    expect(after[0].name).toBe('鸡蛋');
    expect(after[0].useCount).toBe(2);
    expect(after[0].lastUsedAt).not.toBeNull();
    expect(after[1].name).toBe('牛奶');
  });

  it('训练模板/餐模板增删与一键加入', async () => {
    const st = await repo.addStrengthTemplate({
      name: '背日', parts: ['背'],
      exercises: [{ name: '高位下拉', part: '背', sets: [{ weightKg: 55, reps: 10 }] }],
    });
    expect(await repo.listStrengthTemplates()).toHaveLength(1);
    const entryRow = await repo.addEntry({
      date: '2026-12-29', meal: 'lunch', snackSlot: null, foodId: null,
      foodName: '米饭（熟）', grams: 200, kcal: 232, p: 6, c: 52, f: 1, fib: 2,
    });
    const mt = await repo.addMealTemplate({
      name: '常吃午餐', meal: 'lunch', snackSlot: null,
      items: entriesToTemplateItems([entryRow]),
    });
    expect(await repo.applyMealTemplate(mt, '2026-12-30')).toBe(1);
    const today = await repo.entriesForDate('2026-12-30');
    expect(today).toHaveLength(1);
    expect(today[0].foodName).toBe('米饭（熟）');
    await repo.deleteStrengthTemplate(st.id);
    await repo.deleteMealTemplate(mt.id);
    expect(await repo.listStrengthTemplates()).toHaveLength(0);
    expect(await repo.listMealTemplates()).toHaveLength(0);
  });

  it('repo.search 跨表命中', async () => {
    await repo.addEvent({ date: '2026-12-30', time: '', title: '定版发布', detail: '', tag: '工作' });
    await repo.saveReflection({ date: '2026-12-30', q1: '定版顺利', q2: '', q3: '', updatedAt: 1 });
    const hits = await repo.search('定版');
    expect(hits.map((h) => h.kind).sort()).toEqual(['event', 'reflection']);
    expect((await repo.search('', '工作'))[0].title).toBe('定版发布');
  });

  it('导出含模板与 useCount，往返一致；清空删模板并重置次数', async () => {
    await repo.addStrengthTemplate({ name: '腿日', parts: ['腿'], exercises: [] });
    await repo.addMealTemplate({ name: '早餐模板', meal: 'breakfast', snackSlot: null, items: [] });
    const egg = (await repo.listFoods()).find((f) => f.name === '鸡蛋')!;
    await repo.addEntry({
      date: '2026-12-30', meal: 'breakfast', snackSlot: null, foodId: egg.id,
      foodName: egg.name, grams: 50, kcal: 72, p: 6, c: 1, f: 5, fib: 0,
    });
    const exported = await repo.exportAll();
    expect(exported.schemaVersion).toBe(6);
    expect(exported.tables.strengthTemplates).toHaveLength(1);
    expect(exported.tables.mealTemplates).toHaveLength(1);
    expect(exported.tables.foods.find((f) => f.name === '鸡蛋')?.useCount).toBe(1);

    await repo.clearAll();
    expect(await repo.listStrengthTemplates()).toHaveLength(0);
    expect((await repo.listFoods()).find((f) => f.name === '鸡蛋')?.useCount).toBe(0);

    await repo.importAll(exported);
    const again = await repo.exportAll();
    expect(again.tables.strengthTemplates).toEqual(exported.tables.strengthTemplates);
    expect(again.tables.mealTemplates).toEqual(exported.tables.mealTemplates);
    expect(again.tables.foods.find((f) => f.name === '鸡蛋')?.useCount).toBe(1);
  });

  it('旧备份 v3（无模板字段）可导入，模板为空', async () => {
    const exported = await repo.exportAll();
    const v3 = JSON.parse(JSON.stringify(exported));
    v3.schemaVersion = 3;
    delete v3.tables.strengthTemplates;
    delete v3.tables.mealTemplates;
    for (const f of v3.tables.foods) { delete f.useCount; delete f.lastUsedAt; }
    await repo.importAll(v3);
    expect(await repo.listStrengthTemplates()).toEqual([]);
    expect((await repo.listFoods()).length).toBe(37);
    expect((await repo.exportAll()).schemaVersion).toBe(6);
  });

  it('非法模板导入被拒且数据不变', async () => {
    await repo.addStrengthTemplate({ name: '背日', parts: ['背'], exercises: [] });
    const exported = await repo.exportAll();
    const bad = JSON.parse(JSON.stringify(exported));
    bad.tables.mealTemplates = [{ id: 'x', name: '坏', meal: 'brunch', items: [] }];
    await expect(repo.importAll(bad)).rejects.toThrow();
    expect(await repo.listStrengthTemplates()).toHaveLength(1);
  });
});
