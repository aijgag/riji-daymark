/** 日历页：真实数据翻月，标记点按当天记录类别；点一天摘要，再点同一天全天详细。 */
import { useEffect, useState } from 'react';
import {
  dateRange, dateStr, fmtMin, num, parseDate, sumEntries, vitalsOf,
} from '../components/util';
import type { ImportedExercise } from '../store';
import type { AppStore } from '../store';

const CAT_DEFS: { k: string; label: string; color: string }[] = [
  { k: 'food', label: '饮食', color: '#e07b1f' },
  { k: 'exercise', label: '运动', color: '#3d8b37' },
  { k: 'health', label: '睡眠', color: '#7c4dff' },
  { k: 'event', label: '事件', color: '#1f6fd6' },
  { k: 'reflection', label: '反思', color: '#d6336c' },
  { k: 'weight', label: '体重', color: '#0e9594' },
];

/** 圆点两行排布（Smith 定版）：1/2/3 一行，4=2×2，5=3+2，6=3+3，均居中 */
export function dotRows(marks: string[]): string[][] {
  if (marks.length <= 3) return marks.length ? [marks] : [];
  if (marks.length === 4) return [marks.slice(0, 2), marks.slice(2)];
  return [marks.slice(0, 3), marks.slice(3)];
}

interface MonthData {
  /** date -> 记录类别（饮食/运动/睡眠步数/事件/体重） */
  marks: Map<string, string[]>;
  recordedDays: number;
  avgKcal: number | null;
  avgProtein: number | null;
  avgSleep: number | null;
  trainingCount: number;
}
const emptyMonth = (): MonthData => ({
  marks: new Map(), recordedDays: 0,
  avgKcal: null, avgProtein: null, avgSleep: null, trainingCount: 0,
});
interface DaySummary {
  date: string;
  kcal: number; p: number; c: number; f: number; fib: number; hasFood: boolean;
  sleepMinutes: number | null;
  steps: number | null;
  exercise: string | null;
  restingHeartRate: number | null;
  spo2Avg: number | null;
  events: string[];
  weightKg: number | null;
  screenMinutes: number | null;
  hasReflection: boolean;
}

export default function Calendar({ app }: { app: AppStore }) {
  const now = parseDate(app.today);
  const [offset, setOffset] = useState(0);
  const [sel, setSel] = useState<string>(app.today);
  const [month, setMonth] = useState<MonthData | null>(null);
  const [summary, setSummary] = useState<DaySummary | null>(null);

  const base = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const y = base.getFullYear();
  const m = base.getMonth() + 1;
  const firstDow = (base.getDay() + 6) % 7;
  const daysInMonth = new Date(y, m, 0).getDate();
  const prevDays = new Date(y, m - 1, 0).getDate();
  const monthFrom = dateStr(base);
  const monthTo = dateStr(new Date(y, m - 1, daysInMonth));

  useEffect(() => {
    if (!app.repo) return;
    let alive = true;
    const repo = app.repo;
    (async () => {
      const repoX = repo as typeof repo & {
        listImportedExercise?: (f: string, t: string) => Promise<ImportedExercise[]>;
      };
      const [entries, health, strength, cardio, weights, reflections, imported] =
        await Promise.all([
          repo.entriesBetween(monthFrom, monthTo),
          repo.healthBetween(monthFrom, monthTo),
          repo.strengthBetween(monthFrom, monthTo),
          repo.cardioBetween(monthFrom, monthTo),
          repo.weightsBetween(monthFrom, monthTo),
          repo.reflectionsBetween(monthFrom, monthTo),
          repoX.listImportedExercise?.(monthFrom, monthTo).catch(() => []) ?? [],
        ]);
      const eventCounts = await Promise.all(
        dateRange(monthFrom, monthTo).map((d) =>
          repo.eventsForDate(d).then((e) => [d, (e ?? []).length] as const).catch(() => [d, 0] as const)),
      );
      if (!alive) return;
      const cats = new Map<string, Set<string>>();
      const mark = (date: string, cat: string) => {
        if (!cats.has(date)) cats.set(date, new Set());
        cats.get(date)!.add(cat);
      };
      (entries ?? []).forEach((e) => mark(e.date, 'food'));
      (health ?? []).forEach((h) => {
        if (h.sleepMinutes != null || h.steps != null) mark(h.date, 'health');
      });
      (strength ?? []).forEach((s) => mark(s.date, 'exercise'));
      (cardio ?? []).forEach((s) => mark(s.date, 'exercise'));
      (imported ?? []).filter((e) => !e.ignored)
        .forEach((e) => mark(e.date, 'exercise'));
      (weights ?? []).forEach((w) => mark(w.date, 'weight'));
      (reflections ?? []).forEach((r) => {
        if (r.feeling || r.q1 || r.q2 || r.q3) mark(r.date, 'reflection');
      });
      eventCounts.forEach(([d, n]) => { if (n > 0) mark(d, 'event'); });
      const marks = new Map([...cats].map(([d, set]) => [
        d, CAT_DEFS.map((c) => c.k).filter((k) => set.has(k)),
      ]));
      // 当月统计（只算今天及以前的真实记录）
      const past = (d: string) => d <= app.today;
      const nutByDay = new Map<string, { kcal: number; p: number }>();
      (entries ?? []).forEach((e) => {
        if (!past(e.date)) return;
        const cur = nutByDay.get(e.date) ?? { kcal: 0, p: 0 };
        cur.kcal += e.kcal; cur.p += e.p;
        nutByDay.set(e.date, cur);
      });
      const nutDays = [...nutByDay.values()];
      const sleepVals = (health ?? [])
        .filter((h) => past(h.date) && h.sleepMinutes != null)
        .map((h) => h.sleepMinutes!);
      setMonth({
        marks,
        recordedDays: [...marks.keys()].filter(past).length,
        avgKcal: nutDays.length
          ? nutDays.reduce((a, n) => a + n.kcal, 0) / nutDays.length : null,
        avgProtein: nutDays.length
          ? nutDays.reduce((a, n) => a + n.p, 0) / nutDays.length : null,
        avgSleep: sleepVals.length
          ? sleepVals.reduce((a, b) => a + b, 0) / sleepVals.length : null,
        trainingCount:
          (strength ?? []).filter((x) => past(x.date)).length
          + (cardio ?? []).filter((x) => past(x.date)).length
          + (imported ?? []).filter((x) => past(x.date) && !x.ignored && !x.merged).length,
      });
    })().catch(() => { if (alive) setMonth(emptyMonth()); });
    return () => { alive = false; };
  }, [app.repo, app.dataVersion, app.today, monthFrom, monthTo]);

  useEffect(() => {
    if (!app.repo) return;
    let alive = true;
    const repo = app.repo;
    (async () => {
      const repoX = repo as typeof repo & {
        listImportedExercise?: (f: string, t: string) => Promise<ImportedExercise[]>;
      };
      const [entries, health, strength, cardio, events, weights, screen, reflection, imported] =
        await Promise.all([
          repo.entriesForDate(sel),
          repo.healthBetween(sel, sel),
          repo.strengthForDate(sel),
          repo.cardioForDate(sel),
          repo.eventsForDate(sel),
          repo.weightsBetween(sel, sel),
          repo.screenDay(sel).catch(() => null),
          repo.reflectionForDate(sel),
          repoX.listImportedExercise?.(sel, sel).catch(() => []) ?? [],
        ]);
      if (!alive) return;
      const sums = sumEntries(entries ?? []);
      const exParts = [
        ...(strength ?? []).map((s) => `力量 ${s.parts.join('+')}`),
        ...(cardio ?? []).map((s) => `${s.type} ${s.minutes}分钟`),
        ...(imported ?? []).filter((e) => !e.ignored)
          .map((e) => `${e.type} ${Math.round(e.minutes)}分钟`),
      ];
      const vit = vitalsOf((health ?? [])[0]);
      setSummary({
        date: sel,
        ...sums, hasFood: (entries ?? []).length > 0,
        sleepMinutes: (health ?? [])[0]?.sleepMinutes ?? null,
        steps: (health ?? [])[0]?.steps ?? null,
        exercise: exParts.length ? exParts.join(' · ') : null,
        restingHeartRate: vit.restingHeartRate ?? null,
        spo2Avg: vit.spo2Avg ?? null,
        events: (events ?? []).map((e) => e.title),
        weightKg: (weights ?? [])[0]?.kg ?? null,
        screenMinutes: screen?.totalMinutes ?? null,
        hasReflection: !!(reflection && (reflection.feeling || reflection.q1 || reflection.q2 || reflection.q3)),
      });
    })().catch(() => { if (alive) setSummary(null); });
    return () => { alive = false; };
  }, [app.repo, app.dataVersion, sel]);

  const pickDay = (date: string) => {
    if (sel === date && summary?.date === date) {
      app.openDay(date);
      return;
    }
    setSel(date);
  };

  const selD = parseDate(sel);
  const summaryEmpty = summary && !summary.hasFood && summary.sleepMinutes == null
    && summary.steps == null && !summary.exercise && summary.events.length === 0
    && summary.weightKg == null && summary.screenMinutes == null && !summary.hasReflection
    && summary.restingHeartRate == null && summary.spo2Avg == null;

  return (
    <main className="page on">
      <section className="card">
        <h2 className="calhead">
          <span className="calnav">
            <button aria-label="上个月" onClick={() => setOffset(offset - 1)}>‹</button>
            <span>{y} 年 {m} 月</span>
            <button aria-label="下个月" onClick={() => setOffset(offset + 1)}>›</button>
          </span>
          {offset !== 0 && (
            <button className="more morebtn" onClick={() => { setOffset(0); setSel(app.today); }}>
              回到本月
            </button>
          )}
        </h2>
        <div className="cal">
          {['一', '二', '三', '四', '五', '六', '日'].map((d) => (
            <div className="dow" key={d}>{d}</div>
          ))}
          {Array.from({ length: firstDow }, (_, i) => (
            <div className="day dim" key={'p' + i}>
              {prevDays - firstDow + 1 + i}<div className="dots" />
            </div>
          ))}
          {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => {
            const date = dateStr(new Date(y, m - 1, d));
            const marks = month?.marks.get(date) ?? [];
            const future = date > app.today;
            return (
              <div key={d}
                className={`day ${date === app.today ? 'today' : ''} ${sel === date ? 'sel' : ''} ${future ? 'future' : ''}`}
                onClick={() => pickDay(date)}>
                {d}
                <div className="dots">
                  {!future && dotRows(marks).map((row, ri) => (
                    <span className="dotrow" key={ri}>
                      {row.map((k) => (
                        <span key={k} className="cdot" data-cat={k}
                          style={{ background: CAT_DEFS.find((c) => c.k === k)?.color }} />
                      ))}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <div className="callegend">
          {CAT_DEFS.map((c) => (
            <span key={c.k} className="callegend-item">
              <span className="cdot" style={{ background: c.color }} />{c.label}
            </span>
          ))}
        </div>
      </section>

      <section className="card">
        <h2>{selD.getMonth() + 1} 月 {selD.getDate()} 日
          {sel === app.today && <span className="more">今天</span>}</h2>
        {!summary || summary.date !== sel ? (
          <div className="emptyline">加载中</div>
        ) : summaryEmpty ? (
          <div className="emptyline">未记录</div>
        ) : (
          <>
            <div className="capsules" style={{ margin: 0 }}>
              <span className="capsule">睡眠 <b>{fmtMin(summary.sleepMinutes)}</b></span>
              {summary.hasFood && (
                <>
                  <span className="capsule nut-kcal">
                    <b>{Math.round(summary.kcal)} kcal</b>
                  </span>
                  <span className="capsule nut-macros">
                    蛋白 {Math.round(summary.p)}g · 碳水 {Math.round(summary.c)}g ·
                    脂肪 {Math.round(summary.f)}g · 纤维 {Math.round(summary.fib)}g
                  </span>
                </>
              )}
              <span className="capsule">步数 <b>{num(summary.steps)}</b></span>
              {summary.restingHeartRate != null && (
                <span className="capsule">静息心率 <b>
                  {Math.round(summary.restingHeartRate)} 次/分</b></span>
              )}
              {summary.spo2Avg != null && (
                <span className="capsule">血氧 <b>{Math.round(summary.spo2Avg)}%</b></span>
              )}
              {summary.weightKg != null && (
                <span className="capsule">体重 <b>{summary.weightKg.toFixed(1)} kg</b></span>
              )}
              {summary.screenMinutes != null && (
                <span className="capsule">屏幕 <b>{fmtMin(summary.screenMinutes)}</b></span>
              )}
              {summary.exercise && <span className="capsule">运动 <b>{summary.exercise}</b></span>}
              {summary.hasReflection && <span className="capsule">反思 <b>已写</b></span>}
            </div>
            {summary.events.length > 0 && (
              <p className="note" style={{ textAlign: 'left', marginTop: 12 }}>
                {summary.events.join(' · ')}
              </p>
            )}
            <button className="expandbtn" onClick={() => app.openDay(sel)}>
              全天记录 ›
            </button>
          </>
        )}
      </section>

      <section className="card monthstats">
        <h2>{m} 月统计</h2>
        {!month ? (
          <div className="emptyline">加载中</div>
        ) : month.recordedDays === 0 ? (
          <div className="emptyline">未记录</div>
        ) : (
          <div className="capsules" style={{ margin: 0 }}>
            <span className="capsule">记录 <b>{month.recordedDays} 天</b></span>
            {month.avgKcal != null && (
              <span className="capsule">日均 <b>{Math.round(month.avgKcal)} kcal</b> ·
                蛋白 {Math.round(month.avgProtein ?? 0)}g</span>
            )}
            {month.avgSleep != null && (
              <span className="capsule">睡眠均值 <b>{fmtMin(month.avgSleep)}</b></span>
            )}
            <span className="capsule">训练 <b>{month.trainingCount} 次</b></span>
          </div>
        )}
      </section>
    </main>
  );
}
