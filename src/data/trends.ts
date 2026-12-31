/**
 * 回顾趋势分析纯函数（App 内本地计算，不联网、不上传）。
 * 输入为仓库查出的原始记录，输出周/月汇总与预设配对相关性。
 * 口径：营养达标按各日当时生效计划的基础目标算；无记录的日子不计入均值（null ≠ 0）；
 * 相关性配对样本 n≥30 且 |r|≥0.2 才给结论（弱相关不展示），文案只说「可能有关」，
 * 结论/统计两行结构化（title/stats）。
 */
import { planForDate, addDaysStr, diffDays } from './goals';
import { coreCompleteness, sumEntries } from './aggregate';
import type {
  CardioSession, EventEntry, GoalPlan, HealthDay, ImportedExercise, MealEntry,
  Reflection, ScreenDay, StrengthSession, WeightEntry,
} from './types';

export interface DayFacts {
  date: string;
  /** 当天营养合计；未记饮食为 null */
  kcal: number | null;
  p: number | null;
  c: number | null;
  f: number | null;
  fib: number | null;
  /** 当天生效计划基础目标；无计划为 null */
  kcalGoal: number | null;
  proteinGoal: number | null;
  weightKg: number | null;
  sleepMinutes: number | null;
  steps: number | null;
  screenMinutes: number | null;
  strengthCount: number;
  cardioCount: number;
  /** 2.0.0 有效导入锻炼次数（merged/ignored 不计，防重复） */
  importedExerciseCount: number;
  /** 2.0.0 有效导入锻炼分钟合计 */
  importedMinutes: number;
  /** 2.0.0 静息心率（次/分，无数据 null；口径与今日页一致） */
  restingHeartRate: number | null;
  /** 2.0.0 夜间血氧均值/最低值（%） */
  spo2Avg: number | null;
  spo2Min: number | null;
  /** 2.0.0 当日距离（米）/爬升（米） */
  distanceMeters: number | null;
  elevationGainedMeters: number | null;
  /** 已记录类别：food/exercise/event/reflection/weight/sleep/screen */
  cats: string[];
  /** 核心三件完成数 0-3（吃/练/想；练含有效导入锻炼） */
  coreDone: number;
  coreComplete: boolean;
  /** 近 7 天内有体重（降频口径） */
  weightRecent7: boolean;
  /** 2.0.0 近 7 天内最近一次体重 kg（P1-8 回顾体重卡口径；无则 null） */
  weightRecent7Kg: number | null;
  /** 自动项是否同步到（不计努力分） */
  autoSleep: boolean;
  autoScreen: boolean;
  /** 记录完整度 0-100（核心三件已记/3） */
  completeness: number;
}

export interface RangeInput {
  from: string;
  to: string;
  entries: MealEntry[];
  plans: GoalPlan[];
  weights: WeightEntry[];
  health: HealthDay[];
  screen: ScreenDay[];
  events: EventEntry[];
  reflections: Reflection[];
  strength: StrengthSession[];
  cardio: CardioSession[];
  /** 2.0.0 导入锻炼（可选，旧调用方不传按无导入处理） */
  importedExercise?: ImportedExercise[];
}

/** 有效导入锻炼：未合并、未忽略（merged/ignored 不重复计入运动统计）。 */
export const effectiveImported = (list: ImportedExercise[]): ImportedExercise[] =>
  list.filter((x) => !x.merged && !x.ignored);

/**
 * 近 N 天内最近一次体重（P1-8 口径函数）：endDate 往前含当天共 withinDays 天，
 * 有记录返回最近一条（含距今天数），无返回 null。
 * 回顾本周体重卡：本周无体重但近 7 天有，应显示此值而非「—」。
 */
export function recentWeight(
  weights: { date: string; kg: number }[],
  endDate: string,
  withinDays = 7,
): { date: string; kg: number; ageDays: number } | null {
  const from = addDaysStr(endDate, -(Math.max(1, withinDays) - 1));
  const hit = weights
    .filter((w) => w.date >= from && w.date <= endDate)
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  return hit ? { date: hit.date, kg: hit.kg, ageDays: diffDays(hit.date, endDate) } : null;
}

/** 把区间原始记录对齐成逐日事实（from..to 含首尾，每天一条）。 */
export function buildDayFacts(input: RangeInput): DayFacts[] {
  const entriesByDay = new Map<string, MealEntry[]>();
  for (const e of input.entries) {
    if (!entriesByDay.has(e.date)) entriesByDay.set(e.date, []);
    entriesByDay.get(e.date)!.push(e);
  }
  const weightByDay = new Map(input.weights.map((w) => [w.date, w.kg]));
  const healthByDay = new Map(input.health.map((h) => [h.date, h]));
  const screenByDay = new Map(input.screen.map((s) => [s.date, s.totalMinutes]));
  const eventDays = new Set(input.events.map((e) => e.date));
  const reflectionDays = new Set(
    input.reflections.filter((r) => r.feeling || r.q1 || r.q2 || r.q3).map((r) => r.date));
  const weightDates = input.weights.map((w) => w.date).sort();
  const strengthByDay = new Map<string, number>();
  for (const s of input.strength) strengthByDay.set(s.date, (strengthByDay.get(s.date) ?? 0) + 1);
  const cardioByDay = new Map<string, number>();
  for (const s of input.cardio) cardioByDay.set(s.date, (cardioByDay.get(s.date) ?? 0) + 1);
  const importedByDay = new Map<string, ImportedExercise[]>();
  for (const x of effectiveImported(input.importedExercise ?? [])) {
    if (!importedByDay.has(x.date)) importedByDay.set(x.date, []);
    importedByDay.get(x.date)!.push(x);
  }

  const out: DayFacts[] = [];
  for (let date = input.from; date <= input.to; date = addDaysStr(date, 1)) {
    const dayEntries = entriesByDay.get(date) ?? [];
    const nut = dayEntries.length ? sumEntries(dayEntries) : null;
    const plan = planForDate(input.plans, date);
    const health = healthByDay.get(date);
    const strengthCount = strengthByDay.get(date) ?? 0;
    const cardioCount = cardioByDay.get(date) ?? 0;
    const imported = importedByDay.get(date) ?? [];
    const importedExerciseCount = imported.length;
    const hasExercise = strengthCount + cardioCount + importedExerciseCount > 0;
    const cats: string[] = [];
    if (nut) cats.push('food');
    if (hasExercise) cats.push('exercise');
    if (eventDays.has(date)) cats.push('event');
    if (reflectionDays.has(date)) cats.push('reflection');
    if (weightByDay.has(date)) cats.push('weight');
    if (health && health.sleepMinutes != null) cats.push('sleep');
    if ((screenByDay.get(date) ?? 0) > 0) cats.push('screen');
    const core = coreCompleteness({
      hasMeal: !!nut, hasExercise,
      hasReflection: reflectionDays.has(date),
      hasWeight: weightByDay.has(date), hasEvent: eventDays.has(date),
      hasSleep: !!(health && health.sleepMinutes != null),
      hasScreen: (screenByDay.get(date) ?? 0) > 0,
    });
    out.push({
      date,
      kcal: nut?.kcal ?? null, p: nut?.p ?? null, c: nut?.c ?? null,
      f: nut?.f ?? null, fib: nut?.fib ?? null,
      kcalGoal: plan?.baseGoals.kcal ?? null,
      proteinGoal: plan?.baseGoals.p ?? null,
      weightKg: weightByDay.get(date) ?? null,
      sleepMinutes: health?.sleepMinutes ?? null,
      steps: health?.steps ?? null,
      screenMinutes: screenByDay.get(date) ?? null,
      strengthCount, cardioCount,
      importedExerciseCount,
      importedMinutes: imported.reduce((a, x) => a + (x.minutes || 0), 0),
      restingHeartRate: health?.restingHeartRate ?? null,
      spo2Avg: health?.spo2Avg ?? null,
      spo2Min: health?.spo2Min ?? null,
      distanceMeters: health?.distanceMeters ?? null,
      elevationGainedMeters: health?.elevationGainedMeters ?? null,
      cats,
      coreDone: core.done, coreComplete: core.complete,
      weightRecent7: weightDates.some((d) => d <= date && d >= addDaysStr(date, -6)),
      weightRecent7Kg: recentWeight(input.weights, date, 7)?.kg ?? null,
      autoSleep: !!(health && health.sleepMinutes != null),
      autoScreen: (screenByDay.get(date) ?? 0) > 0,
      completeness: core.pct,
    });
  }
  return out;
}

const mean = (vals: number[]): number | null =>
  vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
const present = (days: DayFacts[], pick: (d: DayFacts) => number | null): number[] =>
  days.map(pick).filter((v): v is number => v != null && Number.isFinite(v));

/** 前后半段均值差（趋势方向）：有效值不足 4 个返回 null，不硬凑趋势。 */
export function trendDelta(values: (number | null)[]): {
  first: number; second: number; delta: number;
} | null {
  const vals = values.filter((v): v is number => v != null && Number.isFinite(v));
  if (vals.length < 4) return null;
  const half = Math.floor(vals.length / 2);
  const first = mean(vals.slice(0, half))!;
  const second = mean(vals.slice(vals.length - half))!;
  return { first, second, delta: second - first };
}

export interface RangeSummary {
  /** 有任一记录的天数 */
  recordedDays: number;
  /** 记了饮食的天数（营养均值分母） */
  nutDays: number;
  avgKcal: number | null;
  avgProtein: number | null;
  avgCarb: number | null;
  avgFat: number | null;
  avgFiber: number | null;
  /** 有饮食且有计划的天数（达标率分母） */
  goalDays: number;
  /** 蛋白 ≥ 当日计划目标的天数 */
  proteinHitDays: number;
  /** 热量在当日计划目标 ±10% 内的天数 */
  kcalHitDays: number;
  weightFirst: number | null;
  weightLast: number | null;
  weightDelta: number | null;
  weightCount: number;
  avgSleep: number | null;
  sleepDays: number;
  avgSteps: number | null;
  stepsDays: number;
  avgScreen: number | null;
  screenDays: number;
  strengthCount: number;
  cardioCount: number;
  /** 2.0.0 有效导入锻炼次数/分钟（merged/ignored 不计） */
  importedExerciseCount: number;
  importedMinutes: number;
  /** 2.0.0 运动总次数（力量+有氧+有效导入） */
  exerciseCount: number;
  /** 2.0.0 区间末日近 7 天最近体重（P1-8；区间内无但近 7 天有也给值） */
  weightRecent7Kg: number | null;
  /** 2.0.0 静息心率均值/天数、夜间血氧均值/天数（无数据 null/0） */
  avgRestingHeartRate: number | null;
  restingHeartRateDays: number;
  avgSpo2: number | null;
  spo2Days: number;
  /** 2.0.0 区间距离/爬升合计（米，无数据 null） */
  totalDistanceMeters: number | null;
  totalElevationGainedMeters: number | null;
  /** 完整度均值（分母为传入的全部天数，调用方应只传已过日期） */
  completenessAvg: number;
  /** 睡眠/步数/屏幕前后半段趋势（数据不足为 null） */
  sleepTrend: ReturnType<typeof trendDelta>;
  stepsTrend: ReturnType<typeof trendDelta>;
  screenTrend: ReturnType<typeof trendDelta>;
  /** 2.0.0 静息心率/血氧前后半段趋势 */
  restingHeartRateTrend: ReturnType<typeof trendDelta>;
  spo2Trend: ReturnType<typeof trendDelta>;
}

/** 生命体征趋势序列（逐日，缺失为 null 不补假数；回顾趋势图用）。 */
export function vitalsSeries(days: DayFacts[]): {
  date: string; restingHeartRate: number | null; spo2Avg: number | null;
}[] {
  return days.map((d) => ({
    date: d.date,
    restingHeartRate: d.restingHeartRate ?? null,
    spo2Avg: d.spo2Avg ?? null,
  }));
}

export function summarizeDays(days: DayFacts[]): RangeSummary {
  const goalDays = days.filter((d) => d.kcal != null && d.kcalGoal != null);
  const weights = days.filter((d) => d.weightKg != null);
  return {
    recordedDays: days.filter((d) => d.cats.length > 0).length,
    nutDays: days.filter((d) => d.kcal != null).length,
    avgKcal: mean(present(days, (d) => d.kcal)),
    avgProtein: mean(present(days, (d) => d.p)),
    avgCarb: mean(present(days, (d) => d.c)),
    avgFat: mean(present(days, (d) => d.f)),
    avgFiber: mean(present(days, (d) => d.fib)),
    goalDays: goalDays.length,
    proteinHitDays: goalDays.filter((d) => d.p! >= d.proteinGoal!).length,
    kcalHitDays: goalDays.filter(
      (d) => Math.abs(d.kcal! - d.kcalGoal!) <= d.kcalGoal! * 0.1).length,
    weightFirst: weights[0]?.weightKg ?? null,
    weightLast: weights[weights.length - 1]?.weightKg ?? null,
    weightDelta: weights.length > 1
      ? weights[weights.length - 1].weightKg! - weights[0].weightKg! : null,
    weightCount: weights.length,
    avgSleep: mean(present(days, (d) => d.sleepMinutes)),
    sleepDays: present(days, (d) => d.sleepMinutes).length,
    avgSteps: mean(present(days, (d) => d.steps)),
    stepsDays: present(days, (d) => d.steps).length,
    avgScreen: mean(present(days, (d) => d.screenMinutes)),
    screenDays: present(days, (d) => d.screenMinutes).length,
    strengthCount: days.reduce((a, d) => a + d.strengthCount, 0),
    cardioCount: days.reduce((a, d) => a + d.cardioCount, 0),
    importedExerciseCount: days.reduce((a, d) => a + (d.importedExerciseCount ?? 0), 0),
    importedMinutes: days.reduce((a, d) => a + (d.importedMinutes ?? 0), 0),
    exerciseCount: days.reduce(
      (a, d) => a + d.strengthCount + d.cardioCount + (d.importedExerciseCount ?? 0), 0),
    weightRecent7Kg: days.length ? (days[days.length - 1].weightRecent7Kg ?? null) : null,
    avgRestingHeartRate: mean(present(days, (d) => d.restingHeartRate ?? null)),
    restingHeartRateDays: present(days, (d) => d.restingHeartRate ?? null).length,
    avgSpo2: mean(present(days, (d) => d.spo2Avg ?? null)),
    spo2Days: present(days, (d) => d.spo2Avg ?? null).length,
    totalDistanceMeters: present(days, (d) => d.distanceMeters ?? null).length
      ? present(days, (d) => d.distanceMeters ?? null).reduce((a, v) => a + v, 0) : null,
    totalElevationGainedMeters: present(days, (d) => d.elevationGainedMeters ?? null).length
      ? present(days, (d) => d.elevationGainedMeters ?? null).reduce((a, v) => a + v, 0) : null,
    completenessAvg: days.length
      ? Math.round(days.reduce((a, d) => a + d.completeness, 0) / days.length) : 0,
    sleepTrend: trendDelta(days.map((d) => d.sleepMinutes)),
    stepsTrend: trendDelta(days.map((d) => d.steps)),
    screenTrend: trendDelta(days.map((d) => d.screenMinutes)),
    restingHeartRateTrend: trendDelta(days.map((d) => d.restingHeartRate ?? null)),
    spo2Trend: trendDelta(days.map((d) => d.spo2Avg ?? null)),
  };
}

/* ---------------- 相关性（预设配对，n≥30 才显示结论） ---------------- */

export const CORRELATION_MIN_N = 30;

/** Pearson 相关系数；样本 <3 或任一变量无波动返回 null。 */
export function pearson(pairs: [number, number][]): number | null {
  const clean = pairs.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  if (clean.length < 3) return null;
  const mx = mean(clean.map(([x]) => x))!;
  const my = mean(clean.map(([, y]) => y))!;
  let sxy = 0; let sxx = 0; let syy = 0;
  for (const [x, y] of clean) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
  }
  // 无波动（含浮点噪声级波动）不算相关
  const flat = (s: number, m: number) =>
    Math.sqrt(s / clean.length) < 1e-9 * Math.max(1, Math.abs(m));
  if (flat(sxx, mx) || flat(syy, my)) return null;
  return sxy / Math.sqrt(sxx * syy);
}

/** 弱相关展示门槛（2.0.0）：|r| < 0.2 不展示结论（样本再大也无行动价值）。 */
export const CORRELATION_MIN_ABS_R = 0.2;

export interface CorrelationResult {
  key: string;
  label: string;
  /** 配对样本量 */
  n: number;
  /** 相关系数；n 不足或无法计算为 null（不显示结论） */
  r: number | null;
  /** 是否达到显示门槛（n≥30 且 |r|≥0.2） */
  eligible: boolean;
  /** 2.0.0 结构化两行：结论行（仅 eligible 时非空） */
  title: string;
  /** 2.0.0 结构化两行：统计行（方向/强度/r/样本/可信度） */
  stats: string;
  /** 结论句（仅 eligible 时非空），两行格式 title + '\n' + stats，向后兼容 */
  text: string;
}

function strengthWord(r: number): string {
  const a = Math.abs(r);
  if (a >= 0.5) return '较明显';
  if (a >= 0.3) return '中等';
  return '较弱';
}

function makeResult(key: string, label: string, pairs: [number, number][]): CorrelationResult {
  const n = pairs.length;
  const r = n >= CORRELATION_MIN_N ? pearson(pairs) : null;
  const eligible = r != null && Math.abs(r) >= CORRELATION_MIN_ABS_R;
  const credibility = n >= 60 ? '高' : '中';
  const title = eligible ? `${label}可能有关` : '';
  const stats = eligible
    ? `${r! >= 0 ? '正' : '负'}相关 · ${strengthWord(r!)} · r=${r!.toFixed(2)} · 样本 ${n} 天 · 可信度${credibility}`
    : '';
  const text = eligible ? `${title}\n${stats}` : '';
  return { key, label, n, r, eligible, title, stats, text };
}

/**
 * 预设 4 对（睡眠按起床日归属，故「当晚睡眠」取次日睡眠值）：
 * 1 睡眠时长 ↔ 次日屏幕时长
 * 2 步数 ↔ 当晚睡眠时长
 * 3 屏幕时长 ↔ 当晚睡眠时长
 * 4 摄入热量 ↔ 次日体重变化（需连续两日体重）
 * days 须为连续日期序列（buildDayFacts 输出）。
 */
export function correlations(days: DayFacts[]): CorrelationResult[] {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const next = (d: DayFacts) => byDate.get(addDaysStr(d.date, 1));
  const pairs = (
    pick: (d: DayFacts, n: DayFacts) => [number, number] | null,
  ): [number, number][] => {
    const out: [number, number][] = [];
    for (const d of days) {
      const n = next(d);
      if (!n) continue;
      const pair = pick(d, n);
      if (pair) out.push(pair);
    }
    return out;
  };
  return [
    makeResult('sleep-screen', '睡眠时长与次日屏幕时长', pairs((d, n) =>
      d.sleepMinutes != null && n.screenMinutes != null
        ? [d.sleepMinutes, n.screenMinutes] : null)),
    makeResult('steps-sleep', '步数与当晚睡眠时长', pairs((d, n) =>
      d.steps != null && n.sleepMinutes != null ? [d.steps, n.sleepMinutes] : null)),
    makeResult('screen-sleep', '屏幕时长与当晚睡眠时长', pairs((d, n) =>
      d.screenMinutes != null && n.sleepMinutes != null
        ? [d.screenMinutes, n.sleepMinutes] : null)),
    makeResult('kcal-weight', '摄入热量与次日体重变化', pairs((d, n) =>
      d.kcal != null && d.weightKg != null && n.weightKg != null
        ? [d.kcal, Math.round((n.weightKg - d.weightKg) * 100) / 100] : null)), // 体重变化按 0.01kg 取整，滤浮点噪声
  ];
}

/** 上月今日 / 去年今日日期（月末溢出时落到当月最后一天，如 3/31 → 2/28）。 */
export function shiftMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const target = new Date(y, m - 1 + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  const day = Math.min(d, lastDay);
  const mm = String(target.getMonth() + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${target.getFullYear()}-${mm}-${dd}`;
}

export { diffDays };
