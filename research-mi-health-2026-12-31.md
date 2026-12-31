# 小米运动健康数据通路调研：与华为对比

> **更正（2026-12-31，Smith 手机实测）**：国内版小米运动健康支持向 Health Connect 写入 10 项数据——活动 7 项（步数、锻炼、锻炼路线、距离、爬升高度、速度、运动消耗的卡路里）、生命体征 2 项（心率、血氧饱和度）、睡眠 1 项。本文「中国区入口未查证」「血氧/心率拿不到」的结论已被实测推翻：入口已确认，心率与血氧在写入清单内；实际写入频率与粒度待小米手表真实数据验证。Smith 已决定下一版直接尝试集成全部 10 项，实现要求见 `FEEDBACK-1.3.0-FOR-NEXT.md` 小米章节。下文保留调研原文供参考，与本更正冲突处以更正为准。

日期：2026-12-31
问题：Smith 的「日迹」需要手表健康数据（睡眠分期、步数、活动热量、心率、血氧、体重、运动记录）。现用华为手表 + 华为运动健康，华为 Health Kit 个人申请基本下不来，靠 Health Connect 中转且数据有限。换小米手表 / 小米运动健康会不会更好？

标注约定：【官方】= 厂商官方文档/产品页/隐私声明确认；【社区】= 第三方应用文档、开发者实测、论坛说法，未经官方确认；【未查证】= 本次调研没找到可靠证据。

## 结论先行

1. **小米在 Health Connect 这条路上确实比华为友好**：Mi Fitness 官方支持把数据写入 Health Connect【官方】，且写入的睡眠带深睡/浅睡/REM 分期【社区多源一致】。华为运动健康是否官方直写 Health Connect 至今说法冲突（见第 4 节），多数情况下要靠第三方桥接 App。
2. **但小米也没有公开健康 API**：小米健康云开放平台官方写明「只对小米生态链企业及合作伙伴正式开放」【官方】，个人开发者同样申请不到。换小米买到的是 Health Connect 通路，不是 API 通路。
3. **经 Health Connect 能稳定拿到的**：步数、距离、活动热量、带分期的睡眠、运动记录（含轨迹）、体重。**拿不到或不可靠的**：全天连续心率（只有运动期间心率较确定）、静息心率、血氧、HRV、压力、呼吸频率、VO2max、皮肤温度——这些要么小米不写，要么各来源说法冲突。
4. **中国区是最大不确定项**：Health Connect 入口的证据几乎都来自国际版 Mi Fitness（Google Play 版，包名 `com.xiaomi.wearable`）；国内版小米运动健康（包名 `com.mi.health`）在国行手机上是否有这个入口，本次未查到官方确认【未查证】。买表之前必须先在 GT6 上装国内版验证入口存在。
5. **建议**：如果只为数据通路换表，先验证第 4 条，再考虑；能多拿到的是「带分期的睡眠 + 运动记录 + 体重」的官方直写，省掉华为那边的桥接不确定性；血氧、压力、连续心率这些细数据，换小米依然拿不到，不要为它们换。

## 1. 小米运动健康 → Health Connect

### 是否支持

支持【官方】。证据：

- 小米海外官网 Xiaomi Watch S4 产品页写明「Now supporting Health Connect」：https://www.mi.com/sg/product/xiaomi-watch-s4/
- Mi Fitness 的 Google Play 上架信息列有 Health Connect 权限，说明为「Synchronize your fitness and health data to Google Health Connect」【社区转述商店页】。
- 开启路径（国际版）：Mi Fitness → 我的（Profile）→ 第三方数据（Third-party data）→ Health Connect → 连接并授权写入；前提是先打开云同步（Profile → App settings → Sync with the cloud）【社区多源一致】。参考：https://health2ai.app/en/conectar 、https://tadapp.eu/en/blog/xiaomi-steps-health-connect

### 写入的数据类型与粒度

最权威的一份清单来自 Google Health 帮助页对 Mi Fitness 的说明（该页为镜像站转载，内容为 Google 官方帮助文本）【官方文本/镜像转载】：https://support.394826.com/googlehealth/answer/14236613

明确写入的：

| 数据 | 粒度/备注 |
|---|---|
| 步数、距离、活动热量 | 总量型；分时（小时/分钟级）距离与热量明确不共享 |
| 睡眠 | 时长 + 分期 + 作息时间；社区实测分期含浅睡/深睡/REM【社区】https://askvora.com/wearables/compatibility 、https://sahha.ai/integrations/xiaomi/ |
| 运动记录 | 运动时段汇总 + 轨迹地图；运动期间心率随运动记录写入 |
| 体重等身体测量 | 有记录才写（如配小米体脂秤或手动记） |

明确不共享的（Google 帮助页原文列出）：HRV、呼吸频率、血氧（SpO2）、皮肤温度、运动时段之外的心率、VO2max、心电等健康警报。

说法冲突、需实测的：

- **静息心率**：Sahha 的集成文档称可经 Health Connect 拿到；FITA 的兼容表称拿不到。https://fita.fit/xiaomi-mi-band-apple-health-health-connect
- **全天心率采样**：FitMesh 称「型号相关、可能有」；Google 帮助页明确说运动外心率不共享。以 Google 的说法为准更稳妥：按「只有运动心率」预期。
- **压力**：Health Connect 本身没有压力这一标准数据类型，小米压力值无法经此通路传递【社区】。多个非官方同步工具也明确标注压力只能本地存档。

### 地区、版本、机型限制

- **版本**：证据集中在国际版 Mi Fitness（`com.xiaomi.wearable`，Google Play 分发）。国内版小米运动健康是另一个包名 `com.mi.health`【社区】https://github.com/hao1196561270/MiFitnessAdAway 。国内版「我的 → 设置 → 三方数据管理」里已知有 Strava 等入口【社区】，但是否有 Health Connect 入口，未查到官方或可靠实测确认【未查证】。
- **手机环境**：Health Connect 需要 Google Play 服务环境（Android 14+ 系统内置，旧版本靠 Play 商店安装）。国行 GT6 上 Health Connect 的可用状态以 Smith 已连接的现状为准；小米国内版是否愿意往里写是另一回事。
- **机型**：小米手环 8/9/10、Xiaomi Watch S3/S4、Watch 2 Pro、Redmi Watch 等用 Mi Fitness 配对的设备均有社区报告可同步【社区】。老设备走 Zepp Life（原小米运动）的，商店页未提 Health Connect，直连未验证，一般要绕道 Google Fit，而 Google Fit API 2026 年底停服【社区】。
- **账号地区**：小米账号分中国区与国际区，云端数据按区隔离（非官方工具均需选 region）【社区】。国际版 App + 中国区账号能否正常用 Health Connect，未查证。

### 同步时效

非实时。链路是「手表 → 蓝牙同步到 Mi Fitness → 写入 Health Connect」，Mi Fitness 被系统杀后台时同步就停；社区经验是打开 App 后数分钟内出现，睡眠数据早上同步后还要等一两个小时处理【社区】。对「日迹」这种日级记录足够，对实时心率类功能不够。

## 2. 小米开放平台健康 API

**没有面向个人开发者的健康数据 API**【官方+社区一致】。

- 小米健康云开放平台（Mi Health Cloud）官方 SDK 文档原文：「现阶段本产品只对小米生态链企业及合作伙伴正式开放。」【官方】https://dev.mi.com/docs/micloud/health/ios_sdk/ 该平台年代久远（文档还写着 iOS 5.0、Android 2.2），属于遗留的合作伙伴通道，不是新应用能申请的路。
- 多个第三方集成商（Sahha、Anpheros、OpenHealthSync）的结论一致：「Xiaomi publishes no public health API」，唯一正规通路是手机端 Health Connect / Apple Health【社区】。https://openhealthsync.com/docs/connectors/sources 、https://developers.anpheros.com/guides/xiaomi-mi-band-api
- 小米开放平台上能个人申请的是账号登录、推送、IoT 设备控制等能力，没有健康数据读取这一项【社区，未见反例】。

也就是说：小米和华为在「API 申请」上对个人都不友好，区别只在 Health Connect 直写这一条。

## 3. 官方数据导出与其它通道

### 官方导出（正规）

有【官方】。小米账号隐私中心可申请下载 Mi Fitness 云端数据副本：account.xiaomi.com → 隐私（Privacy）→ 管理您的数据（Manage Your Data）→ 小米运动健康（Mi Fitness）→ 下载，绑定邮箱提交申请，处理完邮件通知。小米信任中心隐私白皮书也写明可在隐私中心下载数据副本【官方】：https://trust.mi.com/docs/iot-privacy-white-paper-global/5/1

社区实测的导出包情况【社区】https://www.fitconverter.com/convert/export/xiaomi.html 、https://linux.do/t/topic/2291318 ：

- 压缩包内是 CSV 文件，含运动记录（时长、配速、距离、热量）和分钟级健身细节数据（心率、步数等按分钟聚合）；
- **没有 GPS 轨迹**，步频等字段稀疏；
- 申请后等待数小时（有下午申请、晚上收到的例子），不是即时导出；
- 适合做历史数据一次性导入/存档，不适合日常自动同步。

### 其它正规通道

- **Strava / Suunto 同步**【官方】：Mi Fitness 可把运动记录同步到 Strava、Suunto，「日迹」若接 Strava API 能拿到运动记录，但拿不到睡眠步数等日常数据，且多一层第三方账号依赖。
- **Apple Health**【官方】：iOS 版 Mi Fitness 可写 Apple Health，但与 Smith 的安卓场景无关；且社区报告 iOS 写入的睡眠只有卧床时段、无分期【社区】。

### 非官方逆向方案（不推荐，仅说明存在）

社区有多个开源工具逆向小米云私有接口（如 hlth.io.mi.com），用小米账号登录态（passToken）拉取步数、心率采样、睡眠分期、血氧、压力、运动、体重等全量数据，粒度比 Health Connect 细得多。风险：passToken 是账号级凭据，泄露等于整个小米账号失守；接口非公开，随时可能因小米改版失效；违反用户协议的灰色地带。**不建议「日迹」依赖这条路**，最多作为 Smith 个人一次性导出历史数据的临时手段，且凭据绝不能进聊天或代码仓库。

## 4. 与华为对比

### 华为运动健康 → Health Connect

说法冲突，需以 Smith 真机现状为准：

- 多数第三方集成商（FitMesh、Anpheros、GoVida，2026 年下半年更新）称华为运动健康**不官方直写** Health Connect，常规做法是装第三方桥接 App（如付费的 Health Sync）中转【社区】。https://www.fitmesh.fit/en/blog/huawei-health-health-connect-sync 、https://govida.io/faqs/how-to-connect-huawei-health-to-health-connect/
- 但 Penng 引述华为 2026 年 9 月更新的隐私声明，称华为运动健康「可以将健身与睡眠数据共享到 Android 设备的 Health Connect」，入口在「我的 → 隐私管理 → 数据共享与授权」【社区引述官方声明】。https://www.penng.ai/news/huawei-health-health-connect
- 国内也有用户报告在 vivo 手机上华为运动健康开授权后，Health Connect 里出现步数、心率、睡眠、血氧记录【社区单例】。https://blog.devlabs.cc/2026/10/10/2026-10-10-huawei-health-webhook-pipeline/

综合判断：华为可能在较新版本加入了 Health Connect 共享，但覆盖的地区、版本、数据类型没有清晰官方文档，社区实测互相矛盾。Smith 2026-12-30 已把华为运动健康连上 Health Connect，实际到达的数据类型和睡眠分期粒度，2026-12-31/2027-01-01 的复查结果就是最直接的证据——如果睡眠分期已经能到，华为这条路的短板就比传闻小。

### 华为 Health Service Kit（Health Kit）个人申请

【官方】华为开发者文档把数据分两级：基础数据（步数、热量、距离等日常活动）个人与企业均可申请；高阶数据（睡眠分期、心率/HRV、血氧、血压、压力、体温等）「暂不对个人开发者开放，如需使用请使用企业账号重新注册并申请权限」。https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/health-permission-description

【社区/官方问答】个人开发者申请基础数据还需应用已上架华为应用市场、无信用不良记录；测试阶段限 100 位用户，正式权限需另行验证。企业申请高阶数据有注册资本与成立年限门槛（社区说法：基础 ≥50 万、高阶 ≥500 万且成立满一年，未经官方文档核实）。https://developer.huawei.com/consumer/cn/forum/topic/0204229857440814162

对「日迹」而言：最想要的睡眠分期、心率、血氧、压力恰好全在高阶一栏，个人主体基本无解，这与 Smith 已知情况一致。

### 哪条路对个人应用更友好

| 通路 | 小米 | 华为 |
|---|---|---|
| 官方健康 API（个人） | 无，生态链/合作伙伴限定 | 有，但高阶数据不对个人开放，基础数据也要上架+审核 |
| Health Connect 直写 | 官方支持（国际版证据充分），睡眠带分期 | 说法冲突，可能新版才有，无清晰文档 |
| 官方数据导出 | 隐私中心申请 CSV 包，分钟级，无 GPS | 隐私中心可申请导出（社区报告），需解析工具 |
| 桥接 App 中转 | 不需要 | 常见做法（Health Sync 等，付费） |

结论：**小米的 Health Connect 通路对个人应用更友好、更确定**；华为的优势只在 API 体系存在（但个人用不上高阶部分）。两家都不给个人开发者细粒度全量数据。

## 5. 建议

### 值不值得为数据通路换小米手表

**有条件值得，先验证再买。** 换小米能多拿到的（前提是国内环境入口可用）：

- 带深睡/浅睡/REM 分期的睡眠，官方直写 Health Connect，不依赖桥接 App；
- 运动记录（含轨迹）与体重直写；
- 步数、距离、活动热量稳定直写。

仍然拿不到的：全天连续心率、静息心率（存疑）、血氧、HRV、压力、呼吸频率、VO2max、睡眠评分等厂商私有指标。**如果 Smith 换表的动机是血氧/压力/连续心率，换小米解决不了，不要换。**

买之前两步验证（零成本）：

1. 在 GT6 上装国内版小米运动健康（不用配对设备），看「我的 → 设置 → 三方数据管理」里有没有 Health Connect 入口。没有入口，整条通路在国内环境就不成立，结论直接翻转。
2. 先看 2026-12-31/2027-01-01 华为数据复查结果：如果华为经 Health Connect 已经能给睡眠分期，换小米的增量只剩确定性，未必值一块表的钱。

若验证通过且决定换，优先选 Mi Fitness 配对的近期型号（手环 9/10、Watch S4 一类），避开走 Zepp Life 的老设备；并预期同步是「打开 App 后数分钟」级别，不是实时。

### 「日迹」侧适配（若接入小米数据）

- **dataOrigin 识别**：把 `com.xiaomi.wearable`（国际版）和 `com.mi.health`（国内版）加入手表源优先名单，与现有华为源并列；诊断页友好名显示「小米运动健康」。注意 Zepp Life（`com.xiaomi.hm.health`）若出现也应识别，但该包名本次未核实【未查证】。
- **去重**：小米步数/热量与手机源、华为源可能同时存在，沿用现有「优先源有正数就用它、多源不相加」规则；运动记录与手动记录按时间重叠去重。
- **睡眠分期映射**：Health Connect 睡眠分期阶段（浅/深/REM/清醒）已有字段，小米写入后直接可用；注意小米分期可能以多段 session 形式写入，需合并同一夜的片段（社区报告 Zepp 有此现象，小米是否如此未查证）。
- **权限增补**：若要读运动记录与体重，需在 Health Connect 权限申请里加 Exercise、Weight 等类型；心率权限可保留但预期只有运动心率。
- **历史数据**：Health Connect 默认只给授权前 30 天（历史权限另申请）；小米更早的历史可用官方导出 CSV 一次性导入补齐，可考虑给「日迹」加一个小米导出包导入器（分钟级数据聚合到日级即可）。

## 未查证清单

- 国内版小米运动健康（`com.mi.health`）在国行手机上是否有 Health Connect 入口——本次调研最大的未决项，需真机验证。
- 中国区小米账号 + 国际版 Mi Fitness 的组合是否可用。
- 小米写入 Health Connect 的静息心率、全天心率到底有没有（来源冲突）。
- 小米睡眠分期写入 Health Connect 的具体片段形态（单 session 还是多段）。
- 华为企业申请 Health Kit 的注册资本/年限门槛数字（仅社区说法）。
- Zepp Life 的确切包名。

## 主要来源

官方：
- 小米 Watch S4 产品页（Health Connect 支持）：https://www.mi.com/sg/product/xiaomi-watch-s4/
- 小米健康云开放平台 iOS SDK 指南（生态链限定）：https://dev.mi.com/docs/micloud/health/ios_sdk/
- 小米信任中心隐私白皮书（数据副本下载）：https://trust.mi.com/docs/iot-privacy-white-paper-global/5/1
- 华为 Health Service Kit 开放数据总览（基础/高阶分级）：https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/health-permission-description
- Google Health 帮助页 Mi Fitness 数据清单（镜像转载）：https://support.394826.com/googlehealth/answer/14236613

社区/第三方：
- FitMesh 小米/华米 Health Connect 指南：https://www.fitmesh.fit/en/blog/xiaomi-amazfit-health-connect-data-dashboard
- FitMesh 华为 Health Connect 说明：https://www.fitmesh.fit/en/blog/huawei-health-health-connect-sync
- Penng 华为隐私声明引述：https://www.penng.ai/news/huawei-health-health-connect
- FITA 小米兼容表：https://fita.fit/xiaomi-mi-band-apple-health-health-connect
- Sahha 小米集成文档：https://sahha.ai/integrations/xiaomi/
- OpenHealthSync 来源清单（小米无公开 API）：https://openhealthsync.com/docs/connectors/sources
- Anpheros 小米/华为 API 指南：https://developers.anpheros.com/guides/xiaomi-mi-band-api 、https://developers.anpheros.com/guides/huawei-health-api
- 小米官方导出实测：https://www.fitconverter.com/convert/export/xiaomi.html
- 华为开发者问答（个人开发者资质）：https://developer.huawei.com/consumer/cn/forum/topic/0204229857440814162
