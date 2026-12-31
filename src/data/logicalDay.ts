/**
 * 凌晨 4 点逻辑日切（1.3.0，借鉴精力账本思路）。
 * 00:00–03:59 的记录归前一天；04:00 起算新的一天。
 * 睡眠按起床时刻的逻辑日归属（03:59 醒来归前一天，04:00 醒来归当天）。
 * 纯函数，无副作用，供 UI / 仓库迁移 / 单测共用。
 */

export const LOGICAL_DAY_CUTOFF_HOUR = 4;

const pad = (n: number) => String(n).padStart(2, '0');

/** 本地日历日期 YYYY-MM-DD（不做逻辑日切）。 */
export function calendarDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseDateStr(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDaysStr(s: string, n: number): string {
  const d = parseDateStr(s);
  d.setDate(d.getDate() + n);
  return calendarDateStr(d);
}

/** 某个时刻所属的逻辑日期：凌晨 4 点前归前一天。 */
export function logicalDateOf(d: Date): string {
  const cal = calendarDateStr(d);
  return d.getHours() < LOGICAL_DAY_CUTOFF_HOUR ? addDaysStr(cal, -1) : cal;
}

export function logicalToday(now: Date = new Date()): string {
  return logicalDateOf(now);
}

export function logicalDateOfTimestamp(ms: number): string | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return logicalDateOf(new Date(ms));
}

/** ISO 时间字符串的逻辑日期；无法解析返回 null。 */
export function logicalDateOfIso(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return logicalDateOf(d);
}

/** 睡眠归属：按起床（结束）时刻的逻辑日。 */
export function sleepLogicalDate(sleepEndIso: string | null | undefined): string | null {
  return logicalDateOfIso(sleepEndIso);
}

/**
 * 历史记录迁移判定：旧版按日历日落库的记录，若其真实时刻在
 * 00:00–03:59 且落库日期正是该时刻的日历日，则应改归前一天。
 * 落库日期与时刻日历日不一致（补记/导入的异日记录）不迁移，避免误伤。
 */
export function legacyDateToLogical(date: string, timestampMs: number): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return date;
  const d = new Date(timestampMs);
  if (calendarDateStr(d) !== date) return date;
  return logicalDateOf(d);
}

/** 事件只有 HH:mm：00:00–03:59 的事件归前一天（无时间不迁移）。 */
export function legacyEventDateToLogical(date: string, time: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(time || '');
  if (!m) return date;
  const h = Number(m[1]);
  return h < LOGICAL_DAY_CUTOFF_HOUR ? addDaysStr(date, -1) : date;
}

/** 逻辑日的起止时刻 [start, end)：当天 04:00 至次日 04:00。 */
export function logicalDayRange(date: string): { start: Date; end: Date } {
  const start = parseDateStr(date);
  start.setHours(LOGICAL_DAY_CUTOFF_HOUR, 0, 0, 0);
  const end = new Date(start.getTime());
  end.setDate(end.getDate() + 1);
  return { start, end };
}
