/**
 * 回顾页：本周/本月汇总（营养达标按各日当时计划、均值、体重变化、
 * 睡眠/步数/屏幕均值与趋势、记录完整度）、相关性（近一年，n≥30 才显示结论）、
 * 上月今日/去年今日、全文搜索入口。全部本地计算，无数据空状态。
 */
import { useEffect, useState } from 'react';
import Icon, { type IconName } from '../components/Icon';
import {
  addDays, dateRange, dateStr, dayLabelOf, fmtMin, num, parseDate, vitalsOf,
} from '../components/util';
import type { ImportedExercise } from '../store';
import {
  buildDayFacts, correlations, shiftMonths, summarizeDays,
  type CorrelationResult, type DayFacts,
} from '../data/trends';
import { buildInsights } from '../data/insights';
import { dayNarrative } from '../data/narrative';
import { planForDate } from '../data/goals';
import type { MealEntry, Reflection, StrengthSession } from '../data/types';
import type { AppStore } from '../store';

function Tiles({ items }: { items: { icon: IconName; bg: string; color: string; v: string; k: string }[] }) {
  return (
    <div className="tiles">
      {items.map((t) => (
        <div className="tile" key={t.k}>
          <div className="ic" style={{ background: t.bg, color: t.color }}><Icon name={t.icon} /></div>
          <div className="tiletext"><div className="v">{t.v}</div><div className="k">{t.k}</div></div>
        </div>
      ))}
    </div>
  );
}

async function loadFacts(app: AppStore, from: string, to: string): Promise<DayFacts[]> {
  const repo = app.repo!;
  const [entries, weights, health, screen, events, reflections, strength, cardio] =
    await Promise.all([
      repo.entriesBetween(from, to),
      repo.weightsBetween(addDays(from, -6), to), // 体重近7天口径需向前看6天
      repo.healthBetween(from, to),
      repo.screenBetween(from, to).catch(() => []),
      repo.eventsBetween(from, to),
      repo.reflectionsBetween(from, to),
      repo.strengthBetween(from, to),
      repo.cardioBetween(from, to),
    ]);
  return buildDayFacts({
    from, to, entries: entries ?? [], plans: app.goalPlans,
    weights: weights ?? [], health: health ?? [], screen: screen ?? [],
    events: events ?? [], reflections: reflections ?? [],
    strength: strength ?? [], cardio: cardio ?? [],
  });
}

/** 迷你趋势线：null 断开，少于 2 个有效点不画。 */
function Spark({ values, color }: { values: (number | null)[]; color: string }) {
  const pts = values
    .map((v, i) => (v == null ? null : { i, v }))
    .filter((p): p is { i: number; v: number } => p != null);
  if (pts.length < 2) return <span className="spark-empty" aria-hidden="true" />;
  const min = Math.min(...pts.map((p) => p.v));
  const max = Math.max(...pts.map((p) => p.v));
  const span = max - min || 1;
  const w = 96; const h = 30;
  const x = (i: number) => (values.length > 1 ? (i / (values.length - 1)) * (w - 4) + 2 : w / 2);
  const y = (v: number) => h - 3 - ((v - min) / span) * (h - 6);
  const segments: string[] = [];
  let cur: string[] = [];
  values.forEach((v, i) => {
    if (v == null) {
      if (cur.length > 1) segments.push(cur.join(' '));
      cur = [];
    } else cur.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  });
  if (cur.length > 1) segments.push(cur.join(' '));
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      {segments.map((s, i) => (
        <polyline key={i} points={s} fill="none" stroke={color}
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </svg>
  );
}

/** 洞察两行：结论行 + 统计行（样本/可信度/r 值另起一行） */
export function splitInsight(line: string): { main: string; meta: string } {
  const nl = line.indexOf('\n');
  if (nl > 0) return { main: line.slice(0, nl), meta: line.slice(nl + 1) };
  const m = line.match(/^(.*?)（([^）]*(?:样本|可信度|r=)[^）]*)）\s*$/);
  if (m) return { main: m[1], meta: m[2] };
  const m2 = line.match(/^(.*?)\s*·\s*(样本.*)$/);
  if (m2) return { main: m2[1], meta: m2[2] };
  const m3 = line.match(/^(.*?)\s*·\s*((?:收集期|校准期).*)$/);
  if (m3) return { main: m3[1], meta: m3[2] };
  return { main: line, meta: '' };
}
function InsightLine({ line }: { line: string }) {
  const { main, meta } = splitInsight(line);
  return (
    <div className="insightline">
      <div className="insightmain">{main}</div>
      {meta && <div className="insightmeta">{meta}</div>}
    </div>
  );
}

const arrow = (delta: number | null | undefined, eps: number) =>
  delta == null ? '' : delta > eps ? ' ↑' : delta < -eps ? ' ↓' : ' →';

const CAT_LABELS: Record<string, string> = {
  food: '饮食', exercise: '运动', event: '事件', reflection: '反思',
  weight: '体重', sleep: '睡眠', screen: '屏幕',
};

function RangeSummary({ app, from, to, barDays, barLabels, periodLabel, showBars = true }: {
  app: AppStore; from: string; to: string;
  barDays: string[]; barLabels: string[]; periodLabel: string; showBars?: boolean;
}) {
  const [days, setDays] = useState<DayFacts[] | null>(null);
  const [raw, setRaw] = useState<{
    entries: MealEntry[]; strength: StrengthSession[]; reflections: Reflection[];
  }>({ entries: [], strength: [], reflections: [] });
  const [vitals, setVitals] = useState<{ date: string; rhr: number | null; spo2: number | null }[]>([]);
  const [importedCount, setImportedCount] = useState(0);
  const [totalDays, setTotalDays] = useState<number | undefined>(undefined);
  const [selDay, setSelDay] = useState<string>(app.today <= to ? app.today : to);

  useEffect(() => {
    if (!app.repo) return;
    let alive = true;
    const repoX = app.repo as typeof app.repo & {
      listImportedExercise?: (f: string, t: string) => Promise<ImportedExercise[]>;
    };
    Promise.all([
      loadFacts(app, from, to),
      app.repo.entriesBetween(from, to).catch(() => []),
      app.repo.strengthBetween(from, to).catch(() => []),
      app.repo.reflectionsBetween(from, to).catch(() => []),
      app.repo.recordedDayCount().catch(() => undefined),
      app.repo.healthBetween(from, to).catch(() => []),
      repoX.listImportedExercise?.(from, to).catch(() => []) ?? [],
    ]).then(([d, entries, strength, reflections, total, health, imported]) => {
      const byDate = new Map((health ?? []).map((h) => [h.date, vitalsOf(h)]));
      setVitals(d.map((day) => ({
        date: day.date,
        rhr: byDate.get(day.date)?.restingHeartRate ?? null,
        spo2: byDate.get(day.date)?.spo2Avg ?? null,
      })));
      setImportedCount((imported ?? []).filter((e) => !e.ignored && !e.merged).length);
      setTotalDays(total);
      if (!alive) return;
      setDays(d);
      setRaw({
        entries: entries ?? [], strength: strength ?? [], reflections: reflections ?? [],
      });
    }).catch(() => { if (alive) setDays(null); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.repo, app.dataVersion, from, to]);

  if (!days) return <section className="card"><div className="emptyline">加载中</div></section>;
  const s = summarizeDays(days);
  if (s.recordedDays === 0 && s.weightCount === 0 && s.screenDays === 0) {
    return <section className="card emptycard"><div className="emptytitle">未记录</div></section>;
  }
  const byDate = new Map(days.map((d) => [d.date, d]));
  const sel = byDate.get(selDay);

  return (
    <>
      {(() => {
        const insights = buildInsights({
          days, entries: raw.entries, strength: raw.strength,
          reflections: raw.reflections, periodLabel,
          totalRecordedDays: totalDays,
        });
        return insights.length > 0 && (
          <>
            <div className="seclabel">洞察</div>
            <section className="card insightcard">
              {insights.map((line) => <InsightLine line={line} key={line} />)}
            </section>
          </>
        );
      })()}

      <Tiles items={[
        { icon: 'moon', bg: '#efe8fd', color: '#6a47b6',
          v: fmtMin(s.avgSleep), k: `平均睡眠${s.sleepDays ? ` · ${s.sleepDays} 天` : ''}` },
        { icon: 'drop', bg: '#e6efd5', color: '#4b6827',
          v: s.goalDays ? `${s.proteinHitDays}/${s.goalDays} 天` : '—', k: '蛋白达标' },
        { icon: 'dumbbell', bg: '#fdeadd', color: '#b0562a',
          v: `${s.strengthCount + s.cardioCount + importedCount} 次`,
          k: `力量 ${s.strengthCount} · 有氧 ${s.cardioCount}${importedCount ? ` · 导入 ${importedCount}` : ''}` },
        { icon: 'scale', bg: '#e8edff', color: '#3557c9',
          v: s.weightDelta != null
            ? `${s.weightDelta <= 0 ? '−' : '+'}${Math.abs(s.weightDelta).toFixed(1)} kg`
            : s.weightCount ? `${s.weightFirst!.toFixed(1)} kg`
            : app.latestWeight && app.weightAge != null && app.weightAge <= 6
              ? `${app.latestWeight.kg.toFixed(1)} kg` : '—',
          k: s.weightCount ? `体重 · ${s.weightCount} 次`
            : app.latestWeight && app.weightAge != null && app.weightAge <= 6
              ? `体重 · 近 7 天已记` : '体重' },
      ]} />

      {s.nutDays > 0 && (
        <>
          <div className="seclabel">营养日均 · {s.nutDays} 天</div>
          <section className="card">
            <div className="capsules" style={{ margin: 0 }}>
              <span className="capsule"><b>{Math.round(s.avgKcal!)} kcal</b></span>
              <span className="capsule">蛋白 <b>{Math.round(s.avgProtein!)}g</b></span>
              <span className="capsule">碳水 <b>{Math.round(s.avgCarb!)}g</b></span>
              <span className="capsule">脂肪 <b>{Math.round(s.avgFat!)}g</b></span>
              <span className="capsule">纤维 <b>{Math.round(s.avgFiber!)}g</b></span>
              {s.goalDays > 0 && (
                <span className="capsule">热量达标 <b>{s.kcalHitDays}/{s.goalDays} 天</b></span>
              )}
            </div>
          </section>
        </>
      )}

      <div className="seclabel">趋势</div>
      <section className="card">
        {([
          { label: '睡眠', avg: fmtMin(s.avgSleep), trend: s.sleepTrend,
            values: days.map((d) => d.sleepMinutes), color: '#6a47b6', eps: 10,
            fmt: (v: number) => fmtMin(v) },
          { label: '步数', avg: num(s.avgSteps), trend: s.stepsTrend,
            values: days.map((d) => d.steps), color: '#3557c9', eps: 300,
            fmt: (v: number) => num(v) },
          { label: '屏幕', avg: fmtMin(s.avgScreen), trend: s.screenTrend,
            values: days.map((d) => d.screenMinutes), color: '#b0562a', eps: 10,
            fmt: (v: number) => fmtMin(v) },
          { label: '静息心率',
            avg: (() => {
              const vals = vitals.map((v) => v.rhr).filter((v): v is number => v != null);
              return vals.length
                ? `${Math.round(vals.reduce((a, b) => a + b, 0) / vals.length)} 次/分`
                : app.healthGranted.some((g) => g.endsWith('READ_HEART_RATE'))
                  ? '无数据' : '未授权';
            })(),
            trend: null, values: vitals.map((v) => v.rhr), color: '#c2334e', eps: 2,
            fmt: (v: number) => `${Math.round(v)}` },
        ]).map((row) => (
          <div className="trendrow" key={row.label}>
            <span className="trendlabel">{row.label}</span>
            <Spark values={row.values} color={row.color} />
            <span className="trendval">
              <b>{row.avg}</b>{arrow(row.trend?.delta, row.eps)}
              {row.trend && (
                <small>{row.fmt(row.trend.first)} → {row.fmt(row.trend.second)}</small>
              )}
            </span>
          </div>
        ))}
        <div className="capsules" style={{ marginTop: 12 }}>
          <span className="capsule">平均步数 <b>{num(s.avgSteps)}</b></span>
          <span className="capsule">平均屏幕 <b>{fmtMin(s.avgScreen)}</b></span>
          <span className="capsule">核心三件均值 <b>{s.completenessAvg}%</b></span>
          {(() => {
            const vals = vitals.map((v) => v.spo2).filter((v): v is number => v != null);
            return vals.length > 0 && (
              <span className="capsule">血氧均值 <b>
                {Math.round(vals.reduce((a, b) => a + b, 0) / vals.length)}%</b></span>
            );
          })()}
        </div>
      </section>

      {showBars && (<>
      <div className="seclabel">核心三件</div>
      <section className="card">
        <div className="week" style={barDays.length > 7 ? { gap: 3 } : undefined}>
          {barDays.map((d, i) => {
            const future = d > app.today;
            const pct = future ? 0 : (byDate.get(d)?.completeness ?? 0);
            return (
              <div className={`col ${future ? 'future' : ''}`} key={d}
                data-date={d} data-future={future ? '1' : '0'}
                style={{ cursor: future ? 'default' : 'pointer' }}
                onClick={() => { if (!future) setSelDay(d); }}>
                <i style={future ? { height: '0px', background: 'transparent' } : {
                  height: Math.max(3, Math.round(pct * 0.62)) + 'px',
                  opacity: d === selDay ? 1 : 0.45,
                }} />
                <span>{barLabels[i]}</span>
              </div>
            );
          })}
        </div>
        <p className="note" style={{ textAlign: 'left', marginTop: 10 }}>
          {dayLabelOf(selDay, app.today)} · 核心三件 {sel?.coreDone ?? 0}/3 · {sel?.completeness ?? 0}%
          {sel && sel.cats.length > 0
            ? ` · ${sel.cats.map((c) => CAT_LABELS[c]).join('、')}`
            : ' · 未记录'}
          {sel ? ` · 体重${sel.weightRecent7 ? '近7天已记' : '近7天未记'}` : ''}
        </p>
      </section>
      </>)}
    </>
  );
}

function CorrelationCard({ app }: { app: AppStore }) {
  const [results, setResults] = useState<CorrelationResult[] | null>(null);
  useEffect(() => {
    if (!app.repo) return;
    let alive = true;
    loadFacts(app, addDays(app.today, -364), app.today)
      .then((days) => { if (alive) setResults(correlations(days)); })
      .catch(() => { if (alive) setResults([]); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.repo, app.dataVersion, app.today]);

  const eligible = (results ?? []).filter((r) => r.eligible && Math.abs(r.r ?? 0) >= 0.1);
  const weakOnly = eligible.length === 0
    && (results ?? []).some((r) => r.eligible);
  const maxN = Math.max(0, ...(results ?? []).map((r) => r.n));
  return (
    <>
      <div className="seclabel">相关性</div>
      <section className="card">
        {!results ? <div className="emptyline">加载中</div>
          : eligible.length === 0 ? (
            <div className="emptyline">
              {weakOnly ? `相关很弱 · 样本 ${maxN} 天` : `数据不足 · 最多 ${maxN}/30 天配对`}
            </div>
          ) : eligible.map((r) => <InsightLine line={r.text} key={r.key} />)}
      </section>
    </>
  );
}

function PastDay({ app, date }: { app: AppStore; date: string }) {
  const [day, setDay] = useState<DayFacts | null>(null);
  const [events, setEvents] = useState<string[]>([]);
  const [reflection, setReflection] = useState<string[]>([]);
  const [narrative, setNarrative] = useState('');
  const [extra, setExtra] = useState<{ rhr: number | null; spo2: number | null; imported: string[] }>(
    { rhr: null, spo2: null, imported: [] });

  useEffect(() => {
    if (!app.repo) return;
    let alive = true;
    (async () => {
      const repo = app.repo!;
      const repoX = repo as typeof repo & {
        listImportedExercise?: (f: string, t: string) => Promise<ImportedExercise[]>;
      };
      const [facts, ev, ref, entries, strength, cardio, health, weights, screen, imported] =
        await Promise.all([
          loadFacts(app, date, date),
          repo.eventsForDate(date),
          repo.reflectionForDate(date),
          repo.entriesForDate(date),
          repo.strengthForDate(date),
          repo.cardioForDate(date),
          repo.healthBetween(date, date),
          repo.weightsBetween(date, date),
          repo.screenDay(date).catch(() => null),
          repoX.listImportedExercise?.(date, date).catch(() => []) ?? [],
        ]);
      const vit = vitalsOf((health ?? [])[0]);
      setExtra({
        rhr: vit.restingHeartRate ?? null, spo2: vit.spo2Avg ?? null,
        imported: (imported ?? []).filter((e) => !e.ignored)
          .map((e) => `${e.type} ${Math.round(e.minutes)} 分钟`),
      });
      if (!alive) return;
      setDay(facts[0] ?? null);
      setEvents((ev ?? []).map((e) => e.title));
      setReflection(ref ? [ref.q1, ref.q2, ref.q3].filter(Boolean) : []);
      setNarrative(dayNarrative({
        sleepMinutes: (health ?? [])[0]?.sleepMinutes ?? null,
        steps: (health ?? [])[0]?.steps ?? null,
        weightKg: (weights ?? [])[0]?.kg ?? null,
        entries: entries ?? [],
        goals: planForDate(app.goalPlans, date)?.baseGoals ?? null,
        strength: strength ?? [], cardio: cardio ?? [],
        screenMinutes: screen?.totalMinutes ?? null,
        events: ev ?? [], reflection: ref ?? null,
      }));
    })().catch(() => { if (alive) setDay(null); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.repo, app.dataVersion, date]);

  const d = parseDate(date);
  const hasAny = day && (day.kcal != null || day.sleepMinutes != null || day.steps != null
    || day.weightKg != null || day.screenMinutes != null
    || events.length || reflection.length
    || extra.rhr != null || extra.spo2 != null || extra.imported.length > 0);

  return (
    <section className="card">
      <h2>{d.getFullYear()} 年 {d.getMonth() + 1} 月 {d.getDate()} 日</h2>
      {!day ? <div className="emptyline">加载中</div>
        : !hasAny ? <div className="emptyline">未记录</div>
        : (
          <>
            {narrative && <p className="narrative">{narrative}</p>}
            <div className="capsules">
              <span className="capsule">睡眠 <b>{fmtMin(day.sleepMinutes)}</b></span>
              {day.kcal != null && (
                <>
                  <span className="capsule nut-kcal"><b>{Math.round(day.kcal)} kcal</b></span>
                  <span className="capsule nut-macros">
                    蛋白 {Math.round(day.p!)}g · 碳水 {Math.round(day.c!)}g ·
                    脂肪 {Math.round(day.f!)}g · 纤维 {Math.round(day.fib!)}g
                  </span>
                </>
              )}
              {extra.rhr != null && (
                <span className="capsule">静息心率 <b>{Math.round(extra.rhr)} 次/分</b></span>
              )}
              {extra.spo2 != null && (
                <span className="capsule">血氧 <b>{Math.round(extra.spo2)}%</b></span>
              )}
              {extra.imported.map((t) => (
                <span className="capsule" key={t}>运动 <b>{t}</b></span>
              ))}
              <span className="capsule">步数 <b>{num(day.steps)}</b></span>
              {day.weightKg != null && (
                <span className="capsule">体重 <b>{day.weightKg.toFixed(1)} kg</b></span>
              )}
              {day.screenMinutes != null && (
                <span className="capsule">屏幕 <b>{fmtMin(day.screenMinutes)}</b></span>
              )}
            </div>
            {events.map((t, i) => (
              <div className="event" key={i}><span className="t">{t}</span></div>
            ))}
            {reflection.map((t, i) => (
              <div className="event" key={'r' + i}><span className="tag">反思</span>
                <span className="t">{t}</span></div>
            ))}
          </>
        )}
      {hasAny && (
        <button className="expandbtn" onClick={() => app.openDay(date)}>全天记录 ›</button>
      )}
    </section>
  );
}

type Seg = '本周' | '本月' | '本年' | '上月今日' | '去年今日';

export default function Review({ app }: { app: AppStore }) {
  const [seg, setSeg] = useState<Seg>('本周');
  const todayD = parseDate(app.today);
  const monday = addDays(app.today, -((todayD.getDay() + 6) % 7));
  const weekDays = dateRange(monday, addDays(monday, 6));
  const monthFrom = dateStr(new Date(todayD.getFullYear(), todayD.getMonth(), 1));
  const monthTo = dateStr(new Date(todayD.getFullYear(), todayD.getMonth() + 1, 0));
  const monthDays = dateRange(monthFrom, monthTo);

  return (
    <main className="page on">
      <button className="searchentry" onClick={() => app.openSheet('search')}>
        <Icon name="search" /><span>搜索</span>
      </button>
      <div className="seg" style={{ marginBottom: 14 }}>
        {(['本周', '本月', '本年', '上月今日', '去年今日'] as const).map((s) => (
          <button key={s} className={seg === s ? 'on' : ''} style={{ flex: 1 }}
            onClick={() => setSeg(s)}>{s}</button>
        ))}
      </div>

      {seg === '本周' && (
        <>
          <RangeSummary app={app} from={monday} to={app.today} periodLabel="本周"
            barDays={weekDays}
            barLabels={weekDays.map((d) => `周${'日一二三四五六'[parseDate(d).getDay()]}`)} />
          <CorrelationCard app={app} />
        </>
      )}
      {seg === '本月' && (
        <>
          <RangeSummary app={app} from={monthFrom} to={app.today} periodLabel="本月"
            barDays={monthDays}
            barLabels={monthDays.map((d) => {
              const day = parseDate(d).getDate();
              return day === 1 || day % 5 === 0 ? String(day) : '';
            })} />
          <CorrelationCard app={app} />
        </>
      )}
      {seg === '本年' && (
        <>
          <RangeSummary app={app}
            from={dateStr(new Date(todayD.getFullYear(), 0, 1))} to={app.today}
            periodLabel="本年" barDays={[]} barLabels={[]} showBars={false} />
          <CorrelationCard app={app} />
        </>
      )}
      {seg === '上月今日' && <PastDay app={app} date={shiftMonths(app.today, -1)} />}
      {seg === '去年今日' && <PastDay app={app} date={shiftMonths(app.today, -12)} />}
    </main>
  );
}
