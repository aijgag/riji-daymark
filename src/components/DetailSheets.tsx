/** 详情弹窗：睡眠 / 步数（Health Connect 真实数据，缺失日空缺）、屏幕（空状态）、体重曲线、日历全天、健康授权引导。 */
import { useEffect, useState } from 'react';
import Icon from './Icon';
import { HealthConnect } from './health';
import DayChart from './DayChart';
import { Sheet } from './Sheets';
import {
  addDays, alignHealth, dayLabelOf, fmtDateShort, fmtKm, fmtMin, fmtPace,
  fmtTime, friendlyOrigin, healthSourceLabel, isPhoneOnlyOrigin, mealLabel,
  num, parseDate, sumEntries, vitalsOf,
} from './util';
import type { ImportedExercise } from '../store';
import type {
  CardioSession, EventEntry, HealthDay, MealEntry, Reflection,
  ScreenCategory, StrengthSession, WeightEntry,
} from '../data/types';
import { SCREEN_CATEGORIES, feelingLabel } from '../data/types';
import { SCREEN_CATEGORY_COLORS, categoryTotals, friendlyAppLabel } from '../data/screen';
import { dayNarrative } from '../data/narrative';
import { planForDate } from '../data/goals';
import type { AppStore } from '../store';

function RangeSeg({ days, setDays }: { days: 7 | 30; setDays: (d: 7 | 30) => void }) {
  return (
    <div className="seg">
      {([7, 30] as const).map((d) => (
        <button key={d} className={days === d ? 'on' : ''} onClick={() => setDays(d)}>近 {d} 天</button>
      ))}
    </div>
  );
}
function TypeSeg({ type, setType }: { type: 'bar' | 'line'; setType: (t: 'bar' | 'line') => void }) {
  return (
    <div className="seg">
      <button className={type === 'bar' ? 'on' : ''} onClick={() => setType('bar')}>柱状图</button>
      <button className={type === 'line' ? 'on' : ''} onClick={() => setType('line')}>曲线图</button>
    </div>
  );
}

/** 近 30 天对齐序列 + 当前窗口切片 */
function useHealthWindow(app: AppStore, days: 7 | 30) {
  const aligned = alignHealth(app.health30, app.today, 30);
  const dates = aligned.map((_, i) => addDays(app.today, i - 29));
  const start = 30 - days;
  return {
    window: aligned.slice(start),
    dates: dates.slice(start),
    labels: dates.slice(start).map((d) =>
      days === 7 ? dayLabelOf(d, app.today).replace(/.*· /, '') === '今天'
        ? '今天' : `周${'日一二三四五六'[parseDate(d).getDay()]}`
        : fmtDateShort(d)),
  };
}

/* ---------------- 睡眠 ---------------- */
const STAGE_DEFS = [
  { k: 'deep', label: '深睡', color: '#6a47b6' },
  { k: 'light', label: '浅睡', color: '#9a7fd4' },
  { k: 'rem', label: 'REM', color: '#cfc3ef' },
  { k: 'awake', label: '清醒', color: '#e8a33d' },
] as const;

function stageMinutes(day: HealthDay): Record<string, number> | null {
  if (!day.stages?.length) return null;
  const out: Record<string, number> = { deep: 0, light: 0, rem: 0, awake: 0 };
  let any = false;
  for (const s of day.stages) {
    const dur = (new Date(s.end).getTime() - new Date(s.start).getTime()) / 60000;
    if (!isFinite(dur) || dur <= 0) continue;
    const raw = String(s.stage).toLowerCase();
    let k: string | null = null;
    if (raw.includes('deep') || raw === '5') k = 'deep';
    else if (raw.includes('rem') || raw === '6') k = 'rem';
    else if (raw.includes('awake') || raw.includes('wake') || raw === '1') k = 'awake';
    else if (raw.includes('light') || raw.includes('core') || raw.includes('asleep')
      || raw.includes('sleep') || raw === '2' || raw === '4') k = 'light';
    if (k) { out[k] += dur; any = true; }
  }
  return any ? out : null;
}

function HealthFoot({ app, empty, perm }: {
  app: AppStore; empty: boolean; perm?: string;
}) {
  const granted = perm
    ? app.healthGranted.some((g) => g.endsWith(perm)) : app.healthAuthorized;
  const phoneOnly = isPhoneOnlyOrigin(app.healthOrigins);
  return (
    <>
      {empty && (
        <>
        <div className="emptyline">{granted ? '无数据' : '未授权'}</div>
        <div className="btnrow" style={{ marginTop: 6 }}>
          {granted ? (
            <button className="btn accent" style={{ flex: 1, justifyContent: 'center', padding: 13 }}
              onClick={() => void app.syncHealth(true)}>同步</button>
          ) : (
            <button className="btn accent" style={{ flex: 1, justifyContent: 'center', padding: 13 }}
              onClick={() => void app.requestHealth()}>去授权</button>
          )}
          {phoneOnly && (
            <button className="btn ghost" style={{ flex: 1, justifyContent: 'center', padding: 13 }}
              onClick={() => void HealthConnect.openSettings()
                .catch(() => app.toast('当前环境不可用'))}>去授权数据源</button>
          )}
        </div>
        </>
      )}
      <div className="sheetbtnrow">
        <button className="btn ghost" onClick={app.backSheet}>收起</button>
      </div>
    </>
  );
}

function SleepSheet({ app }: { app: AppStore }) {
  const [days, setDays] = useState<7 | 30>(7);
  const [type, setType] = useState<'bar' | 'line'>('bar');
  const [sel, setSel] = useState(6);
  const { window: win, dates, labels } = useHealthWindow(app, days);
  const day = win[sel] ?? null;
  const vit = vitalsOf(day);
  const stages = day ? stageMinutes(day) : null;
  const stageTotal = stages ? Object.values(stages).reduce((a, b) => a + b, 0) : 0;

  return (
    <Sheet app={app} name="sleep">
      <h3 className="sheettitle">{dayLabelOf(dates[sel] ?? app.today, app.today)} · 睡眠</h3>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 6, flexWrap: 'wrap' }}>
        <b key={dates[sel]} className="fadeup bigvalue">
          {fmtMin(day?.sleepMinutes)}
        </b>
        {day?.sleepStart || day?.sleepEnd ? (
          <span style={{ color: 'var(--muted)', fontSize: 13 }}>
            {fmtTime(day.sleepStart)} 入睡 · {fmtTime(day.sleepEnd)} 醒来
          </span>
        ) : day?.sleepMinutes == null && (
          <span style={{ color: 'var(--muted)', fontSize: 13 }}>
            {app.healthGranted.some((g) => g.endsWith('READ_SLEEP'))
              ? '无数据' : '未授权'}
          </span>
        )}
        {day?.sleepMinutes != null && healthSourceLabel(day.sleepOrigin, day.syncedAt) && (
          <span className="tag">{healthSourceLabel(day.sleepOrigin, day.syncedAt)}</span>
        )}
      </div>
      {day?.sleepMinutes != null && !stages && (
        <div className="capsules" style={{ marginTop: 12 }}>
          <span className="capsule">无分期数据</span>
        </div>
      )}
      {(vit.restingHeartRate != null || vit.heartRateMin != null
        || vit.spo2Avg != null) && (
        <div className="capsules" style={{ marginTop: 12 }}>
          {vit.restingHeartRate != null && (
            <span className="capsule">夜间静息心率 <b>
              {Math.round(vit.restingHeartRate)} 次/分</b></span>
          )}
          {vit.heartRateMin != null && vit.heartRateMax != null && (
            <span className="capsule">心率区间 <b>
              {Math.round(vit.heartRateMin)}–{Math.round(vit.heartRateMax)} 次/分</b>
              {vit.heartRateSamples != null && <> · {vit.heartRateSamples} 个采样</>}</span>
          )}
          {vit.spo2Avg != null && (
            <span className="capsule">夜间血氧 <b>{Math.round(vit.spo2Avg)}%</b>
              {vit.spo2Min != null && <> · 最低 {Math.round(vit.spo2Min)}%</>}
              {vit.spo2Samples != null && <> · {vit.spo2Samples} 个采样</>}</span>
          )}
          {healthSourceLabel(vit.vitalsOrigin, day?.syncedAt) && (
            <span className="capsule">{healthSourceLabel(vit.vitalsOrigin, day?.syncedAt)}</span>
          )}
        </div>
      )}
      {stages && stageTotal > 0 && (
        <>
          <div className="segbar" style={{ marginTop: 16, height: 14 }}>
            {STAGE_DEFS.filter((s) => stages[s.k] > 0).map((s) => (
              <i key={s.k} style={{ width: (stages[s.k] / stageTotal) * 100 + '%', background: s.color }} />
            ))}
          </div>
          <div className="seglegend">
            {STAGE_DEFS.map((s) => (
              <span key={s.k}>{s.label} <b>{fmtMin(stages[s.k])}</b></span>
            ))}
          </div>
        </>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '20px 0 2px', flexWrap: 'wrap', gap: 8 }}>
        <RangeSeg days={days} setDays={(d) => { setDays(d); setSel(d - 1); }} />
        <TypeSeg type={type} setType={setType} />
      </div>
      <DayChart
        values={win.map((d) => (d?.sleepMinutes != null ? d.sleepMinutes / 60 : null))}
        labels={labels} color="#9a7fd4" sel={sel} type={type} onPick={setSel}
        fmtAvg={(avg) => fmtMin(avg * 60)} />
      <HealthFoot app={app} perm="READ_SLEEP"
        empty={!win.some((d) => d?.sleepMinutes != null)} />
    </Sheet>
  );
}

/* ---------------- 步数 ---------------- */
function StepsSheet({ app }: { app: AppStore }) {
  const [days, setDays] = useState<7 | 30>(7);
  const [type, setType] = useState<'bar' | 'line'>('bar');
  const [sel, setSel] = useState(6);
  const { window: win, dates, labels } = useHealthWindow(app, days);
  const day = win[sel] ?? null;
  const vit = vitalsOf(day);

  return (
    <Sheet app={app} name="steps">
      <h3 className="sheettitle">{dayLabelOf(dates[sel] ?? app.today, app.today)} · 步数</h3>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 6, flexWrap: 'wrap' }}>
        <b key={dates[sel]} className="fadeup bigvalue">{num(day?.steps)}</b>
        <span style={{ color: 'var(--muted)', fontSize: 13 }}>
          {day?.steps == null
            ? (app.healthGranted.some((g) => g.endsWith('READ_STEPS'))
              ? '无数据' : '未授权')
            : <>活动热量 <b style={{ color: 'var(--ink)' }}>
              {day.activeKcal != null ? `${Math.round(day.activeKcal)} kcal` : '—'}</b></>}
        </span>
        {day?.steps != null && healthSourceLabel(day.stepsOrigin, day.syncedAt) && (
          <span className="tag">{healthSourceLabel(day.stepsOrigin, day.syncedAt)}</span>
        )}
      </div>
      {(vit.distanceMeters != null || vit.elevationGainedMeters != null) && (
        <div className="capsules" style={{ marginTop: 12 }}>
          {vit.distanceMeters != null && (
            <span className="capsule">距离 <b>{fmtKm(vit.distanceMeters)}</b></span>
          )}
          {vit.elevationGainedMeters != null && (
            <span className="capsule">爬升 <b>
              {Math.round(vit.elevationGainedMeters)} m</b></span>
          )}
          {healthSourceLabel(vit.distanceOrigin, day?.syncedAt) && (
            <span className="capsule">
              {healthSourceLabel(vit.distanceOrigin, day?.syncedAt)}</span>
          )}
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '20px 0 2px', flexWrap: 'wrap', gap: 8 }}>
        <RangeSeg days={days} setDays={(d) => { setDays(d); setSel(d - 1); }} />
        <TypeSeg type={type} setType={setType} />
      </div>
      <DayChart
        values={win.map((d) => d?.steps ?? null)}
        labels={labels} color="#e08a4d" sel={sel} type={type} onPick={setSel}
        fmtAvg={(avg) => Math.round(avg).toLocaleString()} />
      <HealthFoot app={app} perm="READ_STEPS"
        empty={!win.some((d) => d?.steps != null)} />
    </Sheet>
  );
}

/* ---------------- 屏幕时间（UsageStats 真实前台时长） ---------------- */
function ScreenSheet({ app }: { app: AppStore }) {
  const [selHour, setSelHour] = useState<number | null>(null);
  const day = app.screenToday;
  const cats = day ? categoryTotals(day.apps) : [];
  const catTotal = cats.reduce((a, c) => a + c.minutes, 0);
  const maxHour = day ? Math.max(1, ...day.hours) : 1;
  const nowHour = new Date().getHours();

  return (
    <Sheet app={app} name="screen">
      <h3 className="sheettitle"><Icon name="phone" />屏幕时间</h3>
      {app.usageGranted === false ? (
        <div className="emptycard" style={{ padding: '24px 0 8px' }}>
          <div className="emptybig">—</div>
          <div className="emptyline">未授权</div>
          <button className="btn accent"
            style={{ width: '100%', justifyContent: 'center', padding: 14, marginTop: 10 }}
            onClick={() => void app.requestUsage()}>去授权</button>
        </div>
      ) : !day || day.totalMinutes <= 0 ? (
        <div className="emptycard" style={{ padding: '24px 0 8px' }}>
          <div className="emptybig">—</div>
          <div className="emptyline">未记录</div>
          <button className="btn accent"
            style={{ width: '100%', justifyContent: 'center', padding: 14, marginTop: 10 }}
            onClick={() => void app.syncScreen(true)}>同步</button>
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginTop: 6 }}>
            <b style={{ fontSize: 34 }}>{fmtMin(day.totalMinutes)}</b>
            <span style={{ color: 'var(--muted)', fontSize: 13 }}>今日前台</span>
          </div>
          {cats.length > 0 && (
            <>
              <div className="segbar" style={{ marginTop: 14, height: 14 }}>
                {cats.map((c) => (
                  <i key={c.category}
                    style={{ width: (c.minutes / catTotal) * 100 + '%', background: SCREEN_CATEGORY_COLORS[c.category] }} />
                ))}
              </div>
              <div className="seglegend">
                {cats.map((c) => (
                  <span key={c.category}>{c.category} <b>{fmtMin(c.minutes)}</b></span>
                ))}
              </div>
            </>
          )}
          <div className="hourbars" aria-label="24 小时前台分钟">
            {[4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,0,1,2,3]
              .map((h) => [day.hours[h], h] as const).map(([m, h]) => (
              <button key={h} aria-label={`${h} 时 ${Math.round(m)} 分钟`}
                className={`${selHour === h ? 'on' : ''} ${h === nowHour ? 'now' : ''}`}
                onClick={() => setSelHour(selHour === h ? null : h)}>
                <i style={{ height: Math.max(2, (m / maxHour) * 56) + 'px' }} />
                <span>{h % 6 === 0 ? h : ''}</span>
              </button>
            ))}
          </div>
          {selHour != null && (
            <div className="hourdetail">
              {selHour}:00–{selHour + 1}:00 · 前台 {Math.round(day.hours[selHour])} 分钟
            </div>
          )}
          <div style={{ marginTop: 14 }}>
            {day.apps.map((a) => (
              <div className="entryrow" key={a.packageName}>
                <div className="info">
                  <div className="name appname">{friendlyAppLabel(a.packageName, a.label)}</div>
                  <div className="sub nb">{fmtMin(a.minutes)}</div>
                </div>
                <span className="catwrap">
                  <select aria-label={`${friendlyAppLabel(a.packageName, a.label)} 分类`} className="catselect" value={a.category}
                    onChange={(e) => void app.setAppCategory(
                      a.packageName, e.target.value as ScreenCategory)}>
                    {SCREEN_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                  {app.lockedCategories.includes(a.packageName) && (
                    <button className="lockbtn"
                      aria-label={`解锁${friendlyAppLabel(a.packageName, a.label)}分类`}
                      onClick={() => void app.unlockAppCategory(a.packageName)}>
                      已锁定
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
      <div className="sheetbtnrow">
        <button className="btn ghost" onClick={app.backSheet}>收起</button>
      </div>
    </Sheet>
  );
}

/* ---------------- 健康授权引导 ---------------- */
function HealthAuthSheet({ app }: { app: AppStore }) {
  return (
    <Sheet app={app} name="healthAuth">
      <h3>健康数据</h3>
      <div className="capsules" style={{ marginTop: 16 }}>
        {['睡眠', '步数', '活动热量', '锻炼', '距离', '爬升', '速度', '心率', '血氧']
          .map((t) => <span className="capsule" key={t}>{t}</span>)}
      </div>
      <button className="btn accent" style={{ width: '100%', justifyContent: 'center', padding: 15 }}
        onClick={() => void app.requestHealth()}>授权 Health Connect</button>
      <button className="btn ghost" style={{ width: '100%', justifyContent: 'center', padding: 13, marginTop: 10 }}
        onClick={() => app.openSheet('diagnostics')}>诊断</button>
      <div className="sheetbtnrow">
        <button className="btn ghost" onClick={app.backSheet}>收起</button>
      </div>
    </Sheet>
  );
}

/* ---------------- 体重曲线 ---------------- */
function WeightDetailSheet({ app }: { app: AppStore }) {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [weights, setWeights] = useState<WeightEntry[] | null>(null);

  useEffect(() => {
    if (!app.repo) return;
    let alive = true;
    app.repo.weightsBetween(addDays(app.today, -(days - 1)), app.today)
      .then((w) => { if (alive) setWeights(w ?? []); })
      .catch(() => { if (alive) setWeights([]); });
    return () => { alive = false; };
  }, [app.repo, app.today, app.dataVersion, days]);

  const data = weights ?? [];
  const latest = data[data.length - 1] ?? app.latestWeight;
  const avg = data.length ? data.reduce((a, w) => a + w.kg, 0) / data.length : null;
  const delta = data.length > 1 ? data[data.length - 1].kg - data[0].kg : null;

  const W = 440, H = 170, P = 16, PR = 34; // 右边距：最新点不贴边
  let chart: React.ReactNode = null;
  if (data.length) {
    const min = Math.min(...data.map((w) => w.kg)) - 0.3;
    const max = Math.max(...data.map((w) => w.kg)) + 0.3;
    const x = (date: string) => {
      const offset = Math.round(
        (parseDate(date).getTime() - parseDate(addDays(app.today, -(days - 1))).getTime()) / 86400000);
      return P + (offset * (W - P - PR)) / Math.max(1, days - 1);
    };
    const y = (kg: number) => H - P - ((kg - min) / (max - min)) * (H - 2 * P);
    const pts = data.map((w) => [x(w.date), y(w.kg)] as const);
    const line = pts.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ');
    chart = (
      <>
        <div className="avglabel"><i />平均 {avg!.toFixed(1)} kg</div>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', display: 'block' }}>
          {data.length > 1 && (
            <polygon points={`${pts[0][0]},${H - P} ${line} ${pts[pts.length - 1][0]},${H - P}`}
              fill="var(--calm)" opacity=".65" />
          )}
          <line x1={P} x2={W - PR} y1={y(avg!)} y2={y(avg!)} stroke="#b8ab8f"
            strokeWidth="1.5" strokeDasharray="5 4" />
          {data.length > 1 && (
            <polyline points={line} fill="none" stroke="var(--green)" strokeWidth="2.5"
              strokeLinejoin="round" strokeLinecap="round" />
          )}
          {pts.map((p, i) => (
            <circle key={i} cx={p[0]} cy={p[1]} r={i === pts.length - 1 ? 5 : 3}
              fill="var(--green)" opacity={i === pts.length - 1 ? 1 : 0.5} />
          ))}
          <text x={P} y="14" fontSize="12" fill="var(--muted)">{max.toFixed(1)} kg</text>
          <text x={P} y={H - 2} fontSize="12" fill="var(--muted)">{min.toFixed(1)} kg</text>
          <text x={P} y={H - 14} fontSize="12" fill="var(--muted)">
            {fmtDateShort(data[0].date)}</text>
          <text x={W - 8} y={H - 2} fontSize="12" fill="var(--muted)" textAnchor="end">今天</text>
        </svg>
      </>
    );
  }

  return (
    <Sheet app={app} name="weightDetail">
      <h3 className="sheettitle"><Icon name="scale" />体重曲线</h3>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 34 }}>{latest ? `${latest.kg.toFixed(1)} kg` : '—'}</b>
        {data.length > 0 && (
          <span style={{ color: 'var(--muted)', fontSize: 13 }}>
            近 {days} 天
            {delta != null && <> {delta <= 0 ? '↓' : '↑'} {Math.abs(delta).toFixed(1)} kg</>}
            {' '}· 最高 {Math.max(...data.map((w) => w.kg)).toFixed(1)}
            {' '}· 最低 {Math.min(...data.map((w) => w.kg)).toFixed(1)}
            {' '}· {data.length} 次
          </span>
        )}
      </div>
      <div className="seg" style={{ margin: '16px 0' }}>
        {([7, 30, 90] as const).map((d) => (
          <button key={d} className={days === d ? 'on' : ''} style={{ flex: 1 }}
            onClick={() => setDays(d)}>最近 {d} 天</button>
        ))}
      </div>
      {weights === null
        ? <div className="emptyline">加载中</div>
        : data.length === 0
          ? <div className="emptyline">未记录</div>
          : chart}
      <div className="sheetbtnrow">
        <button className="btn ghost" onClick={app.backSheet}>收起</button>
        <button className="btn accent"
          onClick={() => app.openSheet('weight')}>＋ 记录今日体重</button>
      </div>
    </Sheet>
  );
}

/* ---------------- 日历全天 ---------------- */
interface DayData {
  entries: MealEntry[];
  health: HealthDay | null;
  weight: WeightEntry | null;
  strength: StrengthSession[];
  cardio: CardioSession[];
  events: EventEntry[];
  reflection: Reflection | null;
  screenMinutes: number | null;
  imported: ImportedExercise[];
}

function DaySheet({ app }: { app: AppStore }) {
  const date = app.dayDate;
  const [data, setData] = useState<DayData | null>(null);
  const [delArm, setDelArm] = useState<string | null>(null);

  useEffect(() => {
    if (!app.repo) return;
    let alive = true;
    const repo = app.repo;
    const repoX = repo as typeof repo & {
      listImportedExercise?: (f: string, t: string) => Promise<ImportedExercise[]>;
    };
    Promise.all([
      repo.entriesForDate(date),
      repo.healthBetween(date, date),
      repo.weightsBetween(date, date),
      repo.strengthForDate(date),
      repo.cardioForDate(date),
      repo.eventsForDate(date),
      repo.reflectionForDate(date),
      repo.screenDay(date).catch(() => null),
      repoX.listImportedExercise?.(date, date).catch(() => []) ?? [],
    ]).then(([entries, health, weights, strength, cardio, events, reflection, screen, imported]) => {
      if (!alive) return;
      setData({
        entries: entries ?? [], health: (health ?? [])[0] ?? null,
        weight: (weights ?? [])[0] ?? null, strength: strength ?? [],
        cardio: cardio ?? [], events: events ?? [], reflection: reflection ?? null,
        screenMinutes: screen?.totalMinutes ?? null,
        imported: imported ?? [],
      });
    }).catch(() => { if (alive) setData(null); });
    return () => { alive = false; };
  }, [app.repo, date, app.dataVersion]);

  const d = parseDate(date);
  const title = `${d.getMonth() + 1} 月 ${d.getDate()} 日 · 全天记录`;
  const sums = data ? sumEntries(data.entries) : null;
  const hasAny = data && (data.entries.length || data.health || data.weight
    || data.strength.length || data.cardio.length || data.events.length || data.reflection
    || data.screenMinutes != null || data.imported.length);

  return (
    <Sheet app={app} name="day">
      <h3>{title}</h3>
      {!data ? <div className="emptyline">加载中</div> : (
        <>
          <p className="narrative" style={{ marginTop: 14 }}>
            {dayNarrative({
              sleepMinutes: data.health?.sleepMinutes ?? null,
              steps: data.health?.steps ?? null,
              weightKg: data.weight?.kg ?? null,
              entries: data.entries,
              goals: planForDate(app.goalPlans, date)?.baseGoals ?? null,
              strength: data.strength, cardio: data.cardio,
              screenMinutes: data.screenMinutes,
              events: data.events, reflection: data.reflection,
            })}
          </p>
          <div className="capsules" style={{ marginTop: 14 }}>
            <span className="capsule">睡眠 <b>{fmtMin(data.health?.sleepMinutes)}</b></span>
            <span className="capsule">步数 <b>{num(data.health?.steps)}</b></span>
            <span className="capsule">活动热量 <b>
              {data.health?.activeKcal != null ? `${Math.round(data.health.activeKcal)} kcal` : '—'}</b></span>
            <span className="capsule">体重 <b>
              {data.weight ? `${data.weight.kg.toFixed(1)} kg` : '—'}</b></span>
            <span className="capsule">屏幕 <b>{fmtMin(data.screenMinutes)}</b></span>
            {(data.health?.sleepStart || data.health?.sleepEnd) && (
              <span className="capsule">
                {fmtTime(data.health.sleepStart)} 入睡 · {fmtTime(data.health.sleepEnd)} 醒来
              </span>
            )}
            {data.weight?.note && (
              <span className="capsule">体重备注 <b>{data.weight.note}</b></span>
            )}
            {vitalsOf(data.health).restingHeartRate != null && (
              <span className="capsule">静息心率 <b>
                {Math.round(vitalsOf(data.health).restingHeartRate!)} 次/分</b></span>
            )}
            {vitalsOf(data.health).spo2Avg != null && (
              <span className="capsule">血氧 <b>
                {Math.round(vitalsOf(data.health).spo2Avg!)}%</b></span>
            )}
            {vitalsOf(data.health).distanceMeters != null && (
              <span className="capsule">距离 <b>
                {fmtKm(vitalsOf(data.health).distanceMeters)}</b></span>
            )}
          </div>
          {!hasAny && <div className="emptyline">未记录</div>}
          {data.entries.length > 0 && sums && (
            <div className="catrow">
              <div className="row">
                <b>饮食 {Math.round(sums.kcal)} kcal</b>
                <span>
                  <span className="nb">蛋白 {Math.round(sums.p)}g</span>
                  {' · '}<span className="nb">碳水 {Math.round(sums.c)}g</span>
                  {' · '}<span className="nb">脂肪 {Math.round(sums.f)}g</span>
                  {' · '}<span className="nb">纤维 {Math.round(sums.fib)}g</span>
                </span>
              </div>
              {(['breakfast', 'lunch', 'dinner', 'snack'] as const).map((m) => {
                const list = data.entries.filter((e) => e.meal === m);
                if (!list.length) return null;
                const mealKcal = list.reduce((a, e) => a + e.kcal, 0);
                return (
                  <div key={m}>
                    <div className="sub" style={{ color: 'var(--muted)', fontSize: 12.5, marginTop: 6 }}>
                      {mealLabel(m)} {Math.round(mealKcal)} kcal
                    </div>
                    {list.map((e) => (
                      <div className="entryrow" key={e.id}>
                        <div className="info">
                          <div className="name">{e.foodName} {e.grams}g</div>
                          <div className="sub">{Math.round(e.kcal)} kcal</div>
                        </div>
                        <button className={`delbtn ${delArm === e.id ? 'arm' : ''}`}
                          aria-label="删除条目"
                          onClick={() => {
                            if (delArm !== e.id) { setDelArm(e.id); return; }
                            setDelArm(null);
                            void app.repo!.deleteEntry(e.id)
                              .then(() => app.refresh())
                              .catch(() => app.toast('删除失败'));
                          }}>
                          {delArm === e.id ? '删' : <Icon name="trash" />}
                        </button>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          )}
          {(data.strength.length > 0 || data.cardio.length > 0
            || data.imported.length > 0) && (
            <div className="catrow">
              <div className="row"><b>运动</b></div>
              <p className="note" style={{ textAlign: 'left', margin: 0 }}>
                {data.strength.map((s) => (
                  <span key={s.id}>力量 · {s.parts.join(' + ')}：
                    {s.exercises.map((ex) =>
                      `${ex.name} ${ex.sets.map((set) =>
                        `${set.weightKg == null ? '自重' : `${set.weightKg}kg`}×${set.reps}`).join(' ')}`,
                    ).join('；')}<br /></span>
                ))}
                {data.cardio.map((s) => (
                  <span key={s.id}>{s.type} {s.minutes} 分钟
                    {s.distanceKm != null ? ` · ${s.distanceKm} km` : ''}
                    {s.floors != null ? ` · ${s.floors} 层` : ''}<br /></span>
                ))}
              </p>
              {data.imported.map((e) => (
                <div className="entryrow" key={e.id}>
                  <div className="info">
                    <div className="name">{e.type} · {Math.round(e.minutes)} 分钟
                      {e.merged && <span className="tag">已合并</span>}
                      {e.ignored && <span className="tag">已忽略</span>}
                    </div>
                    <div className="sub">
                      {[friendlyOrigin(e.origin), fmtKm(e.distanceMeters),
                        fmtPace(e.avgSpeedMps) ? `配速 ${fmtPace(e.avgSpeedMps)}` : null,
                        e.routePoints != null ? `含路线 · ${e.routePoints} 个轨迹点` : null,
                      ].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <button className="copybtn" style={{ marginTop: 0 }}
                    onClick={() => {
                      const repoX = app.repo as typeof app.repo & {
                        setImportedIgnored?: (id: string, ig: boolean) => Promise<void>;
                      };
                      void repoX?.setImportedIgnored?.(e.id, !e.ignored)
                        .then(() => app.refresh())
                        .catch(() => app.toast('操作失败'));
                    }}>{e.ignored ? '恢复' : '忽略'}</button>
                </div>
              ))}
            </div>
          )}
          {data.events.length > 0 && (
            <div className="catrow">
              <div className="row"><b>重大事件</b><span>{data.events.length} 条</span></div>
              <p className="note" style={{ textAlign: 'left', margin: 0 }}>
                {data.events.map((ev) => (
                  <span key={ev.id}>{ev.time ? `${ev.time} ` : ''}【{ev.tag}】{ev.title}
                    {ev.detail ? ` — ${ev.detail}` : ''}<br /></span>
                ))}
              </p>
            </div>
          )}
          {data.reflection && (data.reflection.feeling || data.reflection.q1
            || data.reflection.q2 || data.reflection.q3) && (
            <div className="catrow">
              <div className="row"><b>晚间反思</b></div>
              <p className="note" style={{ textAlign: 'left', margin: 0 }}>
                {data.reflection.feeling && <>体感：{feelingLabel(data.reflection.feeling)}<br /></>}
                {data.reflection.q1 && <>今天怎么样：{data.reflection.q1}<br /></>}
                {data.reflection.q2 && <>学到了：{data.reflection.q2}<br /></>}
                {data.reflection.q3 && <>明天最重要：{data.reflection.q3}</>}
              </p>
            </div>
          )}
          <div className="sheetbtnrow">
            <button className="btn ghost" onClick={app.backSheet}>收起</button>
          </div>
        </>
      )}
    </Sheet>
  );
}

export default function DetailSheets({ app }: { app: AppStore }) {
  return (
    <>
      <SleepSheet app={app} />
      <StepsSheet app={app} />
      <ScreenSheet app={app} />
      <HealthAuthSheet app={app} />
      <WeightDetailSheet app={app} />
      <DaySheet app={app} />
    </>
  );
}
