import { mealTotals, sumEntries } from './aggregate';
import { dayNarrative } from './narrative';
import { planForDate } from './goals';
import { buildDayFacts } from './trends';
import { buildInsightItems } from './insights';
import {
  feelingLabel, type ExportData, type ImportedExercise, type MealType,
} from './types';

/** 把 ExportData 渲染成可读 Markdown 档案 / 多表 CSV。纯函数，不碰数据库。 */

const MEAL_LABEL: Record<MealType, string> = {
  breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐',
};
const SLOT_LABEL: Record<string, string> = {
  morning: '上午', afternoon: '下午', evening: '晚上',
};

const r1 = (n: number) => Math.round(n * 10) / 10;
const fmt = (n: number) => String(r1(n));
/** 导入锻炼来源友好名（导出可读性；未知来源原样保留包名供排查）。 */
const originLabel = (origin: string): string => ({
  'com.mi.health': '小米运动健康',
  'com.xiaomi.wearable': '小米运动健康',
  'com.huawei.health': '华为运动健康',
} as Record<string, string>)[origin] ?? origin;
/** 导入锻炼一行摘要：时长/距离/爬升/速度/心率/路线/合并忽略状态。 */
function importedLine(x: ImportedExercise): string {
  const extra = [
    x.distanceMeters !== null ? `${fmt(x.distanceMeters / 1000)} km` : '',
    x.elevationGainedMeters !== null ? `爬升 ${fmt(x.elevationGainedMeters)} m` : '',
    x.avgSpeedMps !== null && x.avgSpeedMps > 0
      ? `平均配速 ${fmt(1000 / x.avgSpeedMps / 60)} 分/km` : '',
    x.activeKcal !== null ? `${fmt(x.activeKcal)} kcal` : '',
    x.avgHeartRate !== null ? `平均心率 ${fmt(x.avgHeartRate)} 次/分` : '',
    x.maxHeartRate !== null ? `最高心率 ${fmt(x.maxHeartRate)} 次/分` : '',
    x.routePoints !== null && x.routePoints > 0 ? `含路线 · ${x.routePoints} 个轨迹点` : '',
    x.merged ? '已与手动记录合并' : '',
    x.ignored ? '已忽略' : '',
  ].filter(Boolean).join('，');
  return `- ${escMd(x.type)} ${fmt(x.minutes)} 分钟（导入 · ${escMd(originLabel(x.origin))}${extra ? `，${extra}` : ''}）`;
}
/** 用户文本进 Markdown 时压平换行、转义竖线，避免破坏结构。 */
const escMd = (s: string) => s.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
const inRange = (date: string, from?: string, to?: string) =>
  (!from || date >= from) && (!to || date <= to);

/**
 * 按日可读档案：饮食（含汇总）/ 体重 / 运动 / 事件 / 健康 / 反思。
 * from/to 为 'YYYY-MM-DD'，含首尾；不传则全部日期。
 */
export function toMarkdown(data: ExportData, from?: string, to?: string): string {
  const t = data.tables;
  const entries = t.mealEntries.filter((e) => inRange(e.date, from, to));
  const weights = t.weights.filter((w) => inRange(w.date, from, to));
  const events = t.events.filter((e) => inRange(e.date, from, to));
  const reflections = t.reflections.filter((r) => inRange(r.date, from, to));
  const strength = t.strength.filter((s) => inRange(s.date, from, to));
  const cardio = t.cardio.filter((s) => inRange(s.date, from, to));
  const health = t.healthDays.filter((d) => inRange(d.date, from, to));
  const imported = (t.importedExercise ?? []).filter((x) => inRange(x.date, from, to));
  const completions = (t.dayCompletions ?? []).filter((c) => inRange(c.date, from, to));

  const dates = Array.from(
    new Set([
      ...entries.map((e) => e.date), ...weights.map((w) => w.date),
      ...events.map((e) => e.date), ...reflections.map((r) => r.date),
      ...strength.map((s) => s.date), ...cardio.map((s) => s.date),
      ...health.map((d) => d.date),
      ...imported.map((x) => x.date),
      ...completions.map((c) => c.date),
      ...t.screenDays.filter((d) => inRange(d.date, from, to)).map((d) => d.date),
    ]),
  ).sort();

  const lines: string[] = [
    '# 日迹档案',
    '',
    `- 导出时间：${data.exportedAt}`,
    `- 时区：${data.timezone}`,
    from || to ? `- 范围：${from ?? '…'} 至 ${to ?? '…'}` : `- 范围：全部（${dates.length} 天有记录）`,
    `- 每日目标：热量 ${fmt(t.goals.kcal)} kcal / 蛋白质 ${fmt(t.goals.p)}g / 碳水 ${fmt(t.goals.c)}g / 脂肪 ${fmt(t.goals.f)}g / 膳食纤维 ${fmt(t.goals.fib)}g`,
    '',
  ];

  if (!dates.length) {
    lines.push('（该范围内无记录）', '');
    return lines.join('\n');
  }

  // 区间洞察（本地规则）：导出本周/本月/全年即对应周报/月报/年报基础版
  {
    const facts = buildDayFacts({
      from: from ?? dates[0], to: to ?? dates[dates.length - 1],
      entries, plans: t.goalPlans ?? [], weights: t.weights, health,
      screen: t.screenDays.filter((d) => inRange(d.date, from, to)),
      events, reflections, strength, cardio, importedExercise: imported,
    });
    const spanDays = facts.length;
    const periodLabel = spanDays <= 7 ? '本周' : spanDays <= 31 ? '本月' : '本年';
    const totalRecordedDays = new Set([
      ...t.mealEntries.map((e) => e.date), ...t.strength.map((x) => x.date),
      ...t.cardio.map((x) => x.date), ...t.reflections.map((r) => r.date),
      ...t.events.map((e) => e.date), ...t.weights.map((w) => w.date),
    ]).size;
    const insights = buildInsightItems({
      days: facts, entries, strength, reflections, periodLabel, totalRecordedDays,
    });
    if (insights.length) {
      lines.push('## 区间洞察', '');
      // 两行格式：结论行 + 缩进统计行（P2-5）
      for (const it of insights) {
        lines.push(`- ${escMd(it.title)}`);
        if (it.stats) lines.push(`  ${escMd(it.stats)}`);
      }
      lines.push('');
    }
  }

  for (const date of dates) {
    lines.push(`## ${date}`, '');
    const narrative = dayNarrative({
      sleepMinutes: health.find((d) => d.date === date)?.sleepMinutes ?? null,
      steps: health.find((d) => d.date === date)?.steps ?? null,
      weightKg: weights.find((w) => w.date === date)?.kg ?? null,
      entries: entries.filter((e) => e.date === date),
      goals: planForDate(t.goalPlans ?? [], date)?.baseGoals ?? t.goals,
      strength: strength.filter((s) => s.date === date),
      cardio: cardio.filter((s) => s.date === date),
      screenMinutes: t.screenDays.find((d) => d.date === date)?.totalMinutes ?? null,
      events: events.filter((e) => e.date === date),
      reflection: reflections.find((r) => r.date === date) ?? null,
    });
    lines.push('### 一天叙事', '', escMd(narrative), '');

    const completion = completions.find((c) => c.date === date);
    if (completion) {
      lines.push(
        `- ✓ 已完成今日记录（${new Date(completion.completedAt).toISOString()}）`, '',
      );
    }

    const dayEntries = entries.filter((e) => e.date === date);
    if (dayEntries.length) {
      const total = sumEntries(dayEntries);
      lines.push(
        `### 饮食（共 ${fmt(total.kcal)} kcal，蛋白质 ${fmt(total.p)}g，碳水 ${fmt(total.c)}g，脂肪 ${fmt(total.f)}g，纤维 ${fmt(total.fib)}g）`,
        '',
      );
      const byMeal = mealTotals(dayEntries);
      for (const meal of ['breakfast', 'lunch', 'dinner', 'snack'] as MealType[]) {
        const bucket = byMeal[meal];
        if (!bucket.entries.length) continue;
        lines.push(`- **${MEAL_LABEL[meal]}**（${fmt(bucket.kcal)} kcal）`);
        for (const e of bucket.entries) {
          const slot = e.snackSlot ? `（${SLOT_LABEL[e.snackSlot] ?? e.snackSlot}）` : '';
          lines.push(
            `  - ${escMd(e.foodName)}${slot} ${fmt(e.grams)}g：${fmt(e.kcal)} kcal，蛋白质 ${fmt(e.p)}g，碳水 ${fmt(e.c)}g，脂肪 ${fmt(e.f)}g，纤维 ${fmt(e.fib)}g`,
          );
        }
      }
      lines.push('');
    }

    const weight = weights.find((w) => w.date === date);
    if (weight) {
      lines.push(`### 体重`, '', `- ${fmt(weight.kg)} kg${weight.note ? `（${escMd(weight.note)}）` : ''}`, '');
    }

    const dayStrength = strength.filter((s) => s.date === date);
    const dayCardio = cardio.filter((s) => s.date === date);
    const dayImported = imported.filter((x) => x.date === date);
    if (dayStrength.length || dayCardio.length || dayImported.length) {
      lines.push('### 运动', '');
      for (const s of dayStrength) {
        lines.push(`- 力量${s.parts.length ? `（${s.parts.map(escMd).join(' + ')}）` : ''}`);
        for (const ex of s.exercises) {
          const sets = ex.sets
            .map((set) => `${set.weightKg === null ? '自重' : `${fmt(set.weightKg)}kg`}×${set.reps}`)
            .join('、');
          lines.push(`  - ${escMd(ex.name)}${ex.part ? `（${escMd(ex.part)}）` : ''}：${sets}`);
        }
      }
      for (const s of dayCardio) {
        const extra = [
          s.distanceKm !== null ? `${fmt(s.distanceKm)} km` : '',
          s.floors !== null ? `${fmt(s.floors)} 层` : '',
        ].filter(Boolean).join('，');
        lines.push(`- ${escMd(s.type)} ${fmt(s.minutes)} 分钟${extra ? `（${extra}）` : ''}`);
      }
      for (const x of dayImported) lines.push(importedLine(x));
      lines.push('');
    }

    const dayEvents = events.filter((e) => e.date === date);
    if (dayEvents.length) {
      lines.push('### 事件', '');
      for (const e of dayEvents) {
        const head = [e.time, e.tag ? `[${escMd(e.tag)}]` : '',
          escMd(e.title || feelingLabel(e.feeling)),
          e.title && e.feeling ? `（${feelingLabel(e.feeling)}）` : ''].filter(Boolean).join(' ');
        lines.push(`- ${head}${e.detail ? `：${escMd(e.detail)}` : ''}`);
      }
      lines.push('');
    }

    const day = health.find((d) => d.date === date);
    if (day && (day.steps !== null || day.sleepMinutes !== null || day.activeKcal !== null
      || day.distanceMeters != null || day.restingHeartRate != null || day.spo2Avg != null)) {
      const parts = [
        day.steps !== null ? `步数 ${day.steps}` : '',
        day.distanceMeters != null ? `距离 ${fmt(day.distanceMeters / 1000)} km` : '',
        day.elevationGainedMeters != null ? `爬升 ${fmt(day.elevationGainedMeters)} m` : '',
        day.activeKcal !== null ? `活动热量 ${fmt(day.activeKcal)} kcal` : '',
        day.sleepMinutes !== null
          ? `睡眠 ${Math.floor(day.sleepMinutes / 60)}h${String(Math.round(day.sleepMinutes % 60)).padStart(2, '0')}m`
          : '',
        day.sleepStart && day.sleepEnd ? `（${day.sleepStart} → ${day.sleepEnd}）` : '',
        day.restingHeartRate != null ? `静息心率 ${fmt(day.restingHeartRate)} 次/分` : '',
        day.heartRateMin != null && day.heartRateMax != null
          ? `心率 ${fmt(day.heartRateMin)}–${fmt(day.heartRateMax)} 次/分` : '',
        day.spo2Avg != null ? `夜间血氧平均 ${fmt(day.spo2Avg)}%` : '',
        day.spo2Min != null ? `血氧最低 ${fmt(day.spo2Min)}%` : '',
      ].filter(Boolean);
      lines.push('### 健康', '', `- ${parts.join('，')}`, '');
    }

    const screen = t.screenDays.find((d) => d.date === date);
    if (screen && screen.totalMinutes > 0) {
      const top = screen.apps.slice(0, 5)
        .map((a) => `${escMd(a.label)} ${fmt(a.minutes)} 分钟（${a.category}）`).join('，');
      lines.push('### 屏幕时间', '', `- 共 ${fmt(screen.totalMinutes)} 分钟${top ? `：${top}` : ''}`, '');
    }

    const reflection = reflections.find((r) => r.date === date);
    if (reflection && (reflection.feeling || reflection.q1 || reflection.q2 || reflection.q3)) {
      lines.push('### 反思', '');
      if (reflection.feeling) lines.push(`- 体感：${feelingLabel(reflection.feeling)}`);
      if (reflection.q1) lines.push(`- ${escMd(reflection.q1)}`);
      if (reflection.q2) lines.push(`- ${escMd(reflection.q2)}`);
      if (reflection.q3) lines.push(`- ${escMd(reflection.q3)}`);
      lines.push('');
    }
  }

  return lines.join('\n');
}

// ---- CSV ----
function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'string' ? v : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function toCsvText(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\n') + '\n';
}

/** 多表 CSV（每表一个文件，带表头；复杂结构列为 JSON 文本）。 */
export function toCsv(data: ExportData): { filename: string; content: string }[] {
  const t = data.tables;
  return [
    {
      filename: 'foods.csv',
      content: toCsvText(
        ['id', 'name', 'category', 'builtin', 'kcal_per_100g', 'protein_per_100g', 'carb_per_100g', 'fat_per_100g', 'fiber_per_100g', 'serving_grams', 'last_grams', 'use_count', 'created_at'],
        t.foods.map((f) => [f.id, f.name, f.category, f.builtin ? 1 : 0, f.kcal, f.p, f.c, f.f, f.fib, f.servingGrams, f.lastGrams, f.useCount, f.createdAt]),
      ),
    },
    {
      filename: 'meal_entries.csv',
      content: toCsvText(
        ['id', 'date', 'meal', 'snack_slot', 'food_id', 'food_name', 'grams', 'kcal', 'protein', 'carb', 'fat', 'fiber', 'created_at'],
        t.mealEntries.map((e) => [e.id, e.date, e.meal, e.snackSlot, e.foodId, e.foodName, e.grams, e.kcal, e.p, e.c, e.f, e.fib, e.createdAt]),
      ),
    },
    {
      filename: 'weights.csv',
      content: toCsvText(
        ['id', 'date', 'kg', 'note'],
        t.weights.map((w) => [w.id, w.date, w.kg, w.note]),
      ),
    },
    {
      filename: 'events.csv',
      content: toCsvText(
        ['id', 'date', 'time', 'title', 'detail', 'tag', 'feeling'],
        t.events.map((e) => [e.id, e.date, e.time, e.title, e.detail, e.tag, e.feeling]),
      ),
    },
    {
      filename: 'reflections.csv',
      content: toCsvText(
        ['date', 'q1', 'q2', 'q3', 'feeling', 'updated_at'],
        t.reflections.map((r) => [r.date, r.q1, r.q2, r.q3, r.feeling, r.updatedAt]),
      ),
    },
    {
      filename: 'strength_sessions.csv',
      content: toCsvText(
        ['id', 'date', 'parts', 'exercises', 'created_at'],
        t.strength.map((s) => [s.id, s.date, JSON.stringify(s.parts), JSON.stringify(s.exercises), s.createdAt]),
      ),
    },
    {
      filename: 'cardio_sessions.csv',
      content: toCsvText(
        ['id', 'date', 'type', 'minutes', 'distance_km', 'floors', 'created_at'],
        t.cardio.map((s) => [s.id, s.date, s.type, s.minutes, s.distanceKm, s.floors, s.createdAt]),
      ),
    },
    {
      filename: 'screen_days.csv',
      content: toCsvText(
        ['date', 'total_minutes', 'hours_json', 'apps_json', 'updated_at'],
        t.screenDays.map((d) => [
          d.date, d.totalMinutes, JSON.stringify(d.hours),
          JSON.stringify(d.apps), d.updatedAt,
        ]),
      ),
    },
    {
      filename: 'strength_templates.csv',
      content: toCsvText(
        ['id', 'name', 'parts', 'exercises', 'created_at', 'updated_at'],
        t.strengthTemplates.map((x) => [x.id, x.name, JSON.stringify(x.parts),
          JSON.stringify(x.exercises), x.createdAt, x.updatedAt]),
      ),
    },
    {
      filename: 'meal_templates.csv',
      content: toCsvText(
        ['id', 'name', 'meal', 'snack_slot', 'items', 'created_at', 'updated_at'],
        t.mealTemplates.map((x) => [x.id, x.name, x.meal, x.snackSlot,
          JSON.stringify(x.items), x.createdAt, x.updatedAt]),
      ),
    },
    {
      filename: 'health_days.csv',
      content: toCsvText(
        ['date', 'steps', 'active_kcal', 'sleep_minutes', 'sleep_start', 'sleep_end', 'stages',
          'steps_origin', 'active_origin', 'sleep_origin',
          'distance_meters', 'elevation_gained_meters', 'resting_heart_rate',
          'heart_rate_min', 'heart_rate_max', 'heart_rate_samples',
          'spo2_avg', 'spo2_min', 'spo2_samples', 'distance_origin', 'vitals_origin',
          'synced_at'],
        t.healthDays.map((d) => [
          d.date, d.steps, d.activeKcal, d.sleepMinutes, d.sleepStart, d.sleepEnd,
          d.stages ? JSON.stringify(d.stages) : null,
          d.stepsOrigin, d.activeOrigin, d.sleepOrigin,
          d.distanceMeters ?? null, d.elevationGainedMeters ?? null,
          d.restingHeartRate ?? null, d.heartRateMin ?? null, d.heartRateMax ?? null,
          d.heartRateSamples ?? null, d.spo2Avg ?? null, d.spo2Min ?? null,
          d.spo2Samples ?? null, d.distanceOrigin ?? null, d.vitalsOrigin ?? null,
          d.syncedAt,
        ]),
      ),
    },
    {
      filename: 'imported_exercise.csv',
      content: toCsvText(
        ['id', 'date', 'start', 'end', 'type', 'exercise_type', 'minutes',
          'distance_meters', 'elevation_gained_meters', 'avg_speed_mps', 'max_speed_mps',
          'active_kcal', 'avg_heart_rate', 'max_heart_rate', 'route_points',
          'route_start', 'route_end', 'origin', 'merged', 'ignored', 'synced_at'],
        (t.importedExercise ?? []).map((x) => [
          x.id, x.date, x.start, x.end, x.type, x.exerciseType, x.minutes,
          x.distanceMeters, x.elevationGainedMeters, x.avgSpeedMps, x.maxSpeedMps,
          x.activeKcal, x.avgHeartRate, x.maxHeartRate, x.routePoints,
          x.routeStart, x.routeEnd, x.origin, x.merged ? 1 : 0, x.ignored ? 1 : 0,
          x.syncedAt,
        ]),
      ),
    },
    {
      filename: 'day_completions.csv',
      content: toCsvText(
        ['date', 'completed_at'],
        (t.dayCompletions ?? []).map((c) => [c.date, c.completedAt]),
      ),
    },
  ];
}
