/**
 * 日迹数据模型（1.0.0：含训练/餐模板与食物使用统计）。日期一律 'YYYY-MM-DD' 本地日期字符串，
 * 时间戳一律 epoch 毫秒。营养字段：Food 为每 100g，MealEntry 为该份量总营养快照。
 */

export interface Food {
  id: string;
  name: string;
  /** 每 100g 营养 */
  kcal: number;
  p: number;
  c: number;
  f: number;
  fib: number;
  /** 一份的克数（如一枚鸡蛋 50g），可空 */
  servingGrams: number | null;
  /** 上次吃的克数，录入时预填，可空 */
  lastGrams: number | null;
  /** 分类：主食/肉蛋奶/蔬果/成品/我的 */
  category: string;
  /** 内置种子食物（清空时恢复种子值，不删除） */
  builtin: boolean;
  /** 种子版本（自定义为 0） */
  seedVersion: number;
  /** 用户改过营养/名称：种子升级不覆盖 */
  userModified: boolean;
  /** 累计被记入餐次的次数（常吃排序） */
  useCount: number;
  /** 最近一次被记入的时间戳（最近排序），从未用过为 null */
  lastUsedAt: number | null;
  createdAt: number;
}

export type ScreenCategory = '学习' | '娱乐' | '社交' | '工具' | '其他';
export const SCREEN_CATEGORIES: ScreenCategory[] = ['学习', '娱乐', '社交', '工具', '其他'];

export interface ScreenAppUsage {
  packageName: string;
  label: string;
  category: ScreenCategory;
  /** 前台分钟（可为小数） */
  minutes: number;
}

export interface ScreenDay {
  date: string;
  totalMinutes: number;
  apps: ScreenAppUsage[];
  /** 24 小时前台分钟，下标=小时 */
  hours: number[];
  updatedAt: number;
}

export interface AppCategoryOverride {
  packageName: string;
  category: ScreenCategory;
  updatedAt: number;
  /** 用户改过即锁定（1.3.0）：自动分类/同步不得覆盖，解锁后恢复自动 */
  locked: boolean;
}

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export type SnackSlot = 'morning' | 'afternoon' | 'evening';

export interface MealEntry {
  id: string;
  date: string; // YYYY-MM-DD
  meal: MealType;
  /** 仅 meal='snack' 时有值，其余为 null */
  snackSlot: SnackSlot | null;
  /** 关联食物库 id；食物被删或手填时为 null，快照字段仍完整 */
  foodId: string | null;
  foodName: string;
  grams: number;
  /** 该份量总营养快照（不随食物库修改而变） */
  kcal: number;
  p: number;
  c: number;
  f: number;
  fib: number;
  createdAt: number;
}

export interface WeightEntry {
  id: string;
  date: string; // YYYY-MM-DD，一天一条（upsert）
  kg: number;
  note: string;
}

/** 三档体感速记（1.3.0）：先点体感、文字可选，不做精力/情绪/压力滑杆。 */
export type Feeling = 'good' | 'ok' | 'bad';
export const FEELINGS: { k: Feeling; label: string }[] = [
  { k: 'good', label: '挺好' },
  { k: 'ok', label: '一般' },
  { k: 'bad', label: '不太好' },
];
export const feelingLabel = (f: Feeling | null | undefined): string =>
  FEELINGS.find((x) => x.k === f)?.label ?? '';

export interface EventEntry {
  id: string;
  date: string; // YYYY-MM-DD（逻辑日，凌晨4点切）
  time: string; // 'HH:mm'，可为空串
  title: string;
  detail: string;
  tag: string;
  /** 三档体感，可空；有体感时标题可空 */
  feeling: Feeling | null;
}

export interface Reflection {
  date: string; // YYYY-MM-DD（逻辑日），一天一条
  q1: string;
  q2: string;
  q3: string;
  /** 三档体感，可空；只点体感也算完成反思 */
  feeling: Feeling | null;
  updatedAt: number;
}

/** 反思是否算已记：体感或任一问有字。 */
export const reflectionDone = (r: Reflection | null | undefined): boolean =>
  !!r && (!!r.feeling || !!(r.q1 || r.q2 || r.q3));

export interface StrengthExercise {
  name: string;
  part: string;
  sets: { weightKg: number | null; reps: number }[];
}

export interface StrengthSession {
  id: string;
  date: string; // YYYY-MM-DD
  parts: string[];
  exercises: StrengthExercise[];
  createdAt: number;
}

export interface CardioSession {
  id: string;
  date: string; // YYYY-MM-DD
  type: string;
  minutes: number;
  distanceKm: number | null;
  floors: number | null;
  createdAt: number;
}

export interface SleepStage {
  stage: string;
  start: string; // ISO 时间
  end: string; // ISO 时间
}

export interface HealthDay {
  date: string; // YYYY-MM-DD（逻辑日），一天一条
  steps: number | null;
  activeKcal: number | null;
  sleepMinutes: number | null;
  sleepStart: string | null; // ISO 时间
  sleepEnd: string | null; // ISO 时间
  stages: SleepStage[] | null;
  /** 每项实际采用的数据源包名（手表优先选出；旧数据为 null） */
  stepsOrigin: string | null;
  activeOrigin: string | null;
  sleepOrigin: string | null;
  /* ---- 2.0.0 小米十项集成新增（全部可空，旧数据默认 null） ---- */
  /** 当日距离总量（米，Health Connect DistanceRecord 按逻辑日聚合） */
  distanceMeters: number | null;
  /** 当日爬升高度总量（米） */
  elevationGainedMeters: number | null;
  /** 静息心率（次/分，夜间/清晨低位聚合，原生侧算） */
  restingHeartRate: number | null;
  /** 当日心率最低/最高（次/分） */
  heartRateMin: number | null;
  heartRateMax: number | null;
  /** 当日心率采样数（判断粒度用） */
  heartRateSamples: number | null;
  /** 夜间血氧均值/最低值（%） */
  spo2Avg: number | null;
  spo2Min: number | null;
  /** 血氧采样数 */
  spo2Samples: number | null;
  /** 距离/爬升实际采用的数据源包名 */
  distanceOrigin: string | null;
  /** 心率/血氧实际采用的数据源包名 */
  vitalsOrigin: string | null;
  syncedAt: number;
}

/** HealthDay 新字段的空值（旧数据/合成行补齐用）。 */
export const EMPTY_HEALTH_VITALS = {
  distanceMeters: null, elevationGainedMeters: null,
  restingHeartRate: null, heartRateMin: null, heartRateMax: null,
  heartRateSamples: null, spo2Avg: null, spo2Min: null, spo2Samples: null,
  distanceOrigin: null, vitalsOrigin: null,
} as const;

/**
 * 从 Health Connect 导入的锻炼（2.0.0，小米/华为手表锻炼 session）。
 * id 为 HC 记录 id（幂等键，重复同步不重复落库）。
 * merged：与同日手动记录判定为同一次锻炼，已合并（不重复计入统计）；
 * ignored：用户手动忽略（同步保留此标记，不被覆盖）。
 * 路线只存摘要（点数/起止），不存轨迹坐标。
 */
export interface ImportedExercise {
  id: string;
  date: string; // YYYY-MM-DD（逻辑日，原生按开始时刻逻辑日给）
  start: string; // ISO 时间
  end: string; // ISO 时间
  /** 中文类型名（如 跑步/骑行/快走/力量训练） */
  type: string;
  /** Health Connect ExerciseSessionRecord.exerciseType 原始值 */
  exerciseType: number;
  minutes: number;
  distanceMeters: number | null;
  elevationGainedMeters: number | null;
  avgSpeedMps: number | null;
  maxSpeedMps: number | null;
  activeKcal: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  routePoints: number | null;
  routeStart: string | null; // ISO 时间
  routeEnd: string | null; // ISO 时间
  /** 数据源包名（如 com.mi.health） */
  origin: string;
  merged: boolean;
  ignored: boolean;
  syncedAt: number;
}

/** 「完成今日记录」标记（2.0.0 真状态，可撤销；一天一条）。 */
export interface DayCompletion {
  date: string; // YYYY-MM-DD（逻辑日）
  completedAt: number; // epoch 毫秒
}

export interface Goals {
  kcal: number;
  p: number;
  c: number;
  f: number;
  fib: number;
}

export const DEFAULT_GOALS: Goals = { kcal: 2100, p: 150, c: 230, f: 60, fib: 30 };

/* ---- 第二阶段：饮食目标双模式 + 运动双账本 + 提醒/备份 ---- */

export type Sex = 'male' | 'female';
/** 日常活动量（不含计划运动）：久坐/轻度/中度/活跃 */
export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active';
export type Aim = 'gain' | 'lose' | 'maintain';
export type GoalMode = 'custom' | 'recommended';
/** 运动消耗账本（只选一种）：自适应反推 / 静态打折 */
export type LedgerMode = 'adaptive' | 'static';

/** 个人档案：手动填、只存本地（导出备份含此项，代码仓库不含）。 */
export interface Profile {
  heightCm: number | null;
  age: number | null;
  sex: Sex | null;
  activity: ActivityLevel;
}

export const DEFAULT_PROFILE: Profile = {
  heightCm: null, age: null, sex: null, activity: 'light',
};

/** 账本系数（随计划版本快照，历史日期按当时系数算）。 */
export interface LedgerSettings {
  mode: LedgerMode;
  /** 自适应：目标方向（决定反推消耗之上的盈余/缺口） */
  aim: Aim;
  /** 自适应：活动增量计入系数 0-1 */
  adaptiveCoef: number;
  /** 自适应：活动增量计入上限 kcal */
  adaptiveCapKcal: number;
  /** 静态：跑步/骑行净消耗计入系数 */
  coefRunRide: number;
  /** 静态：快走/爬楼净消耗计入系数 */
  coefWalkStairs: number;
  /** 静态：力量净消耗计入系数 */
  coefStrength: number;
  /** 静态：当日运动计入上限 kcal */
  staticCapKcal: number;
  /** 摄入目标下限 kcal */
  minKcal: number;
  /** 脂肪下限 g/kg 体重 */
  fatFloorPerKg: number;
}

export const DEFAULT_LEDGER: LedgerSettings = {
  mode: 'adaptive',
  aim: 'maintain',
  adaptiveCoef: 0.5,
  adaptiveCapKcal: 400,
  coefRunRide: 0.7,
  coefWalkStairs: 0.6,
  coefStrength: 0.5,
  staticCapKcal: 600,
  minKcal: 1500,
  fatFloorPerKg: 0.6,
};

/**
 * 饮食目标计划（带生效日期与版本）：保存即新版本，
 * 历史日期按当时生效的计划算目标，不被新计划改写。
 */
export interface GoalPlan {
  id: string;
  version: number;
  effectiveDate: string; // YYYY-MM-DD
  mode: GoalMode;
  aim: Aim;
  /** 保存时最近体重快照 kg（无体重为 null，旧版导入合成计划） */
  weightKg: number | null;
  /** 蛋白质倍数 g/kg（自定义输入 / 推荐折算），账本里蛋白按此固定 */
  proteinPerKg: number;
  carbPerKg: number;
  fatPerKg: number;
  /** 纤维目标 g/1000kcal */
  fiberPer1000: number;
  /** 基础目标（不含当日运动计入/自适应校正） */
  baseGoals: Goals;
  ledger: LedgerSettings;
  createdAt: number;
}

export interface ReminderSettings {
  enabled: boolean;
  hour: number;
  minute: number;
}
export const DEFAULT_REMINDER: ReminderSettings = { enabled: false, hour: 21, minute: 30 };

export type BackupPeriod = 'off' | 'weekly' | 'monthly';
export interface BackupSettings {
  period: BackupPeriod;
  /** 最近一次成功导出 JSON 备份的时间戳，无为 null */
  lastExportAt: number | null;
}
export const DEFAULT_BACKUP: BackupSettings = { period: 'weekly', lastExportAt: null };

/** 全量导出/导入的 JSON 结构（exportAll / importAll）。 */
/* ---- 第三阶段：训练模板 / 餐模板 ---- */

/** 力量训练模板：部位 + 动作组次，一键套用到记力量弹窗。 */
export interface StrengthTemplate {
  id: string;
  name: string;
  parts: string[];
  exercises: StrengthExercise[];
  createdAt: number;
  updatedAt: number;
}

/** 餐模板条目：营养快照（套用时原样记入，不随食物库修改而变）。 */
export interface MealTemplateItem {
  foodId: string | null;
  foodName: string;
  grams: number;
  kcal: number;
  p: number;
  c: number;
  f: number;
  fib: number;
}

/** 餐模板：把一餐存下来，一键加入当天同一餐次。 */
export interface MealTemplate {
  id: string;
  name: string;
  meal: MealType;
  snackSlot: SnackSlot | null;
  items: MealTemplateItem[];
  createdAt: number;
  updatedAt: number;
}

export interface ExportData {
  app: 'riji';
  /** 6：小米十项（距离/爬升/心率/血氧/导入锻炼）+ 完成标记；导入兼容 1-5（旧备份新表默认空、健康新字段默认 null，<5 自动迁移逻辑日） */
  schemaVersion: 6;
  exportedAt: string; // ISO 时间
  timezone: string; // IANA 时区名
  tables: {
    foods: Food[];
    mealEntries: MealEntry[];
    weights: WeightEntry[];
    events: EventEntry[];
    reflections: Reflection[];
    strength: StrengthSession[];
    cardio: CardioSession[];
    healthDays: HealthDay[];
    screenDays: ScreenDay[];
    appCategories: AppCategoryOverride[];
    goals: Goals;
    profile: Profile;
    goalPlans: GoalPlan[];
    reminder: ReminderSettings;
    backup: BackupSettings;
    strengthTemplates: StrengthTemplate[];
    mealTemplates: MealTemplate[];
    /** 2.0.0 新增；旧版备份导入时默认 [] */
    importedExercise: ImportedExercise[];
    dayCompletions: DayCompletion[];
  };
}
