/** 今日页：核心三件 hero、营养优先、快捷紧凑、今日事实（含生命体征）、运动（含导入锻炼）、档案、反思与完成标记。全部真实数据，空状态不冒充。 */
import { useEffect, useState } from 'react';
import Icon, { type IconName } from '../components/Icon';
import {
  APP_VERSION, NUT_DEFS, fmtKm, fmtMin, fmtPace, friendlyOrigin,
  healthSourceLabel, mealLabel, num, pad, sumEntries, vitalsOf,
} from '../components/util';
import { nextAction } from '../components/hero';
import { dayNarrative } from '../data/narrative';
import { feelingLabel, reflectionDone } from '../data/types';
import type { AppStore } from '../store';

const quickDefs: { k: string; label: string; icon: IconName }[] = [
  { k: 'breakfast', label: '早餐', icon: 'sun' },
  { k: 'lunch', label: '午餐', icon: 'bowl' },
  { k: 'dinner', label: '晚餐', icon: 'moon' },
  { k: 'snack', label: '加餐', icon: 'plus' },
  { k: 'strength', label: '力量', icon: 'dumbbell' },
  { k: 'cardio', label: '有氧', icon: 'pulse' },
  { k: 'reflect', label: '反思', icon: 'pen' },
  { k: 'weight', label: '体重', icon: 'scale' },
];

export default function Today({ app }: { app: AppStore }) {
  const [ringMode, setRingMode] = useState<'now' | 'left'>('now');
  const [delArm, setDelArm] = useState<string | null>(null);
  const sums = sumEntries(app.entries);
  const goals = app.goals;
  const kcalGoal = goals?.kcal || 1;
  const pct = goals ? Math.min(1, sums.kcal / kcalGoal) : 0;
  const weightStale = app.weightAge != null && app.weightAge > 7;

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, 20000);
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', tick);
    };
  }, []);

  const hasMeal = (m: string) => app.entries.some((e) => e.meal === m);
  const importedActive = app.importedToday.filter((e) => !e.ignored);
  const hasExercise = app.strength.length > 0 || app.cardio.length > 0
    || importedActive.length > 0;
  const hero = nextAction(now, {
    breakfast: hasMeal('breakfast'),
    lunch: hasMeal('lunch'),
    dinner: hasMeal('dinner'),
    snack: hasMeal('snack'),
    weight: app.weightAge != null && app.weightAge <= 6,
    exercise: hasExercise,
    reflection: reflectionDone(app.reflection),
  });
  const yesterdayHas = hero.meal
    ? app.yesterdayEntries.some((e) => e.meal === hero.meal) : false;
  const coreDone = [app.entries.length > 0, hasExercise,
    reflectionDone(app.reflection)].filter(Boolean).length;

  const heroGo = () => {
    if (app.dayCompleted) { app.openDay(app.today); return; }
    if (hero.meal) app.openFood(hero.meal);
    else if (hero.kind === 'weight') app.openSheet('weight');
    else if (hero.kind === 'exercise') app.openSheet('train');
    else if (hero.kind === 'reflect') app.openSheet('reflect');
    else app.openSheet('meals');
  };

  const healthToday = app.health30.find((d) => d.date === app.today);
  const vitals = vitalsOf(healthToday);
  const weightShown = app.todayWeight ?? app.latestWeight;
  const granted = (perm: string) => app.healthGranted.some((g) => g.endsWith(perm));
  const sleepSrc = healthSourceLabel(healthToday?.sleepOrigin, healthToday?.syncedAt);
  const stepsSrc = healthSourceLabel(healthToday?.stepsOrigin, healthToday?.syncedAt);
  const vitalsSrc = healthSourceLabel(vitals.vitalsOrigin, healthToday?.syncedAt);

  const quickAction = (k: string) => {
    if (k === 'breakfast' || k === 'lunch' || k === 'dinner' || k === 'snack') app.openFood(k);
    else if (k === 'strength') app.openSheet('train');
    else if (k === 'cardio') app.openSheet('cardio');
    else if (k === 'weight') app.openSheet('weight');
    else if (k === 'reflect') app.openSheet('reflect');
  };

  /** 有数据进详情；未授权才进授权页（P1-4） */
  const openHealth = (sheet: 'sleep' | 'steps', hasData: boolean, perm: string) => {
    if (hasData || granted(perm)) app.openSheet(sheet);
    else app.openSheet('healthAuth');
  };

  const del = async (fn: () => Promise<void>) => {
    try { await fn(); await app.refresh(); } catch { app.toast('删除失败'); }
  };

  const facts: {
    k: string; icon: IconName; bg: string; color: string;
    v: string; src: string; onClick: () => void;
  }[] = [
    {
      k: '睡眠', icon: 'moon', bg: '#efe8fd', color: '#6a47b6',
      v: fmtMin(healthToday?.sleepMinutes),
      src: healthToday?.sleepMinutes != null ? sleepSrc
        : granted('READ_SLEEP') ? '无数据' : '未授权',
      onClick: () => openHealth('sleep', healthToday?.sleepMinutes != null, 'READ_SLEEP'),
    },
    {
      k: '步数', icon: 'steps', bg: '#fdeadd', color: '#b0562a',
      v: num(healthToday?.steps),
      src: healthToday?.steps != null ? stepsSrc
        : granted('READ_STEPS') ? '无数据' : '未授权',
      onClick: () => openHealth('steps', healthToday?.steps != null, 'READ_STEPS'),
    },
    {
      k: '屏幕', icon: 'phone', bg: '#e8edff', color: '#3557c9',
      v: fmtMin(app.screenToday?.totalMinutes),
      src: app.usageGranted === false ? '未授权' : '',
      onClick: () => app.openSheet('screen'),
    },
    {
      k: '体重', icon: 'scale', bg: '#e6efd5', color: '#4b6827',
      v: weightShown ? `${weightShown.kg.toFixed(1)} kg` : '—',
      src: weightShown && !app.todayWeight ? weightShown.date.slice(5) : '',
      onClick: () => app.openSheet('weightDetail'),
    },
    {
      k: '静息心率', icon: 'heart', bg: '#fde8ec', color: '#c2334e',
      v: vitals.restingHeartRate != null ? `${Math.round(vitals.restingHeartRate)} 次/分` : '—',
      src: vitals.restingHeartRate != null ? vitalsSrc
        : granted('READ_HEART_RATE') ? '无数据' : '未授权',
      onClick: () => openHealth('sleep', vitals.restingHeartRate != null, 'READ_HEART_RATE'),
    },
    {
      k: '血氧', icon: 'drop', bg: '#e3f2f1', color: '#0e7c7b',
      v: vitals.spo2Avg != null ? `${Math.round(vitals.spo2Avg)}%` : '—',
      src: vitals.spo2Avg != null ? vitalsSrc
        : granted('READ_OXYGEN_SATURATION') ? '无数据' : '未授权',
      onClick: () => openHealth('sleep', vitals.spo2Avg != null, 'READ_OXYGEN_SATURATION'),
    },
  ];

  return (
    <main className="page on">
      <div className="hero">
        <div className="now">现在 · {pad(now.getHours())}:{pad(now.getMinutes())}</div>
        <div className="big">{app.dayCompleted ? '今天记完了 ✓' : hero.title}</div>
        <div className="corechips" aria-label="核心三件">
          <span className={app.entries.length ? 'on' : ''}>吃</span>
          <span className={hasExercise ? 'on' : ''}>练</span>
          <span className={reflectionDone(app.reflection) ? 'on' : ''}>想</span>
          <b>{coreDone}/3</b>
          {app.dayCompleted && <span className="on">已完成</span>}
        </div>
        <div className="btnrow">
          {app.dayCompleted ? (
            <button className="btn" onClick={heroGo}>今日详情</button>
          ) : app.entries.length === 0 && app.yesterdayEntries.length > 0 ? (
            <>
              <button className="btn" onClick={() => void app.copyYesterdayAll()}>
                复制昨天整天
              </button>
              <button className="btn ghost" onClick={heroGo}>自己选</button>
            </>
          ) : hero.meal && yesterdayHas ? (
            <>
              <button className="btn" onClick={() => void app.copyYesterdayMeal(hero.meal!)}>
                一键复制昨天{mealLabel(hero.meal)}
              </button>
              <button className="btn ghost" onClick={heroGo}>自己选</button>
            </>
          ) : (
            <button className="btn" onClick={heroGo}>{hero.button}</button>
          )}
        </div>
      </div>

      {weightStale && (
        <button className="alertrow" onClick={() => app.openSheet('weight')}>
          <Icon name="scale" /><span>体重 {app.weightAge} 天未更新</span><b>更新体重</b>
        </button>
      )}
      {app.backupDueNow && (
        <button className="alertrow" onClick={() => app.openSheet('settings')}>
          <Icon name="review" />
          <span>{app.backup.lastExportAt == null ? '首次备份' : '备份到期'}</span>
          <b>立即备份</b>
        </button>
      )}
      {app.dayGoal?.loseTooFast && (
        <button className="alertrow" onClick={() => app.openSheet('goalSettings')}>
          <Icon name="pulse" /><span>减重速率偏快</span><b>上调摄入</b>
        </button>
      )}

      <div className="seclabel">今日营养</div>
      <section className="card">
        <h2>
          <span>营养进度</span>
          <span className="cardheadbtns">
            <button className="more morebtn" onClick={() => app.openSheet('meals')}>
              每餐详情 ›
            </button>
            <button className="more morebtn" onClick={() => app.openSheet('goalSettings')}>
              {goals ? '调整饮食目标' : '设置饮食目标'}
            </button>
          </span>
        </h2>
        <div className="ringwrap">
          <div className="ringcol">
            <div className="ring">
              <svg width="104" height="104">
                <circle cx="52" cy="52" r="45" fill="none" stroke="var(--chip)" strokeWidth="10" />
                <circle cx="52" cy="52" r="45" fill="none" stroke="var(--accent)" strokeWidth="10"
                  strokeLinecap="round" strokeDasharray="283" strokeDashoffset={283 * (1 - pct)} />
              </svg>
              <div className="center" style={{ cursor: 'pointer' }}
                onClick={() => setRingMode(ringMode === 'now' ? 'left' : 'now')}>
                <b>{ringMode === 'left' && goals
                  ? Math.max(0, Math.round(goals.kcal - sums.kcal))
                  : Math.round(sums.kcal)}</b>
                <span>{ringMode === 'left' && goals ? '剩余 kcal'
                  : goals ? `/ ${goals.kcal} kcal` : 'kcal'}</span>
              </div>
            </div>
            {goals && (
              <button className="ringtoggle"
                onClick={() => setRingMode(ringMode === 'now' ? 'left' : 'now')}>
                {ringMode === 'now' ? '看剩余' : '看已摄入'}
              </button>
            )}
          </div>
          <div className="macros">
            {NUT_DEFS.slice(1).map((n) => {
              const goal = goals?.[n.k];
              const p = goal ? Math.min(100, Math.round((sums[n.k] / goal) * 100)) : 0;
              return (
                <div className="macro" key={n.k}>
                  <div className="macroline"><b>{n.label}</b></div>
                  <div className="macroval nb">
                    {Math.round(sums[n.k])}/{goal ?? '—'}g{goal ? ` · ${p}%` : ''}
                  </div>
                  <div className="bar"><i style={{ width: p + '%', background: n.color }} /></div>
                </div>
              );
            })}
          </div>
        </div>
        {app.dayGoal && (app.dayGoal.extraKcal !== 0 || app.dayGoal.estimate) && (
          <div className="goalnote">
            {app.dayGoal.plan.ledger.mode === 'adaptive' ? (
              app.dayGoal.estimate?.status === 'ok'
                ? <>反推消耗 {app.dayGoal.estimate.tdee} kcal（按摄入与体重变化估算的全天消耗）
                    {app.dayGoal.adjustmentKcal !== 0
                      && <> · 校正 {app.dayGoal.adjustmentKcal > 0 ? '+' : ''}{app.dayGoal.adjustmentKcal}（为贴合目标对计划热量做的增减）</>}
                    {app.dayGoal.activityKcal > 0 && <> · 活动增量 +{app.dayGoal.activityKcal}</>}</>
                : <>自适应{app.dayGoal.estimate?.status === 'insufficient-weight'
                    ? '称重不足，未校正' : '记录不足，未校正'}
                    {app.dayGoal.activityKcal > 0 && <> · 活动增量 +{app.dayGoal.activityKcal}</>}</>
            ) : (
              <>静态账本{app.dayGoal.activityKcal > 0
                ? ` · 运动计入 +${app.dayGoal.activityKcal} kcal` : ''}</>
            )}
          </div>
        )}
      </section>

      <div className="seclabel">快捷记录</div>
      <div className="quickrow compact">
        {quickDefs.map((d) => (
          <button key={d.k} className="qa" onClick={() => quickAction(d.k)}>
            <span className="ic"><Icon name={d.icon} /></span>{d.label}
          </button>
        ))}
      </div>

      <div className="seclabel">身体与手机</div>
      <div className="factcard">
        <div className="facttop"><span className="ft">今日事实</span></div>
        <div className="factgrid">
          {facts.map((f) => (
            <button key={f.k} onClick={f.onClick}>
              <div className="ic" style={{ background: f.bg, color: f.color }}>
                <Icon name={f.icon} />
              </div>
              <div className="v">{f.v}</div>
              <div className="k">{f.k}</div>
              <div className="src">{f.src}</div>
            </button>
          ))}
        </div>
      </div>

      {(app.strength.length > 0 || app.cardio.length > 0 || app.importedToday.length > 0) && (
        <>
          <div className="seclabel">今日运动</div>
          <section className="card">
            {app.strength.map((s) => (
              <div className="entryrow" key={s.id}>
                <div className="info">
                  <div className="name">力量 · {s.parts.join(' + ') || '训练'}</div>
                  <div className="sub">
                    {s.exercises.map((ex) =>
                      `${ex.name} ${ex.sets.map((set) =>
                        `${set.weightKg == null ? '自重' : set.weightKg + 'kg'}×${set.reps}`).join(' ')}`,
                    ).join('；')}
                  </div>
                </div>
                <button className={`delbtn ${delArm === s.id ? 'arm' : ''}`} aria-label="删除"
                  onClick={() => {
                    if (delArm !== s.id) { setDelArm(s.id); return; }
                    setDelArm(null);
                    if (app.repo) void del(() => app.repo!.deleteStrength(s.id));
                  }}>
                  {delArm === s.id ? '删' : <Icon name="trash" />}
                </button>
              </div>
            ))}
            {app.cardio.map((s) => (
              <div className="entryrow" key={s.id}>
                <div className="info">
                  <div className="name">{s.type} · {s.minutes} 分钟</div>
                  <div className="sub">
                    {[s.distanceKm != null ? `${s.distanceKm} km` : null,
                      s.floors != null ? `${s.floors} 层` : null].filter(Boolean).join(' · ') || '有氧'}
                  </div>
                </div>
                <button className={`delbtn ${delArm === s.id ? 'arm' : ''}`} aria-label="删除"
                  onClick={() => {
                    if (delArm !== s.id) { setDelArm(s.id); return; }
                    setDelArm(null);
                    if (app.repo) void del(() => app.repo!.deleteCardio(s.id));
                  }}>
                  {delArm === s.id ? '删' : <Icon name="trash" />}
                </button>
              </div>
            ))}
            {app.importedToday.map((e) => (
              <div className="entryrow" key={e.id}>
                <div className="info">
                  <div className="name">
                    {e.type} · {Math.round(e.minutes)} 分钟
                    {e.merged && <span className="tag">已合并</span>}
                    {e.ignored && <span className="tag">已忽略</span>}
                  </div>
                  <div className="sub">
                    {[
                      friendlyOrigin(e.origin),
                      fmtKm(e.distanceMeters),
                      e.elevationGainedMeters != null
                        ? `爬升 ${Math.round(e.elevationGainedMeters)} m` : null,
                      fmtPace(e.avgSpeedMps) ? `配速 ${fmtPace(e.avgSpeedMps)}` : null,
                      e.activeKcal != null ? `${Math.round(e.activeKcal)} kcal` : null,
                      e.avgHeartRate != null
                        ? `心率 ${Math.round(e.avgHeartRate)}${e.maxHeartRate != null ? `/${Math.round(e.maxHeartRate)}` : ''} 次/分` : null,
                      e.routePoints != null ? `含路线 · ${e.routePoints} 个轨迹点` : null,
                    ].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <button className="copybtn" style={{ marginTop: 0 }}
                  onClick={() => void app.ignoreImported(e.id)}>
                  {e.ignored ? '恢复' : '忽略'}
                </button>
              </div>
            ))}
          </section>
        </>
      )}

      {(app.entries.length > 0 || hasExercise
        || app.events.length > 0 || healthToday?.sleepMinutes != null
        || app.screenToday?.totalMinutes || app.reflection) && (
        <>
          <div className="seclabel">今日档案</div>
          <section className="card">
            <p className="narrative" style={{ margin: 0 }}>
              {dayNarrative({
                sleepMinutes: healthToday?.sleepMinutes ?? null,
                steps: healthToday?.steps ?? null,
                weightKg: app.todayWeight?.kg ?? null,
                entries: app.entries, goals,
                strength: app.strength, cardio: app.cardio,
                screenMinutes: app.screenToday?.totalMinutes ?? null,
                events: app.events, reflection: app.reflection,
              })}
            </p>
          </section>
        </>
      )}

      <div className="seclabel">晚间反思</div>
      <section className="card">
        {app.events.map((ev) => (
          <div className="event tappable-row" key={ev.id} onClick={() => app.openEvent(ev)}>
            <span className="tag">{ev.tag}</span>
            <span className="t">{ev.title || feelingLabel(ev.feeling)}</span>
            {ev.detail && <div className="d">{ev.detail}</div>}
          </div>
        ))}
        {reflectionDone(app.reflection) && (
          <div className="reflectpreview">
            {app.reflection?.feeling && (
              <p><span className="tag">{feelingLabel(app.reflection.feeling)}</span></p>
            )}
            {[app.reflection!.q1, app.reflection!.q2, app.reflection!.q3]
              .filter(Boolean).map((q, i) => <p key={i}>{q}</p>)}
          </div>
        )}
        <button className="reflectbtn" onClick={() => app.openSheet('reflect')}>
          <Icon name="moon" /><span>今日反思</span>
        </button>
        <button className="btn ghost eventaddbtn" onClick={() => app.openEvent(null)}>
          ＋ 记事件
        </button>
        <button className={`btn ${app.dayCompleted ? 'ghost' : ''}`}
          style={{ width: '100%', justifyContent: 'center', padding: 15, fontSize: 15.5, marginTop: 12 }}
          onClick={() => void app.toggleDayCompleted()}>
          {app.dayCompleted ? '已完成今日记录 ✓ · 撤销' : '完成今日记录'}
        </button>
      </section>
      <p className="note">日迹 {APP_VERSION}</p>
    </main>
  );
}
