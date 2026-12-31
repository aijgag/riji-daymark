/**
 * 屏幕时间分类与聚合（纯函数，可单测）。
 * 预置常见 App 包名 → 分类；用户改归属存 app_categories，优先于预置。
 * 未知 App 归「其他」，不编造。
 */
import { SCREEN_CATEGORIES, type ScreenAppUsage, type ScreenCategory } from './types';

export const PRESET_APP_CATEGORIES: Record<string, ScreenCategory> = {
  // 学习
  'com.duolingo': '学习',
  'cn.com.open.mooc': '学习',
  'com.netease.edu.ucmooc': '学习',
  'com.shanbay.words': '学习',
  'com.eusoft.eudic': '学习',
  'com.ichi2.anki': '学习',
  'org.wikipedia': '学习',
  'com.zhihu.android': '学习',
  'com.tencent.weread': '学习',
  'com.dedao.juvenile': '学习',
  'com.luojilab.player': '学习',
  'com.ximalaya.ting.android': '学习',
  'com.ss.android.article.news': '学习',
  // 娱乐
  'com.ss.android.ugc.aweme': '娱乐',
  'com.smile.gifmaker': '娱乐',
  'tv.danmaku.bili': '娱乐',
  'com.tencent.qqlive': '娱乐',
  'com.qiyi.video': '娱乐',
  'com.youku.phone': '娱乐',
  'com.netease.cloudmusic': '娱乐',
  'com.tencent.qqmusic': '娱乐',
  'com.tencent.tmgp.sgame': '娱乐',
  'com.miHoYo.Yuanshen': '娱乐',
  'com.tencent.ig': '娱乐',
  'com.netease.hyxd': '娱乐',
  'com.xingin.xhs': '娱乐',
  // 社交
  'com.tencent.mm': '社交',
  'com.tencent.mobileqq': '社交',
  'com.sina.weibo': '社交',
  'com.alibaba.android.rimet': '社交',
  'com.ss.android.lark': '社交',
  'com.tencent.wework': '社交',
  'org.telegram.messenger': '社交',
  'com.whatsapp': '社交',
  'com.facebook.katana': '社交',
  'com.instagram.android': '社交',
  // 工具
  'com.android.chrome': '工具',
  'org.mozilla.firefox': '工具',
  'com.microsoft.emmx': '工具',
  'com.autonavi.minimap': '工具',
  'com.baidu.BaiduMap': '工具',
  'com.eg.android.AlipayGphone': '工具',
  'com.taobao.taobao': '工具',
  'com.jingdong.app.mall': '工具',
  'com.sankuai.meituan': '工具',
  'me.ele': '工具',
  'com.huawei.health': '工具',
  'com.heytap.health': '工具',
  'com.android.settings': '工具',
  'com.coloros.filemanager': '工具',
  'com.oplus.camera': '工具',
  'com.android.camera': '工具',
  'com.google.android.apps.photos': '工具',
  'com.microsoft.office.word': '工具',
  'cn.wps.moffice_eng': '工具',
  'com.youdao.note': '工具',
  'com.evernote': '工具',
  'com.ticktick.task': '工具',
  // 1.1.0 扩充：真机常见包（抖音/微信已在上，中国移动等补齐）
  'com.ss.android.ugc.aweme.lite': '娱乐',
  'com.ss.android.ugc.live': '娱乐',
  'com.kuaishou.nebula': '娱乐',
  'com.tencent.tmgp.pubgmhd': '娱乐',
  'com.tencent.tmgp.cf': '娱乐',
  'com.miHoYo.hkrpg': '娱乐',
  'com.netease.dwrg': '娱乐',
  'com.papegames.lysk.cn': '娱乐',
  'com.netease.sky': '娱乐',
  'com.dragon.read': '学习',
  'com.tencent.reading': '学习',
  'com.qidian.QDReader': '学习',
  'com.chaozh.iReaderFree': '学习',
  'com.ss.android.article.lite': '学习',
  'com.tencent.news': '学习',
  'com.netease.newsreader.activity': '学习',
  'com.tencent.karaoke': '娱乐',
  'com.tencent.wemeet.app': '社交',
  'com.tencent.tim': '社交',
  'com.laiwang.DingTalk': '社交',
  'com.sankuai.meituan.takeoutnew': '工具',
  'com.xunmeng.pinduoduo': '工具',
  'com.taobao.idlefish': '工具',
  'com.suning.mobile.ebuy': '工具',
  'com.greenpoint.android.mc10086.activity': '工具',
  'com.chinamobile.cmcc': '工具',
  'com.sinovatech.unicom.ui': '工具',
  'com.ct.client': '工具',
  'com.MobileTicket': '工具',
  'com.baidu.searchbox': '工具',
  'com.UCMobile': '工具',
  'com.quark.browser': '工具',
  'com.heytap.browser': '工具',
  'com.coloros.gallery3d': '工具',
  'com.oplus.gallery': '工具',
  'com.heytap.cloud': '工具',
  'com.coloros.weather2': '工具',
  'com.oplus.weather': '工具',
  'com.android.calendar': '工具',
  'com.coloros.calendar': '工具',
  'com.android.deskclock': '工具',
  'com.coloros.alarmclock': '工具',
  'com.tencent.android.qqdownloader': '工具',
  'com.icbc': '工具',
  'com.chinamworld.main': '工具',
  'com.ccb.start': '工具',
  'com.android.bankabc': '工具',
  'com.bankcomm.Bankcomm': '工具',
  'cmb.pb': '工具',
  'com.samsung.android.app.shealth': '工具',
};


/** 包名 → 中文应用名兜底：PackageManager 取不到（包可见性）或旧缓存存了包名时用。 */
export const PRESET_APP_LABELS: Record<string, string> = {
  'com.ss.android.ugc.aweme': '抖音',
  'com.ss.android.ugc.aweme.lite': '抖音极速版',
  'com.tencent.mm': '微信',
  'com.tencent.mobileqq': 'QQ',
  'com.tencent.tim': 'TIM',
  'com.greenpoint.android.mc10086.activity': '中国移动',
  'com.chinamobile.cmcc': '中国移动',
  'com.sinovatech.unicom.ui': '中国联通',
  'com.ct.client': '中国电信',
  'com.eg.android.AlipayGphone': '支付宝',
  'com.taobao.taobao': '淘宝',
  'com.xunmeng.pinduoduo': '拼多多',
  'com.jingdong.app.mall': '京东',
  'com.sankuai.meituan': '美团',
  'me.ele': '饿了么',
  'tv.danmaku.bili': '哔哩哔哩',
  'com.smile.gifmaker': '快手',
  'com.xingin.xhs': '小红书',
  'com.sina.weibo': '微博',
  'com.zhihu.android': '知乎',
  'com.autonavi.minimap': '高德地图',
  'com.baidu.BaiduMap': '百度地图',
  'com.huawei.health': '华为运动健康',
  'com.heytap.health': 'OPPO 健康',
  'com.tencent.qqlive': '腾讯视频',
  'com.qiyi.video': '爱奇艺',
  'com.youku.phone': '优酷',
  'com.netease.cloudmusic': '网易云音乐',
  'com.tencent.qqmusic': 'QQ音乐',
  'com.tencent.weread': '微信读书',
  'com.ss.android.article.news': '今日头条',
  'com.dragon.read': '番茄小说',
  'com.MobileTicket': '铁路12306',
  'com.android.chrome': 'Chrome',
  'com.android.settings': '设置',
  'com.coloros.filemanager': '文件管理',
  'com.oplus.camera': '相机',
  'com.android.camera': '相机',
  'com.alibaba.android.rimet': '钉钉',
  'com.ss.android.lark': '飞书',
  'com.tencent.wework': '企业微信',
  'com.tencent.tmgp.sgame': '王者荣耀',
  'com.miHoYo.Yuanshen': '原神',
  'com.ximalaya.ting.android': '喜马拉雅',
};

/** 显示名：已有中文名原样用；存的是包名时查兜底表，查不到才显示包名。 */
export function friendlyAppLabel(packageName: string, label: string): string {
  if (label && label !== packageName) return label;
  return PRESET_APP_LABELS[packageName] ?? label ?? packageName;
}

export function categorizeApp(
  packageName: string,
  overrides?: Map<string, ScreenCategory> | Record<string, ScreenCategory>,
): ScreenCategory {
  const o = overrides instanceof Map ? overrides.get(packageName) : overrides?.[packageName];
  if (o && SCREEN_CATEGORIES.includes(o)) return o;
  return PRESET_APP_CATEGORIES[packageName] ?? '其他';
}

/** 给原生返回的 App 用量套分类（用户归属优先），按分钟降序。 */
export function applyCategories(
  apps: { packageName: string; label: string; minutes: number }[],
  overrides?: Map<string, ScreenCategory>,
): ScreenAppUsage[] {
  return apps
    .filter((a) => a.minutes > 0)
    .map((a) => ({ ...a, label: friendlyAppLabel(a.packageName, a.label), category: categorizeApp(a.packageName, overrides) }))
    .sort((x, y) => y.minutes - x.minutes);
}

export function categoryTotals(
  apps: ScreenAppUsage[],
): { category: ScreenCategory; minutes: number }[] {
  const map = new Map<ScreenCategory, number>();
  for (const a of apps) map.set(a.category, (map.get(a.category) ?? 0) + a.minutes);
  return SCREEN_CATEGORIES
    .map((category) => ({ category, minutes: map.get(category) ?? 0 }))
    .filter((x) => x.minutes > 0)
    .sort((x, y) => y.minutes - x.minutes);
}

export const SCREEN_CATEGORY_COLORS: Record<ScreenCategory, string> = {
  学习: '#4b6827',
  娱乐: '#b0562a',
  社交: '#3557c9',
  工具: '#7a4d08',
  其他: '#9a9484',
};
