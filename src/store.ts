/**
 * 全局状态接口（1.1.0）。
 * App.tsx 持有 Repo 实例并加载今日数据；页面/弹窗通过 AppStore 读数据、
 * 通过 repo 写数据后调用 refresh()。日历/回顾按需用 repo 查询区间。
 */
import type {
  BackupSettings, CardioSession, EventEntry, Food, GoalPlan, Goals, HealthDay,
  MealEntry, MealType, Profile, Reflection, ReminderSettings, ScreenCategory,
  ScreenDay, StrengthSession, WeightEntry,
} from './data/types';
import type { DayGoal } from './data/goals';
import type { Repo } from './data/repo';

export type SheetName =
  | 'food' | 'train' | 'weight' | 'cardio' | 'event' | 'sleep' | 'steps'
  | 'screen' | 'weightDetail' | 'meals' | 'reflect' | 'day'
  | 'settings' | 'goalSettings' | 'healthAuth' | 'diagnostics' | 'keepalive'
  | 'search' | 'exerciseHistory' | null;

/** 导入锻炼（SPEC-2.0.0 ImportedExercise，与 data/types 同构） */
export interface ImportedExercise {
  id: string; date: string; start: string; end: string;
  type: string; exerciseType: number; minutes: number;
  distanceMeters: number | null; elevationGainedMeters: number | null;
  avgSpeedMps: number | null; maxSpeedMps: number | null; activeKcal: number | null;
  avgHeartRate: number | null; maxHeartRate: number | null;
  routePoints: number | null; routeStart: string | null; routeEnd: string | null;
  origin: string; merged: boolean; ignored: boolean; syncedAt: number;
}

export interface HealthStatus {
  sdkStatus?: number;
  available?: boolean;
  granted?: string[];
  permissions?: string[];
}

export interface AppStore {
  ready: boolean;
  loadError: string;
  today: string;
  toast: (msg: string) => void;
  sheet: SheetName;
  sheetStack: Exclude<SheetName, null>[];
  openSheet: (s: SheetName) => void;
  /** 逐层关闭：只关最上层弹窗，回到上一层（如诊断→设置） */
  backSheet: () => void;
  /** 全部关闭（保存完成等） */
  closeSheets: () => void;

  repo: Repo | null;
  /** 数据变更计数，日历/回顾据此重查 */
  dataVersion: number;
  refresh: () => Promise<void>;

  foods: Food[];
  entries: MealEntry[];            // 今日
  yesterdayEntries: MealEntry[];   // 昨日（复制昨天用）
  /** 今日生效目标（含账本计入）；无计划为 null（空状态引导设置） */
  goals: Goals | null;
  /** 今日目标解析详情（计划/校正/计入/反推状态），无计划为 null */
  dayGoal: DayGoal | null;
  profile: Profile;
  goalPlans: GoalPlan[];
  reminder: ReminderSettings;
  backup: BackupSettings;
  /** 备份到期（App 内提醒+一键导出） */
  backupDueNow: boolean;
  /** 最近体重距今天数（无体重 null；>14 提醒更新） */
  weightAge: number | null;
  events: EventEntry[];            // 今日
  reflection: Reflection | null;   // 今日
  strength: StrengthSession[];     // 今日
  cardio: CardioSession[];         // 今日
  health30: HealthDay[];           // 近 30 天缓存（可能缺日）
  todayWeight: WeightEntry | null;
  latestWeight: WeightEntry | null;

  curMeal: MealType;
  openFood: (meal: MealType) => void;
  copyYesterdayMeal: (meal: MealType) => Promise<boolean>;
  /** 一键复制昨天整天（只补今天还没记的餐次） */
  copyYesterdayAll: () => Promise<boolean>;

  editingEvent: EventEntry | null;
  openEvent: (ev: EventEntry | null) => void;

  dayDate: string;
  openDay: (date: string) => void;

  /** 动作历史当前动作（空串=列表选） */
  exerciseName: string;
  openExerciseHistory: (name: string) => void;

  /** 今日已标记完成（落库） */
  dayCompleted: boolean;
  toggleDayCompleted: () => Promise<void>;
  /** 今日导入锻炼（小米等来源） */
  importedToday: ImportedExercise[];
  ignoreImported: (id: string) => Promise<void>;
  /** 已授予的健康权限（空状态区分未授权/无数据） */
  healthGranted: string[];
  healthStatus: HealthStatus | null;
  healthAuthorized: boolean;
  /** 最近一次健康同步时间（缓存）与错误（空串=无错误） */
  healthLastSync: number | null;
  healthError: string;
  /** Health Connect 数据源包名（诊断获取；null=未知） */
  healthOrigins: string[] | null;
  /** 触发系统授权；成功后同步近 30 天 */
  requestHealth: () => Promise<void>;
  /** notify=true 时手动同步结果 toast（条数/无数据/数据源） */
  syncHealth: (notify?: boolean) => Promise<void>;

  /** 今日屏幕快照（无则 null） */
  screenToday: ScreenDay | null;
  /** 使用情况访问是否已授权（null=未知/非原生） */
  usageGranted: boolean | null;
  screenError: string;
  /** 跳系统设置授权屏幕时间 */
  requestUsage: () => Promise<void>;
  syncScreen: (notify?: boolean) => Promise<void>;
  setAppCategory: (packageName: string, category: ScreenCategory) => Promise<void>;
  /** 已锁定的分类包名（用户改过，自动分类不覆盖） */
  lockedCategories: string[];
  unlockAppCategory: (packageName: string) => Promise<void>;
}
