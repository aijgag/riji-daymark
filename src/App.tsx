/**
 * 日迹 Daymark 1.1.0 —— 个人每日记录。
 * 启动：建 Repo（SQLite 驱动）→ 加载今日数据 → 若 Health Connect 已授权，
 * 同步近 30 天睡眠/步数/活动热量进本地缓存。回前台时重复同步。
 * 长按快捷方式深链：riji://meal 记餐、riji://weight 记体重。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import Icon from './components/Icon';
import Sheets from './components/Sheets';
import Today from './pages/Today';
import Calendar from './pages/Calendar';
import Review from './pages/Review';
import { HealthConnect } from './components/health';
import { UsageStats } from './plugins/usage';
import { Reminder } from './plugins/reminder';
import {
  backupDue, resolveDayGoal, weightAgeDays, type DayGoal,
} from './data/goals';
import {
  DEFAULT_BACKUP, DEFAULT_PROFILE, DEFAULT_REMINDER,
} from './data/types';
import { applyCategories, categorizeApp } from './data/screen';
import { recordedDateForReminder } from './data/reminderLogic';
import { validateExportData } from './data/repo';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { addDays, fmtDateCN, mealByHour, todayStr } from './components/util';
import { Repo } from './data/repo';
import { createDriver } from './data/driver';
import type {
  BackupSettings, CardioSession, EventEntry, Food, GoalPlan, Goals, HealthDay,
  MealEntry, MealType, Profile, Reflection, ReminderSettings, ScreenCategory,
  ScreenDay, StrengthSession, WeightEntry,
} from './data/types';
import type { AppStore, HealthStatus, ImportedExercise, SheetName } from './store';

type Tab = 'today' | 'cal' | 'review';

/** SPEC-2.0.0 数据/原生契约（并行落地，调用处统一走此适配） */
interface RepoV200 {
  getDayCompletion?: (date: string) => Promise<{ date: string; completedAt: number } | null>;
  setDayCompleted?: (date: string, completed: boolean) => Promise<void>;
  listImportedExercise?: (from: string, to: string) => Promise<ImportedExercise[]>;
  upsertImportedExercise?: (list: ImportedExercise[]) => Promise<void>;
  setImportedIgnored?: (id: string, ignored: boolean) => Promise<void>;
}
const repoV200 = (repo: Repo | null): RepoV200 => (repo ?? {}) as RepoV200;


async function createRepo(): Promise<Repo> {
  const repo = new Repo(await createDriver());
  await repo.init();
  return repo;
}

export default function App() {
  const [tab, setTab] = useState<Tab>('today');
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [sheetStack, setSheetStack] = useState<Exclude<SheetName, null>[]>([]);
  const sheet: SheetName = sheetStack[sheetStack.length - 1] ?? null;
  const [toastMsg, setToastMsg] = useState('');
  const toastTimer = useRef<number | undefined>(undefined);

  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [today, setToday] = useState(todayStr());
  const [dataVersion, setDataVersion] = useState(0);
  const repoRef = useRef<Repo | null>(null);
  const initRef = useRef<Promise<void> | null>(null);

  const [foods, setFoods] = useState<Food[]>([]);
  const [entries, setEntries] = useState<MealEntry[]>([]);
  const [yesterdayEntries, setYesterdayEntries] = useState<MealEntry[]>([]);
  const [goals, setGoals] = useState<Goals | null>(null);
  const [dayGoal, setDayGoal] = useState<DayGoal | null>(null);
  const [profile, setProfile] = useState<Profile>(DEFAULT_PROFILE);
  const [goalPlans, setGoalPlans] = useState<GoalPlan[]>([]);
  const [reminder, setReminder] = useState<ReminderSettings>(DEFAULT_REMINDER);
  const [backup, setBackup] = useState<BackupSettings>(DEFAULT_BACKUP);
  const [events, setEvents] = useState<EventEntry[]>([]);
  const [reflection, setReflection] = useState<Reflection | null>(null);
  const [strength, setStrength] = useState<StrengthSession[]>([]);
  const [cardio, setCardio] = useState<CardioSession[]>([]);
  const [health30, setHealth30] = useState<HealthDay[]>([]);
  const [todayWeight, setTodayWeight] = useState<WeightEntry | null>(null);
  const [latestWeight, setLatestWeight] = useState<WeightEntry | null>(null);
  const [curMeal, setCurMeal] = useState<MealType>('lunch');
  const [editingEvent, setEditingEvent] = useState<EventEntry | null>(null);
  const [dayDate, setDayDate] = useState(todayStr());
  const [exerciseName, setExerciseName] = useState('');
  const [healthStatus, setHealthStatus] = useState<HealthStatus | null>(null);
  const [healthLastSync, setHealthLastSync] = useState<number | null>(null);
  const [healthError, setHealthError] = useState('');
  const [healthOrigins, setHealthOrigins] = useState<string[] | null>(null);
  const [screenToday, setScreenToday] = useState<ScreenDay | null>(null);
  const [usageGranted, setUsageGranted] = useState<boolean | null>(null);
  const [screenError, setScreenError] = useState('');
  const [lockedCategories, setLockedCategories] = useState<string[]>([]);
  const [dayCompleted, setDayCompleted] = useState(false);
  const [importedToday, setImportedToday] = useState<ImportedExercise[]>([]);
  const syncingHealthRef = useRef(false);
  const syncingScreenRef = useRef(false);
  const autoBackupRef = useRef(false);
  const sheetRef = useRef<SheetName>(null);
  const tabRef = useRef<Tab>('today');
  sheetRef.current = sheet;
  tabRef.current = tab;

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(''), 2200);
  }, []);
  const openSheet = useCallback((s: SheetName) => {
    if (!s) { setSheetStack([]); return; }
    setSheetStack((prev) => (prev[prev.length - 1] === s ? prev : [...prev, s]));
  }, []);
  const backSheet = useCallback(() => setSheetStack((prev) => prev.slice(0, -1)), []);
  const closeSheets = useCallback(() => setSheetStack([]), []);

  // 键盘弹出时隐藏底部导航：输入框聚焦检测为主，visualViewport 收缩为辅（网页/WebView 通用）
  useEffect(() => {
    const isEditable = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      if (el.isContentEditable) return true;
      if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
      if (el.tagName === 'INPUT') {
        const t = (el as HTMLInputElement).type;
        return ['', 'text', 'number', 'tel', 'email', 'search', 'password', 'date', 'time'].includes(t);
      }
      return false;
    };
    const onFocusIn = (e: FocusEvent) => { if (isEditable(e.target)) setKeyboardOpen(true); };
    const onFocusOut = () => {
      window.setTimeout(() => {
        if (!isEditable(document.activeElement)) setKeyboardOpen(false);
      }, 60);
    };
    const vv = window.visualViewport;
    const setVvh = () => {
      if (vv) document.documentElement.style.setProperty('--vvh', `${vv.height}px`);
    };
    setVvh();
    const onViewport = () => {
      setVvh();
      if (!vv) return;
      if (vv.height < window.innerHeight * 0.75 && isEditable(document.activeElement)) {
        setKeyboardOpen(true);
      } else if (!isEditable(document.activeElement)) {
        setKeyboardOpen(false);
      }
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    vv?.addEventListener('resize', onViewport);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      vv?.removeEventListener('resize', onViewport);
    };
  }, []);

  useEffect(() => {
    document.body.style.overflow = sheet ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [sheet]);

  const refresh = useCallback(async () => {
    const repo = repoRef.current;
    if (!repo) return;
    const t = todayStr();
    setToday(t);
    const [f, e, ye, ev, ref, st, ca, h30, tw, lw, scr, lastSync,
      prof, plans, rem, bak, histEntries, histWeights] = await Promise.all([
      repo.listFoods(),
      repo.entriesForDate(t),
      repo.entriesForDate(addDays(t, -1)),
      repo.eventsForDate(t),
      repo.reflectionForDate(t),
      repo.strengthForDate(t),
      repo.cardioForDate(t),
      repo.healthBetween(addDays(t, -29), t),
      repo.weightsBetween(t, t),
      repo.latestWeight(),
      repo.screenDay(t).catch(() => null),
      repo.healthLastSyncedAt().catch(() => null),
      repo.getProfile().catch(() => DEFAULT_PROFILE),
      repo.listGoalPlans().catch(() => []),
      repo.getReminder().catch(() => DEFAULT_REMINDER),
      repo.getBackup().catch(() => DEFAULT_BACKUP),
      repo.entriesBetween(addDays(t, -40), t).catch(() => []),
      repo.weightsBetween(addDays(t, -40), t).catch(() => []),
    ]);
    const v200 = repoV200(repo);
    const [completion, imported] = await Promise.all([
      v200.getDayCompletion?.(t).catch(() => null) ?? Promise.resolve(null),
      v200.listImportedExercise?.(t, t).catch(() => []) ?? Promise.resolve([]),
    ]);
    setDayCompleted(!!completion);
    setImportedToday(imported ?? []);
    // 启动/回前台正确检测权限（P1-3）：不依赖往返系统设置才刷新
    if (Capacitor.isNativePlatform()) {
      UsageStats.getStatus().then((st) => setUsageGranted(!!st?.granted)).catch(() => {});
      HealthConnect.getStatus().then((st) => setHealthStatus(st)).catch(() => {});
    }
    repo.appCategoryOverrides()
      .then((m) => setLockedCategories([...m.keys()]))
      .catch(() => {});
    setFoods(f ?? []);
    setEntries(e ?? []);
    setYesterdayEntries(ye ?? []);
    setProfile(prof ?? DEFAULT_PROFILE);
    setGoalPlans(plans ?? []);
    setReminder(rem ?? DEFAULT_REMINDER);
    setBackup(bak ?? DEFAULT_BACKUP);
    // 无计划但已有体重：默认倍数计划立即生效（今日页与设置回显一致）
    let effectivePlans = plans ?? [];
    if (!effectivePlans.length && lw?.kg) {
      const created = await repo.ensureDefaultGoalPlan(t, lw.kg).catch(() => null);
      if (created) effectivePlans = [created];
    }
    if (effectivePlans !== (plans ?? [])) setGoalPlans(effectivePlans);
    // 今日目标 = 当日生效计划 + 账本计入（自适应反推/静态打折）
    const intakeByDay = new Map<string, number>();
    for (const en of histEntries ?? []) {
      intakeByDay.set(en.date, (intakeByDay.get(en.date) ?? 0) + en.kcal);
    }
    const healthList = h30 ?? [];
    const resolved = resolveDayGoal({
      plans: effectivePlans,
      date: t,
      weightKg: (lw ?? null)?.kg ?? null,
      intake: [...intakeByDay.entries()].map(([date, kcal]) => ({ date, kcal })),
      weights: (histWeights ?? []).map((w) => ({ date: w.date, kg: w.kg })),
      activeByDay: healthList.map((h) => ({ date: h.date, activeKcal: h.activeKcal })),
      todayActiveKcal: healthList.find((h) => h.date === t)?.activeKcal ?? null,
      cardio: ca ?? [],
      strength: st ?? [],
    });
    setDayGoal(resolved);
    setGoals(resolved?.goals ?? null);
    setEvents(ev ?? []);
    setReflection(ref ?? null);
    setStrength(st ?? []);
    setCardio(ca ?? []);
    setHealth30(h30 ?? []);
    setTodayWeight((tw ?? [])[0] ?? null);
    setLatestWeight(lw ?? null);
    setScreenToday(scr ?? null);
    setHealthLastSync(lastSync ?? null);
    setDataVersion((v) => v + 1);
  }, []);

  /** 已授权则读近 30 天 Health Connect 并写入本地缓存；错误显式记录不静默。 */
  const syncHealth = useCallback(async (notify = false) => {
    if (syncingHealthRef.current) return;
    syncingHealthRef.current = true;
    const repo = repoRef.current;
    try {
      const status = await HealthConnect.getStatus();
      setHealthStatus(status);
      const granted = status?.granted ?? [];
      const coreGranted = granted.length > 0;
      if (!repo || !status?.available || !coreGranted) {
        if (notify) toast(!status?.available ? 'Health Connect 不可用' : '未授权');
        return;
      }
      const t = todayStr();
      const result = await HealthConnect.readRange({ from: addDays(t, -29), to: t }) as
        Awaited<ReturnType<typeof HealthConnect.readRange>> & {
          exercises?: Omit<ImportedExercise, 'merged' | 'ignored' | 'syncedAt'>[];
        };
      const days = result?.days ?? [];
      if (days.length) {
        await repo.upsertHealthDays(days.map((d) => ({
          ...d,
          stepsOrigin: d.stepsOrigin ?? null,
          activeOrigin: d.activeOrigin ?? null,
          sleepOrigin: d.sleepOrigin ?? null,
          syncedAt: Date.now(),
        })) as Parameters<Repo['upsertHealthDays']>[0]);
        setHealth30(await repo.healthBetween(addDays(t, -29), t));
        setHealthLastSync(Date.now());
        setDataVersion((v) => v + 1);
      }
      // 导入锻炼落库（小米十项之锻炼/路线/速度摘要，幂等按 HC 记录 id）
      const exercises = result?.exercises ?? [];
      if (exercises.length) {
        await repoV200(repo).upsertImportedExercise?.(exercises.map((e) => ({
          ...e, merged: false, ignored: false, syncedAt: Date.now(),
        })));
        const list = await repoV200(repo).listImportedExercise?.(t, t).catch(() => []);
        setImportedToday(list ?? []);
        setDataVersion((v) => v + 1);
      }
      const errs = result?.errors ?? {};
      const errText = Object.entries(errs).map(([k, v]) => `${k}: ${v}`).join('；');
      const hasData = days.some((d) => d.steps != null || d.sleepMinutes != null
        || d.activeKcal != null) || exercises.length > 0;
      setHealthError(errText || (hasData ? '' : '近 30 天无健康数据'));
      let origins: string[] | null = null;
      try {
        const diag = await HealthConnect.diagnostics();
        origins = diag?.origins ?? null;
        setHealthOrigins(origins);
      } catch { /* 诊断失败不影响同步结果 */ }
      if (notify) {
        const sleepDays = days.filter((d) => d.sleepMinutes != null).length;
        const stepDays = days.filter((d) => d.steps != null).length;
        const phoneOnly = origins?.length === 1
          && origins[0] === 'com.android.healthconnect.phone';
        toast(hasData
          ? `同步完成 · 睡眠 ${sleepDays} 天 · 步数 ${stepDays} 天${phoneOnly ? ' · 数据源：手机' : ''}`
          : `同步完成 · 无健康数据${phoneOnly ? ' · 数据源：手机' : ''}`);
      }
    } catch (err) {
      // 网页环境插件不可用属预期；原生环境把错误留给诊断/空状态展示
      setHealthStatus((prev) => prev ?? { available: false, granted: [] });
      setHealthError(err instanceof Error ? err.message : String(err));
      if (notify) toast('同步失败');
    } finally {
      syncingHealthRef.current = false;
    }
  }, [toast]);

  /** 已授权则补算近 7 天屏幕快照落库；未授权只更新状态。 */
  const syncScreen = useCallback(async (notify = false) => {
    if (syncingScreenRef.current) return;
    syncingScreenRef.current = true;
    const repo = repoRef.current;
    try {
      const status = await UsageStats.getStatus();
      setUsageGranted(!!status?.granted);
      if (!repo || !status?.granted) {
        if (notify) toast('未授权');
        return;
      }
      const t = todayStr();
      const { days } = await UsageStats.readRange({ from: addDays(t, -6), to: t });
      if (days?.length) {
        const overrides = await repo.appCategoryOverrides();
        await repo.upsertScreenDays(days.map((d) => ({
          date: d.date,
          totalMinutes: d.totalMinutes,
          apps: applyCategories(d.apps ?? [], overrides),
          hours: Array.from({ length: 24 }, (_, i) => Number(d.hours?.[i]) || 0),
          updatedAt: Date.now(),
        })));
        setScreenToday(await repo.screenDay(t));
        setDataVersion((v) => v + 1);
      }
      setScreenError('');
      if (notify) {
        const todayDay = (days ?? []).find((d) => d.date === todayStr());
        toast(todayDay && todayDay.totalMinutes > 0
          ? `同步完成 · 今日屏幕 ${Math.round(todayDay.totalMinutes)} 分钟`
          : '同步完成 · 无屏幕数据');
      }
    } catch (err) {
      if (!Capacitor.isNativePlatform()) setUsageGranted(false);
      setScreenError(err instanceof Error ? err.message : String(err));
      if (notify) toast('同步失败');
    } finally {
      syncingScreenRef.current = false;
    }
  }, [toast]);

  const requestUsage = useCallback(async () => {
    try {
      await UsageStats.openSettings();
    } catch {
      toast('当前环境不可用');
    }
  }, [toast]);

  const setAppCategory = useCallback(async (
    packageName: string, category: ScreenCategory,
  ) => {
    const repo = repoRef.current;
    if (!repo) return;
    await repo.setAppCategory(packageName, category);
    setLockedCategories((prev) =>
      prev.includes(packageName) ? prev : [...prev, packageName]);
    setScreenToday(await repo.screenDay(todayStr()));
    setDataVersion((v) => v + 1);
  }, []);

  const unlockAppCategory = useCallback(async (packageName: string) => {
    const repo = repoRef.current;
    if (!repo) return;
    await repo.clearAppCategory(packageName, categorizeApp(packageName));
    setLockedCategories((prev) => prev.filter((x) => x !== packageName));
    setScreenToday(await repo.screenDay(todayStr()));
    setDataVersion((v) => v + 1);
    toast('已恢复自动分类');
  }, [toast]);

  const requestHealth = useCallback(async () => {
    try {
      const r = await HealthConnect.requestPermissions();
      if (r?.granted?.length) {
        toast('已授权');
        closeSheets();
        await syncHealth();
      } else {
        toast('未授权');
        await syncHealth();
      }
    } catch {
      toast('当前环境不可用');
    }
  }, [syncHealth, toast, closeSheets]);

  /**
   * 重排晚间提醒并告知原生侧今天反思是否已记（只在没记时响）。
   * 打开 App / 回前台 / 反思变化时调用；网页环境静默跳过。默认关闭不变。
   */
  const syncReminder = useCallback(async () => {
    const repo = repoRef.current;
    if (!repo) return;
    try {
      const rem = await repo.getReminder();
      const t = todayStr();
      const ref = await repo.reflectionForDate(t).catch(() => null);
      await Reminder.schedule({
        ...rem, recordedDate: recordedDateForReminder(t, ref),
      });
    } catch { /* 非原生环境 */ }
  }, []);

  /**
   * 自动备份（1.3.0）：周期到期时打开 App 自动导出 JSON 到 Documents 并校验可恢复，
   * 成功才更新最近备份时间；失败保留到期提醒。周期关闭时不跑。
   */
  const autoBackup = useCallback(async () => {
    const repo = repoRef.current;
    if (!repo || autoBackupRef.current || !Capacitor.isNativePlatform()) return;
    autoBackupRef.current = true;
    try {
      const bak = await repo.getBackup();
      if (!backupDue(bak, Date.now())) return;
      const data = await repo.exportAll();
      validateExportData(data); // 校验能恢复才算备份成功
      const content = JSON.stringify(data, null, 2);
      if (!content.trim()) throw new Error('备份内容为空');
      JSON.parse(content);
      await Filesystem.writeFile({
        path: 'riji-auto-backup.json',
        data: content,
        directory: Directory.Documents, encoding: Encoding.UTF8,
      });
      const stat = await Filesystem.stat({
        path: 'riji-auto-backup.json', directory: Directory.Documents,
      });
      if (!(stat.size > 0)) throw new Error('备份文件为空');
      await repo.saveBackup({ ...bak, lastExportAt: Date.now() });
      await refresh();
      toast('已自动备份');
    } catch {
      // 失败不更新时间，今日页到期提醒保留，用户可手动导出
    } finally {
      autoBackupRef.current = false;
    }
  }, [refresh, toast]);

  // 初始化（StrictMode 下只跑一次）
  useEffect(() => {
    if (!initRef.current) {
      initRef.current = (async () => {
        try {
          repoRef.current = await createRepo();
          await refresh();
          setReady(true);
          void syncHealth();
          void syncScreen();
          void syncReminder();
          void autoBackup();
        } catch (err) {
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      })();
    }
  }, [refresh, syncHealth, syncScreen, syncReminder, autoBackup]);

  // 回前台：日期可能跨天 + 健康数据同步
  useEffect(() => {
    // 从授权页/系统设置返回、切回前台：刷新授权状态并自动同步（手表优先口径在原生侧）
    const onForeground = () => {
      void refresh().then(() =>
        Promise.all([syncHealth(), syncScreen(), syncReminder(), autoBackup()]));
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') onForeground();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onForeground);
    let handle: { remove: () => Promise<void> } | undefined;
    CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) onForeground();
    }).then((h) => { handle = h; }).catch(() => {});
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onForeground);
      void handle?.remove();
    };
  }, [refresh, syncHealth, syncScreen, syncReminder, autoBackup]);

  // 反思记完/改动后同步提醒状态（今晚不再响）
  useEffect(() => {
    if (ready) void syncReminder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, reflection, today]);

  // 安卓返回键：先关弹窗，再回今日页，最后退出
  useEffect(() => {
    let handle: { remove: () => Promise<void> } | undefined;
    CapApp.addListener('backButton', () => {
      if (sheetRef.current) backSheet();
      else if (tabRef.current !== 'today') setTab('today');
      else void CapApp.exitApp().catch(() => {});
    }).then((h) => { handle = h; }).catch(() => {});
    return () => { void handle?.remove(); };
  }, [backSheet]);

  const openFood = useCallback((meal: MealType) => {
    setCurMeal(meal);
    openSheet('food');
  }, [openSheet]);

  // 长按快捷方式深链 riji://meal、riji://weight（冷启动 + 热启动）
  useEffect(() => {
    const handleUrl = (url?: string | null) => {
      if (!url) return;
      if (url.startsWith('riji://meal')) { setTab('today'); openFood(mealByHour()); }
      else if (url.startsWith('riji://weight')) { setTab('today'); openSheet('weight'); }
    };
    let handle: { remove: () => Promise<void> } | undefined;
    CapApp.addListener('appUrlOpen', ({ url }) => handleUrl(url))
      .then((h) => { handle = h; }).catch(() => {});
    CapApp.getLaunchUrl().then((r) => handleUrl(r?.url)).catch(() => {});
    return () => { void handle?.remove(); };
  }, [openFood, openSheet]);

  const copyYesterdayMeal = useCallback(async (meal: MealType): Promise<boolean> => {
    const repo = repoRef.current;
    if (!repo) return false;
    const t = todayStr();
    const [todayList, yList] = await Promise.all([
      repo.entriesForDate(t), repo.entriesForDate(addDays(t, -1)),
    ]);
    const src = (yList ?? []).filter((e) => e.meal === meal);
    if (!src.length) { toast('昨天未记录'); return false; }
    if ((todayList ?? []).some((e) => e.meal === meal)) { toast('已记录'); return false; }
    for (const e of src) {
      const { id: _id, createdAt: _createdAt, ...rest } = e;
      await repo.addEntry({ ...rest, date: t });
    }
    await refresh();
    toast('已复制昨天');
    return true;
  }, [refresh, toast]);

  const copyYesterdayAll = useCallback(async (): Promise<boolean> => {
    const repo = repoRef.current;
    if (!repo) return false;
    const t = todayStr();
    const n = await repo.copyDayMeals(addDays(t, -1), t);
    if (!n) { toast('昨天未记录'); return false; }
    await refresh();
    toast(`已复制昨天整天 ${n} 条`);
    return true;
  }, [refresh, toast]);

  const toggleDayCompleted = useCallback(async () => {
    const repo = repoRef.current;
    const next = !dayCompleted;
    try {
      await repoV200(repo).setDayCompleted?.(todayStr(), next);
      setDayCompleted(next);
      setDataVersion((v) => v + 1);
      toast(next ? '已完成今日记录 ✓' : '已撤销完成');
    } catch {
      toast('保存失败');
    }
  }, [dayCompleted, toast]);

  const ignoreImported = useCallback(async (id: string) => {
    const repo = repoRef.current;
    const cur = importedToday.find((e) => e.id === id);
    if (!cur) return;
    try {
      await repoV200(repo).setImportedIgnored?.(id, !cur.ignored);
      setImportedToday((prev) => prev.map((e) =>
        e.id === id ? { ...e, ignored: !cur.ignored } : e));
      setDataVersion((v) => v + 1);
      toast(cur.ignored ? '已恢复' : '已忽略');
    } catch {
      toast('操作失败');
    }
  }, [importedToday, toast]);

  const app: AppStore = {
    ready, loadError, today, toast, sheet, sheetStack, openSheet, backSheet, closeSheets,
    repo: repoRef.current, dataVersion, refresh,
    foods, entries, yesterdayEntries, goals, dayGoal, profile, goalPlans,
    reminder, backup, backupDueNow: backupDue(backup, Date.now()),
    weightAge: weightAgeDays(latestWeight, today),
    events, reflection,
    strength, cardio, health30, todayWeight, latestWeight,
    curMeal, openFood, copyYesterdayMeal, copyYesterdayAll,
    editingEvent,
    openEvent: (ev) => { setEditingEvent(ev); openSheet('event'); },
    dayDate,
    openDay: (date) => { setDayDate(date); openSheet('day'); },
    exerciseName,
    openExerciseHistory: (name) => { setExerciseName(name); openSheet('exerciseHistory'); },
    dayCompleted, toggleDayCompleted, importedToday, ignoreImported,
    healthGranted: healthStatus?.granted ?? [],
    healthStatus,
    healthAuthorized: (healthStatus?.granted ?? []).length > 0,
    healthLastSync, healthError, healthOrigins,
    requestHealth, syncHealth,
    screenToday, usageGranted, screenError,
    requestUsage, syncScreen, setAppCategory, lockedCategories, unlockAppCategory,
  };

  return (
    <>
      <div className="wrap">
        <header>
          <div>
            <div className="date">{fmtDateCN(today)}</div>
            <h1>{tab === 'today' ? '今天' : tab === 'cal' ? '日历' : '回顾'}</h1>
          </div>
          <button className="gearbtn" aria-label="设置" onClick={() => openSheet('settings')}>
            <Icon name="gear" />
          </button>
        </header>

        {loadError ? (
          <section className="card emptycard">
            <div className="emptytitle">数据加载失败</div>
            <p className="note">{loadError}</p>
            <button className="btn accent" onClick={() => window.location.reload()}>重试</button>
          </section>
        ) : !ready ? (
          <section className="card emptycard"><div className="emptytitle">加载中</div></section>
        ) : (
          <>
            {tab === 'today' && <Today app={app} />}
            {tab === 'cal' && <Calendar app={app} />}
            {tab === 'review' && <Review app={app} />}
          </>
        )}
      </div>

      <nav className={keyboardOpen ? 'kbhidden' : ''}>
        {([
          ['today', 'sun', '今日'], ['cal', 'calendar', '日历'], ['review', 'review', '回顾'],
        ] as const).map(([k, icon, label]) => (
          <button key={k} className={tab === k ? 'on' : ''}
            onClick={() => {
              if (tab === k) window.scrollTo({ top: 0, behavior: 'smooth' });
              else { setTab(k); window.scrollTo({ top: 0 }); }
            }}>
            <span className="ic"><Icon name={icon} /></span><span>{label}</span>
          </button>
        ))}
      </nav>

      <Sheets app={app} />
      <div className={`toast ${toastMsg ? 'on' : ''}`}>{toastMsg}</div>
    </>
  );
}
