package com.smith.riji

import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.activity.result.ActivityResult
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ElevationGainedRecord
import androidx.health.connect.client.records.ExerciseRouteResult
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.OxygenSaturationRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.SpeedRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import kotlin.math.ceil
import kotlin.math.round
import kotlin.reflect.KClass
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/**
 * Health Connect 读取插件（只读）。
 *
 * TS 契约见 src/plugins/health.ts。设计要点：
 * - 手表优先去重：步数/活动热量/距离/爬升读原始记录，按 dataOrigin 包名
 *   分来源汇总，华为运动健康与小米运动健康（com.mi.health /
 *   com.xiaomi.wearable）同为最高优先级 0，其他穿戴健康次之、手机源回退，
 *   不多源相加翻倍；每项回传实际采用的来源包名，诊断页标友好名。
 * - 凌晨 4 点逻辑日切：区间型记录按与逻辑日（04:00–次日04:00）的重叠
 *   比例分摊；睡眠按起床时刻的逻辑日归属，主睡眠在 ≥2 小时会话里按来源
 *   优先级选（同来源取最长），避免手表午睡盖掉整夜睡眠。
 * - 2.0.0 小米十项：步数/活动热量/睡眠（原有）+ 锻炼/距离/爬升/速度/
 *   锻炼路线/心率/血氧（新增）。锻炼 session 关联其时段内包含的距离/爬升/
 *   活动热量记录与速度/心率采样，路线只回点数与起止时间、不回坐标。
 * - 静息心率算法：取当晚睡眠时段内（无睡眠数据时取当日 00:00–06:00）
 *   心率采样最低的 20%（至少 3 个）的均值；血氧为同夜间窗口的均值/最低。
 *   算法说明同时经 diagnostics.restingHeartRateAlgorithm 回传。
 * - 部分授权时 readRange 只读已授权类、未授权字段为 null，不整批失败；
 *   一项相关权限都没有时 reject，code = "PERMISSION_DENIED"。
 * - 所有 Health Connect 调用都是 suspend 函数，在 IO 协程里执行；
 *   权限请求走 PermissionController 的 ActivityResultContract，
 *   经 Capacitor 的 startActivityForResult + @ActivityCallback 回调。
 */
@CapacitorPlugin(name = "HealthConnect")
class HealthConnectPlugin : Plugin() {

    companion object {
        /** 历史数据权限（读 30 天以前的数据需要），SDK 无常量，用字符串。 */
        private const val PERMISSION_READ_HEALTH_DATA_HISTORY =
            "android.permission.health.READ_HEALTH_DATA_HISTORY"

        /**
         * 锻炼路线权限。connect-client 1.1.0-alpha12 的 HealthPermission
         * 没有此常量（只有 WRITE_EXERCISE_ROUTE）：授予后
         * ExerciseSessionRecord.exerciseRouteResult 直接为 Data；
         * 未授予时为 ConsentRequired，官方逐条 consent 走
         * ExerciseRouteRequestContract(sessionId) 弹窗——同步流程里逐条弹窗
         * 不可接受，故本插件只请求本权限，ConsentRequired 时路线摘要留空
         * 并在 errors.exerciseRoute 注明条数，不弹窗。
         */
        private const val PERMISSION_READ_EXERCISE_ROUTES =
            "android.permission.health.READ_EXERCISE_ROUTES"

        private const val DIAGNOSTICS_DAYS = 7L
        private const val DIAGNOSTICS_LIMIT = 30
        private const val COUNTS_CAP = 5000
        private const val MAX_RANGE_DAYS = 1830L

        const val RESTING_HR_ALGORITHM =
            "静息心率=当晚睡眠时段（无睡眠数据时当日00:00-06:00）心率采样最低20%（至少3个）的均值；" +
                "血氧=同夜间窗口均值/最低"
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** 权限请求 contract，createIntent / parseResult 共用同一实例。 */
    private val permissionContract = PermissionController.createRequestPermissionResultContract()

    private val stepsPermission: String = HealthPermission.getReadPermission(StepsRecord::class)
    private val activeCaloriesPermission: String =
        HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class)
    private val sleepPermission: String = HealthPermission.getReadPermission(SleepSessionRecord::class)
    private val exercisePermission: String =
        HealthPermission.getReadPermission(ExerciseSessionRecord::class)
    private val distancePermission: String =
        HealthPermission.getReadPermission(DistanceRecord::class)
    private val elevationPermission: String =
        HealthPermission.getReadPermission(ElevationGainedRecord::class)
    private val speedPermission: String = HealthPermission.getReadPermission(SpeedRecord::class)
    private val heartRatePermission: String =
        HealthPermission.getReadPermission(HeartRateRecord::class)
    private val oxygenPermission: String =
        HealthPermission.getReadPermission(OxygenSaturationRecord::class)

    /** 全部可读数据类型权限（不含路线/历史两个特殊权限）。 */
    private val dataPermissions: Set<String> = setOf(
        stepsPermission, activeCaloriesPermission, sleepPermission,
        exercisePermission, distancePermission, elevationPermission,
        speedPermission, heartRatePermission, oxygenPermission,
    )

    /**
     * 本插件会请求的全部权限。
     * - READ_HEALTH_DATA_HISTORY 是 Android 15+ 才有的权限：在 Android 14 上
     *   把它混进 PermissionController 请求会让整次授权失败（三类核心权限也拿不到），
     *   表现为「有数据却同步不出来」。故仅在 SDK>=35 时才请求历史权限；
     *   Android 14 默认可读授权前 30 天，正好覆盖近 30 天同步窗口。
     * - READ_EXERCISE_ROUTES 是 Android 14+ 平台权限，同理仅 SDK>=34 请求，
     *   避免 Android 13 的 Health Connect App 不认识该权限拖垮整批授权
     *   （Android 13 上路线摘要留空，其余九项不受影响）。
     */
    private val allPermissions: Set<String> = buildSet {
        addAll(dataPermissions)
        if (Build.VERSION.SDK_INT >= 34) add(PERMISSION_READ_EXERCISE_ROUTES)
        if (Build.VERSION.SDK_INT >= 35) add(PERMISSION_READ_HEALTH_DATA_HISTORY)
    }

    override fun handleOnDestroy() {
        scope.cancel()
    }

    // ---------- 工具 ----------

    /** JSObject.put(key, null as String?) 会删键；可空值统一走 putSafe + JSONObject.NULL。 */
    private fun JSObject.putNullable(key: String, value: Any?) {
        putSafe(key, value ?: JSONObject.NULL)
    }

    private fun stringsToJsArray(values: Collection<String>): JSArray {
        val array = JSArray()
        for (value in values) {
            array.put(value)
        }
        return array
    }

    private fun formatInstant(instant: Instant, zone: ZoneId): String =
        ZonedDateTime.ofInstant(instant, zone).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME)

    private fun round1(v: Double): Double = round(v * 10) / 10.0

    private fun stageName(stage: Int): String = when (stage) {
        SleepSessionRecord.STAGE_TYPE_AWAKE -> "AWAKE"
        SleepSessionRecord.STAGE_TYPE_SLEEPING -> "SLEEPING"
        SleepSessionRecord.STAGE_TYPE_OUT_OF_BED -> "OUT_OF_BED"
        SleepSessionRecord.STAGE_TYPE_LIGHT -> "LIGHT"
        SleepSessionRecord.STAGE_TYPE_DEEP -> "DEEP"
        SleepSessionRecord.STAGE_TYPE_REM -> "REM"
        SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED -> "AWAKE_IN_BED"
        else -> "UNKNOWN"
    }

    /** ExerciseSessionRecord.exerciseType → 中文名（未知类型回「其他锻炼」）。 */
    private fun exerciseTypeName(type: Int): String = when (type) {
        ExerciseSessionRecord.EXERCISE_TYPE_RUNNING -> "跑步"
        ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL -> "跑步机"
        ExerciseSessionRecord.EXERCISE_TYPE_WALKING -> "快走"
        ExerciseSessionRecord.EXERCISE_TYPE_HIKING -> "徒步"
        ExerciseSessionRecord.EXERCISE_TYPE_BIKING -> "骑行"
        ExerciseSessionRecord.EXERCISE_TYPE_BIKING_STATIONARY -> "动感单车"
        ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_POOL -> "游泳"
        ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER -> "开放水域游泳"
        ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING -> "力量训练"
        ExerciseSessionRecord.EXERCISE_TYPE_WEIGHTLIFTING -> "举重"
        ExerciseSessionRecord.EXERCISE_TYPE_CALISTHENICS -> "自重训练"
        ExerciseSessionRecord.EXERCISE_TYPE_HIGH_INTENSITY_INTERVAL_TRAINING -> "高强度间歇"
        ExerciseSessionRecord.EXERCISE_TYPE_STAIR_CLIMBING -> "爬楼"
        ExerciseSessionRecord.EXERCISE_TYPE_STAIR_CLIMBING_MACHINE -> "爬楼机"
        ExerciseSessionRecord.EXERCISE_TYPE_ELLIPTICAL -> "椭圆机"
        ExerciseSessionRecord.EXERCISE_TYPE_ROWING -> "划船"
        ExerciseSessionRecord.EXERCISE_TYPE_ROWING_MACHINE -> "划船机"
        ExerciseSessionRecord.EXERCISE_TYPE_YOGA -> "瑜伽"
        ExerciseSessionRecord.EXERCISE_TYPE_PILATES -> "普拉提"
        ExerciseSessionRecord.EXERCISE_TYPE_DANCING -> "跳舞"
        ExerciseSessionRecord.EXERCISE_TYPE_BOXING -> "拳击"
        ExerciseSessionRecord.EXERCISE_TYPE_MARTIAL_ARTS -> "武术"
        ExerciseSessionRecord.EXERCISE_TYPE_BADMINTON -> "羽毛球"
        ExerciseSessionRecord.EXERCISE_TYPE_TABLE_TENNIS -> "乒乓球"
        ExerciseSessionRecord.EXERCISE_TYPE_TENNIS -> "网球"
        ExerciseSessionRecord.EXERCISE_TYPE_BASKETBALL -> "篮球"
        ExerciseSessionRecord.EXERCISE_TYPE_FOOTBALL_AMERICAN,
        ExerciseSessionRecord.EXERCISE_TYPE_FOOTBALL_AUSTRALIAN -> "足球"
        ExerciseSessionRecord.EXERCISE_TYPE_VOLLEYBALL -> "排球"
        ExerciseSessionRecord.EXERCISE_TYPE_BASEBALL -> "棒球"
        ExerciseSessionRecord.EXERCISE_TYPE_SOFTBALL -> "垒球"
        ExerciseSessionRecord.EXERCISE_TYPE_GOLF -> "高尔夫"
        ExerciseSessionRecord.EXERCISE_TYPE_SKATING -> "滑冰"
        ExerciseSessionRecord.EXERCISE_TYPE_ICE_SKATING -> "滑冰"
        ExerciseSessionRecord.EXERCISE_TYPE_SKIING -> "滑雪"
        ExerciseSessionRecord.EXERCISE_TYPE_SNOWBOARDING -> "单板滑雪"
        ExerciseSessionRecord.EXERCISE_TYPE_ROCK_CLIMBING -> "攀岩"
        ExerciseSessionRecord.EXERCISE_TYPE_PADDLING -> "划桨"
        ExerciseSessionRecord.EXERCISE_TYPE_GYMNASTICS -> "体操"
        ExerciseSessionRecord.EXERCISE_TYPE_EXERCISE_CLASS -> "健身课"
        ExerciseSessionRecord.EXERCISE_TYPE_BOOT_CAMP -> "训练营"
        ExerciseSessionRecord.EXERCISE_TYPE_GUIDED_BREATHING -> "呼吸训练"
        ExerciseSessionRecord.EXERCISE_TYPE_WHEELCHAIR -> "轮椅运动"
        else -> "其他锻炼"
    }

    /**
     * 主睡眠净时长（分钟）：有分期时只算睡眠段（深/浅/REM/泛睡眠），
     * 剔除清醒/离床段，与华为运动健康「睡眠时长」口径一致；
     * 无分期时退回会话起止差。旧版直接用起止差，含清醒段故与华为对不上。
     */
    private fun sleepNetMinutes(session: SleepSessionRecord): Long {
        val span = Duration.between(session.startTime, session.endTime).toMinutes()
        if (session.stages.isEmpty()) return span
        var net = 0L
        var sawSleepStage = false
        for (stage in session.stages) {
            when (stage.stage) {
                SleepSessionRecord.STAGE_TYPE_SLEEPING,
                SleepSessionRecord.STAGE_TYPE_LIGHT,
                SleepSessionRecord.STAGE_TYPE_DEEP,
                SleepSessionRecord.STAGE_TYPE_REM -> {
                    net += Duration.between(stage.startTime, stage.endTime).toMinutes()
                    sawSleepStage = true
                }
            }
        }
        return if (sawSleepStage && net > 0) net else span
    }

    /**
     * 数据源优先级：华为运动健康与小米运动健康（手表源）0 /
     * 其他穿戴健康 1 / 未知 2 / 手机 3。多源不相加，只择优一家。
     */
    private fun originPriority(origin: String): Int = when (origin) {
        "com.huawei.health", "com.mi.health", "com.xiaomi.wearable" -> 0
        "com.samsung.android.app.shealth",
        "com.heytap.health", "com.oplus.health", "com.coloros.health",
        "com.google.android.apps.fitness",
        "com.fitbit.FitbitMobile",
        "com.garmin.android.apps.connectmobile" -> 1
        "com.android.healthconnect.phone" -> 3
        else -> 2
    }

    /** 时刻所属逻辑日期：凌晨 4 点前归前一天。 */
    private fun logicalDate(instant: Instant, zone: ZoneId): LocalDate {
        val zdt = ZonedDateTime.ofInstant(instant, zone)
        return if (zdt.hour < 4) zdt.toLocalDate().minusDays(1) else zdt.toLocalDate()
    }

    /** 逻辑日 [date 04:00, 次日 04:00) 的起止时刻。 */
    private fun logicalDayStart(date: LocalDate, zone: ZoneId): Instant =
        date.atTime(4, 0).atZone(zone).toInstant()

    /**
     * 把一条区间记录的数值按与各逻辑日的重叠时长比例分摊，
     * 累加到 byDayOrigin[逻辑日][来源]。零时长记录全记入开始时刻逻辑日。
     */
    private fun allocateByLogicalDay(
        start: Instant, end: Instant, value: Double, origin: String, zone: ZoneId,
        byDayOrigin: MutableMap<LocalDate, MutableMap<String, Double>>,
    ) {
        if (value <= 0) return
        val totalMs = Duration.between(start, end).toMillis()
        if (totalMs <= 0) {
            val d = logicalDate(start, zone)
            val m = byDayOrigin.getOrPut(d) { mutableMapOf() }
            m[origin] = (m[origin] ?: 0.0) + value
            return
        }
        var cursor = start
        while (cursor.isBefore(end)) {
            val d = logicalDate(cursor, zone)
            val segEnd = minOf(end, logicalDayStart(d.plusDays(1), zone))
            val segMs = Duration.between(cursor, segEnd).toMillis()
            if (segMs > 0) {
                val m = byDayOrigin.getOrPut(d) { mutableMapOf() }
                m[origin] = (m[origin] ?: 0.0) + value * segMs / totalMs
            }
            cursor = segEnd
        }
    }

    /** 按优先级从来源汇总里选实际采用者（正数才可用，优先来源为 0 时回退）。 */
    private fun pickByOrigin(byOrigin: Map<String, Double>): Pair<String, Double>? =
        byOrigin.entries
            .filter { it.value > 0 }
            .sortedWith(compareBy({ originPriority(it.key) }, { -it.value }))
            .firstOrNull()
            ?.let { it.key to it.value }

    private fun stagesToJson(session: SleepSessionRecord, zone: ZoneId): JSONArray {
        val stages = JSONArray()
        for (stage in session.stages.sortedBy { it.startTime }) {
            val item = JSObject()
            item.put("stage", stageName(stage.stage))
            item.put("start", formatInstant(stage.startTime, zone))
            item.put("end", formatInstant(stage.endTime, zone))
            stages.put(item)
        }
        return stages
    }

    /** SDK 不可用时返回 null（此时不能 getOrCreate / 查权限）。 */
    private fun clientIfAvailable(): HealthConnectClient? {
        val status = HealthConnectClient.getSdkStatus(context)
        return if (status == HealthConnectClient.SDK_AVAILABLE) {
            HealthConnectClient.getOrCreate(context)
        } else {
            null
        }
    }

    private suspend fun grantedPermissions(client: HealthConnectClient): Set<String> =
        client.permissionController.getGrantedPermissions()

    /** 分页读完一类记录（升序）。 */
    private suspend fun <T : Record> readAll(
        client: HealthConnectClient,
        type: KClass<T>,
        filter: TimeRangeFilter,
    ): List<T> {
        val out = mutableListOf<T>()
        var token: String? = null
        do {
            val resp = client.readRecords(
                ReadRecordsRequest(
                    recordType = type,
                    timeRangeFilter = filter,
                    ascendingOrder = true,
                    pageSize = 1000,
                    pageToken = token,
                ),
            )
            out.addAll(resp.records)
            token = resp.pageToken
        } while (token != null)
        return out
    }

    /** 在 IO 协程里跑 suspend 逻辑，统一异常转 reject。 */
    private fun launchCall(call: PluginCall, block: suspend () -> Unit) {
        scope.launch {
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: SecurityException) {
                call.reject("Health Connect permission denied: ${e.message}", "PERMISSION_DENIED", e)
            } catch (e: Exception) {
                call.reject("Health Connect error: ${e.message}", "HEALTH_CONNECT_ERROR", e)
            }
        }
    }

    // ---------- getStatus ----------

    @PluginMethod
    fun getStatus(call: PluginCall) {
        launchCall(call) {
            val sdkStatus = HealthConnectClient.getSdkStatus(context)
            val available = sdkStatus == HealthConnectClient.SDK_AVAILABLE
            val granted: Set<String> = if (available) {
                grantedPermissions(HealthConnectClient.getOrCreate(context))
            } else {
                emptySet()
            }
            val result = JSObject()
            result.put("sdkStatus", sdkStatus)
            result.put("timezone", ZoneId.systemDefault().id)
            result.put("androidSdk", Build.VERSION.SDK_INT)
            result.put("available", available)
            result.put("granted", stringsToJsArray(granted.sorted()))
            result.put("permissions", stringsToJsArray(allPermissions.sorted()))
            call.resolve(result)
        }
    }

    // ---------- requestPermissions ----------

    // 注意：override 了 Capacitor Plugin 基类的同名 @PluginMethod（其默认走运行时权限弹窗，
    // 对 Health Connect 无效），这里换成 Health Connect 自己的授权页。
    @PluginMethod
    override fun requestPermissions(call: PluginCall) {
        val client = clientIfAvailable()
        if (client == null) {
            call.reject(
                "Health Connect SDK is not available on this device",
                "SDK_UNAVAILABLE",
            )
            return
        }
        val intent = permissionContract.createIntent(context, allPermissions)
        // ActivityResultLauncher.launch 应在主线程调用，插件方法跑在后台线程，故切回主线程。
        Handler(Looper.getMainLooper()).post {
            try {
                startActivityForResult(call, intent, "permissionResult")
            } catch (e: Exception) {
                call.reject("Failed to launch permission request: ${e.message}", "PERMISSION_REQUEST_FAILED", e)
            }
        }
    }

    @ActivityCallback
    private fun permissionResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) {
            return
        }
        val grantedFromContract: Set<String> = try {
            permissionContract.parseResult(result.resultCode, result.data)
        } catch (e: Exception) {
            emptySet()
        }
        // 以系统当前实际授予集为准（包含此前已授予的），查询失败时退回 contract 结果。
        launchCall(call) {
            val granted = try {
                val client = clientIfAvailable()
                if (client != null) grantedPermissions(client) else grantedFromContract
            } catch (e: Exception) {
                grantedFromContract
            }
            val ret = JSObject()
            ret.put("granted", stringsToJsArray(granted.sorted()))
            call.resolve(ret)
        }
    }

    // ---------- readRange ----------

    /** 打开系统 Health Connect 设置，确认数据源（如华为/小米运动健康）写入授权。 */
    @PluginMethod
    fun openSettings(call: PluginCall) {
        val actions = listOf(
            "android.health.connect.action.HEALTH_HOME_SETTINGS",
            "android.health.connect.action.HEALTH_CONNECT_SETTINGS",
        )
        for (action in actions) {
            try {
                val intent = Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(intent)
                call.resolve(JSObject())
                return
            } catch (e: Exception) { /* 试下一个 */ }
        }
        try {
            val launch = context.packageManager
                .getLaunchIntentForPackage("com.google.android.apps.healthdata")
            if (launch != null) {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(launch)
                call.resolve(JSObject())
                return
            }
        } catch (e: Exception) { /* 落到 reject */ }
        call.reject("Health Connect settings unavailable", "SETTINGS_FAILED")
    }

    /** 锻炼 session 关联数据累加器（距离/爬升/热量按来源分开，择优时优先 session 本源）。 */
    private class SessionAcc(val session: ExerciseSessionRecord) {
        val distanceByOrigin = mutableMapOf<String, Double>()
        val elevationByOrigin = mutableMapOf<String, Double>()
        val activeKcalByOrigin = mutableMapOf<String, Double>()
        var speedSum = 0.0
        var speedCount = 0
        var speedMax = 0.0
        var hrSum = 0L
        var hrCount = 0
        var hrMax = 0L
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
        if (to.isBefore(from)) {
            call.reject("to ($toStr) is before from ($fromStr)", "INVALID_RANGE")
            return
        }
        if (Duration.between(from.atStartOfDay(), to.atStartOfDay()).toDays() > MAX_RANGE_DAYS) {
            call.reject("Range too large, max $MAX_RANGE_DAYS days", "INVALID_RANGE")
            return
        }

        launchCall(call) {
            val client = clientIfAvailable()
            if (client == null) {
                call.reject("Health Connect SDK is not available on this device", "SDK_UNAVAILABLE")
                return@launchCall
            }
            val granted = grantedPermissions(client)
            // 部分授权只读已授权类；一项都没有才整批 reject
            if (dataPermissions.none { it in granted }) {
                call.reject(
                    "No Health Connect read permission granted",
                    "PERMISSION_DENIED",
                )
                return@launchCall
            }
            fun can(permission: String) = permission in granted

            val zone = ZoneId.systemDefault()
            val errors = JSObject()

            // 逐日骨架（逻辑日），先全填 null，再用各来源择优结果覆盖。
            data class DayData(
                var steps: Long? = null,
                var stepsOrigin: String? = null,
                var activeKcal: Double? = null,
                var activeOrigin: String? = null,
                var sleep: SleepSessionRecord? = null,
                var sleepOrigin: String? = null,
                var distanceMeters: Double? = null,
                var elevationGainedMeters: Double? = null,
                var distanceOrigin: String? = null,
                var restingHeartRate: Double? = null,
                var heartRateMin: Long? = null,
                var heartRateMax: Long? = null,
                var heartRateSamples: Int? = null,
                var spo2Avg: Double? = null,
                var spo2Min: Double? = null,
                var spo2Samples: Int? = null,
                var vitalsOrigin: String? = null,
            )

            val days = LinkedHashMap<LocalDate, DayData>()
            var cursorDate = from
            while (!cursorDate.isAfter(to)) {
                days[cursorDate] = DayData()
                cursorDate = cursorDate.plusDays(1)
            }

            // 查询窗口：逻辑日窗口向后放宽 1 天，捕获跨日界 session 的关联记录尾巴；
            // 向前放宽 12 小时，捕获 from 当晚睡眠/夜间心率血氧（睡眠另放宽 2 天）。
            // 超出 [from,to] 的分摊结果在落日时被 days[d] ?: continue 过滤。
            val windowStart = logicalDayStart(from, zone)
            val windowEnd = logicalDayStart(to.plusDays(2), zone)
            val filter = TimeRangeFilter.between(windowStart.minus(Duration.ofHours(12)), windowEnd)

            // ---- 锻炼 session 先读，后续各类记录按时段关联进来 ----
            val sessionAccs = mutableListOf<SessionAcc>()
            if (can(exercisePermission)) try {
                val sessions = readAll(client, ExerciseSessionRecord::class, filter)
                    .filter { logicalDate(it.startTime, zone) in from..to }
                    .sortedBy { it.startTime }
                sessionAccs.addAll(sessions.map { SessionAcc(it) })
            } catch (e: Exception) {
                errors.put("exercise", e.message ?: e.javaClass.simpleName)
            }
            /** 时刻 t 落在哪个 session 内（session 按开始排序，二分 + 查前一个防重叠）。 */
            fun sessionAt(t: Instant): SessionAcc? {
                var lo = 0
                var hi = sessionAccs.size - 1
                var idx = -1
                while (lo <= hi) {
                    val mid = (lo + hi) / 2
                    if (!sessionAccs[mid].session.startTime.isAfter(t)) {
                        idx = mid; lo = mid + 1
                    } else hi = mid - 1
                }
                for (i in idx downTo maxOf(0, idx - 1)) {
                    if (i < 0) break
                    val s = sessionAccs[i].session
                    if (!t.isBefore(s.startTime) && !t.isAfter(s.endTime)) return sessionAccs[i]
                }
                return null
            }
            /**
             * 区间记录是否被某 session 包含（容差 2 分钟）：
             * 小米/华为按锻炼写距离/爬升/热量记录，时段与 session 基本重合；
             * 用「包含」而非「重叠」判定，避免全天总量记录被算进单次锻炼。
             */
            fun containingSession(start: Instant, end: Instant): SessionAcc? {
                val acc = sessionAt(start) ?: sessionAt(end) ?: return null
                val s = acc.session
                val tol = Duration.ofMinutes(2)
                return if (!start.isBefore(s.startTime.minus(tol)) &&
                    !end.isAfter(s.endTime.plus(tol))
                ) acc else null
            }

            // ---- 步数 / 活动热量 / 距离 / 爬升：逻辑日分摊 + 手表优先择一 ----
            if (can(stepsPermission)) try {
                val byDayOrigin = mutableMapOf<LocalDate, MutableMap<String, Double>>()
                for (rec in readAll(client, StepsRecord::class, filter)) {
                    allocateByLogicalDay(
                        rec.startTime, rec.endTime, rec.count.toDouble(),
                        rec.metadata.dataOrigin.packageName, zone, byDayOrigin,
                    )
                }
                for ((d, origins) in byDayOrigin) {
                    val day = days[d] ?: continue
                    pickByOrigin(origins)?.let { (origin, value) ->
                        day.steps = Math.round(value)
                        day.stepsOrigin = origin
                    }
                }
            } catch (e: Exception) {
                errors.put("steps", e.message ?: e.javaClass.simpleName)
            }
            if (can(activeCaloriesPermission)) try {
                val byDayOrigin = mutableMapOf<LocalDate, MutableMap<String, Double>>()
                for (rec in readAll(client, ActiveCaloriesBurnedRecord::class, filter)) {
                    val origin = rec.metadata.dataOrigin.packageName
                    allocateByLogicalDay(
                        rec.startTime, rec.endTime, rec.energy.inKilocalories,
                        origin, zone, byDayOrigin,
                    )
                    containingSession(rec.startTime, rec.endTime)?.let { acc ->
                        acc.activeKcalByOrigin[origin] =
                            (acc.activeKcalByOrigin[origin] ?: 0.0) + rec.energy.inKilocalories
                    }
                }
                for ((d, origins) in byDayOrigin) {
                    val day = days[d] ?: continue
                    pickByOrigin(origins)?.let { (origin, value) ->
                        day.activeKcal = value
                        day.activeOrigin = origin
                    }
                }
            } catch (e: Exception) {
                errors.put("activeCalories", e.message ?: e.javaClass.simpleName)
            }
            if (can(distancePermission)) try {
                val byDayOrigin = mutableMapOf<LocalDate, MutableMap<String, Double>>()
                for (rec in readAll(client, DistanceRecord::class, filter)) {
                    val origin = rec.metadata.dataOrigin.packageName
                    allocateByLogicalDay(
                        rec.startTime, rec.endTime, rec.distance.inMeters,
                        origin, zone, byDayOrigin,
                    )
                    containingSession(rec.startTime, rec.endTime)?.let { acc ->
                        acc.distanceByOrigin[origin] =
                            (acc.distanceByOrigin[origin] ?: 0.0) + rec.distance.inMeters
                    }
                }
                for ((d, origins) in byDayOrigin) {
                    val day = days[d] ?: continue
                    pickByOrigin(origins)?.let { (origin, value) ->
                        day.distanceMeters = round1(value)
                        day.distanceOrigin = origin
                    }
                }
            } catch (e: Exception) {
                errors.put("distance", e.message ?: e.javaClass.simpleName)
            }
            if (can(elevationPermission)) try {
                val byDayOrigin = mutableMapOf<LocalDate, MutableMap<String, Double>>()
                for (rec in readAll(client, ElevationGainedRecord::class, filter)) {
                    val origin = rec.metadata.dataOrigin.packageName
                    allocateByLogicalDay(
                        rec.startTime, rec.endTime, rec.elevation.inMeters,
                        origin, zone, byDayOrigin,
                    )
                    containingSession(rec.startTime, rec.endTime)?.let { acc ->
                        acc.elevationByOrigin[origin] =
                            (acc.elevationByOrigin[origin] ?: 0.0) + rec.elevation.inMeters
                    }
                }
                for ((d, origins) in byDayOrigin) {
                    val day = days[d] ?: continue
                    pickByOrigin(origins)?.let { (origin, value) ->
                        day.elevationGainedMeters = round1(value)
                        // SPEC 只有 distanceOrigin：距离无数据时用爬升来源兜底标注
                        if (day.distanceOrigin == null) day.distanceOrigin = origin
                    }
                }
            } catch (e: Exception) {
                errors.put("elevation", e.message ?: e.javaClass.simpleName)
            }

            // ---- 睡眠：按起床逻辑日归属，主睡眠 ≥2 小时里按来源优先级选 ----
            if (can(sleepPermission)) try {
                val rangeStart = from.minusDays(2).atStartOfDay(zone).toInstant()
                val rangeEnd = to.plusDays(2).atStartOfDay(zone).toInstant()
                val sessions = readAll(
                    client, SleepSessionRecord::class,
                    TimeRangeFilter.between(rangeStart, rangeEnd),
                )
                val byDay = sessions.groupBy { logicalDate(it.endTime, zone) }
                for ((d, daySessions) in byDay) {
                    val day = days[d] ?: continue
                    val spanMin = { x: SleepSessionRecord ->
                        Duration.between(x.startTime, x.endTime).toMinutes()
                    }
                    val main = daySessions.filter { spanMin(it) >= 120 }
                    val pool = if (main.isNotEmpty()) main else daySessions
                    val chosen = pool.sortedWith(
                        compareBy(
                            { originPriority(it.metadata.dataOrigin.packageName) },
                            { -spanMin(it) },
                        ),
                    ).firstOrNull() ?: continue
                    day.sleep = chosen
                    day.sleepOrigin = chosen.metadata.dataOrigin.packageName
                }
            } catch (e: Exception) {
                errors.put("sleep", e.message ?: e.javaClass.simpleName)
            }

            // 夜间窗口（静息心率/血氧归属日 = 起床日）：优先当晚主睡眠时段，
            // 无睡眠数据时退回当日 00:00–06:00。
            fun nightWindow(date: LocalDate): Pair<Instant, Instant> {
                val sleep = days[date]?.sleep
                if (sleep != null) return sleep.startTime to sleep.endTime
                return date.atStartOfDay(zone).toInstant() to
                    date.atTime(6, 0).atZone(zone).toInstant()
            }
            /** 采样时刻属于哪一晚（候选：本地日与次日，睡眠可跨午夜开始）。 */
            fun nightDateOf(t: Instant): LocalDate? {
                val local = ZonedDateTime.ofInstant(t, zone).toLocalDate()
                for (candidate in listOf(local, local.plusDays(1))) {
                    if (candidate !in days) continue
                    val (start, end) = nightWindow(candidate)
                    if (!t.isBefore(start) && t.isBefore(end)) return candidate
                }
                return null
            }

            // ---- 速度：只做 session 摘要（平均/最大），不落日总量 ----
            if (can(speedPermission)) try {
                for (rec in readAll(client, SpeedRecord::class, filter)) {
                    for (sample in rec.samples) {
                        val acc = sessionAt(sample.time) ?: continue
                        val mps = sample.speed.inMetersPerSecond
                        if (mps <= 0) continue
                        acc.speedSum += mps
                        acc.speedCount++
                        if (mps > acc.speedMax) acc.speedMax = mps
                    }
                }
            } catch (e: Exception) {
                errors.put("speed", e.message ?: e.javaClass.simpleName)
            }

            // ---- 心率：日区间/采样数（逻辑日）+ 静息心率（夜间低位均值） ----
            if (can(heartRatePermission)) try {
                // 逻辑日 -> 来源 -> [min,max,count]
                val dayAgg = mutableMapOf<LocalDate, MutableMap<String, LongArray>>()
                // 起床日 -> 来源 -> 夜间采样 bpm 列表
                val nightSamples = mutableMapOf<LocalDate, MutableMap<String, MutableList<Long>>>()
                for (rec in readAll(client, HeartRateRecord::class, filter)) {
                    val origin = rec.metadata.dataOrigin.packageName
                    for (sample in rec.samples) {
                        val bpm = sample.beatsPerMinute
                        if (bpm <= 0) continue
                        val d = logicalDate(sample.time, zone)
                        if (d in days) {
                            val agg = dayAgg.getOrPut(d) { mutableMapOf() }
                                .getOrPut(origin) { longArrayOf(Long.MAX_VALUE, 0, 0) }
                            if (bpm < agg[0]) agg[0] = bpm
                            if (bpm > agg[1]) agg[1] = bpm
                            agg[2]++
                        }
                        nightDateOf(sample.time)?.let { nd ->
                            nightSamples.getOrPut(nd) { mutableMapOf() }
                                .getOrPut(origin) { mutableListOf() }.add(bpm)
                        }
                        sessionAt(sample.time)?.let { acc ->
                            acc.hrSum += bpm
                            acc.hrCount++
                            if (bpm > acc.hrMax) acc.hrMax = bpm
                        }
                    }
                }
                for ((d, day) in days) {
                    // 来源择优：手表优先（与步数同口径），同级取采样多者；不混源
                    val chosenOrigin = dayAgg[d]?.entries
                        ?.sortedWith(compareBy({ originPriority(it.key) }, { -it.value[2] }))
                        ?.firstOrNull()?.key
                        ?: nightSamples[d]?.entries
                            ?.sortedWith(compareBy({ originPriority(it.key) }, { -it.value.size }))
                            ?.firstOrNull()?.key
                        ?: continue
                    dayAgg[d]?.get(chosenOrigin)?.let { agg ->
                        day.heartRateMin = agg[0]
                        day.heartRateMax = agg[1]
                        day.heartRateSamples = agg[2].toInt()
                    }
                    val night = nightSamples[d]?.get(chosenOrigin)
                    if (!night.isNullOrEmpty()) {
                        val sorted = night.sorted()
                        val take = minOf(
                            sorted.size,
                            maxOf(3, ceil(sorted.size * 0.2).toInt()),
                        )
                        day.restingHeartRate = round1(sorted.take(take).average())
                    }
                    day.vitalsOrigin = chosenOrigin
                }
            } catch (e: Exception) {
                errors.put("heartRate", e.message ?: e.javaClass.simpleName)
            }

            // ---- 血氧：夜间窗口均值/最低/采样数 ----
            if (can(oxygenPermission)) try {
                // 起床日 -> 来源 -> [sum,min,count]
                val nightAgg = mutableMapOf<LocalDate, MutableMap<String, DoubleArray>>()
                for (rec in readAll(client, OxygenSaturationRecord::class, filter)) {
                    val pct = rec.percentage.value
                    if (pct <= 0) continue
                    val nd = nightDateOf(rec.time) ?: continue
                    val origin = rec.metadata.dataOrigin.packageName
                    val agg = nightAgg.getOrPut(nd) { mutableMapOf() }
                        .getOrPut(origin) { doubleArrayOf(0.0, Double.MAX_VALUE, 0.0) }
                    agg[0] += pct
                    if (pct < agg[1]) agg[1] = pct
                    agg[2] += 1
                }
                for ((d, day) in days) {
                    val chosen = nightAgg[d]?.entries
                        ?.sortedWith(compareBy({ originPriority(it.key) }, { -it.value[2] }))
                        ?.firstOrNull() ?: continue
                    day.spo2Avg = round1(chosen.value[0] / chosen.value[2])
                    day.spo2Min = round1(chosen.value[1])
                    day.spo2Samples = chosen.value[2].toInt()
                    if (day.vitalsOrigin == null) day.vitalsOrigin = chosen.key
                }
            } catch (e: Exception) {
                errors.put("oxygen", e.message ?: e.javaClass.simpleName)
            }

            // ---- 组装 days ----
            val daysArray = JSONArray()
            for ((date, day) in days) {
                val item = JSObject()
                item.put("date", date.toString())
                item.putNullable("steps", day.steps)
                item.putNullable("stepsOrigin", day.stepsOrigin)
                item.putNullable("activeKcal", day.activeKcal)
                item.putNullable("activeOrigin", day.activeOrigin)
                val sleep = day.sleep
                if (sleep == null) {
                    item.putNullable("sleepMinutes", null)
                    item.putNullable("sleepStart", null)
                    item.putNullable("sleepEnd", null)
                    item.putNullable("stages", null)
                    item.putNullable("sleepOrigin", null)
                } else {
                    item.put("sleepMinutes", sleepNetMinutes(sleep))
                    item.put("sleepStart", formatInstant(sleep.startTime, zone))
                    item.put("sleepEnd", formatInstant(sleep.endTime, zone))
                    item.put("stages", stagesToJson(sleep, zone))
                    item.putNullable("sleepOrigin", day.sleepOrigin)
                }
                item.putNullable("distanceMeters", day.distanceMeters)
                item.putNullable("elevationGainedMeters", day.elevationGainedMeters)
                item.putNullable("distanceOrigin", day.distanceOrigin)
                item.putNullable("restingHeartRate", day.restingHeartRate)
                item.putNullable("heartRateMin", day.heartRateMin)
                item.putNullable("heartRateMax", day.heartRateMax)
                item.putNullable("heartRateSamples", day.heartRateSamples)
                item.putNullable("spo2Avg", day.spo2Avg)
                item.putNullable("spo2Min", day.spo2Min)
                item.putNullable("spo2Samples", day.spo2Samples)
                item.putNullable("vitalsOrigin", day.vitalsOrigin)
                daysArray.put(item)
            }

            // ---- 组装 exercises（ImportedExerciseRaw，路线只存摘要不存坐标） ----
            var consentRequiredCount = 0
            val exercisesArray = JSONArray()
            for (acc in sessionAccs) {
                val s = acc.session
                val origin = s.metadata.dataOrigin.packageName
                fun pickSessionValue(byOrigin: Map<String, Double>): Double? =
                    byOrigin[origin]?.takeIf { it > 0 }
                        ?: pickByOrigin(byOrigin)?.second
                val item = JSObject()
                item.put(
                    "id",
                    s.metadata.id.ifEmpty { "$origin|${s.startTime}|${s.exerciseType}" },
                )
                item.put("date", logicalDate(s.startTime, zone).toString())
                item.put("start", formatInstant(s.startTime, zone))
                item.put("end", formatInstant(s.endTime, zone))
                item.put("type", exerciseTypeName(s.exerciseType))
                item.put("exerciseType", s.exerciseType)
                item.put(
                    "minutes",
                    round1(Duration.between(s.startTime, s.endTime).toMillis() / 60000.0),
                )
                item.putNullable(
                    "distanceMeters",
                    pickSessionValue(acc.distanceByOrigin)?.let { round1(it) },
                )
                item.putNullable(
                    "elevationGainedMeters",
                    pickSessionValue(acc.elevationByOrigin)?.let { round1(it) },
                )
                item.putNullable(
                    "avgSpeedMps",
                    if (acc.speedCount > 0) round1(acc.speedSum / acc.speedCount) else null,
                )
                item.putNullable(
                    "maxSpeedMps",
                    if (acc.speedCount > 0) round1(acc.speedMax) else null,
                )
                item.putNullable(
                    "activeKcal",
                    pickSessionValue(acc.activeKcalByOrigin)?.let { round1(it) },
                )
                item.putNullable(
                    "avgHeartRate",
                    if (acc.hrCount > 0) round1(acc.hrSum.toDouble() / acc.hrCount) else null,
                )
                item.putNullable(
                    "maxHeartRate",
                    if (acc.hrCount > 0) acc.hrMax else null,
                )
                when (val routeResult = s.exerciseRouteResult) {
                    is ExerciseRouteResult.Data -> {
                        val route = routeResult.exerciseRoute.route
                        item.putNullable("routePoints", route.size.takeIf { it > 0 })
                        item.putNullable(
                            "routeStart",
                            route.firstOrNull()?.let { formatInstant(it.time, zone) },
                        )
                        item.putNullable(
                            "routeEnd",
                            route.lastOrNull()?.let { formatInstant(it.time, zone) },
                        )
                    }
                    is ExerciseRouteResult.ConsentRequired -> {
                        consentRequiredCount++
                        item.putNullable("routePoints", null)
                        item.putNullable("routeStart", null)
                        item.putNullable("routeEnd", null)
                    }
                    else -> { // NoData
                        item.putNullable("routePoints", null)
                        item.putNullable("routeStart", null)
                        item.putNullable("routeEnd", null)
                    }
                }
                item.put("origin", origin)
                exercisesArray.put(item)
            }
            if (consentRequiredCount > 0) {
                errors.put(
                    "exerciseRoute",
                    "$consentRequiredCount 条锻炼含路线但未授予 READ_EXERCISE_ROUTES，路线摘要未读取",
                )
            }

            val result = JSObject()
            result.put("days", daysArray)
            result.put("exercises", exercisesArray)
            result.put("errors", errors)
            result.put("timezone", zone.id)
            call.resolve(result)
        }
    }

    // ---------- diagnostics ----------

    @PluginMethod
    fun diagnostics(call: PluginCall) {
        launchCall(call) {
            val sdkStatus = HealthConnectClient.getSdkStatus(context)
            val zone = ZoneId.systemDefault()
            val result = JSObject()
            result.put("sdkStatus", sdkStatus)
            result.put("timezone", zone.id)
            result.put("androidSdk", Build.VERSION.SDK_INT)
            result.put("restingHeartRateAlgorithm", RESTING_HR_ALGORITHM)

            val errors = JSObject()
            val stepsArray = JSONArray()
            val activeArray = JSONArray()
            val sleepArray = JSONArray()
            val origins = sortedSetOf<String>()
            val stepsByOrigin = mutableMapOf<String, Long>()
            val activeByOrigin = mutableMapOf<String, Double>()
            val sleepCountByOrigin = mutableMapOf<String, Int>()
            var selectedSleepOrigin: String? = null
            val counts30 = JSObject()
            val latestByType = JSObject()
            // 十类键先全填 null，读到再覆盖；errors 逐类记录失败原因
            val typeKeys = listOf(
                "steps", "activeCalories", "sleep", "exercise", "distance",
                "elevation", "speed", "heartRate", "oxygen", "route",
            )
            for (key in typeKeys) latestByType.putNullable(key, null)

            val client = clientIfAvailable()
            if (client == null) {
                result.put("granted", stringsToJsArray(emptyList()))
                errors.put("sdk", "Health Connect SDK is not available (sdkStatus=$sdkStatus)")
            } else {
                val granted = grantedPermissions(client)
                result.put("granted", stringsToJsArray(granted.sorted()))

                val end = Instant.now()
                val start = end.minus(Duration.ofDays(DIAGNOSTICS_DAYS))
                val filter = TimeRangeFilter.between(start, end)

                // 每种类型独立 try：无权限/出错的类型返回空数组并记入 errors，不拖垮整体。
                try {
                    val response = client.readRecords(
                        ReadRecordsRequest(
                            recordType = StepsRecord::class,
                            timeRangeFilter = filter,
                            ascendingOrder = false,
                            pageSize = DIAGNOSTICS_LIMIT,
                        ),
                    )
                    for (record in response.records) {
                        val origin = record.metadata.dataOrigin.packageName
                        origins.add(origin)
                        stepsByOrigin[origin] = (stepsByOrigin[origin] ?: 0L) + record.count
                        val item = JSObject()
                        item.put("start", formatInstant(record.startTime, zone))
                        item.put("end", formatInstant(record.endTime, zone))
                        item.put("count", record.count)
                        item.put("origin", origin)
                        stepsArray.put(item)
                    }
                } catch (e: Exception) {
                    errors.put("steps", e.message ?: e.javaClass.simpleName)
                }

                try {
                    val response = client.readRecords(
                        ReadRecordsRequest(
                            recordType = ActiveCaloriesBurnedRecord::class,
                            timeRangeFilter = filter,
                            ascendingOrder = false,
                            pageSize = DIAGNOSTICS_LIMIT,
                        ),
                    )
                    for (record in response.records) {
                        val origin = record.metadata.dataOrigin.packageName
                        origins.add(origin)
                        activeByOrigin[origin] =
                            (activeByOrigin[origin] ?: 0.0) + record.energy.inKilocalories
                        val item = JSObject()
                        item.put("start", formatInstant(record.startTime, zone))
                        item.put("end", formatInstant(record.endTime, zone))
                        item.put("kcal", record.energy.inKilocalories)
                        item.put("origin", origin)
                        activeArray.put(item)
                    }
                } catch (e: Exception) {
                    errors.put("activeCalories", e.message ?: e.javaClass.simpleName)
                }

                try {
                    val response = client.readRecords(
                        ReadRecordsRequest(
                            recordType = SleepSessionRecord::class,
                            timeRangeFilter = filter,
                            ascendingOrder = false,
                            pageSize = DIAGNOSTICS_LIMIT,
                        ),
                    )
                    // 近 7 天实际选用的睡眠来源：≥2 小时会话里按优先级选
                    val spanMin = { x: SleepSessionRecord ->
                        Duration.between(x.startTime, x.endTime).toMinutes()
                    }
                    val mainSessions = response.records.filter { spanMin(it) >= 120 }
                    val pool = if (mainSessions.isNotEmpty()) mainSessions else response.records
                    selectedSleepOrigin = pool.sortedWith(
                        compareBy(
                            { originPriority(it.metadata.dataOrigin.packageName) },
                            { -spanMin(it) },
                        ),
                    ).firstOrNull()?.metadata?.dataOrigin?.packageName
                    for (record in response.records) {
                        val origin = record.metadata.dataOrigin.packageName
                        origins.add(origin)
                        sleepCountByOrigin[origin] = (sleepCountByOrigin[origin] ?: 0) + 1
                        val item = JSObject()
                        item.put("start", formatInstant(record.startTime, zone))
                        item.put("end", formatInstant(record.endTime, zone))
                        item.put("netMinutes", sleepNetMinutes(record))
                        item.putNullable("title", record.title)
                        item.put("stages", stagesToJson(record, zone))
                        item.put("origin", origin)
                        sleepArray.put(item)
                    }
                } catch (e: Exception) {
                    errors.put("sleep", e.message ?: e.javaClass.simpleName)
                }

                // 近 30 天十类原始记录条数 + 每类最近一条时间（倒序读，
                // 首条即最近；计数上限 5000/类）。逐类独立 try，未授权记 errors。
                val end30 = Instant.now()
                val filter30 = TimeRangeFilter.between(end30.minus(Duration.ofDays(30)), end30)
                suspend fun <T : Record> countAndLatest(
                    key: String,
                    type: KClass<T>,
                    timeOf: (T) -> Instant,
                ) {
                    try {
                        var total = 0
                        var token: String? = null
                        var latest: Instant? = null
                        do {
                            val resp = client.readRecords(
                                ReadRecordsRequest(
                                    recordType = type,
                                    timeRangeFilter = filter30,
                                    ascendingOrder = false,
                                    pageSize = 1000,
                                    pageToken = token,
                                ),
                            )
                            if (latest == null && resp.records.isNotEmpty()) {
                                latest = timeOf(resp.records.first())
                                origins.add(resp.records.first().metadata.dataOrigin.packageName)
                            }
                            total += resp.records.size
                            token = resp.pageToken
                        } while (token != null && total < COUNTS_CAP)
                        counts30.put(key, total)
                        latestByType.putNullable(key, latest?.let { formatInstant(it, zone) })
                    } catch (e: Exception) {
                        if (!errors.has(key)) {
                            errors.put(key, e.message ?: e.javaClass.simpleName)
                        }
                    }
                }
                countAndLatest("steps", StepsRecord::class) { it.startTime }
                countAndLatest("activeCalories", ActiveCaloriesBurnedRecord::class) { it.startTime }
                countAndLatest("sleep", SleepSessionRecord::class) { it.startTime }
                countAndLatest("distance", DistanceRecord::class) { it.startTime }
                countAndLatest("elevation", ElevationGainedRecord::class) { it.startTime }
                countAndLatest("speed", SpeedRecord::class) { it.startTime }
                countAndLatest("heartRate", HeartRateRecord::class) { it.startTime }
                countAndLatest("oxygen", OxygenSaturationRecord::class) { it.time }
                // 锻炼 + 路线同一次读取：route 计数 = 近 30 天含路线数据的 session 数
                try {
                    var total = 0
                    var routeTotal = 0
                    var token: String? = null
                    var latest: Instant? = null
                    var latestRoute: Instant? = null
                    do {
                        val resp = client.readRecords(
                            ReadRecordsRequest(
                                recordType = ExerciseSessionRecord::class,
                                timeRangeFilter = filter30,
                                ascendingOrder = false,
                                pageSize = 1000,
                                pageToken = token,
                            ),
                        )
                        for (rec in resp.records) {
                            if (latest == null) {
                                latest = rec.startTime
                                origins.add(rec.metadata.dataOrigin.packageName)
                            }
                            if (rec.exerciseRouteResult is ExerciseRouteResult.Data) {
                                routeTotal++
                                if (latestRoute == null) latestRoute = rec.startTime
                            }
                        }
                        total += resp.records.size
                        token = resp.pageToken
                    } while (token != null && total < COUNTS_CAP)
                    counts30.put("exercise", total)
                    counts30.put("route", routeTotal)
                    latestByType.putNullable("exercise", latest?.let { formatInstant(it, zone) })
                    latestByType.putNullable("route", latestRoute?.let { formatInstant(it, zone) })
                } catch (e: Exception) {
                    if (!errors.has("exercise")) {
                        errors.put("exercise", e.message ?: e.javaClass.simpleName)
                    }
                    if (!errors.has("route")) {
                        errors.put("route", e.message ?: e.javaClass.simpleName)
                    }
                }
            }

            val originSums = JSObject()
            val stepsOriginObj = JSObject()
            for ((k, v) in stepsByOrigin) stepsOriginObj.put(k, v)
            val activeOriginObj = JSObject()
            for ((k, v) in activeByOrigin) activeOriginObj.put(k, v)
            val sleepOriginObj = JSObject()
            for ((k, v) in sleepCountByOrigin) sleepOriginObj.put(k, v)
            originSums.put("steps7dByOrigin", stepsOriginObj)
            originSums.put("activeKcal7dByOrigin", activeOriginObj)
            originSums.put("sleepSessions7dByOrigin", sleepOriginObj)
            result.put("counts30", counts30)
            result.put("latestByType", latestByType)
            result.put("originSums", originSums)
            val selected = JSObject()
            selected.putNullable(
                "steps",
                pickByOrigin(stepsByOrigin.mapValues { it.value.toDouble() })?.first,
            )
            selected.putNullable("activeKcal", pickByOrigin(activeByOrigin)?.first)
            selected.putNullable("sleep", selectedSleepOrigin)
            result.put("selectedOrigins", selected)
            result.put("stepsRecords", stepsArray)
            result.put("activeCalRecords", activeArray)
            result.put("sleepSessions", sleepArray)
            result.put("origins", stringsToJsArray(origins))
            result.put("errors", errors)
            call.resolve(result)
        }
    }
}
