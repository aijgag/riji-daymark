/**
 * 饮食目标双模式 + 运动双账本纯函数测试（构造数据）。
 * 覆盖：自定义倍数、系统推荐、计划生效日期、体重过期、自适应反推
 * （含数据不足不校正）、活动增量打折、静态净消耗打折与上限、
 * 共同护栏（碳水优先/蛋白固定/脂肪下限/纤维不变/热量下限）、
 * 减重过快提醒、备份到期、仓库层计划版本与导出导入往返。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createSqlJsDriver } from '../src/data/driver';
import { Repo } from '../src/data/repo';
import {
  activityBaseline, adaptiveActivityExtra, adaptiveAdjustment, addDaysStr,
  applyExtra, backupDue, customGoals, estimateTdee, goalsFromEdited,
  losingTooFast, mondayOf, planForDate, recommendGoals, resolveDayGoal,
  smoothedSlopeKgPerDay, staticExerciseExtra, weightAgeDays, weightSlopeKgPerDay,
} from '../src/data/goals';
import {
  DEFAULT_LEDGER, type CardioSession, type GoalPlan, type Profile,
  type StrengthSession,
} from '../src/data/types';

const profile: Profile = { heightCm: 175, age: 30, sex: 'male', activity: 'light' };

function makePlan(over: Partial<GoalPlan> = {}): GoalPlan {
  return {
    id: 'p1', version: 1, effectiveDate: '2026-12-01', mode: 'custom',
    aim: 'maintain', weightKg: 80, proteinPerKg: 1.8, carbPerKg: 2.5,
    fatPerKg: 0.6, fiberPer1000: 14,
    baseGoals: { kcal: 1808, p: 144, c: 200, f: 48, fib: 25 },
    ledger: { ...DEFAULT_LEDGER }, createdAt: 0, ...over,
  };
}

/** 构造 asOf 前 n 天的摄入（每天 kcal）与体重（线性变化） */
function series(asOf: string, days: number, kcal: number, w0: number, w1: number) {
  const intake = Array.from({ length: days }, (_, i) => ({
    date: addDaysStr(asOf, -(days - i)), kcal,
  }));
  const weights = Array.from({ length: days }, (_, i) => ({
    date: addDaysStr(asOf, -(days - i)),
    kg: w0 + ((w1 - w0) * i) / Math.max(1, days - 1),
  }));
  return { intake, weights };
}

describe('自定义模式', () => {
  it('80kg × 碳水2.5/蛋白1.8/脂肪0.6 = 200/144/48g，1808kcal，纤维按14g/1000kcal', () => {
    const g = customGoals({
      weightKg: 80, proteinPerKg: 1.8, carbPerKg: 2.5, fatPerKg: 0.6, fiberPer1000: 14,
    });
    expect(g).toEqual({ kcal: 1808, p: 144, c: 200, f: 48, fib: 25 });
  });
  it('纤维倍数可改', () => {
    const g = customGoals({
      weightKg: 80, proteinPerKg: 1.8, carbPerKg: 2.5, fatPerKg: 0.6, fiberPer1000: 20,
    });
    expect(g.fib).toBe(36);
  });
});

describe('系统推荐模式', () => {
  it('Mifflin-St Jeor + 活动量，增肌/减脂/维持方向与范围', () => {
    const maintain = recommendGoals(profile, 80, 'maintain')!;
    // BMR=800+1093.75-150+5=1748.75→1749；TDEE=1748.75*1.375=2404.5→2405(四舍五入2404/2405容差)
    expect(maintain.bmr).toBe(1749);
    expect(Math.abs(maintain.tdee - 2404)).toBeLessThanOrEqual(1);
    expect(maintain.goals.p).toBe(144); // 1.8g/kg
    expect(maintain.goals.f).toBe(64); // 0.8g/kg
    expect(maintain.kcalRange[0]).toBeLessThan(maintain.goals.kcal);
    expect(maintain.kcalRange[1]).toBeGreaterThan(maintain.goals.kcal);
    const gain = recommendGoals(profile, 80, 'gain')!;
    const lose = recommendGoals(profile, 80, 'lose')!;
    expect(gain.goals.kcal - maintain.goals.kcal).toBe(300);
    expect(maintain.goals.kcal - lose.goals.kcal).toBe(500);
    expect(lose.goals.p).toBe(176); // 2.2g/kg
    // 碳水补余量：三大营养素热量≈总热量
    const sum = 4 * gain.goals.p + 4 * gain.goals.c + 9 * gain.goals.f;
    expect(Math.abs(sum - gain.goals.kcal)).toBeLessThanOrEqual(2);
  });
  it('档案不全返回 null（空状态引导）', () => {
    expect(recommendGoals({ ...profile, heightCm: null }, 80, 'gain')).toBeNull();
    expect(recommendGoals({ ...profile, sex: null }, 80, 'gain')).toBeNull();
    expect(recommendGoals(profile, null, 'gain')).toBeNull();
  });
  it('推荐值可编辑：改热量/蛋白/脂肪后碳水补余量', () => {
    expect(goalsFromEdited(2200, 160, 60, 30))
      .toEqual({ kcal: 2200, p: 160, c: 255, f: 60, fib: 30 });
  });
});

describe('计划生效日期', () => {
  const plans = [
    makePlan({ id: 'a', version: 1, effectiveDate: '2026-12-01' }),
    makePlan({ id: 'b', version: 2, effectiveDate: '2026-12-20' }),
    makePlan({ id: 'c', version: 3, effectiveDate: '2026-12-20' }),
  ];
  it('历史日期用当时计划，新计划不改写历史', () => {
    expect(planForDate(plans, '2026-11-30')).toBeNull();
    expect(planForDate(plans, '2026-12-10')?.id).toBe('a');
    expect(planForDate(plans, '2026-12-20')?.id).toBe('c'); // 同日取最新版本
    expect(planForDate(plans, '2027-01-05')?.id).toBe('c');
  });
  it('体重 >14 天未更新提醒', () => {
    const w = { id: 'w', date: '2026-12-01', kg: 80, note: '' };
    expect(weightAgeDays(w, '2026-12-15')).toBe(14);
    expect(weightAgeDays(w, '2026-12-16')).toBe(15);
    expect(weightAgeDays(null, '2026-12-16')).toBeNull();
  });
  it('周锚点为周一', () => {
    expect(mondayOf('2026-12-30')).toBe('2026-12-28'); // 周三→周一
    expect(mondayOf('2026-12-28')).toBe('2026-12-28');
  });
});

describe('自适应反推', () => {
  const asOf = '2026-12-28';
  it('体重稳定：反推消耗≈摄入均值', () => {
    const { intake, weights } = series(asOf, 28, 2400, 80, 80);
    const est = estimateTdee(intake, weights, asOf);
    expect(est.status).toBe('ok');
    expect(est.tdee).toBe(2400);
    expect(est.slopeKgPerWeek).toBeCloseTo(0, 5);
  });
  it('吃2400仍每周减0.35kg：反推消耗≈2400+0.05*7700=2785', () => {
    const { intake, weights } = series(asOf, 28, 2400, 81.4, 80.05);
    const est = estimateTdee(intake, weights, asOf);
    expect(est.status).toBe('ok');
    expect(est.slopeKgPerWeek!).toBeCloseTo(-0.35, 1);
    expect(Math.abs(est.tdee! - 2785)).toBeLessThan(30);
  });
  it('摄入记录天数不足不校正', () => {
    const { intake, weights } = series(asOf, 28, 2400, 80, 80);
    const est = estimateTdee(intake.slice(0, 10), weights, asOf);
    expect(est.status).toBe('insufficient-intake');
    expect(est.tdee).toBeNull();
    expect(adaptiveAdjustment(est, 2000, 'maintain')).toBe(0);
  });
  it('摄入覆盖率不足（隔天记）不校正', () => {
    const { intake, weights } = series(asOf, 28, 2400, 80, 80);
    const sparse = intake.filter((_, i) => i % 2 === 0); // 14天但覆盖50%
    const est = estimateTdee(sparse, weights, asOf);
    expect(est.status).toBe('insufficient-intake');
  });
  it('称重太少不校正', () => {
    const { intake, weights } = series(asOf, 28, 2400, 80, 80);
    const est = estimateTdee(intake, weights.slice(0, 4), asOf);
    expect(est.status).toBe('insufficient-weight');
    expect(adaptiveAdjustment(est, 2000, 'lose')).toBe(0);
  });
  it('校正量钳制 ±300，方向盈余/缺口计入', () => {
    const est = {
      status: 'ok' as const, tdee: 3000, slopeKgPerWeek: 0,
      intakeDays: 28, weighIns: 28, avgIntake: 3000,
    };
    expect(adaptiveAdjustment(est, 2000, 'maintain')).toBe(300);
    expect(adaptiveAdjustment(est, 2000, 'lose')).toBe(300); // 2500-2000=500→钳300
    expect(adaptiveAdjustment({ ...est, tdee: 1500 }, 2200, 'maintain')).toBe(-300);
    expect(adaptiveAdjustment(est, 2800, 'gain')).toBe(300); // 3300-2800=500→钳300
    expect(adaptiveAdjustment(est, 3100, 'gain')).toBe(200);
  });
  it('回归斜率与7日均线斜率一致（线性数据）', () => {
    const { weights } = series(asOf, 28, 2400, 82, 80);
    const reg = weightSlopeKgPerDay(weights)!;
    const smooth = smoothedSlopeKgPerDay(weights)!;
    expect(reg).toBeCloseTo(-2 / 27, 4);
    expect(Math.abs(smooth - reg)).toBeLessThan(0.02);
  });
});

describe('活动增量打折（自适应）', () => {
  const date = '2026-12-30';
  const history = Array.from({ length: 28 }, (_, i) => ({
    date: addDaysStr(date, -(28 - i)), activeKcal: 300,
  }));
  it('基线为近28天中位数，样本不足为 null', () => {
    expect(activityBaseline(history, date)).toBe(300);
    expect(activityBaseline(history.slice(0, 5), date)).toBeNull();
  });
  it('只对高于基线增量打折，低于基线不扣', () => {
    expect(adaptiveActivityExtra(700, 300, DEFAULT_LEDGER)).toBe(200); // 400*0.5
    expect(adaptiveActivityExtra(200, 300, DEFAULT_LEDGER)).toBe(0);
    expect(adaptiveActivityExtra(null, 300, DEFAULT_LEDGER)).toBe(0);
    expect(adaptiveActivityExtra(700, null, DEFAULT_LEDGER)).toBe(0);
  });
  it('增量计入有上限', () => {
    expect(adaptiveActivityExtra(5000, 300, DEFAULT_LEDGER))
      .toBe(DEFAULT_LEDGER.adaptiveCapKcal);
  });
});

describe('静态账本净消耗打折', () => {
  const cardio = (type: string, minutes: number): CardioSession => ({
    id: type, date: '2026-12-30', type, minutes,
    distanceKm: null, floors: null, createdAt: 0,
  });
  const strength: StrengthSession = {
    id: 's', date: '2026-12-30', parts: ['背'],
    exercises: [{ name: '高位下拉', part: '背', sets: Array.from({ length: 10 }, () => ({ weightKg: 55, reps: 10 })) }],
    createdAt: 0,
  };
  it('跑步70%/快走60%/爬楼60%/力量50%（80kg）', () => {
    // 跑步60min净=(9.8-1)*80=704，*0.7=493
    expect(staticExerciseExtra([cardio('跑步', 60)], [], 80, DEFAULT_LEDGER)).toBe(493);
    // 快走60min净=(4.3-1)*80=264，*0.6=158
    expect(staticExerciseExtra([cardio('快走', 60)], [], 80, DEFAULT_LEDGER)).toBe(158);
    // 爬楼30min净=(8.8-1)*80*0.5=312，*0.6=187
    expect(staticExerciseExtra([cardio('爬楼', 30)], [], 80, DEFAULT_LEDGER)).toBe(187);
    // 力量10组≈30min净=(5-1)*80*0.5=160，*0.5=80
    expect(staticExerciseExtra([], [strength], 80, DEFAULT_LEDGER)).toBe(80);
  });
  it('计入上限与系数可调、无体重不计', () => {
    expect(staticExerciseExtra([cardio('跑步', 300)], [], 80, DEFAULT_LEDGER))
      .toBe(DEFAULT_LEDGER.staticCapKcal);
    const ledger = { ...DEFAULT_LEDGER, coefRunRide: 1, staticCapKcal: 2000 };
    expect(staticExerciseExtra([cardio('跑步', 60)], [], 80, ledger)).toBe(704);
    expect(staticExerciseExtra([cardio('跑步', 60)], [], null, DEFAULT_LEDGER)).toBe(0);
  });
});

describe('共同护栏 applyExtra', () => {
  const base = { kcal: 1808, p: 144, c: 200, f: 48, fib: 25 };
  const opts = { weightKg: 80, proteinPerKg: 1.8, fatFloorPerKg: 0.6, minKcal: 1500 };
  it('额外热量优先加碳水，蛋白固定、纤维不变', () => {
    const g = applyExtra(base, 400, opts);
    expect(g.kcal).toBe(2208);
    expect(g.p).toBe(144);
    expect(g.fib).toBe(25);
    expect(g.c).toBe(300); // +100g碳水
    expect(g.f).toBe(48);
  });
  it('负校正先减碳水，脂肪不低于下限', () => {
    const lowFat = { ...base, f: 30 };
    const g = applyExtra(lowFat, -200, opts);
    expect(g.f).toBe(48); // 0.6*80下限
    expect(g.p).toBe(144);
    expect(g.kcal).toBe(1608);
  });
  it('摄入目标下限', () => {
    const g = applyExtra(base, -1000, opts);
    expect(g.kcal).toBe(1500);
    expect(g.c).toBeGreaterThan(0);
  });
  it('减重速率>每周体重1%提醒', () => {
    expect(losingTooFast(-0.9, 80)).toBe(true);
    expect(losingTooFast(-0.8, 80)).toBe(false);
    expect(losingTooFast(null, 80)).toBe(false);
  });
});

describe('当日目标解析 resolveDayGoal', () => {
  const date = '2026-12-30'; // 周三，锚点周一12-28
  it('无计划返回 null（空状态）', () => {
    expect(resolveDayGoal({
      plans: [], date, weightKg: 80, intake: [], weights: [],
      activeByDay: [], todayActiveKcal: null, cardio: [], strength: [],
    })).toBeNull();
  });
  it('自适应：数据不足不校正，只报状态；活动增量照常打折', () => {
    const activeByDay = Array.from({ length: 28 }, (_, i) => ({
      date: addDaysStr(date, -(28 - i)), activeKcal: 300,
    }));
    const r = resolveDayGoal({
      plans: [makePlan()], date, weightKg: 80, intake: [], weights: [],
      activeByDay, todayActiveKcal: 700, cardio: [], strength: [],
    })!;
    expect(r.estimate?.status).toBe('insufficient-intake');
    expect(r.adjustmentKcal).toBe(0);
    expect(r.activityKcal).toBe(200);
    expect(r.goals.kcal).toBe(2008);
  });
  it('自适应：数据充足按周锚点校正', () => {
    const { intake, weights } = series('2026-12-28', 28, 2400, 80, 80);
    const r = resolveDayGoal({
      plans: [makePlan()], date, weightKg: 80, intake, weights,
      activeByDay: [], todayActiveKcal: null, cardio: [], strength: [],
    })!;
    expect(r.estimate?.status).toBe('ok');
    expect(r.adjustmentKcal).toBe(300); // 2400-1808=592→钳300
    expect(r.goals.kcal).toBe(2108);
  });
  it('静态：运动净消耗打折计入，不做自适应校正', () => {
    const plan = makePlan({ ledger: { ...DEFAULT_LEDGER, mode: 'static' } });
    const r = resolveDayGoal({
      plans: [plan], date, weightKg: 80, intake: [], weights: [],
      activeByDay: [], todayActiveKcal: 999,
      cardio: [{
        id: 'c', date, type: '跑步', minutes: 60,
        distanceKm: null, floors: null, createdAt: 0,
      }],
      strength: [],
    })!;
    expect(r.adjustmentKcal).toBe(0);
    expect(r.activityKcal).toBe(493);
    expect(r.goals.kcal).toBe(1808 + 493);
    expect(r.goals.c).toBeGreaterThan(200);
  });
});

describe('备份到期', () => {
  const now = Date.UTC(2026, 11, 30);
  it('关/每周/每月/从未导出', () => {
    expect(backupDue({ period: 'off', lastExportAt: null }, now)).toBe(false);
    expect(backupDue({ period: 'weekly', lastExportAt: null }, now)).toBe(true);
    expect(backupDue({ period: 'weekly', lastExportAt: now - 6 * 86400000 }, now)).toBe(false);
    expect(backupDue({ period: 'weekly', lastExportAt: now - 7 * 86400000 }, now)).toBe(true);
    expect(backupDue({ period: 'monthly', lastExportAt: now - 29 * 86400000 }, now)).toBe(false);
    expect(backupDue({ period: 'monthly', lastExportAt: now - 30 * 86400000 }, now)).toBe(true);
  });
});

describe('仓库层：档案/计划/提醒/备份', () => {
  const wasmBinary = readFileSync(
    new URL('../node_modules/sql.js/dist/sql-wasm.wasm', import.meta.url),
  );
  let repo: Repo;
  beforeEach(async () => {
    repo = new Repo(await createSqlJsDriver({ wasmBinary, persist: false } as never));
    await repo.init();
  });
  it('计划版本自增、历史保留、导出导入往返', async () => {
    await repo.saveProfile(profile);
    const { id: _id, version: _v, createdAt: _c, ...rest } = makePlan();
    const p1 = await repo.addGoalPlan(rest);
    const p2 = await repo.addGoalPlan({ ...rest, effectiveDate: '2026-12-20' });
    expect(p1.version).toBe(1);
    expect(p2.version).toBe(2);
    expect(await repo.listGoalPlans()).toHaveLength(2);
    await repo.saveReminder({ enabled: true, hour: 21, minute: 30 });
    await repo.saveBackup({ period: 'weekly', lastExportAt: 123 });
    const exported = await repo.exportAll();
    expect(exported.schemaVersion).toBe(6);
    await repo.clearAll();
    expect(await repo.listGoalPlans()).toHaveLength(0);
    expect((await repo.getProfile()).heightCm).toBeNull();
    await repo.importAll(exported);
    const again = await repo.exportAll();
    expect(again.tables).toEqual(exported.tables);
    expect((await repo.getReminder()).enabled).toBe(true);
  });
  it('旧版 v2 备份导入：goals 合成历史计划', async () => {
    const v3 = await repo.exportAll();
    const v2 = structuredClone(v3) as never as Record<string, unknown>;
    v2.schemaVersion = 2;
    const tables = v2.tables as Record<string, unknown>;
    tables.goals = { kcal: 2000, p: 160, c: 200, f: 55, fib: 28 };
    delete tables.profile;
    delete tables.goalPlans;
    delete tables.reminder;
    delete tables.backup;
    await repo.importAll(v2 as never);
    const plans = await repo.listGoalPlans();
    expect(plans).toHaveLength(1);
    expect(plans[0].baseGoals.kcal).toBe(2000);
    expect(planForDate(plans, '2026-12-30')?.baseGoals.kcal).toBe(2000);
  });

  it('默认目标：有体重无计划时按默认倍数立即生效，不覆盖已有计划', async () => {
    expect(await repo.ensureDefaultGoalPlan('2026-12-30', null)).toBeNull();
    const created = await repo.ensureDefaultGoalPlan('2026-12-30', 77);
    // 77kg × 蛋白1.8/碳水2.5/脂肪0.6 = 139/193/46g，1742kcal（真机报告数值）
    expect(created?.baseGoals).toEqual({ kcal: 1742, p: 139, c: 193, f: 46, fib: 24 });
    expect(planForDate(await repo.listGoalPlans(), '2026-12-30')?.version).toBe(1);
    expect(await repo.ensureDefaultGoalPlan('2026-12-30', 80)).toBeNull();
    expect(await repo.listGoalPlans()).toHaveLength(1);
  });
  it('健康/屏幕天数计数只算有实际数据的天', async () => {
    await repo.upsertHealthDays([
      { date: '2026-12-29', steps: null, activeKcal: null, sleepMinutes: null,
        sleepStart: null, sleepEnd: null, stages: null, syncedAt: 1 },
      { date: '2026-12-30', steps: 18, activeKcal: null, sleepMinutes: null,
        sleepStart: null, sleepEnd: null, stages: null, syncedAt: 1 },
    ]);
    await repo.upsertScreenDays([
      { date: '2026-12-29', totalMinutes: 0, apps: [], hours: new Array(24).fill(0), updatedAt: 1 },
      { date: '2026-12-30', totalMinutes: 255, apps: [], hours: new Array(24).fill(0), updatedAt: 1 },
    ]);
    const counts = await repo.counts();
    expect(counts.healthDays).toBe(1);
    expect(counts.screenDays).toBe(1);
  });
});
