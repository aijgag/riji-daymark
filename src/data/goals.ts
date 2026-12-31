/**
 * 饮食目标与运动双账本纯函数（无副作用、不碰数据库，单测见 tests/goals.test.ts）。
 *
 * 口径：
 * - 自定义模式：最近体重 × 碳水/蛋白质/脂肪 g/kg 倍数；热量 = 4C+4P+9F；
 *   纤维 = 热量/1000 × fiberPer1000（默认 14g/1000kcal）。
 * - 系统推荐：Mifflin-St Jeor 基础代谢 × 日常活动量系数（不含计划运动）
 *   = 维持消耗；增肌 +300（范围 +200~+400）、减脂 −500（范围 −600~−300）、
 *   维持 ±100。蛋白按目标给 g/kg，脂肪 0.8g/kg，碳水补余量。
 * - 自适应账本（主账本）：近 28 天（不含当日，当日摄入未记完）实际摄入均值
 *   − 体重趋势斜率×7700kcal/kg 反推真实总消耗；目标 = 反推消耗 + 方向盈余/缺口，
 *   与基础目标的差即校正量，钳制 ±300kcal，且只按周锚点（最近周一）重算、
 *   周内不变（每周微调）。摄入记录天数/称重次数不足时不校正、只报状态。
 *   当日活动热量只对高于个人基线（近 28 天中位数）的增量打折计入。
 * - 静态账本：基础目标按不含计划运动估算；当日运动按净消耗打折计入
 *   （跑步/骑行 70%、快走/爬楼 60%、力量 50%，系数与上限可调）。
 *   净消耗 = (MET−1)×体重×时长；力量无时长记录，按总组数×3 分钟估时长、MET 5。
 * - 共同护栏：额外热量优先加碳水；蛋白按体重倍数固定；脂肪不低于下限；
 *   纤维不变；摄入目标不低于下限；减重速率 > 每周体重 1% 时提醒上调。
 */
import type {
  ActivityLevel, Aim, BackupSettings, CardioSession, GoalPlan, Goals,
  LedgerSettings, Profile, StrengthSession, WeightEntry,
} from './types';

const round = (n: number) => Math.round(n);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/* ---- 日期小工具（本地日期字符串） ---- */
export function parseDay(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
export function dayStr(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function addDaysStr(s: string, n: number): string {
  const d = parseDay(s);
  d.setDate(d.getDate() + n);
  return dayStr(d);
}
/** b − a 的天数 */
export function diffDays(a: string, b: string): number {
  return Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86400000);
}
/** date 所在周的周一（自适应校正的周锚点） */
export function mondayOf(date: string): string {
  const d = parseDay(date);
  const dow = (d.getDay() + 6) % 7; // 周一=0
  return addDaysStr(date, -dow);
}

/* ---- 模式一：自定义倍数 ---- */
export interface CustomInput {
  weightKg: number;
  proteinPerKg: number;
  carbPerKg: number;
  fatPerKg: number;
  fiberPer1000: number;
}
export function customGoals(input: CustomInput): Goals {
  const p = round(input.weightKg * input.proteinPerKg);
  const c = round(input.weightKg * input.carbPerKg);
  const f = round(input.weightKg * input.fatPerKg);
  const kcal = round(4 * p + 4 * c + 9 * f);
  return { kcal, p, c, f, fib: round((kcal / 1000) * input.fiberPer1000) };
}

/* ---- 模式二：系统推荐 ---- */
export const ACTIVITY_FACTOR: Record<ActivityLevel, number> = {
  sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725,
};
export const AIM_DELTA: Record<Aim, number> = { gain: 300, lose: -500, maintain: 0 };
export const AIM_RANGE: Record<Aim, [number, number]> = {
  gain: [200, 400], lose: [-600, -300], maintain: [-100, 100],
};
export const AIM_PROTEIN_PER_KG: Record<Aim, number> = {
  gain: 2.0, lose: 2.2, maintain: 1.8,
};

export interface Recommendation {
  bmr: number;
  tdee: number;
  goals: Goals;
  /** 推荐热量范围 [低, 高]，可编辑后生效 */
  kcalRange: [number, number];
  proteinPerKg: number;
  fatPerKg: number;
}

/** 档案不全（身高/年龄/性别/体重缺任一）返回 null。 */
export function recommendGoals(
  profile: Profile, weightKg: number | null, aim: Aim, fiberPer1000 = 14,
): Recommendation | null {
  if (!weightKg || !(weightKg > 0) || !profile.heightCm || !profile.age || !profile.sex) {
    return null;
  }
  const bmr = 10 * weightKg + 6.25 * profile.heightCm - 5 * profile.age
    + (profile.sex === 'male' ? 5 : -161);
  const tdee = bmr * ACTIVITY_FACTOR[profile.activity];
  const kcal = round(tdee + AIM_DELTA[aim]);
  const proteinPerKg = AIM_PROTEIN_PER_KG[aim];
  const fatPerKg = 0.8;
  const p = round(weightKg * proteinPerKg);
  const f = round(weightKg * fatPerKg);
  const c = Math.max(0, round((kcal - 4 * p - 9 * f) / 4));
  const [lo, hi] = AIM_RANGE[aim];
  return {
    bmr: round(bmr),
    tdee: round(tdee),
    goals: { kcal, p, c, f, fib: round((kcal / 1000) * fiberPer1000) },
    kcalRange: [round(tdee + lo), round(tdee + hi)],
    proteinPerKg,
    fatPerKg,
  };
}

/** 推荐值被用户编辑后：由热量/蛋白/脂肪/纤维反算碳水补余量。 */
export function goalsFromEdited(kcal: number, p: number, f: number, fib: number): Goals {
  const c = Math.max(0, round((kcal - 4 * p - 9 * f) / 4));
  return { kcal: round(kcal), p: round(p), c, f: round(f), fib: round(fib) };
}

/* ---- 计划生效 ---- */
/** date 当天生效的计划（effectiveDate ≤ date 中最新版本）；无则 null。 */
export function planForDate(plans: GoalPlan[], date: string): GoalPlan | null {
  let best: GoalPlan | null = null;
  for (const plan of plans) {
    if (plan.effectiveDate <= date
      && (!best || plan.effectiveDate > best.effectiveDate
        || (plan.effectiveDate === best.effectiveDate && plan.version > best.version))) {
      best = plan;
    }
  }
  return best;
}

/** 最近体重距今超过 14 天（或从未称重）需提醒更新。返回距今天数，无体重为 null。 */
export function weightAgeDays(latest: WeightEntry | null, today: string): number | null {
  if (!latest) return null;
  return diffDays(latest.date, today);
}
export const WEIGHT_STALE_DAYS = 14;

/* ---- 自适应反推 ---- */
export interface IntakeDay { date: string; kcal: number }
export type AdaptiveStatus = 'ok' | 'insufficient-intake' | 'insufficient-weight';
export interface AdaptiveEstimate {
  status: AdaptiveStatus;
  /** 反推真实总消耗 kcal/天（status=ok 时有值） */
  tdee: number | null;
  /** 体重趋势斜率 kg/周（负=在减） */
  slopeKgPerWeek: number | null;
  intakeDays: number;
  weighIns: number;
  avgIntake: number | null;
}

export const ADAPTIVE_WINDOW_DAYS = 28;
const MIN_INTAKE_DAYS = 14;
const MIN_INTAKE_COVERAGE = 0.7;
const MIN_WEIGH_INS = 6;
const MIN_WEIGHT_SPAN_DAYS = 14;
const KCAL_PER_KG = 7700;

/** 线性回归斜率（x=距首日天数，y=kg）；点太少返回 null。 */
export function weightSlopeKgPerDay(weights: { date: string; kg: number }[]): number | null {
  if (weights.length < 2) return null;
  const sorted = [...weights].sort((a, b) => (a.date < b.date ? -1 : 1));
  const x0 = sorted[0].date;
  const xs = sorted.map((w) => diffDays(x0, w.date));
  const ys = sorted.map((w) => w.kg);
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  return den > 0 ? num / den : null;
}

/** 7 日均线平滑后的首尾差斜率（与回归互为印证，单测覆盖）。 */
export function smoothedSlopeKgPerDay(
  weights: { date: string; kg: number }[],
): number | null {
  if (weights.length < 2) return null;
  const sorted = [...weights].sort((a, b) => (a.date < b.date ? -1 : 1));
  const avg = (list: { kg: number }[]) => list.reduce((a, w) => a + w.kg, 0) / list.length;
  const firstDay = sorted[0].date;
  const lastDay = sorted[sorted.length - 1].date;
  const head = sorted.filter((w) => diffDays(firstDay, w.date) < 7);
  const tail = sorted.filter((w) => diffDays(w.date, lastDay) < 7);
  const span = diffDays(firstDay, lastDay);
  if (!head.length || !tail.length || span <= 0) return null;
  // 首尾窗口中心距约 span-6 天，保守按 span 计
  return (avg(tail) - avg(head)) / span;
}

/**
 * 反推总消耗：窗口为 [asOf-28, asOf)（不含 asOf 当日，摄入未记完）。
 * 记录不完整（摄入天数 <14 或覆盖率 <70%）或称重太少（<6 次或跨度 <14 天）
 * 时 status 非 ok、tdee 为 null，调用方不校正只提示状态。
 */
export function estimateTdee(
  intake: IntakeDay[], weights: { date: string; kg: number }[], asOf: string,
): AdaptiveEstimate {
  const from = addDaysStr(asOf, -ADAPTIVE_WINDOW_DAYS);
  const inWindow = (d: string) => d >= from && d < asOf;
  const intakeDays = intake.filter((d) => inWindow(d.date) && d.kcal > 0);
  const weighIns = weights.filter((w) => inWindow(w.date));
  const avgIntake = intakeDays.length
    ? intakeDays.reduce((a, d) => a + d.kcal, 0) / intakeDays.length : null;
  const slope = weightSlopeKgPerDay(weighIns);
  const base: AdaptiveEstimate = {
    status: 'ok', tdee: null,
    slopeKgPerWeek: slope == null ? null : slope * 7,
    intakeDays: intakeDays.length, weighIns: weighIns.length, avgIntake,
  };
  // 覆盖率按实际记录跨度算：首个摄入日到窗口末日，避免新用户被整窗分母误杀
  const firstIntake = intakeDays.length
    ? intakeDays.map((d) => d.date).sort()[0] : null;
  const spanDays = firstIntake ? diffDays(firstIntake, asOf) : 0;
  const coverage = spanDays > 0 ? intakeDays.length / spanDays : 0;
  if (intakeDays.length < MIN_INTAKE_DAYS || coverage < MIN_INTAKE_COVERAGE) {
    return { ...base, status: 'insufficient-intake' };
  }
  const weightSpan = weighIns.length
    ? diffDays(
      weighIns.map((w) => w.date).sort()[0],
      weighIns.map((w) => w.date).sort()[weighIns.length - 1],
    ) : 0;
  if (weighIns.length < MIN_WEIGH_INS || weightSpan < MIN_WEIGHT_SPAN_DAYS || slope == null) {
    return { ...base, status: 'insufficient-weight' };
  }
  const tdee = (avgIntake ?? 0) - slope * KCAL_PER_KG;
  return { ...base, status: 'ok', tdee: round(tdee) };
}

/** 自适应校正量：目标 = 反推消耗 + 方向盈余/缺口，与基础目标差钳制 ±300。 */
export function adaptiveAdjustment(
  estimate: AdaptiveEstimate, baseKcal: number, aim: Aim,
): number {
  if (estimate.status !== 'ok' || estimate.tdee == null) return 0;
  const implied = estimate.tdee + AIM_DELTA[aim];
  return clamp(round(implied - baseKcal), -300, 300);
}

/** 活动基线：近 28 天（不含当日）活动热量中位数；样本 <7 天返回 null。 */
export function activityBaseline(
  activeByDay: { date: string; activeKcal: number | null }[], date: string,
): number | null {
  const from = addDaysStr(date, -ADAPTIVE_WINDOW_DAYS);
  const vals = activeByDay
    .filter((d) => d.date >= from && d.date < date && d.activeKcal != null)
    .map((d) => d.activeKcal as number)
    .sort((a, b) => a - b);
  if (vals.length < 7) return null;
  const mid = Math.floor(vals.length / 2);
  return vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
}

/** 自适应：当日活动只对高于基线的增量打折计入，设上限。 */
export function adaptiveActivityExtra(
  todayActiveKcal: number | null, baseline: number | null, ledger: LedgerSettings,
): number {
  if (todayActiveKcal == null || baseline == null) return 0;
  const increment = Math.max(0, todayActiveKcal - baseline);
  return round(Math.min(increment * ledger.adaptiveCoef, ledger.adaptiveCapKcal));
}

/* ---- 静态账本：运动净消耗 ---- */
export const CARDIO_MET: Record<string, number> = {
  '跑步': 9.8, '骑行': 7.5, '快走': 4.3, '爬楼': 8.8,
};
const STRENGTH_MET = 5;
const STRENGTH_MIN_PER_SET = 3;

export function cardioNetKcal(session: CardioSession, weightKg: number): number {
  const met = CARDIO_MET[session.type] ?? 6;
  return (met - 1) * weightKg * (session.minutes / 60);
}
export function strengthNetKcal(session: StrengthSession, weightKg: number): number {
  const sets = session.exercises.reduce((a, ex) => a + ex.sets.length, 0);
  const minutes = sets * STRENGTH_MIN_PER_SET;
  return (STRENGTH_MET - 1) * weightKg * (minutes / 60);
}
function cardioCoef(type: string, ledger: LedgerSettings): number {
  if (type === '跑步' || type === '骑行') return ledger.coefRunRide;
  return ledger.coefWalkStairs; // 快走/爬楼/自定义
}
/** 静态：当日运动净消耗按类型打折计入，设上限。无体重返回 0。 */
export function staticExerciseExtra(
  cardio: CardioSession[], strength: StrengthSession[],
  weightKg: number | null, ledger: LedgerSettings,
): number {
  if (!weightKg || !(weightKg > 0)) return 0;
  let extra = 0;
  for (const s of cardio) extra += cardioNetKcal(s, weightKg) * cardioCoef(s.type, ledger);
  for (const s of strength) extra += strengthNetKcal(s, weightKg) * ledger.coefStrength;
  return round(Math.min(extra, ledger.staticCapKcal));
}

/* ---- 共同护栏：额外热量分配 ---- */
export interface ApplyExtraOptions {
  weightKg: number | null;
  proteinPerKg: number;
  fatFloorPerKg: number;
  minKcal: number;
}
/**
 * 把额外热量（可正可负）落到营养素：优先加减碳水，蛋白按倍数固定，
 * 脂肪不低于下限，纤维不变，热量不低于下限。超标呈现中立（此处不做颜色）。
 */
export function applyExtra(base: Goals, extraKcal: number, opts: ApplyExtraOptions): Goals {
  let { p, c, f } = base;
  const fib = base.fib;
  if (opts.weightKg && opts.weightKg > 0 && opts.proteinPerKg > 0) {
    p = round(opts.weightKg * opts.proteinPerKg);
  }
  if (opts.weightKg && opts.weightKg > 0) {
    f = Math.max(f, round(opts.weightKg * opts.fatFloorPerKg));
  }
  let kcal = round(base.kcal + extraKcal);
  kcal = Math.max(kcal, opts.minKcal);
  // 碳水补余量（额外热量优先加碳水；校正为负时先减碳水，不低于 0）
  c = Math.max(0, round((kcal - 4 * p - 9 * f) / 4));
  // 碳水被钳到 0 时实际热量以三大营养素为准，不虚报
  const actualKcal = 4 * p + 4 * c + 9 * f;
  return { kcal: Math.max(kcal, actualKcal === kcal ? kcal : actualKcal), p, c, f, fib };
}

/** 减重速率超过每周体重 1% → 提醒上调摄入。 */
export function losingTooFast(
  slopeKgPerWeek: number | null, weightKg: number | null,
): boolean {
  if (slopeKgPerWeek == null || !weightKg || !(weightKg > 0)) return false;
  return slopeKgPerWeek < -0.01 * weightKg;
}

/* ---- 当日目标解析（计划 + 账本） ---- */
export interface DayGoalInput {
  plans: GoalPlan[];
  date: string;
  /** date 当天或之前最近体重 */
  weightKg: number | null;
  intake: IntakeDay[];
  weights: { date: string; kg: number }[];
  activeByDay: { date: string; activeKcal: number | null }[];
  todayActiveKcal: number | null;
  cardio: CardioSession[];
  strength: StrengthSession[];
}
export interface DayGoal {
  plan: GoalPlan;
  /** 当日生效目标（含账本计入） */
  goals: Goals;
  baseGoals: Goals;
  /** 账本计入总量（自适应校正+活动增量 / 静态运动计入） */
  extraKcal: number;
  /** 自适应校正量（静态为 0） */
  adjustmentKcal: number;
  /** 活动增量/运动计入量 */
  activityKcal: number;
  estimate: AdaptiveEstimate | null;
  loseTooFast: boolean;
}

/** 无生效计划返回 null（空状态引导设置目标）。 */
export function resolveDayGoal(input: DayGoalInput): DayGoal | null {
  const plan = planForDate(input.plans, input.date);
  if (!plan) return null;
  const ledger = plan.ledger;
  let adjustmentKcal = 0;
  let activityKcal = 0;
  let estimate: AdaptiveEstimate | null = null;
  if (ledger.mode === 'adaptive') {
    // 每周微调：按本周周一为锚点反算，周内目标不随当日记录漂移
    estimate = estimateTdee(input.intake, input.weights, mondayOf(input.date));
    adjustmentKcal = adaptiveAdjustment(estimate, plan.baseGoals.kcal, ledger.aim);
    activityKcal = adaptiveActivityExtra(
      input.todayActiveKcal, activityBaseline(input.activeByDay, input.date), ledger,
    );
  } else {
    activityKcal = staticExerciseExtra(input.cardio, input.strength, input.weightKg, ledger);
    // 静态模式也算趋势用于减重过快提醒（不校正）
    estimate = estimateTdee(input.intake, input.weights, mondayOf(input.date));
  }
  const extraKcal = adjustmentKcal + activityKcal;
  const goals = applyExtra(plan.baseGoals, extraKcal, {
    weightKg: input.weightKg ?? plan.weightKg,
    proteinPerKg: plan.proteinPerKg,
    fatFloorPerKg: ledger.fatFloorPerKg,
    minKcal: ledger.minKcal,
  });
  return {
    plan, goals, baseGoals: plan.baseGoals, extraKcal,
    adjustmentKcal, activityKcal, estimate,
    loseTooFast: losingTooFast(
      estimate?.slopeKgPerWeek ?? null, input.weightKg ?? plan.weightKg),
  };
}

/* ---- 定期备份 ---- */
export function backupDue(backup: BackupSettings, now: number): boolean {
  if (backup.period === 'off') return false;
  if (backup.lastExportAt == null) return true;
  const days = backup.period === 'weekly' ? 7 : 30;
  return now - backup.lastExportAt >= days * 86400000;
}
