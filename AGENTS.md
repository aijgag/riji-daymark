# 日迹 Daymark 项目规则

## 技术栈
- React 19 + TypeScript + Vite 6 界面，Capacitor 7 打包安卓（包名 `com.smith.riji`）
- 本地 SQLite：自写 Capacitor 插件 `RijiDb`；网页/测试用 sql.js 跑同一仓库层
- Health Connect / UsageStats / 提醒：自写原生插件（Kotlin/Java，`android/app/src/main/java/com/smith/riji/`）
- 本地优先：不接云端、不接大模型 API，个人数据不出手机、不进仓库

## 目录结构
- `src/` 界面与数据层（`src/data/` 仓库/目标/洞察/导出，`src/components/`，`src/pages/`）
- `android/` Capacitor 安卓工程（Gradle wrapper 8.11.1）
- `tests/` vitest 单测 + `ui-click.mjs` 界面自动点击与截图
- 版本文档：`TEST-x.y.z.md`（测试清单）、`SPEC-*.md`、`FEEDBACK-*.md`

## 构建与测试命令
工具链在 `~/workspace/tools/`（台账见其 `TOOLCHAIN.md`），先设环境：
```bash
export JAVA_HOME=/home/hatch/workspace/tools/jdk21
export ANDROID_HOME=/home/hatch/workspace/tools/android-sdk
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
npm test            # vitest 单测
npm run test:ui     # 构建 + 界面自动点击/截图
npm run apk:debug   # cap sync + ./gradlew assembleDebug
```

## 交付标准（Smith 2026-12-30 定）
- 交付前四层自测：界面自动点击 / 原生逻辑单测 / 数据往返 / 验包，
  加多宽度排版截图（含字体放大）；附 `TEST-x.y.z.md` 清单，写明测了什么、结果、没测什么
- 没测过的功能不声称可用；示例数据与正式数据严格分开
- UI 全软件一套语言：浅色暖纸黄、居中弹窗（设置/饮食目标为全屏页）、矢量线图标、无提示文字
- 新功能先提建议、Smith 拍板后实施；已批准范围内的细节自行查成熟方案做到位

## 禁止事项
- 签名密钥（keystore/jks）、API Key、密码、个人数据（db/备份/导出）不进仓库
- 不清空 Smith 真机数据、不擅自改其权限与设置；真机测试记录用后删除
- 覆盖安装必须同包名、同签名、versionCode 递增，保数据迁移

## 发布与 GitHub 同步流程（Smith 2026-12-31 定）
1. Smith 提要求 → Muse 开发构建 → 跑完该跑的测试（单测/界面自动点击/数据往返/验包）与 lint 体检；
2. 打包前清理无用文件与未用资源（lint warning 逐项处理或说明保留理由）；
3. 交付 Smith 真机测试；他确认没问题并明确说同步 GitHub 时，才同步提交，未经他发话不推送；
4. GitHub 仓库只留必要文件（源码、构建配置、README、CHANGELOG、CI、测试代码）；过程文档（反馈/进度/调研/真机报告等）不进仓库，已进的删除。
