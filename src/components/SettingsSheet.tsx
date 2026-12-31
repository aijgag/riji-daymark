/**
 * 设置分工（1.1.0 Smith 反馈）：
 * - 今日页「设置饮食目标」只含饮食目标双模式 + 运动双账本；
 * - 右上角总设置分门别类：权限获取 / 提醒与备份 / 数据 / 其他，不混放。
 * 保存目标即新计划版本（生效日=今天）并立即在今日页生效，历史日期不改写。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Sheet } from './Sheets';
import { APP_VERSION, fmtSyncTime, friendlyOrigin, isPhoneOnlyOrigin } from './util';
import { HealthConnect } from './health';
import { toCsv, toMarkdown } from '../data/exporters';
import {
  customGoals, goalsFromEdited, recommendGoals,
} from '../data/goals';
import { Reminder, type ReminderStatus } from '../plugins/reminder';
import {
  DEFAULT_LEDGER,
  type ActivityLevel, type Aim, type BackupPeriod, type ExportData,
  type GoalMode, type LedgerMode, type LedgerSettings, type Profile, type Sex,
} from '../data/types';
import type { AppStore } from '../store';

interface ExportFile { filename: string; content: string }

const COUNT_LABELS: Record<string, string> = {
  foods: '食物', mealEntries: '饮食记录', weights: '体重记录', events: '事件',
  reflections: '反思', strength: '力量训练', cardio: '有氧运动',
  healthDays: '健康数据天数', screenDays: '屏幕数据天数',
  strengthTemplates: '训练模板', mealTemplates: '餐模板',
  importedExercise: '导入锻炼', dayCompletions: '完成标记',
};

const num = (v: string) => parseFloat(v) || 0;
const pct = (v: string) => Math.min(1, Math.max(0, num(v) / 100));

/**
 * 导出交付（SPEC-2.0.0 统一契约）：先写 Cache 并校验（大小>0、JSON 可解析），
 * 再经 SAF 系统保存对话框逐个保存；失败明确报错，绝不静默生成空文件。
 * Markdown 用 text/markdown，避免 .md.txt。
 */
const MIME: Record<string, string> = {
  json: 'application/json', md: 'text/markdown', csv: 'text/csv',
};
async function deliverFiles(
  app: AppStore, files: ExportFile[],
): Promise<'saved' | 'cancelled'> {
  for (const f of files) {
    if (!f.content.trim()) throw new Error(`${f.filename} 内容为空`);
    if (f.filename.endsWith('.json')) JSON.parse(f.content);
  }
  if (!Capacitor.isNativePlatform()) {
    for (const f of files) {
      const ext = f.filename.split('.').pop() ?? '';
      const blob = new Blob([f.content], { type: `${MIME[ext] ?? 'text/plain'};charset=utf-8` });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = f.filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }
    app.toast('已导出');
    return 'saved';
  }
  let savedAny = false;
  for (const f of files) {
    const written = await Filesystem.writeFile({
      path: f.filename, data: f.content,
      directory: Directory.Cache, encoding: Encoding.UTF8,
    });
    const stat = await Filesystem.stat({
      path: f.filename, directory: Directory.Cache,
    });
    const expected = new TextEncoder().encode(f.content).length;
    if (!(stat.size > 0) || stat.size !== expected) {
      throw new Error(`${f.filename} 写入校验失败`);
    }
    const ext = f.filename.split('.').pop() ?? '';
    const r = await Reminder.saveFileFromPath({
      filename: f.filename,
      mimeType: MIME[ext] ?? 'text/plain',
      sourcePath: written.uri,
    });
    if (r.cancelled) {
      app.toast(savedAny ? '已保存部分文件' : '已取消');
      return savedAny ? 'saved' : 'cancelled';
    }
    if (!r.saved) throw new Error(`${f.filename} 保存失败`);
    if (r.bytes != null && r.bytes !== stat.size) {
      throw new Error(`${f.filename} 保存字节不一致`);
    }
    savedAny = true;
  }
  app.toast(files.length > 1 ? `已保存 ${files.length} 个文件` : '已保存');
  return 'saved';
}

function Seg<T extends string>({ value, options, onChange }: {
  value: T;
  options: { k: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="seg3" style={{ marginTop: 0, marginBottom: 14 }}>
      {options.map((o) => (
        <button key={o.k} className={value === o.k ? 'on' : ''}
          onClick={() => onChange(o.k)}>{o.label}</button>
      ))}
    </div>
  );
}

function Field({ label, value, onChange, inputMode = 'decimal' }: {
  label: string; value: string; onChange: (v: string) => void;
  inputMode?: 'decimal' | 'numeric';
}) {
  return (
    <div className="field"><label>{label}</label>
      <input type="text" inputMode={inputMode} value={value}
        onChange={(e) => onChange(e.target.value)} /></div>
  );
}

/* ---------------- 饮食目标双模式 + 双账本 ---------------- */
function GoalSummary({ goals }: { goals: { kcal: number; p: number; c: number; f: number; fib: number } }) {
  return (
    <div className="goalsummary">
      <span className="capsule"><b>{goals.kcal} kcal</b></span>
      <span className="capsule">蛋白 <b>{goals.p}g</b></span>
      <span className="capsule">碳水 <b>{goals.c}g</b></span>
      <span className="capsule">脂肪 <b>{goals.f}g</b></span>
      <span className="capsule">纤维 <b>{goals.fib}g</b></span>
    </div>
  );
}
function GoalSection({ app, busy, run }: {
  app: AppStore; busy: boolean;
  run: (fn: () => Promise<void>, fail?: string) => void;
}) {
  const plan = app.dayGoal?.plan ?? null;
  const weightKg = app.latestWeight?.kg ?? null;
  // 默认只给推荐方案；另一种模式与账本收进高级设置折叠区
  const [mode, setMode] = useState<GoalMode>('recommended');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [aim, setAim] = useState<Aim>(plan?.aim ?? 'maintain');
  const [mult, setMult] = useState({
    p: String(plan?.proteinPerKg || 1.8),
    c: String(plan?.carbPerKg || 2.5),
    f: String(plan?.fatPerKg || 0.6),
    fib: String(plan?.fiberPer1000 || 14),
  });
  const [profile, setProfile] = useState({
    heightCm: app.profile.heightCm != null ? String(app.profile.heightCm) : '',
    age: app.profile.age != null ? String(app.profile.age) : '',
    sex: (app.profile.sex ?? 'male') as Sex,
    activity: app.profile.activity as ActivityLevel,
  });
  const profileObj: Profile = {
    heightCm: num(profile.heightCm) || null,
    age: num(profile.age) || null,
    sex: profile.sex,
    activity: profile.activity,
  };
  const rec = recommendGoals(profileObj, weightKg, aim, num(mult.fib) || 14);
  const [edited, setEdited] = useState<null | { kcal: string; p: string; f: string; fib: string }>(null);
  const recShown = edited ?? (rec ? {
    kcal: String(rec.goals.kcal), p: String(rec.goals.p),
    f: String(rec.goals.f), fib: String(rec.goals.fib),
  } : { kcal: '', p: '', f: '', fib: '' });
  const recGoals = recShown.kcal
    ? goalsFromEdited(num(recShown.kcal), num(recShown.p), num(recShown.f), num(recShown.fib))
    : null;
  const customPreview = weightKg ? customGoals({
    weightKg, proteinPerKg: num(mult.p), carbPerKg: num(mult.c),
    fatPerKg: num(mult.f), fiberPer1000: num(mult.fib) || 14,
  }) : null;
  const previewGoals = mode === 'custom' ? customPreview : recGoals;

  const initLedger = plan?.ledger ?? DEFAULT_LEDGER;
  const [ledgerMode, setLedgerMode] = useState<LedgerMode>(initLedger.mode);
  const [ledgerAim] = useState<Aim>(initLedger.aim);
  const [coef, setCoef] = useState({
    adaptive: String(Math.round(initLedger.adaptiveCoef * 100)),
    adaptiveCap: String(initLedger.adaptiveCapKcal),
    runRide: String(Math.round(initLedger.coefRunRide * 100)),
    walkStairs: String(Math.round(initLedger.coefWalkStairs * 100)),
    strength: String(Math.round(initLedger.coefStrength * 100)),
    staticCap: String(initLedger.staticCapKcal),
    minKcal: String(initLedger.minKcal),
    fatFloor: String(initLedger.fatFloorPerKg),
  });

  const goalsDiffer = !!(plan && previewGoals
    && (previewGoals.kcal !== plan.baseGoals.kcal || previewGoals.p !== plan.baseGoals.p
      || previewGoals.c !== plan.baseGoals.c || previewGoals.f !== plan.baseGoals.f
      || previewGoals.fib !== plan.baseGoals.fib));
  const pendingSwitch = !!(plan && previewGoals
    && (mode !== plan.mode || goalsDiffer || ledgerMode !== plan.ledger.mode));
  const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

  const cancelSwitch = () => {
    setMode(plan?.mode ?? 'recommended');
    setAim(plan?.aim ?? 'maintain');
    setEdited(null);
    setLedgerMode(initLedger.mode);
    setMult({
      p: String(plan?.proteinPerKg || 1.8),
      c: String(plan?.carbPerKg || 2.5),
      f: String(plan?.fatPerKg || 0.6),
      fib: String(plan?.fiberPer1000 || 14),
    });
    app.toast('已取消切换');
  };

  const save = () => run(async () => {
    if (!weightKg) { app.toast('先记录体重'); return; }
    const ledger: LedgerSettings = {
      mode: ledgerMode,
      aim: mode === 'recommended' ? aim : ledgerAim,
      adaptiveCoef: pct(coef.adaptive),
      adaptiveCapKcal: num(coef.adaptiveCap),
      coefRunRide: pct(coef.runRide),
      coefWalkStairs: pct(coef.walkStairs),
      coefStrength: pct(coef.strength),
      staticCapKcal: num(coef.staticCap),
      minKcal: num(coef.minKcal),
      fatFloorPerKg: num(coef.fatFloor),
    };
    if (mode === 'custom') {
      if (!num(mult.p) || !num(mult.c) || !num(mult.f)) { app.toast('倍数未填'); return; }
      await app.repo!.addGoalPlan({
        effectiveDate: app.today, mode, aim: ledgerAim, weightKg,
        proteinPerKg: num(mult.p), carbPerKg: num(mult.c), fatPerKg: num(mult.f),
        fiberPer1000: num(mult.fib) || 14,
        baseGoals: customPreview!, ledger,
      });
    } else {
      if (!rec || !recGoals) { app.toast('档案未填全'); return; }
      await app.repo!.saveProfile(profileObj);
      await app.repo!.addGoalPlan({
        effectiveDate: app.today, mode, aim, weightKg,
        proteinPerKg: Math.round((recGoals.p / weightKg) * 100) / 100,
        carbPerKg: Math.round((recGoals.c / weightKg) * 100) / 100,
        fatPerKg: Math.round((recGoals.f / weightKg) * 100) / 100,
        fiberPer1000: recGoals.kcal
          ? Math.round((recGoals.fib / recGoals.kcal) * 1000 * 10) / 10 : 14,
        baseGoals: recGoals, ledger,
      });
    }
    await app.refresh();
    app.toast('目标已保存');
  });

  const otherMode: GoalMode = mode === 'recommended' ? 'custom' : 'recommended';

  return (
    <>
      {plan && (
        <>
          <div className="seclabel">当前目标</div>
          <div className="statusrows" style={{ marginBottom: 10 }}>
            <div className="statusrow"><span>当前计划</span>
              <b>v{plan.version} · {plan.effectiveDate} 生效</b></div>
            <div className="statusrow"><span>最近体重</span>
              <b>{weightKg ? `${weightKg.toFixed(1)} kg · ${app.latestWeight!.date}` : '未记录'}</b></div>
          </div>
          <GoalSummary goals={plan.baseGoals} />
          {app.goals && app.dayGoal && (
            <div className="statusrows" style={{ marginBottom: 12 }}>
              <div className="statusrow"><span>今日生效</span>
                <b>{app.goals.kcal} kcal · 蛋白 {app.goals.p}g · 碳水 {app.goals.c}g</b></div>
              <div className="statusrow"><span>与计划差</span>
                <b>{app.goals.kcal - plan.baseGoals.kcal >= 0 ? '+' : ''}
                  {app.goals.kcal - plan.baseGoals.kcal} kcal
                  {app.dayGoal.adjustmentKcal !== 0
                    ? ` · 校正 ${app.dayGoal.adjustmentKcal > 0 ? '+' : ''}${app.dayGoal.adjustmentKcal}（按摄入与体重变化把计划热量调到更贴合实际消耗）`
                    : ''}
                  {app.dayGoal.activityKcal > 0
                    ? ` · 活动计入 +${app.dayGoal.activityKcal}` : ''}
                  {app.dayGoal.adjustmentKcal === 0 && app.dayGoal.activityKcal === 0
                    ? ' · 今天与计划一致' : ''}</b></div>
            </div>
          )}
        </>
      )}
      {!weightKg && (
        <button className="btn ghost" style={{ width: '100%', justifyContent: 'center', padding: 13, marginBottom: 12 }}
          onClick={() => app.openSheet('weight')}>记录体重</button>
      )}

      <div className="seclabel">{mode === 'recommended' ? '推荐方案' : '自定义倍数'}</div>
      <p className="modenote">
        {mode === 'recommended'
          ? '按身高、年龄和活动量算全天热量，适合直接照着吃。'
          : '按每公斤体重定蛋白、碳水、脂肪，适合自己控比例。'}
      </p>

      {mode === 'custom' ? (
        <>
          <div className="customgrid">
            <Field label="蛋白质（g/kg）" value={mult.p}
              onChange={(v) => setMult({ ...mult, p: v })} />
            <Field label="碳水（g/kg）" value={mult.c}
              onChange={(v) => setMult({ ...mult, c: v })} />
            <Field label="脂肪（g/kg）" value={mult.f}
              onChange={(v) => setMult({ ...mult, f: v })} />
            <Field label="纤维（g/1000kcal）" value={mult.fib}
              onChange={(v) => setMult({ ...mult, fib: v })} />
          </div>
          {customPreview && (
            <><div className="seclabel" style={{ marginTop: 4 }}>全天目标</div>
            <GoalSummary goals={customPreview} /></>
          )}
        </>
      ) : (
        <>
          <Seg value={aim} onChange={(v) => { setAim(v); setEdited(null); }}
            options={[
              { k: 'gain', label: '增肌' }, { k: 'maintain', label: '维持' },
              { k: 'lose', label: '减脂' },
            ]} />
          <div className="customgrid">
            <Field label="身高（cm）" value={profile.heightCm}
              onChange={(v) => { setProfile({ ...profile, heightCm: v }); setEdited(null); }} />
            <Field label="年龄" value={profile.age} inputMode="numeric"
              onChange={(v) => { setProfile({ ...profile, age: v }); setEdited(null); }} />
          </div>
          <Seg value={profile.sex}
            onChange={(v) => { setProfile({ ...profile, sex: v }); setEdited(null); }}
            options={[{ k: 'male', label: '男' }, { k: 'female', label: '女' }]} />
          <Seg value={profile.activity}
            onChange={(v) => { setProfile({ ...profile, activity: v }); setEdited(null); }}
            options={[
              { k: 'sedentary', label: '久坐' }, { k: 'light', label: '轻度' },
              { k: 'moderate', label: '中度' }, { k: 'active', label: '活跃' },
            ]} />
          {rec ? (
            <>
              <div className="statusrows" style={{ marginBottom: 12 }}>
                <div className="statusrow"><span>维持消耗</span><b>{rec.tdee} kcal</b></div>
                <div className="statusrow"><span>推荐范围</span>
                  <b>{rec.kcalRange[0]}–{rec.kcalRange[1]} kcal</b></div>
              </div>
              <div className="customgrid">
                <Field label="热量（kcal）" value={recShown.kcal}
                  onChange={(v) => setEdited({ ...recShown, kcal: v })} />
                <Field label="蛋白质（g）" value={recShown.p}
                  onChange={(v) => setEdited({ ...recShown, p: v })} />
                <Field label="脂肪（g）" value={recShown.f}
                  onChange={(v) => setEdited({ ...recShown, f: v })} />
                <Field label="膳食纤维（g）" value={recShown.fib}
                  onChange={(v) => setEdited({ ...recShown, fib: v })} />
              </div>
              {recGoals && (
                <><div className="seclabel" style={{ marginTop: 4 }}>全天目标</div>
                <GoalSummary goals={recGoals} /></>
              )}
            </>
          ) : (
            <div className="emptyline">填身高和年龄后生成推荐方案</div>
          )}
        </>
      )}

      {pendingSwitch && plan && previewGoals && (
        <div className="switchpreview">
          <div className="switchtitle">切换预览</div>
          <div className="switchline">
            <span className="nb">当前 {plan.baseGoals.kcal} kcal</span>
            <span aria-hidden="true">→</span>
            <span className="nb"><b>新方案 {previewGoals.kcal} kcal</b></span>
            <span className="nb">（{signed(previewGoals.kcal - plan.baseGoals.kcal)} kcal）</span>
          </div>
          <div className="switchline">
            <span className="nb">蛋白 {plan.baseGoals.p}→{previewGoals.p}g（{signed(previewGoals.p - plan.baseGoals.p)}）</span>
            <span className="nb">碳水 {plan.baseGoals.c}→{previewGoals.c}g（{signed(previewGoals.c - plan.baseGoals.c)}）</span>
            <span className="nb">脂肪 {plan.baseGoals.f}→{previewGoals.f}g（{signed(previewGoals.f - plan.baseGoals.f)}）</span>
          </div>
          {ledgerMode !== plan.ledger.mode && (
            <div className="switchline">
              <span className="nb">账本 {plan.ledger.mode === 'adaptive' ? '自适应' : '静态'}
                →{ledgerMode === 'adaptive' ? '自适应' : '静态'}</span>
            </div>
          )}
          <div className="sheetbtnrow" style={{ marginTop: 10 }}>
            <button className="btn ghost" onClick={cancelSwitch}>取消切换</button>
            <button className="btn accent" disabled={busy} onClick={save}>确认使用新方案</button>
          </div>
        </div>
      )}

      <button className="expandbtn advancedtoggle" aria-expanded={advancedOpen}
        onClick={() => setAdvancedOpen(!advancedOpen)}>
        {advancedOpen ? '收起高级设置 ▴' : '高级设置 ▾'}
      </button>
      {advancedOpen && (
        <div className="advancedbox">
          <div className="seclabel" style={{ marginTop: 8 }}>
            {otherMode === 'custom' ? '自定义倍数' : '推荐方案'}
          </div>
          <p className="modenote">
            {otherMode === 'custom'
              ? '按每公斤体重定蛋白、碳水、脂肪，适合自己控比例。'
              : '按身高、年龄和活动量算全天热量，适合直接照着吃。'}
          </p>
          <button className="btn ghost" style={{ width: '100%', justifyContent: 'center', padding: 13 }}
            onClick={() => { setMode(otherMode); setEdited(null); }}>
            {otherMode === 'custom' ? '切换到自定义倍数' : '切换到推荐方案'}
          </button>

          <div className="seclabel">运动消耗账本</div>
          <Seg value={ledgerMode} onChange={setLedgerMode}
            options={[{ k: 'adaptive', label: '自适应' }, { k: 'static', label: '静态' }]} />
          <p className="modenote">
            {ledgerMode === 'adaptive'
              ? '自适应：根据近几周摄入和体重变化慢慢校正。'
              : '静态：运动当天按消耗打折加回热量。'}
          </p>
          {ledgerMode === 'adaptive' ? (
            <div className="customgrid">
              <Field label="活动增量计入（%）" value={coef.adaptive}
                onChange={(v) => setCoef({ ...coef, adaptive: v })} />
              <Field label="增量上限（kcal）" value={coef.adaptiveCap}
                onChange={(v) => setCoef({ ...coef, adaptiveCap: v })} />
            </div>
          ) : (
            <div className="customgrid">
              <Field label="跑步/骑行计入（%）" value={coef.runRide}
                onChange={(v) => setCoef({ ...coef, runRide: v })} />
              <Field label="快走/爬楼计入（%）" value={coef.walkStairs}
                onChange={(v) => setCoef({ ...coef, walkStairs: v })} />
              <Field label="力量计入（%）" value={coef.strength}
                onChange={(v) => setCoef({ ...coef, strength: v })} />
              <Field label="运动计入上限（kcal）" value={coef.staticCap}
                onChange={(v) => setCoef({ ...coef, staticCap: v })} />
            </div>
          )}
          <div className="customgrid">
            <Field label="摄入下限（kcal）" value={coef.minKcal}
              onChange={(v) => setCoef({ ...coef, minKcal: v })} />
            <Field label="脂肪下限（g/kg）" value={coef.fatFloor}
              onChange={(v) => setCoef({ ...coef, fatFloor: v })} />
          </div>
        </div>
      )}

      <p className="modenote" style={{ marginTop: 14 }}>
        改目标从今天起生效，之前的日期仍按当时目标算。
      </p>
      <div className="sheetbtnrow">
        <button className="btn ghost" onClick={app.backSheet}>收起</button>
        <button className="btn accent" disabled={busy} onClick={save}>
          {pendingSwitch ? '确认使用新方案' : '保存目标'}
        </button>
      </div>
    </>
  );
}

/* ---------------- 晚间提醒（权限在「权限获取」类） ---------------- */
function ReminderSection({ app, busy, run }: {
  app: AppStore; busy: boolean;
  run: (fn: () => Promise<void>, fail?: string) => void;
}) {
  const [enabled, setEnabled] = useState(app.reminder.enabled);
  const [time, setTime] = useState(
    `${String(app.reminder.hour).padStart(2, '0')}:${String(app.reminder.minute).padStart(2, '0')}`);

  const save = () => run(async () => {
    const [h, m] = time.split(':').map(Number);
    const rem = { enabled, hour: h || 0, minute: m || 0 };
    await app.repo!.saveReminder(rem);
    try {
      const { recordedDateForReminder } = await import('../data/reminderLogic');
      await Reminder.schedule({
        ...rem, recordedDate: recordedDateForReminder(app.today, app.reflection),
      });
    } catch { /* 网页环境只存设置 */ }
    await app.refresh();
    app.toast(enabled ? '提醒已开启' : '提醒已关闭');
  });

  return (
    <>
      <div className="seclabel">晚间提醒</div>
      <div className="statusrows" style={{ marginBottom: 12 }}>
        <div className="statusrow"><span>当前状态</span>
          <b>{app.reminder.enabled ? '已开启 · 只在没记时响' : '已关闭'} · {
            String(app.reminder.hour).padStart(2, '0')}:{
            String(app.reminder.minute).padStart(2, '0')}</b></div>
      </div>
      <Seg value={enabled ? 'on' : 'off'} onChange={(v) => setEnabled(v === 'on')}
        options={[{ k: 'on', label: '开启' }, { k: 'off', label: '关闭' }]} />
      {(enabled || app.reminder.enabled) && (
        <>
          {enabled && (
            <div className="field"><label>提醒时间</label>
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></div>
          )}
          <button className="btn accent" style={{ width: '100%', justifyContent: 'center', padding: 13 }}
            disabled={busy} onClick={save}>保存提醒</button>
        </>
      )}
    </>
  );
}

/* ---------------- 定期备份 ---------------- */
function BackupSection({ app, busy, run, exportJson }: {
  app: AppStore; busy: boolean;
  run: (fn: () => Promise<void>, fail?: string) => void;
  exportJson: () => void;
}) {
  const [period, setPeriod] = useState<BackupPeriod>(app.backup.period);
  const save = (p: BackupPeriod) => {
    setPeriod(p);
    run(async () => {
      await app.repo!.saveBackup({ ...app.backup, period: p });
      await app.refresh();
    });
  };
  return (
    <>
      <div className="seclabel">自动备份</div>
      <Seg value={period} onChange={save}
        options={[
          { k: 'off', label: '关闭' }, { k: 'weekly', label: '每周' },
          { k: 'monthly', label: '每月' },
        ]} />
      <div className="statusrows" style={{ marginBottom: 12 }}>
        <div className="statusrow"><span>最近备份</span>
          <b>{app.backup.lastExportAt != null
            ? new Date(app.backup.lastExportAt).toLocaleString('zh-CN', { hour12: false })
            : '从未'}</b></div>
        {app.backupDueNow && (
          <div className="statusrow"><span>状态</span>
            <b>{app.backup.lastExportAt == null ? '首次备份' : '备份到期'}</b></div>
        )}
      </div>
      <button className="btn ghost" style={{ width: '100%', justifyContent: 'center', padding: 13 }}
        disabled={busy} onClick={exportJson}>立即导出备份</button>
    </>
  );
}

/* ---------------- 保活清单（按品牌分组） ---------------- */
const KEEPALIVE_COMMON = [
  '允许自动启动（设置搜「自启动」）',
  '允许后台活动',
  '关闭「优化电池使用」',
  '最近任务里锁定日迹',
];
const KEEPALIVE_BY_BRAND: Record<string, { label: string; items: string[] }> = {
  realme: {
    label: 'realme',
    items: [...KEEPALIVE_COMMON,
      '允许前台活动', '确认不在「应用快速冻结」名单', '关闭「睡眠待机优化」'],
  },
  vivo: {
    label: 'vivo',
    items: [...KEEPALIVE_COMMON,
      '后台高耗电允许运行', '关闭「睡眠模式」对日迹的限制'],
  },
  xiaomi: {
    label: '小米',
    items: [...KEEPALIVE_COMMON,
      '省电策略设为「无限制」', '允许后台弹出界面'],
  },
  generic: { label: '通用', items: KEEPALIVE_COMMON },
};
function brandGroup(brand: string, manufacturer: string): string {
  const b = `${brand} ${manufacturer}`.toLowerCase();
  if (/realme|oppo|oneplus|oplus/.test(b)) return 'realme';
  if (/vivo|iqoo/.test(b)) return 'vivo';
  if (/xiaomi|redmi|poco/.test(b)) return 'xiaomi';
  return 'generic';
}
function KeepaliveSheet({ app }: { app: AppStore }) {
  const [group, setGroup] = useState('generic');
  const [device, setDevice] = useState('');
  const items = KEEPALIVE_BY_BRAND[group].items;
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  useEffect(() => {
    Reminder.getDeviceBrand()
      .then((d) => {
        setGroup(brandGroup(d.brand ?? '', d.manufacturer ?? ''));
        setDevice([d.brand, d.model].filter(Boolean).join(' '));
      })
      .catch(() => {});
  }, []);
  return (
    <Sheet app={app} name="keepalive">
      <h3>保活清单</h3>
      <div className="statusrows" style={{ marginTop: 14 }}>
        <div className="statusrow"><span>机型</span>
          <b>{device || KEEPALIVE_BY_BRAND[group].label}</b></div>
        {items.map((item) => (
          <div className="statusrow" key={item}>
            <span style={{ flex: 1 }}>{item}</span>
            <button className={`checkbtn ${checked[item] ? 'on' : ''}`}
              aria-label={item}
              onClick={() => setChecked({ ...checked, [item]: !checked[item] })}>
              {checked[item] ? '✓' : ''}
            </button>
          </div>
        ))}
      </div>
      <div className="btnrow" style={{ marginTop: 12 }}>
        <button className="btn ghost" style={{ flex: 1, justifyContent: 'center', padding: 13 }}
          onClick={() => void Reminder.openAppSettings()
            .catch(() => app.toast('当前环境不可用'))}>应用设置</button>
        <button className="btn ghost" style={{ flex: 1, justifyContent: 'center', padding: 13 }}
          onClick={() => void Reminder.openBatterySettings()
            .catch(() => app.toast('当前环境不可用'))}>电池优化设置</button>
        <button className="btn ghost" style={{ flex: 1, justifyContent: 'center', padding: 13 }}
          onClick={app.backSheet}>返回</button>
      </div>
    </Sheet>
  );
}

function SettingsSheet({ app }: { app: AppStore }) {
  const [counts, setCounts] = useState<Record<string, unknown> | null>(null);
  const [pendingImport, setPendingImport] = useState<unknown>(null);
  const [importName, setImportName] = useState('');
  const [clearOpen, setClearOpen] = useState(false);
  const [clearText, setClearText] = useState('');
  const [busy, setBusy] = useState(false);
  const [reminderStatus, setReminderStatus] = useState<ReminderStatus | null>(null);
  const refreshReminderStatus = () => {
    Reminder.getStatus().then(setReminderStatus).catch(() => setReminderStatus(null));
  };
  useEffect(refreshReminderStatus, []);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    app.repo?.counts()
      .then((c) => setCounts(c as Record<string, unknown>))
      .catch(() => setCounts(null));
  }, [app.repo, app.dataVersion]);

  const run = (fn: () => Promise<void>, fail = '操作失败') => {
    if (busy) return;
    setBusy(true);
    fn().catch((e) => app.toast(
      e instanceof Error && e.message ? `${fail}：${e.message}` : fail,
    )).finally(() => setBusy(false));
  };

  const exportAs = (kind: 'json' | 'md' | 'csv') => run(async () => {
    const data = await app.repo!.exportAll();
    const stamp = app.today.replace(/-/g, '');
    if (kind === 'json') {
      const r = await deliverFiles(app, [{
        filename: `riji-backup-${stamp}.json`,
        content: JSON.stringify(data, null, 2),
      }]);
      if (r === 'saved') {
        await app.repo!.saveBackup({ ...app.backup, lastExportAt: Date.now() });
        await app.refresh();
      }
    } else if (kind === 'md') {
      await deliverFiles(app, [{
        filename: `riji-${stamp}.md`, content: toMarkdown(data),
      }]);
    } else {
      await deliverFiles(app, toCsv(data).map((f) => ({
        filename: `riji-csv-${stamp}-${f.filename}`,
        content: f.content,
      })));
    }
  }, '导出失败');

  const onImportFile = async (file: File) => {
    try {
      const text = await file.text();
      setPendingImport(JSON.parse(text));
      setImportName(file.name);
    } catch {
      app.toast('文件无法解析');
    }
  };

  const doImport = () => run(async () => {
    await app.repo!.importAll(pendingImport as ExportData);
    setPendingImport(null);
    // 导入的提醒设置立即重排闹钟
    try { await Reminder.schedule(await app.repo!.getReminder()); } catch { /* 网页 */ }
    await app.refresh();
    app.toast('已导入恢复');
  }, '导入失败');

  const doClear = () => run(async () => {
    await app.repo!.clearAll();
    try {
      await Reminder.schedule({ enabled: false, hour: 21, minute: 30 });
    } catch { /* 网页 */ }
    setClearOpen(false);
    setClearText('');
    await app.refresh();
    app.toast('已清空');
  }, '清空失败');

  const status = app.healthStatus;
  const phoneOnly = isPhoneOnlyOrigin(app.healthOrigins);
  const hcAvailable = !!status?.available;

  const Row = ({ label, value, children }: {
    label: string; value?: string; children?: ReactNode;
  }) => (
    <div className="setrow">
      <span className="setlabel">{label}</span>
      {value != null && <b className="setvalue">{value}</b>}
      {children && <span className="setactions">{children}</span>}
    </div>
  );
  const SmallBtn = ({ label, onClick, disabled }: {
    label: string; onClick: () => void; disabled?: boolean;
  }) => (
    <button className="setbtn" disabled={disabled} onClick={onClick}>{label}</button>
  );

  return (
    <Sheet app={app} name="settings">
      <h3>设置</h3>

      <div className="seclabel">权限获取</div>
      <section className="setgroup">
        <Row label="Health Connect"
          value={status == null ? '—'
            : !hcAvailable ? '不可用'
            : app.healthAuthorized ? '已授权' : '未授权'}>
          <SmallBtn label="健康授权" onClick={() => void app.requestHealth()} />
          <SmallBtn label="同步健康" onClick={() => void app.syncHealth(true)} />
        </Row>
        {hcAvailable && app.healthOrigins != null && app.healthOrigins.length > 0 && (
          <Row label="数据源"
            value={[...new Set(app.healthOrigins.map(friendlyOrigin))].join('、')} />
        )}
        {app.healthLastSync != null && (
          <Row label="最近同步" value={fmtSyncTime(app.healthLastSync)} />
        )}
        {phoneOnly && hcAvailable && (
          <Row label="手表数据源">
            <SmallBtn label="去授权数据源"
              onClick={() => void HealthConnect.openSettings()
                .catch(() => app.toast('当前环境不可用'))} />
          </Row>
        )}
        <Row label="屏幕时间"
          value={app.usageGranted == null ? '—' : app.usageGranted ? '已授权' : '未授权'}>
          <SmallBtn label="屏幕授权" onClick={() => void app.requestUsage()} />
          <SmallBtn label="同步屏幕" onClick={() => void app.syncScreen(true)} />
        </Row>
        <Row label="通知权限"
          value={reminderStatus == null ? '—'
            : reminderStatus.notificationGranted ? '已授权' : '未授权'}>
          <SmallBtn label="授权通知"
            onClick={() => void Reminder.requestNotificationPermission()
              .then(refreshReminderStatus).catch(() => app.toast('当前环境不可用'))} />
        </Row>
        <Row label="精确闹钟"
          value={reminderStatus == null ? '—'
            : reminderStatus.exactAlarmGranted ? '已授权' : '未授权'}>
          <SmallBtn label="精确闹钟设置"
            onClick={() => void Reminder.openExactAlarmSettings()
              .catch(() => app.toast('当前环境不可用'))} />
        </Row>
        <Row label="保活清单">
          <SmallBtn label="查看 ›" onClick={() => app.openSheet('keepalive')} />
        </Row>
        <Row label="健康诊断">
          <SmallBtn label="诊断 ›" onClick={() => app.openSheet('diagnostics')} />
        </Row>
      </section>

      <div className="seclabel">提醒与备份</div>
      <section className="setgroup">
        <ReminderSection app={app} busy={busy} run={run} />
        <BackupSection app={app} busy={busy} run={run}
          exportJson={() => exportAs('json')} />
      </section>

      <div className="seclabel">数据</div>
      <section className="setgroup">
        <div className="setsublabel">导出数据</div>
        <div className="exportrow">
          <button className="btn ghost" disabled={busy}
            onClick={() => exportAs('json')}>JSON</button>
          <button className="btn ghost" disabled={busy}
            onClick={() => exportAs('md')}>Markdown</button>
          <button className="btn ghost" disabled={busy}
            onClick={() => exportAs('csv')}>CSV</button>
        </div>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onImportFile(f);
            e.target.value = '';
          }} />
        <button className="btn accent importbtn"
          disabled={busy} onClick={() => fileRef.current?.click()}>导入恢复</button>
        {pendingImport != null && (
          <div className="confirmbox">
            <div className="confirmtitle">{importName}</div>
            <div className="btnrow">
              <button className="btn accent" style={{ flex: 1, justifyContent: 'center', padding: 12 }}
                disabled={busy} onClick={doImport}>覆盖导入</button>
              <button className="btn ghost" style={{ flex: 1, justifyContent: 'center', padding: 12 }}
                onClick={() => setPendingImport(null)}>取消</button>
            </div>
          </div>
        )}
        {counts && (
          <>
            <div className="setsublabel">数据计数</div>
            <div className="countgrid">
              {Object.entries(counts).map(([k, v]) => (
                <div className="countcell" key={k}>
                  <b>{String(v)}</b><span>{COUNT_LABELS[k] ?? k}</span>
                </div>
              ))}
            </div>
          </>
        )}
        {!clearOpen ? (
          <button className="btn ghost danger clearbtn"
            onClick={() => setClearOpen(true)}>清空所有数据</button>
        ) : (
          <div className="confirmbox dangerbox">
            <div className="field"><label>输入「清空」确认</label>
              <input type="text" value={clearText} onChange={(e) => setClearText(e.target.value)} /></div>
            <div className="btnrow">
              <button className="btn dangerbtn" style={{ flex: 1, justifyContent: 'center', padding: 12 }}
                disabled={busy || clearText !== '清空'} onClick={doClear}>清空所有数据</button>
              <button className="btn ghost" style={{ flex: 1, justifyContent: 'center', padding: 12 }}
                onClick={() => { setClearOpen(false); setClearText(''); }}>取消</button>
            </div>
          </div>
        )}
      </section>

      <div className="seclabel">其他</div>
      <section className="setgroup">
        <Row label="版本" value={`日迹 ${APP_VERSION}`} />
      </section>
    </Sheet>
  );
}

/* ---------------- 今日页：设置饮食目标（只含目标+账本） ---------------- */
function GoalSettingsSheet({ app }: { app: AppStore }) {
  const [busy, setBusy] = useState(false);
  const run = (fn: () => Promise<void>, fail = '操作失败') => {
    if (busy) return;
    setBusy(true);
    fn().catch(() => app.toast(fail)).finally(() => setBusy(false));
  };
  return (
    <Sheet app={app} name="goalSettings">
      <h3>设置饮食目标</h3>
      <GoalSection app={app} busy={busy} run={run} />
    </Sheet>
  );
}

/* ---------------- 诊断（信息自洽，原始 JSON 折叠开发者区） ---------------- */
const DIAG_TYPES: { k: string; label: string }[] = [
  { k: 'steps', label: '步数' },
  { k: 'activeCalories', label: '活动热量' },
  { k: 'sleep', label: '睡眠' },
  { k: 'exercise', label: '锻炼' },
  { k: 'distance', label: '距离' },
  { k: 'elevation', label: '爬升高度' },
  { k: 'speed', label: '速度' },
  { k: 'heartRate', label: '心率' },
  { k: 'oxygen', label: '血氧饱和度' },
];
function DiagnosticsSheet({ app }: { app: AppStore }) {
  const [text, setText] = useState('加载中');
  const [rows, setRows] = useState<[string, string][]>([]);
  const [devOpen, setDevOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const out: Record<string, unknown> = {};
      let status: Awaited<ReturnType<typeof HealthConnect.getStatus>> | null = null;
      try { status = await HealthConnect.getStatus(); out.status = status; }
      catch (e) { out.statusError = e instanceof Error ? e.message : String(e); }
      let diag: Awaited<ReturnType<typeof HealthConnect.diagnostics>> | null = null;
      try { diag = await HealthConnect.diagnostics(); out.diagnostics = diag; }
      catch (e) { out.diagnosticsError = e instanceof Error ? e.message : String(e); }
      if (!alive) return;
      const available = !!status?.available;
      const list: [string, string][] = [];
      list.push(['Health Connect', available ? '可用' : '不可用']);
      list.push(['最近同步', fmtSyncTime(app.healthLastSync)]);
      if (app.healthError) list.push(['同步错误', app.healthError]);
      if (available && diag) {
        if (diag.timezone) list.push(['时区', diag.timezone]);
        const counts = (diag.counts30 ?? {}) as Record<string, number | undefined>;
        const latest = (diag.latestByType ?? {}) as Record<string, string | null>;
        for (const t of DIAG_TYPES) {
          const n = counts[t.k];
          const last = latest[t.k];
          list.push([`近 30 天${t.label}`,
            `${n ?? 0} 条${last ? ` · 最近 ${new Date(last).toLocaleString('zh-CN', { hour12: false })}` : ''}`]);
        }
        list.push(['数据源', diag.origins?.length
          ? [...new Set(diag.origins.map(friendlyOrigin))].join('、') : '无']);
        const latestOrigin = (pick: (d: typeof app.health30[number]) => string | null) => {
          for (let i = app.health30.length - 1; i >= 0; i--) {
            const o = pick(app.health30[i]);
            if (o) return o;
          }
          return null;
        };
        const sel = diag.selectedOrigins as
          Record<string, string | null> | undefined;
        const srcRows: [string, string | null][] = [
          ['步数来源', latestOrigin((d) => d.stepsOrigin) ?? sel?.steps ?? null],
          ['活动热量来源', latestOrigin((d) => d.activeOrigin) ?? sel?.activeKcal ?? null],
          ['睡眠来源', latestOrigin((d) => d.sleepOrigin) ?? sel?.sleep ?? null],
          ['锻炼来源', sel?.exercise ?? null],
          ['心率血氧来源', sel?.vitals ?? sel?.heartRate ?? null],
        ];
        for (const [label, origin] of srcRows) {
          list.push([label, origin ? friendlyOrigin(origin) : '无数据']);
        }
        list.push(['静息心率算法', '夜间/清晨低位采样均值']);
      }
      setRows(list);
      setText(JSON.stringify(out, null, 2));
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Sheet app={app} name="diagnostics">
      <h3>Health Connect 诊断</h3>
      {rows.length > 0 && (
        <div className="statusrows" style={{ marginTop: 14 }}>
          {rows.map(([k, v]) => (
            <div className="statusrow" key={k}><span>{k}</span><b>{v}</b></div>
          ))}
        </div>
      )}
      <button className="expandbtn" aria-expanded={devOpen}
        onClick={() => setDevOpen(!devOpen)}>
        {devOpen ? '收起开发者详情 ▴' : '开发者详情 ▾'}
      </button>
      {devOpen && <pre className="diagpre">{text}</pre>}
      <div className="btnrow" style={{ marginTop: 12 }}>
        <button className="btn ghost" style={{ flex: 1, justifyContent: 'center', padding: 13 }}
          onClick={() => void app.syncHealth(true)}>同步</button>
        <button className="btn ghost" style={{ flex: 1, justifyContent: 'center', padding: 13 }}
          onClick={() => {
            navigator.clipboard?.writeText(text)
              .then(() => app.toast('已复制'))
              .catch(() => app.toast('复制失败'));
          }}>复制诊断</button>
        <button className="btn ghost" style={{ flex: 1, justifyContent: 'center', padding: 13 }}
          onClick={app.backSheet}>返回</button>
      </div>
    </Sheet>
  );
}

export default function SettingsSheets({ app }: { app: AppStore }) {
  return (
    <>
      <SettingsSheet app={app} />
      <GoalSettingsSheet app={app} />
      <DiagnosticsSheet app={app} />
      <KeepaliveSheet app={app} />
    </>
  );
}
