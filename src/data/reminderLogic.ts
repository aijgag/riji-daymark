/**
 * 晚间提醒判定（1.3.0）：只在没记时响。
 * 「记了」以晚间反思完成为准（体感或文字任一）——吃练记了但没反思仍提醒补想，
 * 反思记了就不打扰（休息日没练也不催）。默认关闭现状保留，不擅自开启。
 */
import { reflectionDone, type Reflection, type ReminderSettings } from './types';

export function reminderShouldFire(
  settings: ReminderSettings,
  todayReflection: Reflection | null | undefined,
): boolean {
  if (!settings.enabled) return false;
  return !reflectionDone(todayReflection);
}

/** 传给原生侧的已记日期：反思完成则为该逻辑日，否则 null。 */
export function recordedDateForReminder(
  date: string,
  todayReflection: Reflection | null | undefined,
): string | null {
  return reflectionDone(todayReflection) ? date : null;
}
