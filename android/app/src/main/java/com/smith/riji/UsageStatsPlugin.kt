package com.smith.riji

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Process
import android.provider.Settings
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.time.LocalDate
import java.time.ZoneId
import org.json.JSONArray

/**
 * 屏幕时间插件（UsageStatsManager，只读前台时长）。
 *
 * - 权限为特殊权限「使用情况访问」：Manifest 声明 PACKAGE_USAGE_STATS，
 *   用户须在系统设置手动开启；getStatus 每次实时查 AppOps（不缓存任何状态，
 *   启动即准，P1-3），openSettings 跳设置页。个别 ROM（如 vivo）AppOps
 *   返回 MODE_DEFAULT/IGNORED 但实际已授权，故 AppOps 非 ALLOWED 时再用
 *   queryUsageStats 实测兜底：近 24 小时查到任何前台记录即视为已授权
 *   （无授权时该查询恒为空，不会误报已授权）。
 * - 1.3.0 凌晨 4 点逻辑日：readRange 的日期为逻辑日，窗口为当天 04:00 至次日 04:00。
 * - readRange 按天用 queryEvents 的 ACTIVITY_RESUMED/PAUSED 配对算前台区间，
 *   区间按小时切分得到 24 小时前台分钟；事件为空时退回 queryUsageStats
 *   的 totalTimeInForeground（此时 hours 全 0，不编造时段）。
 * - 排除本应用与系统界面包；只返回前台 >= 0.5 分钟的 App。
 * 后台时长无系统接口，不提供。
 */
@CapacitorPlugin(name = "UsageStats")
class UsageStatsPlugin : Plugin() {

    companion object {
        private val EXCLUDED = setOf(
            "com.smith.riji",
            "android",
            "com.android.systemui",
        )
        private const val MIN_MINUTES = 0.5
        private const val MAX_RANGE_DAYS = 31L
    }

    /** 实时查 AppOps 模式（每次调用现查，绝不缓存）。 */
    private fun appOpsMode(): Int {
        val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        return appOps.checkOpNoThrow(
            AppOpsManager.OPSTR_GET_USAGE_STATS,
            Process.myUid(),
            context.packageName,
        )
    }

    /**
     * 是否已授权：AppOps ALLOWED 为准；非 ALLOWED 时实测兜底——
     * 无「使用情况访问」时 queryUsageStats 恒返回空，查到数据即证明已授权
     * （修 P1-3：已授权却初始误报未授权、往返设置页才刷新）。
     */
    private fun hasAccess(): Boolean {
        if (appOpsMode() == AppOpsManager.MODE_ALLOWED) return true
        return try {
            val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
            val now = System.currentTimeMillis()
            usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, now - 24 * 3600_000L, now)
                .any { it.totalTimeInForeground > 0 || it.lastTimeUsed > 0 }
        } catch (e: Exception) {
            false
        }
    }

    @PluginMethod
    fun getStatus(call: PluginCall) {
        val result = JSObject()
        result.put("granted", hasAccess())
        // 诊断用：AppOps 原始模式（0=ALLOWED 1=IGNORED 2=ERRORED 3=DEFAULT 4=FOREGROUND）
        result.put("appOpsMode", appOpsMode())
        call.resolve(result)
    }

    @PluginMethod
    fun openSettings(call: PluginCall) {
        try {
            val intent = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            call.resolve(JSObject())
        } catch (e: Exception) {
            call.reject("Failed to open usage access settings: ${e.message}", "SETTINGS_FAILED", e)
        }
    }

    private fun labelOf(pm: PackageManager, pkg: String): String = try {
        pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
    } catch (e: Exception) {
        pkg
    }

    /** 把 [startMs, endMs) 前台区间累加到 app 分钟与 24 小时桶（按本地时区切小时）。 */
    private fun accumulate(
        pkg: String,
        startMs: Long,
        endMs: Long,
        zone: ZoneId,
        appMs: MutableMap<String, Long>,
        hourMs: LongArray,
    ) {
        if (endMs <= startMs) return
        appMs[pkg] = (appMs[pkg] ?: 0L) + (endMs - startMs)
        var cursor = startMs
        while (cursor < endMs) {
            val zdt = java.time.Instant.ofEpochMilli(cursor).atZone(zone)
            val nextHour = zdt.plusHours(1).withMinute(0).withSecond(0).withNano(0)
                .toInstant().toEpochMilli()
            val segEnd = minOf(endMs, nextHour)
            hourMs[zdt.hour] += segEnd - cursor
            cursor = segEnd
        }
    }

    @PluginMethod
    fun readRange(call: PluginCall) {
        val fromStr = call.getString("from")
        val toStr = call.getString("to")
        if (fromStr == null || toStr == null) {
            call.reject("Missing required parameters: from, to (YYYY-MM-DD)", "INVALID_RANGE")
            return
        }
        val from: LocalDate
        val to: LocalDate
        try {
            from = LocalDate.parse(fromStr)
            to = LocalDate.parse(toStr)
        } catch (e: Exception) {
            call.reject("Invalid date format, expected YYYY-MM-DD: ${e.message}", "INVALID_RANGE", e)
            return
        }
        if (to.isBefore(from) || from.until(to).days > MAX_RANGE_DAYS) {
            call.reject("Invalid range $fromStr..$toStr", "INVALID_RANGE")
            return
        }
        if (!hasAccess()) {
            call.reject("Usage access not granted", "PERMISSION_DENIED")
            return
        }

        try {
            val zone = ZoneId.systemDefault()
            val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
            val pm = context.packageManager
            val daysArray = JSONArray()
            var date = from
            while (!date.isAfter(to)) {
                val dayStart = date.atTime(4, 0).atZone(zone).toInstant().toEpochMilli()
                val dayEnd = date.plusDays(1).atTime(4, 0).atZone(zone).toInstant().toEpochMilli()
                val now = System.currentTimeMillis()
                val rangeEnd = minOf(dayEnd, now)

                val appMs = mutableMapOf<String, Long>()
                val hourMs = LongArray(24)

                // 事件配对：RESUMED 开区间，PAUSED/STOPPED 关区间。
                // 查询窗口前扩 12 小时，捕获跨逻辑日界仍在前台的 App（区间裁到当天）。
                val openSince = mutableMapOf<String, Long>()
                val events = usm.queryEvents(dayStart - 12 * 3600_000L, rangeEnd)
                val event = UsageEvents.Event()
                var sawEvent = false
                while (events.hasNextEvent()) {
                    events.getNextEvent(event)
                    val pkg = event.packageName ?: continue
                    if (pkg in EXCLUDED) continue
                    when (event.eventType) {
                        UsageEvents.Event.ACTIVITY_RESUMED -> {
                            sawEvent = true
                            if (!openSince.containsKey(pkg)) {
                                openSince[pkg] = event.timeStamp
                            }
                        }
                        UsageEvents.Event.ACTIVITY_PAUSED,
                        UsageEvents.Event.ACTIVITY_STOPPED -> {
                            sawEvent = true
                            val start = openSince.remove(pkg)
                            if (start != null) {
                                accumulate(
                                    pkg,
                                    maxOf(start, dayStart),
                                    minOf(event.timeStamp, rangeEnd),
                                    zone, appMs, hourMs,
                                )
                            }
                        }
                    }
                }
                // 仍在前台（或事件丢失未关）：关到当前时刻/日末
                for ((pkg, start) in openSince) {
                    accumulate(pkg, maxOf(start, dayStart), rangeEnd, zone, appMs, hourMs)
                }

                if (!sawEvent || appMs.isEmpty()) {
                    // 退回聚合统计（无时段信息，hours 保持 0）
                    val stats = usm.queryUsageStats(
                        UsageStatsManager.INTERVAL_DAILY, dayStart, rangeEnd,
                    )
                    for (stat in stats) {
                        val pkg = stat.packageName ?: continue
                        if (pkg in EXCLUDED) continue
                        if (stat.totalTimeInForeground > 0) {
                            appMs[pkg] = maxOf(appMs[pkg] ?: 0L, stat.totalTimeInForeground)
                        }
                    }
                }

                val appsArray = JSONArray()
                var totalMs = 0L
                for ((pkg, ms) in appMs.entries.sortedByDescending { it.value }) {
                    val minutes = ms / 60000.0
                    if (minutes < MIN_MINUTES) continue
                    totalMs += ms
                    val item = JSObject()
                    item.put("packageName", pkg)
                    item.put("label", labelOf(pm, pkg))
                    item.put("minutes", Math.round(minutes * 10) / 10.0)
                    appsArray.put(item)
                }
                val hoursArray = JSArray()
                for (h in 0 until 24) {
                    hoursArray.put(Math.round(hourMs[h] / 60000.0 * 10) / 10.0)
                }
                val dayObj = JSObject()
                dayObj.put("date", date.toString())
                dayObj.put("totalMinutes", Math.round(totalMs / 60000.0 * 10) / 10.0)
                dayObj.put("apps", appsArray)
                dayObj.put("hours", hoursArray)
                daysArray.put(dayObj)
                date = date.plusDays(1)
            }
            val result = JSObject()
            result.put("days", daysArray)
            call.resolve(result)
        } catch (e: Exception) {
            call.reject("UsageStats error: ${e.message}", "USAGE_STATS_ERROR", e)
        }
    }
}
