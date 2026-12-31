import type { MealEntry, MealType } from './types';

/** 纯函数聚合，供 UI 与测试共用（无副作用、不碰数据库）。 */

export interface NutrientSum {
  kcal: number;
  p: number;
  c: number;
  f: number;
  fib: number;
}

export function sumEntries(entries: MealEntry[]): NutrientSum {
  const sum: NutrientSum = { kcal: 0, p: 0, c: 0, f: 0, fib: 0 };
  for (const e of entries) {
    sum.kcal += e.kcal;
    sum.p += e.p;
    sum.c += e.c;
    sum.f += e.f;
    sum.fib += e.fib;
  }
  return sum;
}

export interface MealTotal extends NutrientSum {
  entries: MealEntry[];
}

/** 按餐次分组汇总，四餐恒存在（无记录时为零汇总 + 空数组）。 */
export function mealTotals(entries: MealEntry[]): Record<MealType, MealTotal> {
  const out: Record<MealType, MealTotal> = {
    breakfast: { kcal: 0, p: 0, c: 0, f: 0, fib: 0, entries: [] },
    lunch: { kcal: 0, p: 0, c: 0, f: 0, fib: 0, entries: [] },
    dinner: { kcal: 0, p: 0, c: 0, f: 0, fib: 0, entries: [] },
    snack: { kcal: 0, p: 0, c: 0, f: 0, fib: 0, entries: [] },
  };
  for (const e of entries) {
    const bucket = out[e.meal];
    if (!bucket) continue; // 脏数据兜底：未知餐次忽略，不抛错
    bucket.entries.push(e);
    bucket.kcal += e.kcal;
    bucket.p += e.p;
    bucket.c += e.c;
    bucket.f += e.f;
    bucket.fib += e.fib;
  }
  return out;
}

export interface DayCompletenessInput {
  hasMeal: boolean;
  hasWeight: boolean;
  hasExercise: boolean;
  hasEvent: boolean;
  hasReflection: boolean;
  hasSleep: boolean;
  hasScreen: boolean;
  /** 近 7 天内有体重记录（降频项，不按天计） */
  weightRecent7?: boolean;
}

export interface CoreCompleteness {
  /** 吃 */ eat: boolean;
  /** 练 */ exercise: boolean;
  /** 想 */ reflect: boolean;
  done: number;
  complete: boolean;
  /** 0-100，核心三件已记/3 */
  pct: number;
}

/**
 * 核心三件完整度（1.3.0）：吃、练、想齐了就是完整的一天。
 * 睡眠/步数/屏幕是自动项，不计入努力分；事件并入反思不单独计分；
 * 体重按近 7 天有记录看，不按天催。
 */
export function coreCompleteness(day: DayCompletenessInput): CoreCompleteness {
  const eat = day.hasMeal;
  const exercise = day.hasExercise;
  const reflect = day.hasReflection;
  const done = [eat, exercise, reflect].filter(Boolean).length;
  return { eat, exercise, reflect, done, complete: done === 3, pct: Math.round((done / 3) * 100) };
}

/** 当日记录完整度 0-100：核心三件（吃/练/想）已记/3。 */
export function completeness(day: DayCompletenessInput): number {
  return coreCompleteness(day).pct;
}

/**
 * 尾随移动平均（含当前点，向前取 window 个）：窗口内忽略 null，
 * 窗口内全为 null 时该点为 null。window<1 按 1 处理。
 */
export function movingAverage(values: (number | null)[], window: number): (number | null)[] {
  const w = Math.max(1, Math.floor(window) || 1);
  return values.map((_, i) => {
    let sum = 0;
    let n = 0;
    for (let j = Math.max(0, i - w + 1); j <= i; j++) {
      const v = values[j];
      if (v !== null && v !== undefined && Number.isFinite(v)) {
        sum += v;
        n++;
      }
    }
    return n ? sum / n : null;
  });
}
