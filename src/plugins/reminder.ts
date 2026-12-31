import { registerPlugin } from '@capacitor/core';

/**
 * 晚间提醒 + SAF 保存原生插件（ReminderPlugin.kt）TS 契约。
 * - schedule：AlarmManager 精确闹钟（无精确权限时退回普通闹钟），
 *   开机/更新广播与每次打开 App 时重排（原生侧读 SharedPreferences）。
 * - saveFile：ACTION_CREATE_DOCUMENT 让用户选文件夹保存（SAF），
 *   取消返回 {saved:false, cancelled:true}；content 为空 reject（EMPTY_CONTENT）。
 * - saveFileFromPath：原生从源文件流式复制到 SAF 目标并校验字节数
 *   （2.0.0 导出统一路径，修 P0-1 导出 0 B）；源为空 reject（EMPTY_SOURCE），
 *   写入字节与源大小不符 reject（SAF_WRITE_FAILED）。mimeType 如实透传：
 *   Markdown 须传 text/markdown，否则系统会给 .md 文件名补 .txt。
 * 仅 Android 真机可用，Web 调用会 reject，调用方须兜底。
 */
export interface ReminderStatus {
  notificationGranted: boolean;
  exactAlarmGranted: boolean;
  enabled: boolean;
  hour: number;
  minute: number;
  /** 下次触发时间戳，未排为 0 */
  nextTriggerAt: number;
}

export interface ReminderPlugin {
  getStatus(): Promise<ReminderStatus>;
  schedule(options: {
    enabled: boolean; hour: number; minute: number;
    /** 已完成反思的逻辑日期：该日晚间提醒不响（只在没记时响）。 */
    recordedDate?: string | null;
  }): Promise<ReminderStatus>;
  /** Android 13+ 通知运行时权限 */
  requestNotificationPermission(): Promise<{ granted: boolean }>;
  /** 跳「闹钟和提醒」特殊权限设置页 */
  openExactAlarmSettings(): Promise<void>;
  /** 跳本应用详情设置页（自启动/电池/快速冻结入口在厂商设置里找） */
  openAppSettings(): Promise<void>;
  /** 跳电池优化设置页 */
  openBatterySettings(): Promise<void>;
  /** SAF 选位置保存文件（旧路径；content 为空 reject EMPTY_CONTENT） */
  saveFile(options: {
    filename: string; mimeType: string; content: string;
  }): Promise<{ saved: boolean; cancelled: boolean; bytes?: number; uri?: string }>;
  /**
   * SAF 选位置保存源文件（导出统一路径）：原生流式复制并校验
   * 写入字节 == 源文件大小。sourcePath 接受文件路径、file:// URI
   * （Capacitor Filesystem 返回值）或 content:// URI。
   * 成功返回实际写入字节数 bytes；用户取消返回 {saved:false, cancelled:true}。
   */
  saveFileFromPath(options: {
    filename: string; mimeType: string; sourcePath: string;
  }): Promise<{ saved: boolean; cancelled: boolean; bytes?: number; uri?: string }>;
  /** 设备品牌/厂商/型号（保活清单按品牌显示对应项）。 */
  getDeviceBrand(): Promise<{ brand: string; manufacturer: string; model: string }>;
}

export const Reminder = registerPlugin<ReminderPlugin>('Reminder');
