# 日迹 Daymark

个人每日记录 App：饮食营养、睡眠、步数、体重、运动、重大事件、晚间反思、手机使用，
集中在一处复盘。本地优先，数据不出手机。

- 中文名：**日迹**（每日记录 + 生活轨迹）
- 英文名：Daymark
- 包名：`com.smith.riji`
- 当前版本：2.0.0（versionCode 7）

## 功能清单

- **今日**：核心三件与营养优先、快捷记录紧凑一行、今日事实六格
  （睡眠/步数/屏幕/体重/静息心率/血氧，标注来源）、晚间反思三问、
  完成今日记录真状态（落库可撤销）、复制昨天整天/单餐。
- **饮食**：内置 37 种常见食物 + 自定义食物（搜索/分类/常吃排序/最近份量），
  营养快照落库；餐模板一键加入；目标双模式（自定义 g/kg 倍数 / 增肌·减脂·维持
  系统推荐，计划带生效版本，历史不改写）；运动消耗双账本只选一种
  （自适应反推真实消耗 / 静态净消耗打折计入，额外热量优先加碳水）。
- **运动**：力量（部位/动作/组数×次数×负重、训练模板、复制上次同部位、
  动作历史趋势）、有氧（爬楼/跑步/快走/骑行/自定义）。
- **健康与屏幕**：Health Connect 读睡眠/步数/活动热量/锻炼/距离/爬升/
  速度/路线摘要/心率/血氧（小米运动健康十项，手表优先去重、导入锻炼可忽略/恢复、
  诊断页十类计数与最近时间）；UsageStats 屏幕时间快照；晚间提醒
  （精确闹钟 + 开机重排 + 按品牌保活清单）；备份周期提醒与一键导出。
- **设置**：全屏页面（非弹窗），按权限获取/提醒与备份/数据/其他分组；
  饮食目标同样全屏页；导出统一 Cache 校验 + SAF 保存，导入恢复与导出同级。
- **日历**：翻月、六色标记点两行排布与图例、摘要点开全天详情（可删条目）、月统计。
- **回顾**：洞察人话结论置顶（蛋白最弱餐次/睡眠-屏幕/容量趋势/最完整日，
  本地规则带样本护栏）；周/月/年汇总（营养达标按各日当时计划、平均摄入/蛋白、体重变化、
  睡眠/步数/屏幕均值与趋势、记录完整度）；相关性预设 4 对
  （近一年、样本满 30 天才显示、文案只说「可能有关」）；
  上月今日/去年今日；全文搜索 + 事件标签筛选。
- **数据**：本地 SQLite；导出 JSON 全量备份（schema v6，导入兼容 v1–v5）/
  Markdown 日档案（区间洞察 + 一天叙事）/ CSV 分表；导入校验后事务覆盖；清空保留内置食物。
  个人档案与记录只存本地，不进代码仓库。

## 技术栈与选型理由

React + TypeScript + Vite 做界面，Capacitor 打包安卓。浅色暖纸黄、
居中弹窗、矢量线条图标。

- **本地 SQLite**：自写 Capacitor 插件 `RijiDb`（Java + Android SQLiteOpenHelper，
  通用 exec/query/execBatch），TS 仓库层跑同一套 SQL。选自写而非社区插件：
  零新增原生依赖、接口最小、行为可控；网页开发与自动测试用 sql.js
  （真实 SQLite WASM）驱动同一仓库层，测试即真库。饮食日志存营养快照，
  改食物库不改写历史。schema 版本化迁移（当前 v6）。
- **Health Connect**：自写 Kotlin 插件 + 官方 `connect-client:1.1.0-alpha12`
  （1.1.0 正式版要求 AGP 8.9.1+ 与 compileSdk 36，升级工具链后再换）。
  读步数/活动热量/睡眠/锻炼/距离/爬升/速度/路线/心率/血氧（含历史权限），步数与热量走 aggregate
  聚合接口防多数据源翻倍；睡眠按结束日归属，分期原样带回。
  设置里有诊断页，列出数据源与原始记录，用于真机核对华为数据粒度。
- **UsageStats / 提醒**：自写原生插件读前台使用时长并每日快照落库
  （系统只留有限历史）；提醒用 AlarmManager 精确闹钟（无权限自动降级），
  开机接收器重排。
- **分析纯函数**：目标双模式/双账本（`data/goals.ts`）、趋势汇总与相关性
  （`data/trends.ts`）、搜索（`data/search.ts`）、模板/历史（`data/history.ts`）
  全部本地纯函数 + 单测，不联网、不上传。
- **导出/导入**：JSON 全量（schema 版本 + 校验后事务导入）、Markdown 日档案、
  CSV 分表；原生经 Filesystem/Share/SAF 保存，导入用文件选择。
- **快捷方式**：长按图标「记一餐 / 记体重」，深链 `riji://meal|weight` 直达弹窗。

## 工程结构

```
app/
├── index.html               网页入口（标题「日迹」）
├── capacitor.config.ts      Capacitor 配置（包名、应用名、背景色）
├── assets/                  图标源文件（SVG + 512 PNG）
├── src/
│   ├── main.tsx             React 入口
│   ├── App.tsx              状态集中管理 + 底部三页签 + 健康/屏幕同步
│   ├── store.ts             全局状态接口
│   ├── styles.css           全部样式，设计变量在 :root
│   ├── data/                数据层：types/driver/schema/repo/aggregate/exporters
│   │                        goals（目标双模式/双账本）trends/search/history/screen
│   ├── plugins/             原生插件 TS 桥：db/health/usage/reminder
│   ├── components/          Icon / DayChart / Sheets / DetailSheets / SettingsSheet
│   └── pages/               Today / Calendar / Review
├── tests/                   data/goals/stage3/insights 单测 + ui-click.mjs（自动点击+截图）
├── test-artifacts/          排版截图（412dp / 字体放大模拟）
├── TEST-1.2.0.md            1.2.0 测试清单（测了什么/结果/没测什么）
└── android/                 Capacitor 安卓工程
    └── app/src/main/java/com/smith/riji/
        ├── MainActivity.java        注册原生插件
        ├── RijiDbPlugin.java        SQLite 插件
        ├── HealthConnectPlugin.kt   Health Connect 插件
        ├── UsageStatsPlugin.java    屏幕时间插件
        └── ReminderPlugin.java      晚间提醒插件（+开机接收器）
```

## 本地开发（网页预览）

需要 Node 20+：

```bash
npm install        # 国内可用镜像：npm install --registry=https://registry.npmmirror.com
npm run dev        # 浏览器预览（数据存 localStorage 的 sql.js 库）
npm run build      # 类型检查 + 打包到 dist/
npm test           # 单测（vitest：数据/目标/趋势搜索模板）
npm run test:ui    # 界面自动点击 412dp + 截图（headless Chromium）
```

## 构建安卓 APK

需要 JDK 21（Capacitor 7 要求）+ Android SDK（platform-tools、platforms;android-35、build-tools;35.0.1）。
本机工具链装在 `~/workspace/tools/`，台账见 `~/workspace/tools/TOOLCHAIN.md`。

```bash
export JAVA_HOME=~/workspace/tools/jdk21
export ANDROID_HOME=~/workspace/tools/android-sdk
export GRADLE_USER_HOME=~/workspace/tools/gradle-home
export GRADLE_OPTS="-Djava.net.preferIPv4Stack=true -Xmx512m"
npm run cap:sync              # 网页构建 + 同步到安卓工程
# sql.js 的 wasm 仅网页/测试用，原生不加载，可从 APK 剔除省体积：
rm -f android/app/src/main/assets/public/assets/sql-wasm*.wasm
cd android
~/workspace/tools/gradle-8.11.1/bin/gradle assembleDebug -x lintVitalAnalyzeDebug --no-daemon -Dorg.gradle.workers.max=2
# APK 产物：android/app/build/outputs/apk/debug/app-debug.apk
```

注意：本机沙箱限制 Gradle daemon 子进程联网，依赖需先预下载到
`~/workspace/tools/maven-local` 本地仓库离线解析（详见台账）。
在普通电脑上装好 Android Studio 后，`./gradlew assembleDebug` 可直接联网构建。

## 版本记录

1. 0.1.0：工程骨架，界面组件化 + 可安装 APK（示例数据）
2. 0.2.0：本地数据层 + Health Connect + 导出/导入做真，示例清零
3. 1.0.0：真机反馈修复（健康同步/UsageStats/内置食物/界面）、
   饮食目标双模式与双账本、晚间提醒与备份提醒、回顾趋势与相关性、
   全文搜索与标签筛选、上月今日、训练/餐模板与动作历史
4. 1.1.0：真机测试问题逐项修复（目标默认生效/屏幕应用名/食物编辑弹窗/
   诊断换行/逐层返回/完整度七项等）、设置重组（目标独立页推荐方案在前+
   高级折叠+切换预览，总设置分权限/提醒备份/数据/其他）、回顾洞察人话
   结论条与一天叙事（本地规则，含 Markdown 导出叙事段）
5. 1.2.0：删睡眠/步数详情数据源行、营养进度四项两行排版、洞察置顶与
   本年回顾、今日档案叙事、Markdown 区间洞察。
