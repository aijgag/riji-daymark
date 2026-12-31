# 日迹 2.0.0 共享契约（协调者定版，三路并行不得擅改接口名）

版本 versionName 2.0.0 / versionCode 7。反馈全文 FEEDBACK-1.3.0-FOR-NEXT.md。
规矩：无提示性说明文字（功能按钮本身可以）；不恢复状态滑杆/极简模式/时间线/深色模式；居中弹窗；浅色暖纸黄。

## 数据契约（src/data/types.ts，schema v6，ExportData.schemaVersion=6，导入兼容 1-5）
HealthDay 新增字段（全部可空，旧数据默认 null）：
distanceMeters:number|null, elevationGainedMeters:number|null,
restingHeartRate:number|null, heartRateMin:number|null, heartRateMax:number|null,
heartRateSamples:number|null, spo2Avg:number|null, spo2Min:number|null, spo2Samples:number|null,
distanceOrigin:string|null, vitalsOrigin:string|null
新类型 ImportedExercise {
 id:string(HC记录id,幂等键), date:string(逻辑日), start:string ISO, end:string ISO,
 type:string(中文名), exerciseType:number, minutes:number,
 distanceMeters:number|null, elevationGainedMeters:number|null,
 avgSpeedMps:number|null, maxSpeedMps:number|null, activeKcal:number|null,
 avgHeartRate:number|null, maxHeartRate:number|null,
 routePoints:number|null, routeStart:string|null, routeEnd:string|null,
 origin:string, merged:boolean(与手动重叠已合并), ignored:boolean, syncedAt:number }
新类型 DayCompletion { date:string, completedAt:number }
ExportData.tables 新增 importedExercise:ImportedExercise[], dayCompletions:DayCompletion[]（旧版导入默认[]）

## Repo 契约（src/data/repo.ts + schema.ts v6 迁移）
- deleteReflection(date):Promise<void>
- getDayCompletion(date):Promise<DayCompletion|null>; setDayCompleted(date, completed:boolean):Promise<void>; listDayCompletions(from,to)
- upsertImportedExercise(list:ImportedExercise[]):Promise<void>（按id幂等，保留用户 ignored；与同日手动 cardio/strength 时间重叠判定 merged——手动无起止时刻时按同日+类型相近(跑步/骑行/快走/爬楼/力量)判定，逻辑写纯函数并单测）
- listImportedExercise(from,to):Promise<ImportedExercise[]>; setImportedIgnored(id,ignored)
- deleteMealEntry 回退 foods.use_count（不小于0）
- healthDays upsert 不得用 null 覆盖已有非空新字段（同现有口径）
- counts() 新增 importedExercise 计数；clearAll/importAll/exportAll 覆盖新表
- frequentFoodsForMeal(meal, limit):Promise<{food:Food,count:number}[]> 按该餐次历史次数排序（无历史回退全局常吃）

## 原生契约
src/plugins/health.ts: HealthDay 同步新增上列字段；ReadRangeResult 新增 exercises:ImportedExerciseRaw[]
（字段同 ImportedExercise 但无 merged/ignored/syncedAt，date 由原生按逻辑日给）；
HealthDiagnostics.counts30 新增 exercise/distance/elevation/speed/heartRate/oxygen；
新增 latestByType:Record<string,string|null>（每类最近一条 ISO 时间）；
errors 键扩展同名。权限全集含 READ_EXERCISE/READ_DISTANCE/READ_ELEVATION_GAINED/READ_SPEED/
READ_EXERCISE_ROUTES/READ_HEART_RATE/READ_OXYGEN_SATURATION（+原有步数/活动热量/睡眠/历史）。
src/plugins/reminder.ts: 新增 saveFileFromPath({filename,mimeType,sourcePath}):Promise<{saved,cancelled,bytes?}>
原生从 sourcePath 文件流式复制到 SAF 目标，校验写入字节==源文件大小，不符 reject；
新增 getDeviceBrand():Promise<{brand:string,manufacturer:string,model:string}>（保活按品牌）。
旧 saveFile 保留但内部也必须校验非空（content 为空 reject）。

## Store 契约（src/store.ts，App.tsx 实现）
AppStore 新增：dayCompleted:boolean; toggleDayCompleted():Promise<void>;
importedToday:ImportedExercise[]; ignoreImported(id:string):Promise<void>;
healthGranted:string[]（已授予权限，供空状态区分未授权/无数据）。

## 导出交付契约（UI 路实现）
所有导出统一：先 Filesystem 写 Cache 文件并 stat 校验大小>0 且 JSON 可解析，
再 Reminder.saveFileFromPath SAF 保存（CSV 多文件逐个 SAF 保存或打包为单个含全部表的 zip 不可用时逐个保存，
交互一致：都是系统保存对话框）；失败 toast 明确报错。Markdown mime 用 text/markdown 避免 .md.txt；
文件名 riji-YYYYMMDD.md / riji-backup-YYYYMMDD.json / riji-csv-YYYYMMDD-<表>.csv。
自动备份同样校验。导入恢复入口与导出同级显眼（数据区首屏）。

## UI 一致性（Smith 补充，强制）
新板块（生命体征/锻炼导入/心率血氧）复用现有卡片/字号/间距/颜色/图标体系，不自创样式；
新数据融入既有流程：今日事实、睡眠详情、运动区、回顾洞察/趋势、日历圆点、导出互相打通，
同一数据各处口径一致；不做孤立新页面/入口堆叠。截图检查新旧并排不突兀，TEST 清单单列。

## 设置信息架构（Smith 补充，强制）
设置重整：同类集中分组——权限获取（Health Connect 含小米权限/使用情况访问/通知精确闹钟/保活）、
提醒与备份、数据（导出/导入恢复同级显眼/清空/计数）、其他；饮食目标+账本只在饮食目标入口。
组内行样式/开关/按钮/间距统一，组间层级清晰；诊断/保活/授权等散落入口归位对应组，
页面内只留与当前任务直接相关的入口。截图含设置页全长检查，TEST 清单写明重整结果。
设置形态：总设置与饮食目标设置均为全屏新页面（标题栏+返回，返回键回上一页），页面内分类分组；
记录类弹窗（记餐/反思等居中弹窗）维持既往定版不变。ui-click 更新设置打开/返回路径。
