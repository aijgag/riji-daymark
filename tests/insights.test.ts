/**
 * 1.2.0 本地规则：回顾洞察人话结论 + 一天叙事纯函数单测。
 */
import { describe, it, expect } from 'vitest';
import { buildInsights } from '../src/data/insights';
import { dayNarrative } from '../src/data/narrative';
import { buildDayFacts, type DayFacts } from '../src/data/trends';
import { toMarkdown } from '../src/data/exporters';
import type { ExportData, MealEntry, StrengthSession } from '../src/data/types';

const entry = (date: string, meal: MealEntry['meal'], p: number): MealEntry => ({
  id: `${date}-${meal}`, date, meal, snackSlot: null, foodId: null,
  foodName: '测试餐', grams: 100, kcal: 500, p, c: 50, f: 10, fib: 5, createdAt: 1,
});
const strength = (date: string, name: string, w: number, reps: number): StrengthSession => ({
  id: `${date}-${name}`, date, parts: ['胸'],
  exercises: [{ name, part: '胸', sets: [{ weightKg: w, reps }] }], createdAt: 1,
});
const day = (date: string, over: Partial<DayFacts>): DayFacts => ({
  date, kcal: null, p: null, c: null, f: null, fib: null,
  kcalGoal: null, proteinGoal: null, weightKg: null, sleepMinutes: null,
  steps: null, screenMinutes: null, strengthCount: 0, cardioCount: 0,
  cats: [], coreDone: 0, coreComplete: false, weightRecent7: false, autoSleep: false, autoScreen: false, completeness: 0, ...over,
});

describe('洞察结论条', () => {
  it('蛋白质达标天数 + 最弱餐次', () => {
    const days = buildDayFacts({
      from: '2026-12-28', to: '2026-12-30',
      entries: [
        entry('2026-12-28', 'lunch', 140), entry('2026-12-28', 'breakfast', 10),
        entry('2026-12-29', 'lunch', 60), entry('2026-12-28', 'dinner', 40),
        entry('2026-12-29', 'dinner', 40), entry('2026-12-30', 'dinner', 40),
        entry('2026-12-30', 'lunch', 150),
      ],
      plans: [{
        id: 'p', version: 1, effectiveDate: '2026-12-01', mode: 'custom', aim: 'maintain',
        weightKg: 70, proteinPerKg: 2, carbPerKg: 3, fatPerKg: 0.8, fiberPer1000: 14,
        baseGoals: { kcal: 2000, p: 140, c: 210, f: 56, fib: 28 },
        ledger: {
          mode: 'adaptive', aim: 'maintain', adaptiveCoef: 0.5, adaptiveCapKcal: 400,
          coefRunRide: 0.7, coefWalkStairs: 0.6, coefStrength: 0.5,
          staticCapKcal: 600, minKcal: 1500, fatFloorPerKg: 0.6,
        }, createdAt: 1,
      }],
      weights: [], health: [], screen: [], events: [], reflections: [],
      strength: [], cardio: [],
    });
    const lines = buildInsights({
      days, periodLabel: '本周', totalRecordedDays: 40,
      entries: [
        entry('2026-12-28', 'lunch', 140), entry('2026-12-28', 'breakfast', 10),
        entry('2026-12-29', 'lunch', 60), entry('2026-12-28', 'dinner', 40),
        entry('2026-12-29', 'dinner', 40), entry('2026-12-30', 'dinner', 40), entry('2026-12-30', 'lunch', 150),
      ],
      strength: [],
    });
    // 达标：28日150g、30日150g = 2/3；早餐日均 3g 最少
    expect(lines[0]).toContain('本周有 1 天蛋白质没达标（达标 2/3 天）');
    expect(lines[0]).toContain('主要差在早餐');
    expect(lines[0]).toContain('样本 3 天 · 可信度低');
  });

  it('睡眠<6h 次日屏幕：护栏足够才显示可能有关', () => {
    const mk = (sleeps: number[], screens: number[]) => sleeps.map((s, i) =>
      day(`2026-12-${String(20 + i).padStart(2, '0')}`,
        { sleepMinutes: s, screenMinutes: screens[i], cats: ['sleep', 'screen'] }));
    // 短睡 3 次后次日屏幕 400，对照 3 次后 300
    const enough = mk(
      [300, 480, 300, 480, 300, 480, 480],
      [0, 400, 0, 400, 0, 400, 300].map((v, i) => (i === 0 ? 300 : v)),
    );
    // 构造明确配对：i 睡眠 -> i+1 屏幕
    const days = [
      day('2026-12-20', { sleepMinutes: 300, screenMinutes: 300 }),
      day('2026-12-21', { sleepMinutes: 480, screenMinutes: 400 }),
      day('2026-12-22', { sleepMinutes: 300, screenMinutes: 300 }),
      day('2026-12-23', { sleepMinutes: 480, screenMinutes: 420 }),
      day('2026-12-24', { sleepMinutes: 300, screenMinutes: 300 }),
      day('2026-12-25', { sleepMinutes: 480, screenMinutes: 410 }),
      day('2026-12-26', { sleepMinutes: 480, screenMinutes: 300 }),
      day('2026-12-27', { sleepMinutes: 480, screenMinutes: 310 }),
      day('2026-12-28', { sleepMinutes: 480, screenMinutes: 290 }),
      day('2026-12-29', { sleepMinutes: null, screenMinutes: 300 }),
    ];
    void enough;
    const lines = buildInsights({ days, entries: [], strength: [], periodLabel: '本月', totalRecordedDays: 40 });
    expect(lines.some((l) => l.includes('可能有关') && l.includes('样本') && l.includes('可信度'))).toBe(true);
    // 样本不足不显示
    const few = buildInsights({
      days: days.slice(0, 4), entries: [], strength: [], periodLabel: '本周',
    });
    expect(few.some((l) => l.includes('可能有关'))).toBe(false);
  });

  it('动作容量最近三次上涨 + 最完整日', () => {
    const days = [
      day('2026-12-28', { cats: ['food'], coreDone: 1 }),
      day('2026-12-29', { cats: ['food', 'exercise', 'event', 'reflection', 'weight', 'sleep'], coreDone: 3 }),
      day('2026-12-30', { cats: ['food', 'exercise'], coreDone: 2 }),
    ];
    const lines = buildInsights({
      days, entries: [], periodLabel: '本周', totalRecordedDays: 40,
      strength: [
        strength('2026-12-20', '卧推', 80, 10),
        strength('2026-12-24', '卧推', 90, 10),
        strength('2026-12-28', '卧推', 100, 10),
      ],
    });
    expect(lines.some((l) => l.includes('卧推最近三次容量 800→900→1000'))).toBe(true);
    expect(lines.some((l) => l.includes('涨了 25%'))).toBe(true);
    expect(lines.some((l) => l.includes('本周核心三件最齐的是周二（3/3）'))).toBe(true);
  });

  it('数据不足只报已记天数', () => {
    const lines = buildInsights({
      days: [day('2026-12-30', { cats: ['food'] })],
      entries: [], strength: [], periodLabel: '本周',
    });
    expect(lines[0]).toContain('收集期');
    expect(lines).toContain('本周已记 1 天');
  });
});

describe('一天叙事', () => {
  it('睡眠/训练/短板/屏幕/反思原文拼段', () => {
    const text = dayNarrative({
      sleepMinutes: 432, steps: 8000, weightKg: 72.5,
      entries: [{ ...entry('2026-12-30', 'lunch', 60), c: 180, f: 50, fib: 25 }],
      goals: { kcal: 2000, p: 140, c: 210, f: 56, fib: 28 },
      strength: [{
        id: 's', date: '2026-12-30', parts: ['背'],
        exercises: [{ name: '高位下拉', part: '背', sets: [{ weightKg: 55, reps: 10 }] }],
        createdAt: 1,
      }],
      cardio: [{
        id: 'c', date: '2026-12-30', type: '爬楼', minutes: 30,
        distanceKm: null, floors: 60, createdAt: 1,
      }],
      screenMinutes: 255,
      events: [{ id: 'e', date: '2026-12-30', time: '10:00', title: '定版', detail: '', tag: '工作' }],
      reflection: { date: '2026-12-30', q1: '今天不错', q2: '', q3: '早睡', updatedAt: 1 },
    });
    expect(text).toContain('昨晚睡了 7 小时 12 分');
    expect(text).toContain('练了背（高位下拉）');
    expect(text).toContain('爬楼 30 分钟');
    expect(text).toContain('蛋白质还差 80g，是今天的短板');
    expect(text).toContain('屏幕用了 4 小时 15 分');
    expect(text).toContain('「定版」');
    expect(text).toContain('反思里写道：「今天不错；早睡」');
  });

  it('全空与无目标不编造', () => {
    expect(dayNarrative({
      sleepMinutes: null, steps: null, weightKg: null, entries: [], goals: null,
      strength: [], cardio: [], screenMinutes: null, events: [], reflection: null,
    })).toBe('这一天未记录。');
    const noGoal = dayNarrative({
      sleepMinutes: null, steps: null, weightKg: null,
      entries: [entry('2026-12-30', 'lunch', 60)], goals: null,
      strength: [], cardio: [], screenMinutes: null, events: [], reflection: null,
    });
    expect(noGoal).toContain('吃了 500 kcal');
    expect(noGoal).not.toContain('短板');
  });

  it('Markdown 导出含一天叙事段', () => {
    const data = {
      app: 'riji', schemaVersion: 4, exportedAt: '2026-12-30T00:00:00Z',
      timezone: 'Asia/Shanghai',
      tables: {
        foods: [], mealEntries: [entry('2026-12-30', 'lunch', 60)],
        weights: [], events: [], reflections: [{
          date: '2026-12-30', q1: '今天不错', q2: '', q3: '', updatedAt: 1,
        }],
        strength: [], cardio: [], healthDays: [], screenDays: [],
        appCategories: [], goals: { kcal: 2000, p: 140, c: 210, f: 56, fib: 28 },
        profile: { heightCm: null, age: null, sex: null, activity: 'light' },
        goalPlans: [], reminder: { enabled: false, hour: 21, minute: 30 },
        backup: { period: 'off', lastExportAt: null },
        strengthTemplates: [], mealTemplates: [],
      },
    } as unknown as ExportData;
    const md = toMarkdown(data);
    expect(md).toContain('## 区间洞察');
    expect(md).toContain('### 一天叙事');
    expect(md).toContain('反思里写道：「今天不错」');
  });
});

describe('1.2.0 补强', () => {
  it('最完整日反思最具体点名', () => {
    const lines = buildInsights({
      days: [
        day('2026-12-29', { cats: ['food'], coreDone: 1 }),
        day('2026-12-30', { cats: ['food', 'exercise', 'event', 'reflection', 'weight'], coreDone: 3 }),
      ],
      entries: [], strength: [], periodLabel: '本周', totalRecordedDays: 40,
      reflections: [
        { date: '2026-12-29', q1: '还行', q2: '', q3: '', updatedAt: 1 },
        { date: '2026-12-30', q1: '今天把拖了很久的事情推进完了，很具体', q2: '', q3: '', updatedAt: 1 },
      ],
    });
    expect(lines.some((l) => l.includes('反思写得最具体'))).toBe(true);
  });
});
