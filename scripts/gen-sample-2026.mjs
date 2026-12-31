/**
 * 生成 2026 全年示例数据包 riji-sample-2026.json（schemaVersion 5，可直接导入）。
 * 确定性伪随机（固定种子）：重跑结果一致。示例数据不进正式空库，仅供导入测试。
 * 用法：node scripts/gen-sample-2026.mjs
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

let seed = 20260101;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const between = (a, b) => a + rnd() * (b - a);
const r1 = (n) => Math.round(n * 10) / 10;
const ts = (d, h, m = 0) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h - 8, m);
const iso = (d, h, m = 0) => new Date(ts(d, h, m)).toISOString();
const dstr = (d) => d.toISOString().slice(0, 10);

// 每100g营养（与内置种子同口径的子集 + 1 个示例自定义食物）
const FOODS = [
  ['米饭（熟）','主食',116,3,26,0,1,200],['馒头','主食',223,7,47,1,2,100],['面条（熟）','主食',110,4,22,1,1,200],
  ['燕麦','主食',389,17,66,7,11,50],['全麦面包','主食',247,13,41,4,7,80],['红薯','主食',86,2,20,0,3,150],
  ['玉米','主食',112,4,19,2,3,150],['鸡蛋','肉蛋奶',144,13,1,10,0,100],['牛奶','肉蛋奶',54,3,5,3,0,250],
  ['无糖酸奶','肉蛋奶',62,4,5,3,0,150],['鸡胸肉（熟）','肉蛋奶',165,31,0,4,0,150],['瘦牛肉（生）','肉蛋奶',125,20,1,5,0,150],
  ['猪里脊（生）','肉蛋奶',143,20,1,7,0,150],['虾仁','肉蛋奶',93,19,1,1,0,120],['豆腐','肉蛋奶',82,8,4,4,1,150],
  ['豆浆','肉蛋奶',31,3,1,2,1,300],['大豆分离蛋白','肉蛋奶',360,90,2,1,0,40],['香蕉','蔬果',93,1,23,0,3,120],
  ['苹果','蔬果',53,0,14,0,2,180],['西兰花','蔬果',34,3,7,0,3,150],['菠菜','蔬果',23,3,4,0,2,150],
  ['番茄','蔬果',18,1,4,0,1,150],['花生','蔬果',567,26,16,49,9,20],['饺子','成品',240,9,30,9,2,200],
  ['包子','成品',227,7,36,6,2,150],['牛肉面','成品',110,6,15,3,1,400],['拿铁','成品',47,3,5,2,0,300],
  ['示例·家常炒菜','我的',120,6,8,7,2,200],
].map(([name, category, kcal, p, c, f, fib, serving]) => ({
  id: name.startsWith('示例') ? 'sample:家常炒菜' : `builtin:${name}`,
  name, category, kcal, p, c, f, fib, serving,
}));
const byName = Object.fromEntries(FOODS.map((f) => [f.name, f]));
const useCount = {}; const lastUsed = {};

const mealEntries = [], weights = [], events = [], reflections = [], strength = [], cardio = [], healthDays = [], screenDays = [];
let eid = 0;
const addMeal = (date, d, meal, hour, items, slot = null) => {
  for (const [name, grams] of items) {
    const f = byName[name]; const k = grams / 100;
    mealEntries.push({ id: `sample-meal-${++eid}`, date, meal, snackSlot: slot, foodId: f.id, foodName: name,
      grams: Math.round(grams), kcal: r1(f.kcal * k), p: r1(f.p * k), c: r1(f.c * k), f: r1(f.f * k), fib: r1(f.fib * k),
      createdAt: ts(d, hour, Math.floor(between(0, 50))) });
    useCount[name] = (useCount[name] ?? 0) + 1; lastUsed[name] = ts(d, hour);
  }
};
const BREAKFAST = [[['燕麦',50],['牛奶',250],['鸡蛋',100]],[['全麦面包',80],['鸡蛋',100],['拿铁',300]],
  [['包子',150],['豆浆',300]],[['红薯',150],['鸡蛋',50],['无糖酸奶',150]],[['馒头',100],['鸡蛋',100],['牛奶',250]]];
const LUNCH = [[['米饭（熟）',200],['鸡胸肉（熟）',150],['西兰花',150]],[['牛肉面',400],['鸡蛋',50]],
  [['米饭（熟）',220],['猪里脊（生）',120],['菠菜',150]],[['饺子',220],['番茄',150]],
  [['米饭（熟）',200],['豆腐',150],['示例·家常炒菜',180]],[['面条（熟）',250],['虾仁',120],['西兰花',100]]];
const DINNER = [[['米饭（熟）',180],['瘦牛肉（生）',130],['菠菜',150]],[['玉米',150],['鸡胸肉（熟）',120],['番茄',150]],
  [['米饭（熟）',200],['豆腐',150],['西兰花',150]],[['红薯',180],['虾仁',120],['菠菜',120]],
  [['面条（熟）',220],['示例·家常炒菜',200]],[['米饭（熟）',190],['猪里脊（生）',110],['西兰花',150]]];
const SNACK = [[['香蕉',120]],[['大豆分离蛋白',40]],[['苹果',180]],[['无糖酸奶',150]],[['花生',20]],[['拿铁',300]]];
const PARTS = [['胸','三头'],['背','二头'],['腿'],['肩','腹']];
const EX = { '胸':['卧推','上斜哑铃推举'], '三头':['绳索下压'], '背':['高位下拉','杠铃划船'], '二头':['哑铃弯举'],
  '腿':['深蹲','腿举'], '肩':['哑铃推举','侧平举'], '腹':['卷腹'] };
const EVENT_T = ['和朋友聚餐','加班到深夜','出差一天','家里来客人','体检','换季感冒','长途开车','公司团建','生日聚会','搬家整理','考试/汇报','旅行出发','旅行返程','看了一场球赛','大扫除'];
const Q1 = ['按计划完成了训练和工作','把拖了很久的事处理掉了','饮食控制得不错','早睡了一次','步数达标','学习了新东西','陪家人吃了饭'];
const Q2 = ['下午有点犯困','晚餐吃多了','屏幕时间偏长','训练状态一般','零食没忍住','睡得偏晚','蛋白还差一点'];
const Q3 = ['明天把蛋白补够','早点放下手机','训练前吃点东西','午餐多加一份菜','提前准备好早餐','周末安排一次长走','保持现在的节奏'];
const APPS = [['com.tencent.mm','微信','社交'],['com.ss.android.ugc.aweme','抖音','娱乐'],['com.xingin.xhs','小红书','娱乐'],
  ['com.tencent.weread','微信读书','学习'],['com.taobao.taobao','淘宝','工具'],['com.smith.riji','日迹','工具'],['com.netease.cloudmusic','网易云音乐','娱乐']];

let weight = 78.6; let partIdx = 0;
for (let i = 0; i < 365; i++) {
  const d = new Date(Date.UTC(2026, 0, 1 + i));
  const date = dstr(d); const dow = d.getUTCDay(); const weekend = dow === 0 || dow === 6;
  const gap = rnd() < 0.11; // 断记日：手动项全缺，自动项大多还在
  const feast = rnd() < 0.05;
  if (!gap) {
    if (rnd() < 0.84) addMeal(date, d, 'breakfast', 8, pick(BREAKFAST).map(([n, g]) => [n, g * between(0.85, 1.15)]));
    if (rnd() < 0.92) addMeal(date, d, 'lunch', 12, pick(LUNCH).map(([n, g]) => [n, g * between(0.85, feast ? 1.6 : 1.2)]));
    if (rnd() < 0.9) addMeal(date, d, 'dinner', 19, pick(DINNER).map(([n, g]) => [n, g * between(0.85, feast ? 1.5 : 1.2)]));
    if (rnd() < 0.38) addMeal(date, d, 'snack', pick([10, 15, 21]), pick(SNACK), pick(['morning', 'afternoon', 'evening']));
    if (i % 3 === 0 || rnd() < 0.15) {
      weight += (74.6 - weight) * 0.006 + between(-0.35, 0.35);
      weights.push({ id: `sample-weight-${date}`, date, kg: r1(weight), note: '' });
    }
    const trainDay = [1, 2, 4, 6].includes(dow) ? rnd() < 0.82 : rnd() < 0.12;
    if (trainDay) {
      const parts = PARTS[partIdx++ % PARTS.length];
      const prog = 1 + i / 365 * 0.25;
      strength.push({ id: `sample-strength-${date}`, date, parts,
        exercises: parts.flatMap((part) => EX[part].map((name) => ({ name, part,
          sets: [0, 1, 2].map((s) => ({ weightKg: name === '卷腹' ? null : Math.round(between(18, 62) * prog / 2.5) * 2.5,
            reps: Math.round(between(7, 13)) - (s === 2 ? 1 : 0) })) }))),
        createdAt: ts(d, 18, 30) });
    } else if (rnd() < 0.4) {
      const type = pick(['跑步', '快走', '骑行', '爬楼']);
      const minutes = Math.round(between(22, 55));
      cardio.push({ id: `sample-cardio-${date}`, date, type, minutes,
        distanceKm: type === '爬楼' ? null : r1(minutes * between(0.11, 0.17)),
        floors: type === '爬楼' ? Math.round(between(40, 90)) : null, createdAt: ts(d, 7, 20) });
    }
    if (rnd() < 0.26) events.push({ id: `sample-event-${date}`, date, time: `${String(Math.floor(between(9, 22))).padStart(2, '0')}:${pick(['00', '15', '30', '45'])}`,
      title: pick(EVENT_T), detail: '示例事件', tag: '', feeling: pick(['good', 'good', 'ok', 'ok', 'bad']) });
    if (rnd() < 0.68) {
      const feelingOnly = rnd() < 0.3;
      reflections.push({ date, q1: feelingOnly ? '' : pick(Q1), q2: feelingOnly ? '' : pick(Q2),
        q3: feelingOnly ? '' : pick(Q3), feeling: pick(['good', 'good', 'ok', 'ok', 'ok', 'bad']),
        updatedAt: ts(d, 22, Math.floor(between(0, 50))) });
    }
  }
  if (rnd() < 0.95) {
    const sleepMin = Math.round(between(370, 505) + (weekend ? 35 : 0));
    const wakeH = weekend ? between(7.5, 9) : between(6.3, 7.6);
    const end = new Date(ts(d, Math.floor(wakeH), Math.round((wakeH % 1) * 60)));
    const start = new Date(end.getTime() - (sleepMin + between(15, 45)) * 60000);
    const watch = rnd() < 0.88;
    const stages = []; let cur = start.getTime() + 12 * 60000;
    const stageNames = ['light', 'deep', 'light', 'rem', 'light', 'deep', 'light', 'rem'];
    for (const st of stageNames) {
      const dur = sleepMin / stageNames.length * between(0.6, 1.4) * 60000;
      stages.push({ stage: st, start: new Date(cur).toISOString(), end: new Date(cur + dur).toISOString() }); cur += dur;
    }
    healthDays.push({ date, steps: Math.round(between(3800, 14500) + (weekend ? 1200 : 0)),
      activeKcal: Math.round(between(180, 620)), sleepMinutes: sleepMin,
      sleepStart: start.toISOString(), sleepEnd: end.toISOString(), stages,
      stepsOrigin: watch ? 'com.huawei.health' : 'com.android.healthconnect.phone',
      activeOrigin: watch ? 'com.huawei.health' : 'com.android.healthconnect.phone',
      sleepOrigin: watch ? 'com.huawei.health' : 'com.android.healthconnect.phone',
      syncedAt: ts(d, 23, 0) });
  }
  if (rnd() < 0.93) {
    const total = Math.round(between(170, 520) + (weekend ? 60 : 0));
    let left = total;
    const apps = APPS.map(([packageName, label, category], idx) => {
      const minutes = idx === APPS.length - 1 ? Math.max(3, left) : Math.max(2, Math.round(total * between(0.04, 0.3)));
      left -= minutes; return { packageName, label, category, minutes };
    });
    const hours = Array.from({ length: 24 }, (_, h) => {
      const w = h >= 7 && h <= 23 ? (h >= 20 ? 2.2 : h === 12 ? 1.5 : 1) : 0.06;
      return Math.round(total * w / 26 * between(0.5, 1.5) * 10) / 10;
    });
    screenDays.push({ date, totalMinutes: apps.reduce((s, a) => s + a.minutes, 0), apps, hours, updatedAt: ts(d, 23, 30) });
  }
}

const ledger = { mode: 'adaptive', aim: 'lose', adaptiveCoef: 0.5, adaptiveCapKcal: 400, coefRunRide: 0.7,
  coefWalkStairs: 0.6, coefStrength: 0.5, staticCapKcal: 600, minKcal: 1500, fatFloorPerKg: 0.6 };
const data = {
  app: 'riji', schemaVersion: 5, exportedAt: '2026-12-31T00:00:00.000Z', timezone: 'Asia/Shanghai',
  _sample: { label: '示例数据（2026 全年，程序生成，非真实记录）',
    note: '导入会覆盖当前全部数据：导入前请先导出备份真实数据；测完可在设置高级项清空恢复。' },
  tables: {
    foods: FOODS.map((f) => ({ id: f.id, name: f.name, kcal: f.kcal, p: f.p, c: f.c, f: f.f, fib: f.fib,
      servingGrams: f.serving, lastGrams: f.serving, category: f.category,
      builtin: !f.id.startsWith('sample:'), seedVersion: f.id.startsWith('sample:') ? 0 : 1,
      userModified: false, useCount: useCount[f.name] ?? 0, lastUsedAt: lastUsed[f.name] ?? null,
      createdAt: Date.UTC(2025, 11, 31, 16, 0) })),
    mealEntries, weights, events, reflections, strength, cardio, healthDays, screenDays,
    appCategories: [
      { packageName: 'com.tencent.weread', category: '学习', updatedAt: Date.UTC(2026, 5, 1), locked: true },
      { packageName: 'com.xingin.xhs', category: '娱乐', updatedAt: Date.UTC(2026, 5, 1), locked: true },
    ],
    goals: { kcal: 2050, p: 150, c: 220, f: 58, fib: 30 },
    profile: { heightCm: 175, age: 30, sex: 'male', activity: 'light' },
    goalPlans: [
      { id: 'sample-plan-1', version: 1, effectiveDate: '2026-01-01', mode: 'recommended', aim: 'lose',
        weightKg: 78.6, proteinPerKg: 1.9, carbPerKg: 2.8, fatPerKg: 0.74, fiberPer1000: 14,
        baseGoals: { kcal: 2150, p: 150, c: 235, f: 58, fib: 30 }, ledger, createdAt: Date.UTC(2025, 11, 31, 16, 0) },
      { id: 'sample-plan-2', version: 2, effectiveDate: '2026-07-01', mode: 'recommended', aim: 'lose',
        weightKg: 76.2, proteinPerKg: 2.0, carbPerKg: 2.7, fatPerKg: 0.75, fiberPer1000: 14,
        baseGoals: { kcal: 2050, p: 152, c: 220, f: 57, fib: 29 }, ledger, createdAt: Date.UTC(2026, 5, 30, 16, 0) },
    ],
    reminder: { enabled: false, hour: 21, minute: 30 },
    backup: { period: 'weekly', lastExportAt: null },
    strengthTemplates: [{ id: 'sample-tpl-strength', name: '示例·胸三头', parts: ['胸', '三头'],
      exercises: [{ name: '卧推', part: '胸', sets: [{ weightKg: 50, reps: 10 }, { weightKg: 50, reps: 9 }] }],
      createdAt: Date.UTC(2026, 0, 5), updatedAt: Date.UTC(2026, 0, 5) }],
    mealTemplates: [{ id: 'sample-tpl-meal', name: '示例·常吃早餐', meal: 'breakfast', snackSlot: null,
      items: [{ foodId: 'builtin:燕麦', foodName: '燕麦', grams: 50, kcal: 194.5, p: 8.5, c: 33, f: 3.5, fib: 5.5 },
        { foodId: 'builtin:牛奶', foodName: '牛奶', grams: 250, kcal: 135, p: 7.5, c: 12.5, f: 7.5, fib: 0 }],
      createdAt: Date.UTC(2026, 0, 5), updatedAt: Date.UTC(2026, 0, 5) }],
  },
};
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'riji-sample-2026.json');
writeFileSync(out, JSON.stringify(data));
const t = data.tables;
console.log('written', out, JSON.stringify(data).length, 'bytes');
console.log(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Array.isArray(v) ? v.length : typeof v])));
