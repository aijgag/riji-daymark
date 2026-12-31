/**
 * 一天叙事（本地模板拼接，不接 API/大模型）。
 * 把睡眠、训练、营养短板、屏幕、事件与反思原文拼成可读段落。
 * 缺哪项略哪项；全空返回「这一天未记录。」
 *
 * 2.0.0 按当前时刻收口（P1-2）：传入 now 且叙事日是今天（date 缺省或等于
 * now 的逻辑日）时——未到时段的餐次（午餐 10:30 前、晚餐 17:00 前已预记/
 * 示例数据）不计入已吃汇总、不当已发生事实评判；全天短板/达标结论只在
 * 过了晚餐时段（20:00 后）下，白天只报已吃热量。历史日（date 早于今天
 * 或不传 now）叙事不变。
 */
import { sumEntries } from './aggregate';
import { logicalDateOf } from './logicalDay';
import {
  feelingLabel,
  type CardioSession, type EventEntry, type Goals, type MealEntry,
  type MealType, type Reflection, type StrengthSession,
} from './types';

export interface DayNarrativeInput {
  sleepMinutes: number | null;
  steps: number | null;
  weightKg: number | null;
  entries: MealEntry[];
  /** 当天生效目标（无计划为 null，此时不判短板） */
  goals: Goals | null;
  strength: StrengthSession[];
  cardio: CardioSession[];
  screenMinutes: number | null;
  events: EventEntry[];
  reflection: Reflection | null;
  /** 2.0.0：当前时刻；传了且叙事日为今天时按时段收口 */
  now?: Date;
  /** 2.0.0：叙事日 'YYYY-MM-DD'（判断是否今天；缺省视为今天） */
  date?: string;
}

const fmtMin = (min: number) => {
  const m = Math.round(min);
  return m >= 60 ? `${Math.floor(m / 60)} 小时 ${m % 60} 分` : `${m} 分钟`;
};

/** 餐次时段起点（逻辑时，凌晨 4 点前折到 24-28）：到点后才算已发生。 */
const MEAL_START_H: Record<MealType, number> = {
  breakfast: 4, lunch: 10.5, dinner: 17, snack: 4,
};

export function dayNarrative(input: DayNarrativeInput): string {
  const parts: string[] = [];

  // 今天的叙事按当前时刻收口；历史日不变
  let entries = input.entries;
  let judgeFullDay = true;
  if (input.now) {
    const today = logicalDateOf(input.now);
    if (!input.date || input.date === today) {
      const rawH = input.now.getHours() + input.now.getMinutes() / 60;
      const h = rawH < 4 ? rawH + 24 : rawH;
      entries = input.entries.filter((e) => h >= (MEAL_START_H[e.meal] ?? 4));
      judgeFullDay = h >= 20;
    }
  }

  const body: string[] = [];
  if (input.sleepMinutes != null) body.push(`昨晚睡了 ${fmtMin(input.sleepMinutes)}`);
  if (input.steps != null) body.push(`走了 ${input.steps.toLocaleString('zh-CN')} 步`);
  if (input.weightKg != null) body.push(`体重 ${input.weightKg.toFixed(1)} kg`);
  if (body.length) parts.push(`这一天${body.join('，')}。`);

  const train: string[] = [];
  for (const s of input.strength) {
    const names = s.exercises.map((e) => e.name).filter(Boolean);
    train.push(`练了${s.parts.join('+') || '力量'}${names.length ? `（${names.join('、')}）` : ''}`);
  }
  for (const s of input.cardio) train.push(`${s.type} ${s.minutes} 分钟`);
  if (train.length) parts.push(`${train.join('，')}。`);

  if (entries.length) {
    const sums = sumEntries(entries);
    if (input.goals && judgeFullDay) {
      const checks: { label: string; got: number; goal: number; unit: string }[] = [
        { label: '蛋白质', got: sums.p, goal: input.goals.p, unit: 'g' },
        { label: '碳水', got: sums.c, goal: input.goals.c, unit: 'g' },
        { label: '脂肪', got: sums.f, goal: input.goals.f, unit: 'g' },
        { label: '膳食纤维', got: sums.fib, goal: input.goals.fib, unit: 'g' },
      ];
      const weakest = checks
        .filter((c) => c.goal > 0)
        .sort((a, b) => a.got / a.goal - b.got / b.goal)[0];
      if (weakest && weakest.got < weakest.goal * 0.9) {
        parts.push(
          `吃了 ${Math.round(sums.kcal)} kcal，${weakest.label}还差 ${Math.round(weakest.goal - weakest.got)}${weakest.unit}，是今天的短板。`,
        );
      } else {
        parts.push(`吃了 ${Math.round(sums.kcal)} kcal，营养基本达标。`);
      }
    } else {
      // 未过晚餐时段：只报已吃，不下全天短板/达标结论
      parts.push(`吃了 ${Math.round(sums.kcal)} kcal。`);
    }
  }

  if (input.screenMinutes != null && input.screenMinutes > 0) {
    parts.push(`屏幕用了 ${fmtMin(input.screenMinutes)}${input.screenMinutes >= 360 ? '，偏高' : ''}。`);
  }

  if (input.events.length) {
    parts.push(`记了事件${input.events
      .map((e) => `「${e.title || feelingLabel(e.feeling)}」`).join('、')}。`);
  }

  const refl = input.reflection
    ? [input.reflection.q1, input.reflection.q2, input.reflection.q3].filter(Boolean)
    : [];
  if (input.reflection?.feeling) {
    parts.push(`体感${feelingLabel(input.reflection.feeling)}。`);
  }
  if (refl.length) {
    parts.push(`反思里写道：「${refl.join('；')}」`);
  }

  return parts.length ? parts.join('') : '这一天未记录。';
}
