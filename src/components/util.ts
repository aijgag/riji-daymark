/** 日期与格式化工具（真实日期，不含任何示例数据）。 */
import type { HealthDay, MealEntry, MealType, SnackSlot } from '../data/types';
import { logicalToday } from '../data/logicalDay';

export const APP_VERSION = '2.0.0';

export const pad = (n: number) => String(n).padStart(2, '0');

/** 本地日期 YYYY-MM-DD */
export function dateStr(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** 逻辑今天（凌晨 4 点切）：00:00–03:59 仍是昨天。 */
export const todayStr = () => logicalToday();

export function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(s: string, n: number): string {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return dateStr(d);
}
/** 含首尾的日期序列 */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  let cur = from;
  while (cur <= to) { out.push(cur); cur = addDays(cur, 1); }
  return out;
}
export const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
export function fmtDateCN(s: string): string {
  const d = parseDate(s);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 · 星期${WEEK[d.getDay()]}`;
}
export function fmtDateShort(s: string): string {
  const d = parseDate(s);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
export function dayLabelOf(s: string, today: string): string {
  if (s === today) return '今天';
  if (s === addDays(today, -1)) return '昨天';
  const d = parseDate(s);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 · 周${WEEK[d.getDay()]}`;
}
export const nowHM = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/** 分钟 → 7h12m */
export function fmtMin(min: number | null | undefined): string {
  if (min == null || !isFinite(min)) return '—';
  const m = Math.round(min);
  return `${Math.floor(m / 60)}h${pad(m % 60)}m`;
}
/** ISO 时间 → HH:MM（无法解析则原样截取） */
export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!isNaN(d.getTime())) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const m = iso.match(/(\d{2}):(\d{2})/);
  return m ? `${m[1]}:${m[2]}` : iso;
}
export const num = (v: number | null | undefined, digits = 0): string =>
  v == null || !isFinite(v) ? '—' : v.toLocaleString('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: digits });

export const MEALS: { k: MealType; label: string }[] = [
  { k: 'breakfast', label: '早餐' },
  { k: 'lunch', label: '午餐' },
  { k: 'dinner', label: '晚餐' },
  { k: 'snack', label: '加餐' },
];
export const mealLabel = (m: MealType) => MEALS.find((x) => x.k === m)?.label ?? m;
export const SNACKS: { k: SnackSlot; label: string }[] = [
  { k: 'morning', label: '早加餐' },
  { k: 'afternoon', label: '午加餐' },
  { k: 'evening', label: '晚加餐' },
];
export const snackLabel = (s: SnackSlot | null | undefined) =>
  SNACKS.find((x) => x.k === s)?.label ?? '';

/** 按当前时段推断餐次 */
export function mealByHour(h = new Date().getHours()): MealType {
  if (h < 4) return 'dinner'; // 凌晨记的是昨晚那顿
  if (h < 10) return 'breakfast';
  if (h < 15) return 'lunch';
  return 'dinner';
}
export function snackByHour(h = new Date().getHours()): SnackSlot {
  if (h < 4) return 'evening';
  if (h < 11) return 'morning';
  if (h < 17) return 'afternoon';
  return 'evening';
}

export interface NutSum { kcal: number; p: number; c: number; f: number; fib: number }
export const zeroNut = (): NutSum => ({ kcal: 0, p: 0, c: 0, f: 0, fib: 0 });
export function sumEntries(entries: MealEntry[]): NutSum {
  const s = zeroNut();
  for (const e of entries) { s.kcal += e.kcal; s.p += e.p; s.c += e.c; s.f += e.f; s.fib += e.fib; }
  return s;
}
export const NUT_DEFS: { k: keyof NutSum; label: string; unit: string; color: string }[] = [
  { k: 'kcal', label: '热量', unit: 'kcal', color: 'var(--accent)' },
  { k: 'p', label: '蛋白质', unit: 'g', color: 'var(--green)' },
  { k: 'c', label: '碳水', unit: 'g', color: 'var(--blue)' },
  { k: 'f', label: '脂肪', unit: 'g', color: 'var(--rose)' },
  { k: 'fib', label: '膳食纤维', unit: 'g', color: '#9a7fd4' },
];

/** 把 HealthDay 列表对齐到以 end 结尾的 n 天，缺失为 null（不补假数） */
export function alignHealth(days: HealthDay[], end: string, n: number): (HealthDay | null)[] {
  const map = new Map(days.map((d) => [d.date, d]));
  return dateRange(addDays(end, -(n - 1)), end).map((d) => map.get(d) ?? null);
}

export const uid = () =>
  (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID()
    : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));

export const EVENT_TAGS = ['工作', '学习', '健康', '运动', '社交', '家庭', '财务', '出行', '娱乐', '其他'];

/** Health Connect 数据源包名 → 友好名（诊断/状态行用，原始包名只留在 JSON）。 */
export function friendlyOrigin(origin: string): string {
  const map: Record<string, string> = {
    'com.android.healthconnect.phone': '手机',
    'com.huawei.health': '华为运动健康',
    'com.heytap.health': 'OPPO 健康',
    'com.oplus.health': 'OPPO 健康',
    'com.coloros.health': 'OPPO 健康',
    'com.mi.health': '小米运动健康',
    'com.xiaomi.wearable': '小米运动健康',
    'com.samsung.android.app.shealth': '三星健康',
    'com.google.android.apps.fitness': 'Google Fit',
    'com.google.android.apps.healthdata': 'Health Connect',
  };
  if (map[origin]) return map[origin];
  // 原始设备/记录 ID（如 32 位十六进制）不是给人看的名字
  if (!origin.includes('.')) return '其他来源';
  return origin.split('.').filter(Boolean).slice(-1)[0] ?? origin;
}
export const isPhoneOnlyOrigin = (origins: string[] | null | undefined): boolean =>
  !!origins && origins.length > 0
  && origins.every((o) => o === 'com.android.healthconnect.phone');

/** HealthDay 2.0.0 新字段（SPEC 契约，旧数据为 null/缺失） */
export interface HealthVitals {
  distanceMeters?: number | null;
  elevationGainedMeters?: number | null;
  restingHeartRate?: number | null;
  heartRateMin?: number | null;
  heartRateMax?: number | null;
  heartRateSamples?: number | null;
  spo2Avg?: number | null;
  spo2Min?: number | null;
  spo2Samples?: number | null;
  distanceOrigin?: string | null;
  vitalsOrigin?: string | null;
}
export const vitalsOf = (d: unknown): HealthVitals => (d ?? {}) as HealthVitals;

/** 同步时间展示：未来时间（示例数据）不冒充真实同步 */
export function fmtSyncTime(ts: number | null | undefined): string {
  if (ts == null) return '从未';
  if (ts > Date.now() + 5 * 60 * 1000) return '示例数据';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}
export const isFutureSync = (ts: number | null | undefined): boolean =>
  ts != null && ts > Date.now() + 5 * 60 * 1000;

/** 健康数据来源标注：示例（未来 syncedAt）与真实来源区分 */
export function healthSourceLabel(
  origin: string | null | undefined, syncedAt?: number | null,
): string {
  if (isFutureSync(syncedAt)) return '示例数据';
  return origin ? friendlyOrigin(origin) : '';
}

/** 配速：m/s → 分'秒"/km */
export function fmtPace(mps: number | null | undefined): string | null {
  if (mps == null || !(mps > 0)) return null;
  const secPerKm = 1000 / mps;
  const m = Math.floor(secPerKm / 60);
  const sec = Math.round(secPerKm % 60);
  return `${m}'${pad(sec)}"/km`;
}
export const fmtKm = (meters: number | null | undefined): string | null =>
  meters == null ? null : `${(meters / 1000).toFixed(2)} km`;
