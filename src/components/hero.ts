/**
 * 首页提醒卡的「下一件事」纯函数：按真实时段 + 今日已记录状态决定。
 *
 * 2.0.0 收口（P1-2）：
 * - 已记的餐次绝不催（包括「下一件 · 晚餐」在晚餐已记时出现）；
 * - 加餐非强制，永不优先于核心三件（吃/练/想），核心齐了才可能提示加餐；
 * - 中午不宣告记完：done 仅在晚间时段（全餐+体重+反思齐）或
 *   核心三件齐且已过晚餐时段（20:00 后，含凌晨逻辑昨晚）时出现；
 *   反思提前记只算核心一件，不单独触发 done；
 * - 用户手动「完成今日记录」（dayCompleted）时显示已完成可撤销态，
 *   不分时段（用户显式动作优先于时段判定）。
 * 凌晨 4 点前是逻辑昨天的晚间：补晚餐/反思，不催早餐。
 */
import type { MealType } from '../data/types';

export interface HeroState {
  breakfast: boolean;
  lunch: boolean;
  dinner: boolean;
  snack: boolean;
  weight: boolean;
  exercise: boolean;
  reflection: boolean;
  /** 2.0.0：用户已手动标记完成今日记录（可撤销） */
  dayCompleted?: boolean;
}

export type HeroKind = MealType | 'weight' | 'exercise' | 'reflect' | 'done';

export interface HeroAction {
  kind: HeroKind;
  /** 提醒卡大字 */
  title: string;
  /** 主按钮文案 */
  button: string;
  /** kind 为餐次时的餐次（复制昨天用），否则 null */
  meal: MealType | null;
  /** 2.0.0：手动完成标记态（kind=done 且可撤销） */
  completed?: boolean;
  canUndo?: boolean;
  /** 2.0.0：核心三件已齐但未到宣告记完的时段（kind=done、标题不说记完） */
  coreComplete?: boolean;
}

const mealAction = (meal: MealType, label: string, upcoming = false): HeroAction => ({
  kind: meal,
  title: upcoming ? `下一件 · ${label}` : `该记${label}了`,
  button: `记${label}`,
  meal,
});
const weightAction: HeroAction = {
  kind: 'weight', title: '该记体重了', button: '记体重', meal: null,
};
const exerciseAction: HeroAction = {
  kind: 'exercise', title: '今日运动', button: '记力量', meal: null,
};
const reflectAction: HeroAction = {
  kind: 'reflect', title: '今日反思', button: '写反思', meal: null,
};
const doneAction: HeroAction = {
  kind: 'done', title: '今天记完了 ✓', button: '今日详情', meal: null,
};

export function nextAction(now: Date, s: HeroState): HeroAction {
  // 手动完成标记：已完成可撤销态（用户显式动作，不分时段）
  if (s.dayCompleted) {
    return {
      kind: 'done', title: '今天记完了 ✓', button: '撤销完成', meal: null,
      completed: true, canUndo: true,
    };
  }

  // 凌晨 4 点前是逻辑昨天的晚间（h 折到 24-28）
  const rawH = now.getHours() + now.getMinutes() / 60;
  const h = rawH < 4 ? rawH + 24 : rawH;

  const eat = s.breakfast || s.lunch || s.dinner || s.snack;
  const coreComplete = eat && s.exercise && s.reflection;
  const evening = h >= 17;
  const pastDinner = h >= 20;

  // done 只在晚间宣告：晚间全餐+体重+反思齐（休息日无运动也可记完），
  // 或核心三件齐且已过晚餐时段。中午反思提前记完不触发。
  if (evening && s.breakfast && s.lunch && s.dinner && s.weight && s.reflection) {
    return doneAction;
  }
  if (pastDinner && coreComplete) return doneAction;

  if (h < 10.5) {
    // 早晨：早餐 → 体重 → 运动 → 下一餐（已记的餐次跳过，不催加餐）
    if (!s.breakfast) return mealAction('breakfast', '早餐');
    if (!s.weight) return weightAction;
    if (!s.exercise) return exerciseAction;
    if (!s.lunch) return mealAction('lunch', '午餐', true);
    if (!s.dinner) return mealAction('dinner', '晚餐', true);
    if (!s.reflection) return reflectAction;
    return coreDoneWaiting(s);
  }
  if (h < 17) {
    // 午餐时段（含下午补记）：午餐 → 体重 → 运动 → 下一餐/反思。
    // 加餐不优先于核心三件：练/想未齐时绝不催加餐。
    if (!s.lunch) return mealAction('lunch', '午餐');
    if (!s.weight) return weightAction;
    if (!s.exercise) return exerciseAction;
    if (!s.dinner) return mealAction('dinner', '晚餐', true);
    if (!s.reflection) return reflectAction;
    if (!s.breakfast) return mealAction('breakfast', '早餐');
    return coreDoneWaiting(s);
  }
  // 晚间（含凌晨逻辑昨晚）：晚餐 → 反思 → 运动 → 补齐缺项
  if (!s.dinner) return mealAction('dinner', '晚餐');
  if (!s.reflection) return reflectAction;
  if (!s.exercise) return exerciseAction;
  if (!s.breakfast) return mealAction('breakfast', '早餐');
  if (!s.lunch) return mealAction('lunch', '午餐');
  if (!s.weight) return weightAction;
  return doneAction;
}

/**
 * 核心三件已齐、但未到晚间宣告时段：不说「记完了」。
 * 加餐未记时可以提示加餐（核心已齐，不违反优先级）；都齐了只报核心已齐。
 */
function coreDoneWaiting(s: HeroState): HeroAction {
  if (!s.snack) return mealAction('snack', '加餐');
  return {
    kind: 'done', title: '核心三件已齐 ✓', button: '今日详情', meal: null,
    coreComplete: true,
  };
}
