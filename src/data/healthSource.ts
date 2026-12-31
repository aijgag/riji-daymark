/**
 * Health Connect 数据源优先级（1.3.0 手表优先，2.0.0 小米与华为同级）。
 * 按 dataOrigin 包名识别：华为运动健康与小米运动健康（均为手表源）最优先，
 * 其他健康/穿戴 App 次之，手机自带计步最后回退；多源不相加。
 * 纯函数；原生插件（HealthConnectPlugin.kt）实现同一套规则，
 * 这里供诊断展示与单测锁定口径。友好名在 components/util.friendlyOrigin。
 */

/** 手机自带数据源包名。 */
export const PHONE_ORIGIN = 'com.android.healthconnect.phone';
/** 华为运动健康（华为手表数据经它写入 Health Connect）。 */
export const HUAWEI_ORIGIN = 'com.huawei.health';
/** 小米运动健康国内版（小米手表数据经它写入 Health Connect）。 */
export const MI_ORIGIN = 'com.mi.health';
/** 小米运动健康国际版。 */
export const XIAOMI_WEARABLE_ORIGIN = 'com.xiaomi.wearable';

/** 手表优先 0 级来源：华为 + 小米（国内/国际版）同级。 */
export const WATCH_ORIGINS = new Set([
  HUAWEI_ORIGIN,
  MI_ORIGIN,
  XIAOMI_WEARABLE_ORIGIN,
]);

const WEARABLE_ORIGINS = new Set([
  ...WATCH_ORIGINS,
  'com.samsung.android.app.shealth',
  'com.heytap.health',
  'com.oplus.health',
  'com.coloros.health',
  'com.google.android.apps.fitness',
  'com.fitbit.FitbitMobile',
  'com.garmin.android.apps.connectmobile',
]);

/** 优先级数字越小越优先：手表（华为/小米）0 / 其他穿戴健康 1 / 未知来源 2 / 手机 3。 */
export function originPriority(origin: string | null | undefined): number {
  if (!origin) return 99;
  if (WATCH_ORIGINS.has(origin)) return 0;
  if (WEARABLE_ORIGINS.has(origin)) return 1;
  if (origin === PHONE_ORIGIN) return 3;
  return 2;
}

export const isWatchOrigin = (origin: string | null | undefined): boolean =>
  originPriority(origin) === 0;

/**
 * 从「来源 -> 当日总量」里按优先级选实际采用的来源与数值。
 * 优先来源有正数就用它；为 0/缺失才回退下一来源；全无返回 null。
 */
export function pickByOrigin<T extends number>(
  byOrigin: Map<string, T> | Record<string, T>,
): { origin: string; value: T } | null {
  const entries = byOrigin instanceof Map
    ? [...byOrigin.entries()] : Object.entries(byOrigin);
  const usable = entries
    .filter(([, v]) => Number.isFinite(v) && v > 0)
    .sort((a, b) => originPriority(a[0]) - originPriority(b[0]) || b[1] - a[1]);
  if (!usable.length) return null;
  return { origin: usable[0][0], value: usable[0][1] };
}

export interface SleepCandidate {
  origin: string;
  minutes: number;
}

/**
 * 主睡眠选择：先在「够格当主睡眠」（≥2 小时）的会话里按来源优先级选，
 * 同来源取最长；没有够格会话时退回全场最长（午睡日不编造主睡眠口径不变）。
 * 避免手表一段 30 分钟午睡盖掉手机记录的整夜睡眠。
 */
export function pickSleepSession<T extends SleepCandidate>(sessions: T[]): T | null {
  if (!sessions.length) return null;
  const main = sessions.filter((s) => s.minutes >= 120);
  const pool = main.length ? main : sessions;
  return [...pool].sort((a, b) =>
    originPriority(a.origin) - originPriority(b.origin) || b.minutes - a.minutes)[0];
}
