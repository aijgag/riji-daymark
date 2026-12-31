# 日迹 0.2.0 测试清单

日期：2026-12-30 · APK：`riji-0.2.0-debug.apk`（6.1 MB，versionCode 2）
环境说明：本机无 KVM，安卓模拟器不可用；界面测试用 headless Chromium（412dp 宽），
数据层用 sql.js 真实 SQLite 跑与原生相同的 SQL，原生代码经 Gradle 真实编译打包。

## 测了什么 / 结果

### 数据层（`npm test`，vitest，7/7 通过）
- 空库起步：计数全零、默认目标、食物库为空 ✓
- 记餐营养快照：改食物库不改写历史条目；lastGrams 回写 ✓
- 体重同日覆盖；事件/反思/力量/有氧增删改 ✓
- **导出 → 清空 → 导入往返**：导入后再次导出，tables 与原导出 deep equal ✓
- 非法导入（app 不符/版本不符/体重日期重复）抛错且现有数据不变 ✓
- Markdown 按日档案、CSV 分表（8 表）与引号/逗号/换行转义 ✓
- 聚合纯函数：完整度、移动平均（null 处理）✓

### 界面交互自动点击（`node tests/ui-click.mjs`，68/68 通过）
- 空状态无任何示例数字；自定义食物→记餐→营养环更新；每餐条目删除 ✓
- 体重记录与曲线；事件；反思保存；力量；有氧 ✓
- 未授权 Health Connect 时授权引导；屏幕使用空状态（本版不做 UsageStats）✓
- 日历摘要+全天详细；回顾完整度；去年今日空状态 ✓
- 设置：目标编辑、诊断页有内容、导出 JSON 无崩溃 ✓
- 清空所有数据（输入「清空」确认）后事件/体重消失 ✓
- 导入二次确认覆盖；复制昨天同一餐做真 ✓
- 412dp 与字体放大一档模拟（317 有效宽）无横向溢出；无控制台错误 ✓
- 截图存 `test-artifacts/`（today-empty-412 / today-412 / today-font130），已人工看图：
  排版无乱行、快捷顺序正确、提醒卡状态切换正确 ✓

### Simon 意见采纳项（逐项，均有自动断言）
1. 提醒卡动态化：真实时间显示；`nextAction` 纯函数 9 场景；记完/复制完午餐后
   立刻切到下一件（体重），不再提醒记午餐 ✓
2. 快捷记录固定顺序：早餐、午餐、晚餐、加餐、力量、有氧、事件、体重 ✓
3. 添加食物不预选第一项；份量+「添加」吸底固定，412 高度视口下
   elementFromPoint 验证首屏可见可点、不被底栏遮 ✓
4. 反思三栏全空保存被拦截（toast「至少写一栏」，不落库不关弹窗）✓
5. 日历圆点五色分类 + 图例（只列类别名）；回顾本周/本月未来日期不画柱、
   置灰、不可点 ✓
6. 键盘聚焦隐藏底部导航、失焦恢复 ✓；力量弹窗底部「收起」入口 ✓；
   日历「X 月统计」卡（记录天数/营养日均/睡眠均值/训练次数，真实数据）✓
7. 未新增提示性文字/副标题/引导；未做极简模式 ✓（grep + 人工核对）

### 打包验包（aapt2）
- 包名 `com.smith.riji`、versionName 0.2.0、versionCode 2、应用名「日迹」✓
- Health Connect 四权限声明：READ_STEPS / READ_ACTIVE_CALORIES_BURNED /
  READ_SLEEP / READ_HEALTH_DATA_HISTORY ✓
- VIEW_PERMISSION_USAGE + HEALTH_PERMISSIONS intent（系统列表可关联的前提）✓
- `riji://` 深链与 `android.app.shortcuts` 元数据在包内 ✓
- 图标资源 15 个 mipmap；sql.js wasm 已从 APK 剔除（原生不加载）✓
- Gradle `assembleDebug` 成功（跳过 lintVitalAnalyzeDebug，同 0.1.0）✓

## 没测什么（如实标注，需 GT6 真机）
- 真机安装拦截（realme 纯净模式/安装来源授权）——未测
- 日迹是否出现在系统 Health Connect 应用列表、授权流程能否走通——未测
  （声明与 intent 已验，列表出现与否只能真机确认）
- 华为运动健康写入的睡眠是否含分期、步数/热量真实粒度与数据源构成——未测，
  诊断页已备（设置 → Health Connect 诊断，原样列出 origins 与原始记录）
- 原生 SQLite 杀进程重开数据还在——未测（TS 层 SQL 与事务已用真 SQLite 验证，
  原生插件经编译；落库持久性待真机记一餐后杀进程验证）
- 原生导出 Share 分享、导入文件选择、长按快捷方式深链——未测（网页降级路径已测）
- realme 后台冻结对同步/提醒的影响——未测（提醒本版未做，下一版）
- 系统字体放大为有效宽度模拟，非真机 textZoom 实测

## 已知取舍
- Health Connect 用 `connect-client:1.1.0-alpha12`：1.1.0 正式版要求
  AGP 8.9.1+ 与 compileSdk 36，当前工具链 AGP 8.7.2/compileSdk 35；
  alpha12 的 aggregate/权限 API 与正式版一致（仅参数名 timeRangeSlicer 差异已适配）。
  minSdk 由 23 升到 26（connect-client 要求；GT6 为 Android 14+，无影响）。
- 屏幕使用（UsageStats）本版空状态，下一版做；晚间提醒下一版。
- 饮食目标为可编辑默认值（2100/150/230/60/30），双模式目标下一阶段。
