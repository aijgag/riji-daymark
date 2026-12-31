import { registerPlugin } from '@capacitor/core';

/**
 * 屏幕时间原生插件（UsageStatsPlugin.kt）TS 契约。
 * 只读各 App 前台时长；「使用情况访问」为特殊权限，须跳系统设置开启。
 * 仅 Android 真机可用，Web 调用会 reject。
 */
export interface UsageDay {
  date: string; // YYYY-MM-DD 本地
  totalMinutes: number;
  apps: { packageName: string; label: string; minutes: number }[];
  /** 24 小时前台分钟 */
  hours: number[];
}

export interface UsageStatsPlugin {
  /**
   * 实时检测「使用情况访问」授权（每次现查 AppOps，不缓存，启动即准）；
   * 个别 ROM AppOps 误报时原生以 queryUsageStats 实测兜底。
   * appOpsMode 为 AppOps 原始模式（0=ALLOWED），诊断用。
   */
  getStatus(): Promise<{ granted: boolean; appOpsMode?: number }>;
  /** 跳系统「使用情况访问」设置页 */
  openSettings(): Promise<void>;
  readRange(options: { from: string; to: string }): Promise<{ days: UsageDay[] }>;
}

export const UsageStats = registerPlugin<UsageStatsPlugin>('UsageStats');
