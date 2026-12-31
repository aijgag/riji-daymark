package com.smith.riji

import android.Manifest
import android.app.Activity
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.provider.Settings
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.File
import java.io.InputStream
import java.util.Calendar

/**
 * 晚间提醒 + SAF 保存插件（TS 契约见 src/plugins/reminder.ts）。
 *
 * - 提醒用 AlarmManager 精确闹钟（setExactAndAllowWhileIdle）；Android 12+
 *   无「闹钟和提醒」特殊权限时退回 setAndAllowWhileIdle 并在状态里如实报告，
 *   App 内引导用户去系统设置开启。realme 后台限制另有保活清单引导。
 * - 设置存 SharedPreferences：开机/应用更新广播（BootReceiver）与每次打开
 *   App（JS 调 schedule）都会重排，闹钟丢失可自愈。
 * - 1.3.0 只在没记时响：到点先查本地库今日（逻辑日）反思是否已记
 *   （体感或文字任一），记了就不发通知；JS 侧 recordedDate 为兜底。
 * - 通知文案简洁：「日迹 / 完成今日记录」，点开进 App。
 * - saveFile 走 SAF ACTION_CREATE_DOCUMENT，用户自选文件夹保存导出文件；
 *   2.0.0 新增 saveFileFromPath：从 Cache 源文件流式复制到 SAF 目标并校验
 *   写入字节数 == 源文件大小（P0-1 导出 0 B 根因修复：旧路径把整份内容经
 *   JS bridge 传字符串，任一环节丢内容都会静默写出空文件；新路径原生直读
 *   源文件，空文件/字节不符一律 reject，绝不静默成功）。
 *   mimeType 如实透传：Markdown 传 text/markdown 时系统不会给 .md 再加 .txt
 *   （旧 .md.txt 是因为传了 text/plain，provider 按 mime 补扩展名）。
 */
object ReminderScheduler {
    private const val PREFS = "riji_reminder"
    private const val REQUEST_CODE = 1001
    const val CHANNEL_ID = "riji_reminder"

    fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun save(
        context: Context, enabled: Boolean, hour: Int, minute: Int,
        recordedDate: String? = null,
    ) {
        prefs(context).edit()
            .putBoolean("enabled", enabled)
            .putInt("hour", hour)
            .putInt("minute", minute)
            .putString("recordedDate", recordedDate ?: "")
            .apply()
    }

    /** 逻辑今天（凌晨 4 点切）yyyy-MM-dd。 */
    fun logicalToday(now: Long = System.currentTimeMillis()): String {
        val cal = Calendar.getInstance()
        cal.timeInMillis = now
        if (cal.get(Calendar.HOUR_OF_DAY) < 4) cal.add(Calendar.DAY_OF_YEAR, -1)
        return String.format(
            "%04d-%02d-%02d",
            cal.get(Calendar.YEAR), cal.get(Calendar.MONTH) + 1,
            cal.get(Calendar.DAY_OF_MONTH),
        )
    }

    /** 今日反思已记（体感或文字任一）则抑制提醒；查不到按没记处理。 */
    fun reflectionRecorded(context: Context): Boolean {
        val today = logicalToday()
        if (prefs(context).getString("recordedDate", "") == today) return true
        return try {
            val dbFile = context.getDatabasePath("riji.db")
            if (!dbFile.exists()) return false
            val db = android.database.sqlite.SQLiteDatabase.openDatabase(
                dbFile.path, null,
                android.database.sqlite.SQLiteDatabase.OPEN_READONLY,
            )
            try {
                var hasFeeling = false
                db.rawQuery("PRAGMA table_info(reflections)", null).use { c ->
                    while (c.moveToNext()) {
                        if (c.getString(1) == "feeling") hasFeeling = true
                    }
                }
                val feelingCond = if (hasFeeling) " OR (feeling IS NOT NULL AND feeling <> '')" else ""
                db.rawQuery(
                    "SELECT COUNT(*) FROM reflections WHERE date=? AND " +
                        "(q1 <> '' OR q2 <> '' OR q3 <> ''$feelingCond)",
                    arrayOf(today),
                ).use { c -> c.moveToFirst() && c.getInt(0) > 0 }
            } finally {
                db.close()
            }
        } catch (e: Exception) {
            false
        }
    }

    private fun pendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, ReminderReceiver::class.java)
        return PendingIntent.getBroadcast(
            context, REQUEST_CODE, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    /** 下一次触发时刻：今天 hour:minute，已过则明天。 */
    fun nextTrigger(hour: Int, minute: Int, now: Long = System.currentTimeMillis()): Long {
        val cal = Calendar.getInstance()
        cal.timeInMillis = now
        cal.set(Calendar.HOUR_OF_DAY, hour)
        cal.set(Calendar.MINUTE, minute)
        cal.set(Calendar.SECOND, 0)
        cal.set(Calendar.MILLISECOND, 0)
        if (cal.timeInMillis <= now) cal.add(Calendar.DAY_OF_YEAR, 1)
        return cal.timeInMillis
    }

    fun exactAlarmGranted(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        return am.canScheduleExactAlarms()
    }

    /** 按已存设置重排闹钟，返回下次触发时间戳（关闭时 0）。 */
    fun reschedule(context: Context): Long {
        val p = prefs(context)
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = pendingIntent(context)
        if (!p.getBoolean("enabled", false)) {
            am.cancel(pi)
            p.edit().putLong("nextTriggerAt", 0).apply()
            return 0
        }
        val trigger = nextTrigger(p.getInt("hour", 21), p.getInt("minute", 30))
        if (exactAlarmGranted(context)) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pi)
        } else {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pi)
        }
        p.edit().putLong("nextTriggerAt", trigger).apply()
        return trigger
    }

    fun showNotification(context: Context) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "晚间提醒", NotificationManager.IMPORTANCE_DEFAULT),
            )
        }
        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentIntent = PendingIntent.getActivity(
            context, 1002, openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(context, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION") Notification.Builder(context)
        }
        val notification = builder
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("日迹")
            .setContentText("完成今日记录")
            .setContentIntent(contentIntent)
            .setAutoCancel(true)
            .build()
        nm.notify(1003, notification)
    }
}

/** 闹钟到点：发通知并排明天同一时间。 */
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        // 只在没记时响：反思已记则跳过通知，仍排明天
        if (!ReminderScheduler.reflectionRecorded(context)) {
            ReminderScheduler.showNotification(context)
        }
        ReminderScheduler.reschedule(context)
    }
}

/** 开机 / 应用更新 / 改时区后重排闹钟。 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        ReminderScheduler.reschedule(context)
    }
}

@CapacitorPlugin(
    name = "Reminder",
    permissions = [
        Permission(alias = "notifications", strings = [Manifest.permission.POST_NOTIFICATIONS]),
    ],
)
class ReminderPlugin : Plugin() {

    private fun statusObject(): JSObject {
        val p = ReminderScheduler.prefs(context)
        val result = JSObject()
        result.put(
            "notificationGranted",
            Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED,
        )
        result.put("exactAlarmGranted", ReminderScheduler.exactAlarmGranted(context))
        result.put("enabled", p.getBoolean("enabled", false))
        result.put("hour", p.getInt("hour", 21))
        result.put("minute", p.getInt("minute", 30))
        result.put("nextTriggerAt", p.getLong("nextTriggerAt", 0))
        return result
    }

    @PluginMethod
    fun getStatus(call: PluginCall) {
        call.resolve(statusObject())
    }

    @PluginMethod
    fun schedule(call: PluginCall) {
        val enabled = call.getBoolean("enabled", false) ?: false
        val hour = (call.getInt("hour", 21) ?: 21).coerceIn(0, 23)
        val minute = (call.getInt("minute", 30) ?: 30).coerceIn(0, 59)
        ReminderScheduler.save(
            context, enabled, hour, minute, call.getString("recordedDate"),
        )
        ReminderScheduler.reschedule(context)
        call.resolve(statusObject())
    }

    @PluginMethod
    fun requestNotificationPermission(call: PluginCall) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            getPermissionState("notifications") == PermissionState.GRANTED
        ) {
            val result = JSObject()
            result.put("granted", true)
            call.resolve(result)
            return
        }
        requestPermissionForAlias("notifications", call, "notificationPermissionResult")
    }

    @PermissionCallback
    private fun notificationPermissionResult(call: PluginCall) {
        val result = JSObject()
        result.put("granted", getPermissionState("notifications") == PermissionState.GRANTED)
        call.resolve(result)
    }

    @PluginMethod
    fun openExactAlarmSettings(call: PluginCall) {
        try {
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                Intent(
                    Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                    Uri.parse("package:${context.packageName}"),
                )
            } else {
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.parse("package:${context.packageName}")
                }
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            call.reject("无法打开精确闹钟设置: ${e.message}", "OPEN_SETTINGS_FAILED", e)
        }
    }

    @PluginMethod
    fun openAppSettings(call: PluginCall) {
        try {
            val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.parse("package:${context.packageName}")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            call.reject("无法打开应用设置: ${e.message}", "OPEN_SETTINGS_FAILED", e)
        }
    }

    @PluginMethod
    fun openBatterySettings(call: PluginCall) {
        try {
            val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            // 个别厂商 ROM 无此页，退回应用详情
            try {
                val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.parse("package:${context.packageName}")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(fallback)
                call.resolve()
            } catch (e2: Exception) {
                call.reject("无法打开电池设置: ${e2.message}", "OPEN_SETTINGS_FAILED", e2)
            }
        }
    }

    /** 设备品牌（保活清单按品牌显示对应项，P3-9）。 */
    @PluginMethod
    fun getDeviceBrand(call: PluginCall) {
        val ret = JSObject()
        ret.put("brand", Build.BRAND ?: "")
        ret.put("manufacturer", Build.MANUFACTURER ?: "")
        ret.put("model", Build.MODEL ?: "")
        call.resolve(ret)
    }

    // ---------- SAF 保存（saveFile 旧路径 + saveFileFromPath 新路径） ----------

    /** 一次只允许一个待保存请求，避免 pending 状态被后来的调用覆盖串话。 */
    private var pendingSave: PendingSave? = null

    private sealed class PendingSave {
        /** 旧路径：内容字符串（校验非空后才打开选择器）。 */
        class Content(val bytes: ByteArray) : PendingSave()
        /** 新路径：源文件/URI，expectedBytes 为源大小（content:// 查不到时 -1）。 */
        class Source(val sourcePath: String, val expectedBytes: Long) : PendingSave()
    }

    private fun launchCreateDocument(call: PluginCall, filename: String, mimeType: String) {
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            // mime 如实透传：text/markdown 时 provider 不会给 .md 文件名补 .txt
            type = mimeType
            putExtra(Intent.EXTRA_TITLE, filename)
        }
        Handler(Looper.getMainLooper()).post {
            try {
                startActivityForResult(call, intent, "saveFileResult")
            } catch (e: Exception) {
                pendingSave = null
                call.reject("无法打开文件选择: ${e.message}", "SAF_FAILED", e)
            }
        }
    }

    /** SAF：用户选文件夹/文件名保存导出内容。content 为空直接 reject（P0-1）。 */
    @PluginMethod
    fun saveFile(call: PluginCall) {
        val filename = call.getString("filename")
        val content = call.getString("content")
        if (filename == null || content == null) {
            call.reject("Missing filename/content", "INVALID_PARAMS")
            return
        }
        if (content.isEmpty()) {
            call.reject("导出内容为空，已取消保存（不会生成空文件）", "EMPTY_CONTENT")
            return
        }
        if (pendingSave != null) {
            call.reject("已有文件保存进行中，请稍后再试", "SAF_BUSY")
            return
        }
        pendingSave = PendingSave.Content(content.toByteArray(Charsets.UTF_8))
        launchCreateDocument(call, filename, call.getString("mimeType", "text/plain") ?: "text/plain")
    }

    /**
     * SAF：从源文件流式复制保存（2.0.0 导出统一路径）。
     * sourcePath 接受普通文件路径、file:// URI（Capacitor Filesystem 返回值）
     * 或 content:// URI。打开选择器前先校验源存在且非空；写入后校验
     * 实际写入字节 == 源大小，不符 reject（SAF_WRITE_FAILED），不静默成功。
     */
    @PluginMethod
    fun saveFileFromPath(call: PluginCall) {
        val filename = call.getString("filename")
        val sourcePath = call.getString("sourcePath")
        if (filename == null || sourcePath == null) {
            call.reject("Missing filename/sourcePath", "INVALID_PARAMS")
            return
        }
        if (pendingSave != null) {
            call.reject("已有文件保存进行中，请稍后再试", "SAF_BUSY")
            return
        }
        val expectedBytes: Long = try {
            sourceSize(sourcePath)
        } catch (e: Exception) {
            call.reject("读取导出源文件失败: ${e.message}", "SOURCE_UNREADABLE", e)
            return
        }
        if (expectedBytes == 0L) {
            call.reject("导出源文件为空（0 B），已取消保存", "EMPTY_SOURCE")
            return
        }
        pendingSave = PendingSave.Source(sourcePath, expectedBytes)
        launchCreateDocument(
            call, filename,
            call.getString("mimeType", "application/octet-stream") ?: "application/octet-stream",
        )
    }

    /** 源大小：文件取 length，content:// 查 OpenableColumns.SIZE，查不到返回 -1。 */
    private fun sourceSize(sourcePath: String): Long {
        if (sourcePath.startsWith("content://")) {
            context.contentResolver.query(
                Uri.parse(sourcePath), arrayOf(OpenableColumns.SIZE), null, null, null,
            )?.use { c ->
                if (c.moveToFirst() && !c.isNull(0)) return c.getLong(0)
            }
            return -1L
        }
        val file = File(stripFileScheme(sourcePath))
        if (!file.isFile) throw IllegalStateException("源文件不存在: $sourcePath")
        return file.length()
    }

    private fun stripFileScheme(path: String): String =
        if (path.startsWith("file://")) Uri.parse(path).path ?: path.removePrefix("file://")
        else path

    private fun openSource(sourcePath: String): InputStream =
        if (sourcePath.startsWith("content://")) {
            context.contentResolver.openInputStream(Uri.parse(sourcePath))
                ?: throw IllegalStateException("openInputStream 返回空")
        } else {
            File(stripFileScheme(sourcePath)).inputStream()
        }

    @ActivityCallback
    private fun saveFileResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val pending = pendingSave
        pendingSave = null
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            val ret = JSObject()
            ret.put("saved", false)
            ret.put("cancelled", true)
            call.resolve(ret)
            return
        }
        if (pending == null) {
            call.reject("保存状态丢失，请重试", "SAF_WRITE_FAILED")
            return
        }
        // 复制可能有几 MB，放后台线程；PluginCall.resolve 线程安全。
        Thread {
            try {
                var written = 0L
                val input: InputStream = when (pending) {
                    is PendingSave.Content -> pending.bytes.inputStream()
                    is PendingSave.Source -> openSource(pending.sourcePath)
                }
                input.use { ins ->
                    context.contentResolver.openOutputStream(uri, "wt")?.use { out ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            val n = ins.read(buffer)
                            if (n < 0) break
                            out.write(buffer, 0, n)
                            written += n
                        }
                        out.flush()
                    } ?: throw IllegalStateException("openOutputStream 返回空")
                }
                val expected = when (pending) {
                    is PendingSave.Content -> pending.bytes.size.toLong()
                    is PendingSave.Source -> pending.expectedBytes
                }
                if (written == 0L) {
                    throw IllegalStateException("写入 0 B，保存未完成")
                }
                if (expected >= 0 && written != expected) {
                    throw IllegalStateException(
                        "写入字节数不符：源 $expected B，实际写入 $written B",
                    )
                }
                // provider 能报告目标大小时再核对一遍（查不到不拦）
                val reported = try {
                    context.contentResolver.query(
                        uri, arrayOf(OpenableColumns.SIZE), null, null, null,
                    )?.use { c -> if (c.moveToFirst() && !c.isNull(0)) c.getLong(0) else -1L }
                        ?: -1L
                } catch (e: Exception) { -1L }
                if (reported >= 0 && reported != written) {
                    throw IllegalStateException(
                        "目标文件大小不符：写入 $written B，系统报告 $reported B",
                    )
                }
                val ret = JSObject()
                ret.put("saved", true)
                ret.put("cancelled", false)
                ret.put("bytes", written)
                ret.put("uri", uri.toString())
                call.resolve(ret)
            } catch (e: Exception) {
                call.reject("保存失败: ${e.message}", "SAF_WRITE_FAILED", e)
            }
        }.start()
    }
}
