/**
 * 全文搜索 + 事件标签筛选纯函数。
 * 搜：事件（标题/详情/标签）、反思（三栏）、饮食记录（食物名）、运动（力量动作/部位、有氧类型）。
 * 标签筛选只作用于事件：选了标签即只看该标签事件（关键词可空）。
 * 结果按日期倒序，上限 100 条。
 */
import {
  feelingLabel,
  type CardioSession, type EventEntry, type MealEntry, type MealType,
  type Reflection, type StrengthSession,
} from './types';

export type SearchKind = 'event' | 'reflection' | 'food' | 'exercise';

export interface SearchHit {
  kind: SearchKind;
  date: string;
  title: string;
  detail: string;
  tag: string;
}

export interface SearchInput {
  events: EventEntry[];
  reflections: Reflection[];
  entries: MealEntry[];
  strength: StrengthSession[];
  cardio: CardioSession[];
}

const MEAL_LABEL: Record<MealType, string> = {
  breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐',
};
export const SEARCH_KIND_LABEL: Record<SearchKind, string> = {
  event: '事件', reflection: '反思', food: '饮食', exercise: '运动',
};

export function searchRecords(
  input: SearchInput, query: string, tag = '', limit = 100,
): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q && !tag) return [];
  const hits: SearchHit[] = [];
  const has = (s: string) => !q || s.toLowerCase().includes(q);

  for (const e of input.events) {
    if (tag && e.tag !== tag) continue;
    if (has(`${e.title} ${e.detail} ${e.tag} ${feelingLabel(e.feeling)}`)) {
      hits.push({
        kind: 'event', date: e.date,
        title: e.title || feelingLabel(e.feeling), detail: e.detail, tag: e.tag,
      });
    }
  }
  if (!tag) {
    for (const r of input.reflections) {
      const text = [feelingLabel(r.feeling), r.q1, r.q2, r.q3].filter(Boolean).join(' ');
      if (text && has(text)) {
        hits.push({ kind: 'reflection', date: r.date, title: text, detail: '', tag: '' });
      }
    }
    for (const e of input.entries) {
      if (has(e.foodName)) {
        hits.push({
          kind: 'food', date: e.date,
          title: `${e.foodName} ${e.grams}g`,
          detail: `${MEAL_LABEL[e.meal]} · ${Math.round(e.kcal)} kcal`,
          tag: '',
        });
      }
    }
    for (const s of input.strength) {
      const names = s.exercises.map((ex) => ex.name).join('、');
      if (has(`${names} ${s.parts.join(' ')}`)) {
        hits.push({
          kind: 'exercise', date: s.date,
          title: `力量 · ${s.parts.join('+')}`,
          detail: names, tag: '',
        });
      }
    }
    for (const s of input.cardio) {
      if (has(s.type)) {
        hits.push({
          kind: 'exercise', date: s.date,
          title: `${s.type} ${s.minutes} 分钟`,
          detail: s.distanceKm != null ? `${s.distanceKm} km` : '',
          tag: '',
        });
      }
    }
  }
  hits.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return hits.slice(0, limit);
}
