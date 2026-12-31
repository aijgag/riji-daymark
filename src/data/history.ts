/**
 * 模板/历史辅助纯函数：食物常吃最近排序、复制上次同部位训练、
 * 动作历史趋势、模板与草稿互转。无副作用，供 UI 与单测共用。
 */
import type {
  Food, MealEntry, MealTemplate, MealTemplateItem, StrengthExercise,
  StrengthSession, StrengthTemplate,
} from './types';

/**
 * 食物排序：用过的在前，分数 = 使用次数 + 最近加成（14 天半衰的指数衰减，<1），
 * 即多吃一次恒压过最近加成；同次数最近用的在前。没用过的按创建时间倒序垫底。
 */
export function sortFoods(foods: Food[], now = Date.now()): Food[] {
  const score = (f: Food): number => {
    if (f.useCount <= 0) return -1;
    const ageDays = f.lastUsedAt != null
      ? Math.max(0, (now - f.lastUsedAt) / 86400000) : 365;
    return f.useCount + Math.exp(-ageDays / 14);
  };
  return [...foods].sort((a, b) => {
    const d = score(b) - score(a);
    if (d !== 0) return d;
    return b.createdAt - a.createdAt;
  });
}

/**
 * 上次同部位训练：parts 有交集、日期早于 beforeDate（不含当天，避免复制刚记的），
 * 取最近一次。parts 为空时取最近一次任意力量训练。
 */
export function lastStrengthForParts(
  sessions: StrengthSession[], parts: string[], beforeDate: string,
): StrengthSession | null {
  const candidates = sessions
    .filter((s) => s.date < beforeDate)
    .filter((s) => !parts.length || s.parts.some((p) => parts.includes(p)))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1
      : b.createdAt - a.createdAt));
  return candidates[0] ?? null;
}

export interface ExerciseHistoryRow {
  date: string;
  sets: { weightKg: number | null; reps: number }[];
  /** 组数 */
  setCount: number;
  totalReps: number;
  /** 最大负重（全自重为 null） */
  maxWeightKg: number | null;
  /** 容量 Σ负重×次数（自重组不计） */
  volume: number;
}

/** 某动作历史（按日期倒序）：组数×次数×负重 + 容量，供列表/趋势。 */
export function exerciseHistory(
  sessions: StrengthSession[], name: string,
): ExerciseHistoryRow[] {
  const target = name.trim();
  if (!target) return [];
  const rows: ExerciseHistoryRow[] = [];
  for (const s of sessions) {
    for (const ex of s.exercises) {
      if (ex.name !== target) continue;
      const weights = ex.sets.map((x) => x.weightKg).filter((w): w is number => w != null);
      rows.push({
        date: s.date,
        sets: ex.sets,
        setCount: ex.sets.length,
        totalReps: ex.sets.reduce((a, x) => a + x.reps, 0),
        maxWeightKg: weights.length ? Math.max(...weights) : null,
        volume: ex.sets.reduce((a, x) => a + (x.weightKg ?? 0) * x.reps, 0),
      });
    }
  }
  rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return rows;
}

/** 历史里出现过的动作名（最近用优先，去重），供动作历史入口列表。 */
export function exerciseNames(sessions: StrengthSession[]): string[] {
  const sorted = [...sessions].sort((a, b) =>
    a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of sorted) {
    for (const ex of s.exercises) {
      if (ex.name && !seen.has(ex.name)) { seen.add(ex.name); out.push(ex.name); }
    }
  }
  return out;
}

/** 训练模板/历史会话 → 记力量草稿形状（重量次数预填为字符串）。 */
export function strengthToDraft(source: {
  parts: string[]; exercises: StrengthExercise[];
}): { parts: string[]; exs: { name: string; part: string; sets: { w: string; reps: string }[] }[] } {
  return {
    parts: [...source.parts],
    exs: source.exercises.map((ex) => ({
      name: ex.name,
      part: ex.part,
      sets: ex.sets.length
        ? ex.sets.map((s) => ({
          w: s.weightKg != null ? String(s.weightKg) : '',
          reps: String(s.reps),
        }))
        : [{ w: '', reps: '' }],
    })),
  };
}

export type { StrengthTemplate };

/** 一餐条目 → 餐模板条目（营养快照原样带走）。 */
export function entriesToTemplateItems(entries: MealEntry[]): MealTemplateItem[] {
  return entries.map((e) => ({
    foodId: e.foodId, foodName: e.foodName, grams: e.grams,
    kcal: e.kcal, p: e.p, c: e.c, f: e.f, fib: e.fib,
  }));
}

/** 餐模板总热量（列表展示）。 */
export function mealTemplateKcal(t: MealTemplate): number {
  return t.items.reduce((a, i) => a + i.kcal, 0);
}
