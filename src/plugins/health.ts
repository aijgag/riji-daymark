import { registerPlugin } from '@capacitor/core';

/**
 * Health Connect 原生插件（HealthConnectPlugin.kt）的 TS 契约。
 * 只读十项：步数 / 活动热量 / 睡眠 / 锻炼 / 距离 / 爬升 / 速度 /
 * 锻炼路线（只回摘要）/ 心率 / 血氧。仅 Android 真机可用，
 * Web 预览环境调用会 reject（插件未实现），调用方需先判平台或 try/catch。
 */

/** HealthConnectClient.getSdkStatus 的返回值。 */
export const HealthSdkStatus = {
  /** 设备不支持 Health Connect（或未安装）。 */
  UNAVAILABLE: 1,
  /** Health Connect 需要更新后才能用。 */
  PROVIDER_UPDATE_REQUIRED: 2,
  /** 可用。 */
  AVAILABLE: 3,
} as const;

/** 本插件请求的全部 Health Connect 权限字符串（与原生 allPermissions 一致）。 */
export const HealthPermissions = {
  READ_STEPS: 'android.permission.health.READ_STEPS',
  READ_ACTIVE_CALORIES_BURNED: 'android.permission.health.READ_ACTIVE_CALORIES_BURNED',
  READ_SLEEP: 'android.permission.health.READ_SLEEP',
  READ_EXERCISE: 'android.permission.health.READ_EXERCISE',
  READ_DISTANCE: 'android.permission.health.READ_DISTANCE',
  READ_ELEVATION_GAINED: 'android.permission.health.READ_ELEVATION_GAINED',
  READ_SPEED: 'android.permission.health.READ_SPEED',
  /** 授予后锻炼路线直接可读；未授予时路线摘要为 null（原生不逐条弹窗 consent）。 */
  READ_EXERCISE_ROUTES: 'android.permission.health.READ_EXERCISE_ROUTES',
  READ_HEART_RATE: 'android.permission.health.READ_HEART_RATE',
  READ_OXYGEN_SATURATION: 'android.permission.health.READ_OXYGEN_SATURATION',
  READ_HEALTH_DATA_HISTORY: 'android.permission.health.READ_HEALTH_DATA_HISTORY',
} as const;

export interface HealthStatus {
  /** 见 HealthSdkStatus。 */
  sdkStatus: number;
  /** sdkStatus === AVAILABLE 时为 true。 */
  available: boolean;
  /** 已授予的权限字符串数组，如 "android.permission.health.READ_STEPS"。SDK 不可用时为空。 */
  granted: string[];
  /** 本插件会请求的全部权限字符串数组。 */
  permissions: string[];
}

/** 睡眠分期阶段名，与原生 SleepSessionRecord.STAGE_TYPE_* 对应。 */
export type SleepStageName =
  | 'AWAKE'
  | 'SLEEPING'
  | 'OUT_OF_BED'
  | 'LIGHT'
  | 'DEEP'
  | 'REM'
  | 'AWAKE_IN_BED'
  | 'UNKNOWN';

export interface SleepStage {
  stage: SleepStageName;
  /** ISO_OFFSET_DATE_TIME，如 2026-12-30T23:10:00+08:00。 */
  start: string;
  end: string;
}

export interface HealthDay {
  /** YYYY-MM-DD（本地时区）。 */
  date: string;
  /** 当天步数（Health Connect 聚合去重后）；无权限或无数据为 null。 */
  steps: number | null;
  /** 当天活动热量 kcal（聚合去重后）；无权限或无数据为 null。 */
  activeKcal: number | null;
  /**
   * 主睡眠时长（分钟）= 起止时间差，含清醒段；
   * 按睡眠结束日期归属到 date，同日多段取最长一段。无睡眠数据为 null。
   */
  sleepMinutes: number | null;
  /** 主睡眠开始，ISO_OFFSET_DATE_TIME。 */
  sleepStart: string | null;
  /** 主睡眠结束，ISO_OFFSET_DATE_TIME。 */
  sleepEnd: string | null;
  /**
   * 主睡眠分期；无主睡眠为 null。
   * 有主睡眠但数据源不提供分期（如只给起止）时为 []。
   */
  stages: SleepStage[] | null;
  /** 每项实际采用的数据源包名（手表优先选出），无数据为 null。 */
  stepsOrigin: string | null;
  activeOrigin: string | null;
  sleepOrigin: string | null;
  /** 当天距离总量（米，手表优先择一源、不多源相加）；无权限或无数据为 null。 */
  distanceMeters: number | null;
  /** 当天爬升总量（米，同上口径）。 */
  elevationGainedMeters: number | null;
  /** 距离实际采用的数据源包名（距离无数据时为爬升来源）。 */
  distanceOrigin: string | null;
  /**
   * 静息心率 bpm：当晚睡眠时段（无睡眠数据时当日 00:00–06:00）心率采样
   * 最低 20%（至少 3 个）的均值；夜间无采样为 null。
   */
  restingHeartRate: number | null;
  /** 当天（逻辑日）心率区间与采样数（单一择优来源，不混源）。 */
  heartRateMin: number | null;
  heartRateMax: number | null;
  heartRateSamples: number | null;
  /** 夜间血氧 %：同静息心率的夜间窗口均值/最低/采样数；夜间无采样为 null。 */
  spo2Avg: number | null;
  spo2Min: number | null;
  spo2Samples: number | null;
  /** 心率/血氧实际采用的数据源包名（心率优先）。 */
  vitalsOrigin: string | null;
}

/**
 * Health Connect 导入的单次锻炼（原生原始形态）。
 * 与 data/types.ts 的 ImportedExercise 同字段，少 merged/ignored/syncedAt
 * （由 repo 层判定/补齐）。路线只含摘要（点数/起止），不含坐标。
 */
export interface ImportedExerciseRaw {
  /** Health Connect 记录 id（幂等键）。 */
  id: string;
  /** 逻辑日 YYYY-MM-DD（凌晨 4 点切，按开始时刻归属）。 */
  date: string;
  /** ISO_OFFSET_DATE_TIME。 */
  start: string;
  end: string;
  /** 中文类型名，如「跑步」。 */
  type: string;
  /** ExerciseSessionRecord.EXERCISE_TYPE_* 原始值。 */
  exerciseType: number;
  minutes: number;
  distanceMeters: number | null;
  elevationGainedMeters: number | null;
  avgSpeedMps: number | null;
  maxSpeedMps: number | null;
  activeKcal: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  /** 路线轨迹点数；无路线或未授予 READ_EXERCISE_ROUTES 为 null。 */
  routePoints: number | null;
  routeStart: string | null;
  routeEnd: string | null;
  /** 数据来源包名，如 com.mi.health。 */
  origin: string;
}

export interface ReadRangeOptions {
  /** 起始日期 YYYY-MM-DD（含）。 */
  from: string;
  /** 结束日期 YYYY-MM-DD（含），不得早于 from，跨度上限 1830 天。 */
  to: string;
}

export interface ReadRangeResult {
  /** from..to 每一天一条，升序，无数据字段为 null。 */
  days: HealthDay[];
  /** 区间内导入锻炼（逻辑日在 from..to 内），按开始时刻升序；无权限为空数组。 */
  exercises: ImportedExerciseRaw[];
  /**
   * 单类失败原因，键：steps/activeCalories/sleep/exercise/distance/elevation/
   * speed/heartRate/oxygen；exerciseRoute 表示有路线但未授予路线权限的条数说明。
   * 全部成功为空对象。未授权的类不记 errors（字段为 null，用 granted 区分）。
   */
  errors?: Record<string, string>;
  timezone?: string;
}

export interface DiagnosticsStepsRecord {
  start: string;
  end: string;
  count: number;
  /** 数据来源 App 包名，如 com.huawei.health。 */
  origin: string;
}

export interface DiagnosticsActiveCalRecord {
  start: string;
  end: string;
  kcal: number;
  origin: string;
}

export interface DiagnosticsSleepSession {
  start: string;
  end: string;
  title: string | null;
  /** 净睡眠分钟（剔除清醒段） */
  netMinutes?: number;
  stages: SleepStage[];
  origin: string;
}

export interface HealthDiagnostics {
  sdkStatus: number;
  timezone?: string;
  androidSdk?: number;
  granted: string[];
  /** 近 30 天每类原始记录条数（上限 5000/类；route=含路线数据的锻炼条数） */
  counts30?: {
    steps?: number; activeCalories?: number; sleep?: number;
    exercise?: number; distance?: number; elevation?: number;
    speed?: number; heartRate?: number; oxygen?: number; route?: number;
  };
  /** 近 30 天每类最近一条记录的开始时间 ISO，无记录/未授权为 null。 */
  latestByType?: Record<string, string | null>;
  /** 静息心率/血氧聚合算法说明（诊断页展示口径）。 */
  restingHeartRateAlgorithm?: string;
  /** 近 7 天各数据源原始合计（核对优先级/翻倍） */
  originSums?: {
    steps7dByOrigin?: Record<string, number>;
    activeKcal7dByOrigin?: Record<string, number>;
    sleepSessions7dByOrigin?: Record<string, number>;
  };
  /** 最近 7 天原始步数记录，倒序，最多 30 条。 */
  stepsRecords: DiagnosticsStepsRecord[];
  /** 最近 7 天原始活动热量记录，倒序，最多 30 条。 */
  activeCalRecords: DiagnosticsActiveCalRecord[];
  /** 最近 7 天原始睡眠会话，倒序，最多 30 条。 */
  sleepSessions: DiagnosticsSleepSession[];
  /** 上述记录出现过的数据来源包名（去重升序）。 */
  origins: string[];
  /** 按手表优先实际选用的来源（近 7 天口径），无数据为 null。 */
  selectedOrigins?: {
    steps: string | null;
    activeKcal: string | null;
    sleep: string | null;
  };
  /**
   * 逐类型错误：无权限或读取失败的类型返回空数组，原因记在这里。
   * SDK 不可用时含 sdk 键。全部成功时为空对象。
   */
  errors: {
    sdk?: string;
    steps?: string;
    activeCalories?: string;
    sleep?: string;
    exercise?: string;
    distance?: string;
    elevation?: string;
    speed?: string;
    heartRate?: string;
    oxygen?: string;
    route?: string;
  };
}

export interface HealthConnectPlugin {
  /** 查 SDK 状态与已授予权限，不弹窗。 */
  getStatus(): Promise<HealthStatus>;
  /**
   * 弹出系统 Health Connect 授权页，返回授权后实际授予的权限集。
   * SDK 不可用时 reject，error.code === 'SDK_UNAVAILABLE'。
   */
  requestPermissions(): Promise<{ granted: string[] }>;
  /**
   * 按天读取十项数据 + 区间内导入锻炼。
   * 部分授权时只读已授权类、其余字段 null，不整批失败；
   * 一项相关权限都没有时 reject，error.code === 'PERMISSION_DENIED'；
   * SDK 不可用 reject 'SDK_UNAVAILABLE'；日期非法 reject 'INVALID_RANGE'。
   */
  readRange(options: ReadRangeOptions): Promise<ReadRangeResult>;
  /** 诊断：最近 7 天各类型原始记录（看数据源与睡眠分期粒度）。不 reject 逐类型错误，见 errors。 */
  diagnostics(): Promise<HealthDiagnostics>;
  /** 打开系统 Health Connect 设置（确认数据源写入授权，如华为运动健康）。 */
  openSettings(): Promise<void>;
}

export const HealthConnect = registerPlugin<HealthConnectPlugin>('HealthConnect');
