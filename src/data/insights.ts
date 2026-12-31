/**
 * 回顾洞察人话结论（本地规则，不接 API/大模型）。
 * 1.3.0：带数据可信度/样本量，冷启动分阶段不乱下结论——
 *   收集期 1–7 天：只报事实计数，不点名短板、不说可能有关；
 *   校准期 8–29 天：可报倾向，标注样本与可信度；
 *   建议期 30+ 天：正常结论。
 * 阶段按累计有记录天数算（totalRecordedDays），不按当前区间。
 *
 * 2.0.0：条目结构化为 { title, stats } 两行（P2-5 结论行 + 统计行，
 * 统计不再括号紧跟结论）；buildInsights 文本格式为 title + '\n' + stats
 * （向后兼容的文本导出格式）。新增静息心率/血氧/导入锻炼洞察，
 * 有数据才出，口径与今日页一致（静息心率=日聚合、血氧=夜间均值、
 * 导入锻炼只计未合并未忽略）。
 */
import type { DayFacts } from './trends';
import type { MealEntry, MealType, Reflection, StrengthSession } from './types';

const MEAL_LABEL: Record<MealType, string> = {
  breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐',
};
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const weekday = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return `周${WEEK[new Date(y, m - 1, d).getDay()]}`;
};
const mean = (vals: number[]) => vals.reduce((a, b) => a + b, 0) / vals.length;

export type InsightStage = 'collecting' | 'calibrating' | 'advising';

export function insightStage(totalRecordedDays: number): InsightStage {
  if (totalRecordedDays >= 30) return 'advising';
  if (totalRecordedDays >= 8) return 'calibrating';
  return 'collecting';
}

export const STAGE_LABEL: Record<InsightStage, string> = {
  collecting: '收集期',
  calibrating: '校准期',
  advising: '建议期',
};

/** 样本量 -> 可信度档（洞察统计行标注用）。 */
export function credibilityOf(sampleDays: number): '低' | '中' | '高' {
  if (sampleDays >= 14) return '高';
  if (sampleDays >= 5) return '中';
  return '低';
}

/** 洞察条目（2.0.0 两行）：title 结论行，stats 统计行（可为空串）。 */
export interface InsightItem {
  title: string;
  stats: string;
}

const item = (title: string, sample?: number, unit = '天'): InsightItem => ({
  title,
  stats: sample === undefined ? '' : `样本 ${sample} ${unit} · 可信度${credibilityOf(sample)}`,
});

/** 条目 -> 文本（结论行 + 统计行，统计为空时只有结论行）。 */
export const insightItemText = (it: InsightItem): string =>
  it.stats ? `${it.title}\n${it.stats}` : it.title;

export interface InsightsInput {
  days: DayFacts[];
  entries: MealEntry[];
  strength: StrengthSession[];
  reflections?: Reflection[];
  periodLabel: string;
  totalRecordedDays?: number;
}

export function buildInsightItems(input: InsightsInput): InsightItem[] {
  const { days, entries, strength, reflections = [], periodLabel } = input;
  const out: InsightItem[] = [];
  const recordedDays = days.filter((d) =>
    d.cats.length > 0 || d.kcal != null || d.sleepMinutes != null
    || d.screenMinutes != null || d.steps != null).length;
  const totalDays = input.totalRecordedDays ?? recordedDays;
  const stage = insightStage(totalDays);

  if (recordedDays === 0) return out;
  if (stage !== 'advising') {
    out.push(item(stage === 'collecting'
      ? `已记 ${totalDays} 天 · 收集期，先记满一周再看结论`
      : `已记 ${totalDays} 天 · 校准期，结论仅供参考`));
  }

  const goalDays = days.filter((d) => d.kcal != null && d.proteinGoal != null);
  if (goalDays.length >= 1) {
    const hit = goalDays.filter((d) => d.p! >= d.proteinGoal!).length;
    const missed = goalDays.length - hit;
    let line = missed > 0
      ? `${periodLabel}有 ${missed} 天蛋白质没达标（达标 ${hit}/${goalDays.length} 天）`
      : `${periodLabel}蛋白质天天达标（${hit}/${goalDays.length} 天）`;
    const dietDays = days.filter((d) => d.kcal != null).length;
    if (stage !== 'collecting' && dietDays >= 3 && entries.length) {
      const perMeal = (['breakfast', 'lunch', 'dinner'] as MealType[]).map((meal) => ({
        meal,
        avgProtein: entries.filter((e) => e.meal === meal)
          .reduce((a, e) => a + e.p, 0) / dietDays,
      })).sort((a, b) => a.avgProtein - b.avgProtein);
      const weakest = perMeal[0];
      line += `，主要差在${MEAL_LABEL[weakest.meal]}（日均 ${Math.round(weakest.avgProtein)}g）`;
    }
    out.push(item(line, goalDays.length));
  }

  if (stage !== 'collecting') {
    const shortNext: number[] = [];
    const enoughNext: number[] = [];
    for (let i = 0; i + 1 < days.length; i++) {
      const sleep = days[i].sleepMinutes;
      const nextScreen = days[i + 1].screenMinutes;
      if (sleep == null || nextScreen == null) continue;
      if (sleep < 360) shortNext.push(nextScreen);
      else enoughNext.push(nextScreen);
    }
    if (shortNext.length >= 3 && enoughNext.length >= 3) {
      const diff = mean(shortNext) - mean(enoughNext);
      if (diff >= 30) {
        out.push(item(
          `睡不够 6 小时后，次日屏幕平均多 ${Math.round(diff)} 分钟，可能有关`,
          shortNext.length + enoughNext.length,
        ));
      }
    }
  }

  const byExercise = new Map<string, { date: string; volume: number }[]>();
  for (const s of [...strength].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    for (const ex of s.exercises) {
      const volume = ex.sets.reduce(
        (a, set) => a + (set.weightKg ?? 0) * set.reps, 0);
      if (volume <= 0) continue;
      if (!byExercise.has(ex.name)) byExercise.set(ex.name, []);
      byExercise.get(ex.name)!.push({ date: s.date, volume });
    }
  }
  let best: { name: string; vols: number[]; gainPct: number } | null = null;
  for (const [name, rows] of byExercise) {
    if (rows.length < 3) continue;
    const vols = rows.slice(-3).map((r) => r.volume);
    if (vols[0] < vols[1] && vols[1] < vols[2]) {
      const gainPct = ((vols[2] - vols[0]) / vols[0]) * 100;
      if (!best || gainPct > best.gainPct) best = { name, vols, gainPct };
    }
  }
  if (best) {
    out.push(item(
      `${best.name}最近三次容量 ${best.vols.map((v) => Math.round(v)).join('→')}，涨了 ${Math.round(best.gainPct)}%`,
      3, '次',
    ));
  }

  // 2.0.0 生命体征/导入锻炼：有数据才出（≥3 天才报均值，避免单日当结论）
  const resting = days
    .map((d) => d.restingHeartRate)
    .filter((v): v is number => v != null && Number.isFinite(v));
  if (resting.length >= 3) {
    out.push(item(
      `${periodLabel}静息心率平均 ${Math.round(mean(resting))} 次/分`,
      resting.length,
    ));
  }
  const spo2 = days
    .map((d) => d.spo2Avg)
    .filter((v): v is number => v != null && Number.isFinite(v));
  if (spo2.length >= 3) {
    const mins = days
      .map((d) => d.spo2Min)
      .filter((v): v is number => v != null && Number.isFinite(v));
    const lowest = mins.length ? `，夜间最低 ${Math.round(Math.min(...mins))}%` : '';
    out.push(item(
      `${periodLabel}夜间血氧平均 ${Math.round(mean(spo2))}%${lowest}`,
      spo2.length,
    ));
  }
  const importedCount = days.reduce((a, d) => a + (d.importedExerciseCount ?? 0), 0);
  if (importedCount > 0) {
    const importedMinutes = days.reduce((a, d) => a + (d.importedMinutes ?? 0), 0);
    const importedDays = days.filter((d) => (d.importedExerciseCount ?? 0) > 0).length;
    out.push(item(
      `${periodLabel}手表导入锻炼 ${importedCount} 次 · 共 ${Math.round(importedMinutes)} 分钟`,
      importedDays,
    ));
  }

  const bestDay = [...days].sort((a, b) =>
    b.coreDone - a.coreDone || b.cats.length - a.cats.length
    || (a.date < b.date ? 1 : -1))[0];
  if (bestDay && bestDay.coreDone >= 2) {
    let line = `${periodLabel}核心三件最齐的是${weekday(bestDay.date)}（${bestDay.coreDone}/3）`;
    const reflLen = (r?: Reflection) =>
      r ? [r.q1, r.q2, r.q3].filter(Boolean).join('').length : 0;
    const bestRefl = [...reflections].sort((a, b) => reflLen(b) - reflLen(a))[0];
    if (bestRefl && bestRefl.date === bestDay.date && reflLen(bestRefl) >= 10) {
      line += '，那天反思写得最具体';
    }
    out.push(item(line, recordedDays));
  } else if (out.length === (stage === 'advising' ? 0 : 1)) {
    out.push(item(`${periodLabel}已记 ${recordedDays} 天`));
  }

  return out;
}

/** 文本版洞察（每条为结论行 + 统计行两行文本，向后兼容）。 */
export function buildInsights(input: InsightsInput): string[] {
  return buildInsightItems(input).map(insightItemText);
}
