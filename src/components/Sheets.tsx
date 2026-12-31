/**
 * 全部居中弹窗（定版规则：居中、右上角关闭、点弹窗外可关、打开时背景锁滚动）。
 * 弹窗内容只在打开时挂载，状态每次打开从真实数据初始化。
 */
import { useEffect, useState, type ReactNode } from 'react';
import Icon, { type IconName } from './Icon';
import DetailSheets from './DetailSheets';
import SettingsSheets from './SettingsSheet';
import {
  EVENT_TAGS, MEALS, SNACKS, mealLabel, nowHM, snackByHour, snackLabel, sumEntries,
} from './util';
import { FOOD_CATEGORIES } from '../data/foods-seed';
import {
  FEELINGS,
  type Feeling, type Food, type MealTemplate, type MealType, type SnackSlot,
  type StrengthSession, type StrengthTemplate,
} from '../data/types';
import {
  entriesToTemplateItems, exerciseHistory, exerciseNames, lastStrengthForParts,
  mealTemplateKcal, strengthToDraft,
} from '../data/history';
import { SEARCH_KIND_LABEL, type SearchHit } from '../data/search';
import type { AppStore, SheetName } from '../store';

const FULLPAGE_SHEETS: SheetName[] = ['settings', 'goalSettings', 'diagnostics', 'keepalive'];

export function Sheet({ app, name, children, className = '' }: {
  app: AppStore; name: Exclude<SheetName, null>; children: ReactNode; className?: string;
}) {
  const on = app.sheet === name;
  const inStack = app.sheetStack.includes(name);
  const fullpage = FULLPAGE_SHEETS.includes(name);
  return (
    <div className={`sheet modal ${fullpage ? 'fullpage' : ''} ${className} ${on ? 'on' : ''}`}
      aria-hidden={!on}>
      <button className="modalclose" aria-label={fullpage ? '返回' : '关闭'}
        onClick={app.backSheet}>{fullpage ? '‹' : '✕'}</button>
      {inStack && <div className="sheetbody">{children}</div>}
    </div>
  );
}

const mealIcons: Record<MealType, IconName> = {
  breakfast: 'sun', lunch: 'bowl', dinner: 'moon', snack: 'plus',
};

async function guard(app: AppStore, fn: () => Promise<void>, failMsg = '保存失败') {
  try { await fn(); } catch { app.toast(failMsg); }
}

/* ---------------- 添加食物（含自定义食物） ---------------- */
function FoodSheet({ app }: { app: AppStore }) {
  const meal = app.curMeal;
  const [foods, setFoods] = useState<Food[]>(app.foods);
  // 不默认预选：初始无选中，选了食物份量区才出现
  const [selId, setSelId] = useState<string | null>(null);
  const [grams, setGrams] = useState<number>(100);
  const [snackSlot, setSnackSlot] = useState<SnackSlot>(snackByHour());
  const [customOpen, setCustomOpen] = useState(false);
  const [query, setQuery] = useState('');
  const hasFrequent = app.foods.some((f) => f.useCount > 0);
  // 打开先是常吃清单点选，搜索/分类是备选（无常吃时直接展开全部）
  const [showAll, setShowAll] = useState(!hasFrequent);
  const [cat, setCat] = useState<string>(hasFrequent ? '常吃' : '全部');
  const [editing, setEditing] = useState<Food | null>(null);
  const [cf, setCf] = useState({ name: '', kcal: '', p: '', c: '', f: '', fib: '', serving: '' });
  const [delArm, setDelArm] = useState<string | null>(null);
  const [mealTemplates, setMealTemplates] = useState<MealTemplate[]>([]);
  const [frequent, setFrequent] = useState<{ food: Food; count: number }[] | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [added, setAdded] = useState<Record<string, { entryId: string; grams: number }>>(() => {
    const init: Record<string, { entryId: string; grams: number }> = {};
    for (const e of app.entries) {
      if (e.meal === meal && e.foodId) {
        init[e.foodId] = {
          entryId: e.id, grams: (init[e.foodId]?.grams ?? 0) + e.grams,
        };
      }
    }
    return init;
  });
  const [tplDelArm, setTplDelArm] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    app.repo?.listMealTemplates()
      .then((list) => { if (alive) setMealTemplates((list ?? []).filter((t) => t.meal === meal)); })
      .catch(() => {});
    const repoX = app.repo as typeof app.repo & {
      frequentFoodsForMeal?: (m: MealType, limit: number) =>
        Promise<{ food: Food; count: number }[]>;
    };
    repoX?.frequentFoodsForMeal?.(meal, 30)
      .then((list) => { if (alive) setFrequent(list ?? []); })
      .catch(() => { if (alive) setFrequent([]); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const food = foods.find((f) => f.id === selId) ?? null;
  const r = grams / 100;

  const pickFood = (f: Food) => {
    setSelId(f.id);
    setGrams(f.lastGrams ?? f.servingGrams ?? 100);
  };

  const startEdit = (f: Food) => {
    setEditing(f);
    setCf({
      name: f.name, kcal: String(f.kcal), p: String(f.p), c: String(f.c),
      f: String(f.f), fib: String(f.fib),
      serving: f.servingGrams != null ? String(f.servingGrams) : '',
    });
    setCustomOpen(true);
  };

  const saveCustom = () => guard(app, async () => {
    const num = (v: string) => parseFloat(v) || 0;
    if (!cf.name.trim()) { app.toast('食物名称未填'); return; }
    const serving = parseFloat(cf.serving);
    const fields = {
      name: cf.name.trim(),
      kcal: num(cf.kcal), p: num(cf.p), c: num(cf.c), f: num(cf.f), fib: num(cf.fib),
      servingGrams: serving > 0 ? serving : null,
      lastGrams: serving > 0 ? serving : null,
    };
    let saved: Food;
    if (editing) {
      saved = { ...editing, ...fields };
      await app.repo!.updateFood(saved);
    } else {
      saved = await app.repo!.addFood(fields);
    }
    let list = await app.repo!.listFoods();
    if (!list.some((f) => f.id === saved.id)) {
      list = await app.repo!.listFoods();
    }
    if (!list.some((f) => f.id === saved.id)) {
      app.toast('保存失败，请重试');
      return;
    }
    setFoods(list);
    pickFood(list.find((f) => f.id === saved.id) ?? saved);
    setCustomOpen(false);
    setEditing(null);
    if (!editing) { setShowAll(true); setCat('我的'); setQuery(''); }
    await app.refresh();
    app.toast('已保存到食物库');
  });

  const frequentFoods = frequent && frequent.length
    ? frequent.map((x) => foods.find((f) => f.id === x.food.id) ?? x.food)
    : [...foods].filter((f) => f.useCount > 0)
      .sort((a, b) => b.useCount - a.useCount);
  const shownFoods = !showAll
    ? frequentFoods
    : foods.filter((f) =>
      (cat === '全部' || (cat === '常吃' ? f.useCount > 0
        : cat === '我的' ? !f.builtin : f.category === cat))
      && (!query.trim() || f.name.includes(query.trim())));
  const yesterdayMealHas = app.yesterdayEntries.some((e) => e.meal === meal);
  const todayMealHas = app.entries.some((e) => e.meal === meal);

  /** 常吃一键直加：按上次克数直接记入，不关弹窗，可连加几样。 */
  const quickAdd = (f: Food) => void guard(app, async () => {
    const g = f.lastGrams ?? f.servingGrams ?? 100;
    const r = g / 100;
    const entry = await app.repo!.addEntry({
      date: app.today, meal,
      snackSlot: meal === 'snack' ? snackSlot : null,
      foodId: f.id, foodName: f.name, grams: g,
      kcal: f.kcal * r, p: f.p * r, c: f.c * r, f: f.f * r, fib: f.fib * r,
    });
    setAdded((prev) => ({
      ...prev,
      [f.id]: { entryId: entry.id, grams: (prev[f.id]?.grams ?? 0) + g },
    }));
    setFoods(await app.repo!.listFoods());
    await app.refresh();
    app.toast(`已添加 ${f.name} ${g}g`);
  });
  const undoQuickAdd = (f: Food) => void guard(app, async () => {
    const cur = added[f.id];
    if (!cur) return;
    await app.repo!.deleteEntry(cur.entryId);
    setAdded((prev) => {
      const next = { ...prev };
      delete next[f.id];
      return next;
    });
    setFoods(await app.repo!.listFoods());
    await app.refresh();
    app.toast(`已撤销 ${f.name}`);
  }, '撤销失败');

  const applyTemplate = (t: MealTemplate) => void guard(app, async () => {
    await app.repo!.applyMealTemplate(t, app.today);
    await app.refresh();
    app.closeSheets();
    app.toast(`已加入 ${t.name}`);
  });
  const deleteTemplate = (t: MealTemplate) => {
    if (tplDelArm !== t.id) { setTplDelArm(t.id); return; }
    void guard(app, async () => {
      await app.repo!.deleteMealTemplate(t.id);
      setMealTemplates(mealTemplates.filter((x) => x.id !== t.id));
      setTplDelArm(null);
      await app.refresh();
      app.toast('已删除');
    }, '删除失败');
  };

  const deleteFood = (f: Food) => {
    if (delArm !== f.id) {
      setDelArm(f.id);
      if (f.builtin) app.toast('内置食物，再点一次删除');
      return;
    }
    void guard(app, async () => {
      await app.repo!.deleteFood(f.id);
      const list = await app.repo!.listFoods();
      setFoods(list);
      if (selId === f.id) { setSelId(null); }
      setDelArm(null);
      await app.refresh();
      app.toast('已删除');
    }, '删除失败');
  };

  const add = () => {
    if (!food || !(grams > 0)) { app.toast('克数未填'); return; }
    void guard(app, async () => {
      // addEntry 同步更新食物 lastGrams
      await app.repo!.addEntry({
        date: app.today, meal,
        snackSlot: meal === 'snack' ? snackSlot : null,
        foodId: food.id, foodName: food.name, grams,
        kcal: food.kcal * r, p: food.p * r, c: food.c * r, f: food.f * r, fib: food.fib * r,
      });
      await app.refresh();
      app.closeSheets();
      app.toast(`已添加 ${food.name} ${grams}g`);
    });
  };

  return (
    <Sheet app={app} name="food" className="foodsheet">
      <h3>{mealLabel(meal)} · 添加食物</h3>
      <div className="foodscroll">
      {meal === 'snack' && (
        <div className="typechips on" style={{ marginTop: 14 }}>
          {SNACKS.map((s) => (
            <button key={s.k} className={snackSlot === s.k ? 'on' : ''}
              onClick={() => setSnackSlot(s.k)}>{s.label}</button>
          ))}
        </div>
      )}

      {mealTemplates.length > 0 && (
        <div>
          {mealTemplates.map((t) => (
            <div className="tplrow" key={t.id}>
              <div className="info">
                <div className="name">{t.name}</div>
                <div className="sub">
                  {t.items.map((i) => `${i.foodName} ${i.grams}g`).join('、')}
                  {' · '}{Math.round(mealTemplateKcal(t))} kcal
                </div>
              </div>
              <button className="copybtn" onClick={() => applyTemplate(t)}>加入</button>
              <button className={`delbtn ${tplDelArm === t.id ? 'arm' : ''}`}
                aria-label="删除餐模板" onClick={() => deleteTemplate(t)}>
                {tplDelArm === t.id ? '删' : <Icon name="trash" />}
              </button>
            </div>
          ))}
        </div>
      )}
      {yesterdayMealHas && !todayMealHas && (
        <button className="copybtn" style={{ marginTop: 12 }}
          onClick={() => void app.copyYesterdayMeal(meal)}>
          复制昨天{mealLabel(meal)}
        </button>
      )}
      {!showAll && <div className="seclabel">常吃</div>}
      {showAll ? (
        <>
          <div className="searchbox">
            <input type="text" aria-label="搜索食物" placeholder="搜索食物" value={query}
              onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="filterchips">
            {(['全部', '常吃', ...FOOD_CATEGORIES.slice(1)] as const).map((c) => (
              <button key={c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{c}</button>
            ))}
          </div>
        </>
      ) : (
        <button className="btn ghost searchallbtn"
          onClick={() => { setShowAll(true); setCat('全部'); }}>
          <Icon name="search" />搜索全部食物
        </button>
      )}
      {shownFoods.length > 0 ? (
        <div>
          {shownFoods.map((f) => (
            <div key={f.id}>
              <div className={`food compact ${f.id === selId ? 'sel' : ''}`}
                onClick={() => pickFood(f)}>
                <div className="check">{f.id === selId ? '✓' : ''}</div>
                <div className="info">
                  <div className="name">{f.name}</div>
                  <div className="sub foodsub">
                    <span className="nb">{f.kcal} kcal/100g</span>
                    {' · '}<span className="nb">蛋白 {f.p}g</span>
                    {f.lastGrams != null && <> · <span className="nb">上次 {f.lastGrams}g</span></>}
                    {f.useCount > 0 && <> · <span className="nb">吃过 {f.useCount} 次</span></>}
                    {added[f.id] && (
                      <> · <span className="nb addedtag">已添加 {added[f.id].grams}g</span></>
                    )}
                  </div>
                </div>
                {added[f.id] && (
                  <button className="copybtn" style={{ marginTop: 0 }}
                    aria-label={`撤销添加${f.name}`}
                    onClick={(e) => { e.stopPropagation(); undoQuickAdd(f); }}>撤销</button>
                )}
                <button className="quickaddbtn" aria-label={`直接添加${f.name}`}
                  onClick={(e) => { e.stopPropagation(); quickAdd(f); }}>＋</button>
                <button className="delbtn" aria-label="食物操作"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenuFor(menuFor === f.id ? null : f.id);
                  }}>⋯</button>
              </div>
              {menuFor === f.id && (
                <div className="foodmenu">
                  <button className="copybtn" style={{ marginTop: 0 }}
                    aria-label="修改食物"
                    onClick={() => { setMenuFor(null); startEdit(f); }}>修改食物</button>
                  <button className={`copybtn ${delArm === f.id ? 'dangerbtn' : ''}`}
                    style={{ marginTop: 0 }} aria-label="删除食物"
                    onClick={() => deleteFood(f)}>
                    {delArm === f.id ? '再点一次删除' : '删除食物'}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="emptyline">没有匹配的食物</div>
      )}

      <button className="expandbtn" onClick={() => {
        setEditing(null);
        setCf({ name: '', kcal: '', p: '', c: '', f: '', fib: '', serving: '' });
        setCustomOpen(true);
      }}>
        ＋ 自定义食物
      </button>
      {customOpen && (
        <div className="editmask" onClick={() => { setCustomOpen(false); setEditing(null); }}>
          <div className="editmodal" role="dialog" aria-label={editing ? '修改食物' : '自定义食物'}
            onClick={(e) => e.stopPropagation()}>
            <h3>{editing ? '修改食物' : '自定义食物'}</h3>
            <div className="field" style={{ marginTop: 14 }}><label>食物名称</label>
              <input type="text" value={cf.name}
                onChange={(e) => setCf({ ...cf, name: e.target.value })} /></div>
            <div className="customgrid">
              {([
                ['kcal', '热量 kcal / 100g'], ['p', '蛋白质 g / 100g'],
                ['c', '碳水 g / 100g'], ['f', '脂肪 g / 100g'],
                ['fib', '膳食纤维 g / 100g'], ['serving', '常用份量 g'],
              ] as const).map(([key, label]) => (
                <div className="field" key={key}><label>{label}</label>
                  <input type="text" inputMode="decimal" value={cf[key]}
                    onChange={(e) => setCf({ ...cf, [key]: e.target.value })} /></div>
              ))}
            </div>
            <div className="sheetbtnrow">
              <button className="btn ghost"
                onClick={() => { setCustomOpen(false); setEditing(null); }}>取消</button>
              <button className="btn accent" onClick={saveCustom}>保存到食物库</button>
            </div>
          </div>
        </div>
      )}
      </div>
      {!food && (
        <div className="sheetfoot">
          <div className="sheetbtnrow" style={{ marginTop: 0 }}>
            <button className="btn ghost" onClick={app.backSheet}>收起</button>
          </div>
        </div>
      )}
      {food && (
        <div className="sheetfoot">
          <div className="stepper">
            <button aria-label="减少" onClick={() => setGrams(Math.max(5, grams - 10))}>−</button>
            <div className="amt">
              <input type="text" inputMode="decimal" aria-label="克数" value={grams}
                onChange={(e) => setGrams(parseFloat(e.target.value) || 0)} />
              <small>克</small>
            </div>
            <button aria-label="增加" onClick={() => setGrams(grams + 10)}>＋</button>
          </div>
          <div className="quick">
            {[50, 100, 150, 200].map((g) => (
              <button key={g} className={grams === g ? 'on' : ''} onClick={() => setGrams(g)}>{g}g</button>
            ))}
          </div>
          <div className="portionline">
            <span className="pname">{food.name}</span>{' '}
            <span className="nb">{grams}g ≈ <b>{Math.round(food.kcal * r)} kcal</b></span>
            {' · '}<span className="nb">蛋白 <b>{(food.p * r).toFixed(1)}g</b></span>
            {' · '}<span className="nb">碳水 <b>{(food.c * r).toFixed(1)}g</b></span>
            {' · '}<span className="nb">脂肪 <b>{(food.f * r).toFixed(1)}g</b></span>
            {' · '}<span className="nb">纤维 <b>{(food.fib * r).toFixed(1)}g</b></span>
          </div>
          <div className="sheetbtnrow" style={{ marginTop: 0 }}>
            <button className="btn ghost" onClick={app.backSheet}>收起</button>
            <button className="btn accent" onClick={add}>添加</button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

/* ---------------- 每餐详情 ---------------- */
function MealsSheet({ app }: { app: AppStore }) {
  const total = sumEntries(app.entries);
  const [tplFor, setTplFor] = useState<MealType | null>(null);
  const [delArm, setDelArm] = useState<string | null>(null);
  const [tplName, setTplName] = useState('');
  const saveTemplate = (meal: MealType, label: string) => void guard(app, async () => {
    const list = app.entries.filter((e) => e.meal === meal);
    if (!list.length) return;
    await app.repo!.addMealTemplate({
      name: tplName.trim() || `${label}模板`,
      meal, snackSlot: list[0]?.snackSlot ?? null,
      items: entriesToTemplateItems(list),
    });
    setTplFor(null);
    await app.refresh();
    app.toast('模板已保存');
  });
  const delEntry = (id: string) => void guard(app, async () => {
    await app.repo!.deleteEntry(id);
    await app.refresh();
  }, '删除失败');

  return (
    <Sheet app={app} name="meals">
      <h3>今日每餐详情</h3>
      {app.yesterdayEntries.length > 0
        && MEALS.some(({ k }) => !app.entries.some((e) => e.meal === k)
          && app.yesterdayEntries.some((e) => e.meal === k)) && (
        <button className="btn accent copyallbtn"
          onClick={() => void app.copyYesterdayAll()}>复制昨天整天</button>
      )}
      <div>
        {MEALS.map(({ k, label }) => {
          const list = app.entries.filter((e) => e.meal === k);
          const s = sumEntries(list);
          const yesterdayHas = app.yesterdayEntries.some((e) => e.meal === k);
          return (
            <div className="mealdetail" key={k}>
              <div className="mh">
                <span><Icon name={mealIcons[k]} />{label}</span>
                <span className="mh-right">
                  {list.length ? `${Math.round(s.kcal)} kcal` : '未记录'}
                  <button className="addbtn" aria-label={`添加${label}`}
                    onClick={() => app.openFood(k)}>＋</button>
                </span>
              </div>
              {list.length > 0 ? (
                <>
                  {list.map((e) => (
                    <div className="entryrow" key={e.id}>
                      <div className="info">
                        <div className="name">
                          {k === 'snack' && e.snackSlot ? `${snackLabel(e.snackSlot)} · ` : ''}
                          {e.foodName} {e.grams}g
                        </div>
                        <div className="sub">{Math.round(e.kcal)} kcal</div>
                      </div>
                      <button className={`delbtn ${delArm === e.id ? 'arm' : ''}`} aria-label="删除"
                        onClick={() => {
                          if (delArm !== e.id) { setDelArm(e.id); return; }
                          setDelArm(null); delEntry(e.id);
                        }}>
                        {delArm === e.id ? '删' : <Icon name="trash" />}
                      </button>
                    </div>
                  ))}
                  <div className="mi">
                    <span className="nb">蛋白 {s.p.toFixed(1)}g</span>
                    {' · '}<span className="nb">碳水 {s.c.toFixed(1)}g</span>
                    {' · '}<span className="nb">脂肪 {s.f.toFixed(1)}g</span>
                    {' · '}<span className="nb">纤维 {s.fib.toFixed(1)}g</span>
                  </div>
                  {tplFor === k ? (
                    <div className="btnrow" style={{ marginTop: 10, alignItems: 'center' }}>
                      <input type="text" aria-label="模板名" value={tplName}
                        style={{ flex: 1, minWidth: 0 }}
                        onChange={(e) => setTplName(e.target.value)} />
                      <button className="copybtn" onClick={() => saveTemplate(k, label)}>
                        保存模板
                      </button>
                    </div>
                  ) : (
                    <button className="copybtn" style={{ marginTop: 10 }}
                      onClick={() => { setTplFor(k); setTplName(`${label}模板`); }}>
                      存为模板
                    </button>
                  )}
                </>
              ) : yesterdayHas && (
                <button className="copybtn" onClick={() => void app.copyYesterdayMeal(k)}>
                  复制昨天{label}
                </button>
              )}
            </div>
          );
        })}
      </div>
      <p className="note totaline" style={{ textAlign: 'left', marginTop: 12 }}>
        <span className="nb">全天合计 <b style={{ color: 'var(--ink)' }}>
          {Math.round(total.kcal)}{app.goals ? ` / ${app.goals.kcal}` : ''} kcal</b></span>
        {' · '}<span className="nb">蛋白 {Math.round(total.p)}/{app.goals?.p ?? '—'}g</span>
        {' · '}<span className="nb">碳水 {Math.round(total.c)}/{app.goals?.c ?? '—'}g</span>
        {' · '}<span className="nb">脂肪 {Math.round(total.f)}/{app.goals?.f ?? '—'}g</span>
        {' · '}<span className="nb">纤维 {Math.round(total.fib)}/{app.goals?.fib ?? '—'}g</span>
      </p>
      <div className="sheetbtnrow">
        <button className="btn ghost" onClick={app.backSheet}>收起</button>
      </div>
    </Sheet>
  );
}

/* ---------------- 力量 ---------------- */
const PARTS = ['胸', '背', '腿', '肩', '手臂', '臀', '核心'];
const EXERCISE_SUGGESTIONS = [
  '高位下拉', '引体向上', '哑铃单侧划船', '杠铃划船', '卧推', '上斜卧推',
  '深蹲', '硬拉', '腿举', '保加利亚蹲', '肩推', '侧平举', '弯举', '臂屈伸', '臀推',
];
interface ExDraft { name: string; part: string; sets: { w: string; reps: string }[] }

function TrainSheet({ app }: { app: AppStore }) {
  const [parts, setParts] = useState<string[]>([]);
  const [exs, setExs] = useState<ExDraft[]>([{ name: '', part: '', sets: [{ w: '', reps: '' }] }]);
  const [templates, setTemplates] = useState<StrengthTemplate[]>([]);
  const [history, setHistory] = useState<StrengthSession[]>([]);
  const [tplName, setTplName] = useState('');
  const [tplDelArm, setTplDelArm] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    Promise.all([
      app.repo?.listStrengthTemplates().catch(() => []),
      app.repo?.allStrength().catch(() => []),
    ]).then(([tpls, hist]) => {
      if (!alive) return;
      setTemplates(tpls ?? []);
      setHistory(hist ?? []);
    }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyDraft = (source: { parts: string[]; exercises: StrengthTemplate['exercises'] }) => {
    const draft = strengthToDraft(source);
    setParts(draft.parts);
    setExs(draft.exs.length ? draft.exs
      : [{ name: '', part: draft.parts[0] ?? '', sets: [{ w: '', reps: '' }] }]);
  };
  const copyLast = () => {
    const last = lastStrengthForParts(history, parts, app.today);
    if (!last) { app.toast(parts.length ? '无同部位历史' : '无训练历史'); return; }
    applyDraft(last);
    app.toast(`已复制 ${last.date} 训练`);
  };
  const currentExercises = () => exs
    .filter((e) => e.name.trim())
    .map((e) => ({
      name: e.name.trim(), part: parts[0] ?? e.part,
      sets: e.sets
        .filter((set) => parseInt(set.reps) > 0)
        .map((set) => ({
          weightKg: parseFloat(set.w) > 0 ? parseFloat(set.w) : null,
          reps: parseInt(set.reps),
        })),
    }))
    .filter((e) => e.sets.length > 0);
  const saveTemplate = () => void guard(app, async () => {
    if (!parts.length) { app.toast('先选部位'); return; }
    const exercises = currentExercises();
    if (!exercises.length) { app.toast(exs.some((e) => e.name.trim()) ? '组数据未填' : '动作未填'); return; }
    const allParts = parts.length ? parts : [...new Set(exercises.map((e) => e.part))];
    const saved = await app.repo!.addStrengthTemplate({
      name: tplName.trim() || `${allParts.join('+')}模板`,
      parts: allParts, exercises,
    });
    setTemplates([saved, ...templates]);
    setTplName('');
    await app.refresh();
    app.toast('模板已保存');
  });
  const deleteTemplate = (t: StrengthTemplate) => {
    if (tplDelArm !== t.id) { setTplDelArm(t.id); return; }
    void guard(app, async () => {
      await app.repo!.deleteStrengthTemplate(t.id);
      setTemplates(templates.filter((x) => x.id !== t.id));
      setTplDelArm(null);
      await app.refresh();
      app.toast('已删除');
    }, '删除失败');
  };

  const togglePart = (p: string) =>
    setParts(parts.includes(p) ? parts.filter((x) => x !== p) : [...parts, p]);
  const setEx = (i: number, ex: ExDraft) => setExs(exs.map((e, j) => (j === i ? ex : e)));

  const save = () => void guard(app, async () => {
    if (!parts.length) { app.toast('先选部位'); return; }
    const exercises = currentExercises();
    if (!exercises.length) { app.toast(exs.some((e) => e.name.trim()) ? '组数据未填' : '动作未填'); return; }
    await app.repo!.addStrength({ date: app.today, parts, exercises });
    await app.refresh();
    app.closeSheets();
    app.toast('训练已保存');
  });

  return (
    <Sheet app={app} name="train">
      <h3>记力量</h3>
      <div className="btnrow" style={{ marginTop: 14 }}>
        <button className="copybtn" onClick={copyLast}>
          {parts.length ? '复制上次同部位' : '复制上次训练'}
        </button>
        <button className="copybtn" onClick={() => app.openExerciseHistory('')}>
          动作历史
        </button>
      </div>
      {templates.length > 0 && (
        <div style={{ marginTop: 6 }}>
          {templates.map((t) => (
            <div className="tplrow" key={t.id}>
              <div className="info">
                <div className="name">{t.name}</div>
                <div className="sub">
                  {t.parts.join('+')} · {t.exercises.map((e) => e.name).join('、')}
                </div>
              </div>
              <button className="copybtn" onClick={() => applyDraft(t)}>套用</button>
              <button className={`delbtn ${tplDelArm === t.id ? 'arm' : ''}`}
                aria-label="删除训练模板" onClick={() => deleteTemplate(t)}>
                {tplDelArm === t.id ? '删' : <Icon name="trash" />}
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="typechips on" style={{ marginTop: 14 }}>
        {PARTS.map((p) => (
          <button key={p} className={parts.includes(p) ? 'on' : ''}
            onClick={() => togglePart(p)}>{p}</button>
        ))}
      </div>
      <datalist id="exercise-suggestions">
        {EXERCISE_SUGGESTIONS.map((n) => <option key={n} value={n} />)}
      </datalist>
      {exs.map((ex, i) => (
        <div className="exbox" key={i}>
          <div className="exhead">
            <input type="text" list="exercise-suggestions" aria-label="动作名" placeholder="动作名" value={ex.name}
              onChange={(e) => setEx(i, { ...ex, name: e.target.value })} />
            {exs.length > 1 && (
              <button className="delbtn" aria-label="删除动作"
                onClick={() => setExs(exs.filter((_, j) => j !== i))}>
                <Icon name="trash" />
              </button>
            )}
          </div>
          {ex.sets.map((s, j) => (
            <div className="setrow" key={j}>
              <span className="setno">第 {j + 1} 组</span>
              <input type="text" inputMode="decimal" aria-label="负重 kg" placeholder="重量" value={s.w}
                onChange={(e) => setEx(i, {
                  ...ex, sets: ex.sets.map((x, k) => (k === j ? { ...x, w: e.target.value } : x)),
                })} />
              <span className="setunit">kg ×</span>
              <input type="text" inputMode="numeric" aria-label="次数" placeholder="次数" value={s.reps}
                onChange={(e) => setEx(i, {
                  ...ex, sets: ex.sets.map((x, k) => (k === j ? { ...x, reps: e.target.value } : x)),
                })} />
              <span className="setunit">次</span>
              {ex.sets.length > 1 && (
                <button className="delbtn" aria-label="删除组"
                  onClick={() => setEx(i, { ...ex, sets: ex.sets.filter((_, k) => k !== j) })}>✕</button>
              )}
            </div>
          ))}
          <button className="copybtn" onClick={() => setEx(i, {
            ...ex, sets: [...ex.sets, { ...(ex.sets[ex.sets.length - 1] ?? { w: '', reps: '' }) }],
          })}>＋ 加一组</button>
        </div>
      ))}
      <button className="expandbtn"
        onClick={() => setExs([...exs, { name: '', part: parts[0] ?? '', sets: [{ w: '', reps: '' }] }])}>
        ＋ 加动作
      </button>
      <div className="btnrow" style={{ marginTop: 14, alignItems: 'center' }}>
        <input type="text" aria-label="训练模板名" placeholder="模板名" value={tplName}
          style={{ flex: 1, minWidth: 0 }}
          onChange={(e) => setTplName(e.target.value)} />
        <button className="copybtn" onClick={saveTemplate}>存为模板</button>
      </div>
      <div className="sheetbtnrow">
        <button className="btn ghost" onClick={app.backSheet}>收起</button>
        <button className="btn accent" onClick={save}>保存训练</button>
      </div>
    </Sheet>
  );
}

/* ---------------- 有氧 ---------------- */
const CARDIO_TYPES = ['爬楼', '跑步', '快走', '骑行', '自定义'];

function CardioSheet({ app }: { app: AppStore }) {
  const [type, setType] = useState('爬楼');
  const [customName, setCustomName] = useState('');
  const [minutes, setMinutes] = useState('');
  const [distance, setDistance] = useState('');
  const [floors, setFloors] = useState('');

  const save = () => void guard(app, async () => {
    const mins = parseInt(minutes);
    if (!(mins > 0)) { app.toast('时长未填'); return; }
    const name = type === '自定义' ? customName.trim() : type;
    if (!name) { app.toast('名称未填'); return; }
    await app.repo!.addCardio({
      date: app.today, type: name, minutes: mins,
      distanceKm: type !== '爬楼' && parseFloat(distance) > 0
        ? parseFloat(distance) : null,
      floors: type === '爬楼' && parseInt(floors) > 0 ? parseInt(floors) : null,
    });
    await app.refresh();
    app.closeSheets();
    app.toast('已保存');
  });

  return (
    <Sheet app={app} name="cardio">
      <h3>记有氧</h3>
      <div className="typechips on" style={{ marginTop: 14 }}>
        {CARDIO_TYPES.map((t) => (
          <button key={t} className={type === t ? 'on' : ''} onClick={() => setType(t)}>{t}</button>
        ))}
      </div>
      {type === '自定义' && (
        <div className="field"><label>名称</label>
          <input type="text" value={customName} onChange={(e) => setCustomName(e.target.value)} /></div>
      )}
      <div className="field"><label>时长（分钟）</label>
        <input type="text" inputMode="numeric" value={minutes}
          onChange={(e) => setMinutes(e.target.value)} /></div>
      {type === '爬楼' && (
        <div className="field"><label>层数</label>
          <input type="text" inputMode="numeric" value={floors}
            onChange={(e) => setFloors(e.target.value)} /></div>
      )}
      {type !== '爬楼' && (
        <div className="field"><label>距离（km）</label>
          <input type="text" inputMode="decimal" value={distance}
            onChange={(e) => setDistance(e.target.value)} /></div>
      )}
      <div className="sheetbtnrow">
        <button className="btn ghost" onClick={app.backSheet}>收起</button>
        <button className="btn accent" onClick={save}>保存有氧</button>
      </div>
    </Sheet>
  );
}

/* ---------------- 体重 ---------------- */
function WeightSheet({ app }: { app: AppStore }) {
  const [delArm, setDelArm] = useState(false);
  const [v, setV] = useState(
    app.todayWeight ? String(app.todayWeight.kg)
      : app.latestWeight ? String(app.latestWeight.kg) : '');
  const [note, setNote] = useState(app.todayWeight?.note ?? '');

  const save = () => void guard(app, async () => {
    const n = parseFloat(v);
    if (!n || n < 20 || n > 300) { app.toast('体重数字不对'); return; }
    await app.repo!.upsertWeight(app.today, n, note.trim());
    await app.refresh();
    app.closeSheets();
    app.toast(`体重已记录 ${n.toFixed(1)} kg`);
  });

  return (
    <Sheet app={app} name="weight">
      <h3>今日体重</h3>
      <div className="field" style={{ marginTop: 14 }}><label>体重（kg）</label>
        <input type="text" inputMode="decimal" value={v}
          style={{ fontSize: 22, fontWeight: 700 }} onChange={(e) => setV(e.target.value)} /></div>
      <div className="field"><label>备注</label>
        <input type="text" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <div className="sheetbtnrow">
        <button className="btn ghost" onClick={app.backSheet}>收起</button>
        <button className="btn accent" onClick={save}>保存</button>
      </div>
      {app.todayWeight && (
        <button className="btn ghost danger"
          style={{ width: '100%', justifyContent: 'center', padding: 13, marginTop: 10 }}
          onClick={() => {
            if (!delArm) { setDelArm(true); return; }
            void guard(app, async () => {
              await app.repo!.deleteWeight(app.todayWeight!.id);
              await app.refresh();
              app.closeSheets();
              app.toast('已删除');
            }, '删除失败');
          }}>{delArm ? '再点一次删除今日体重' : '删除今日体重'}</button>
      )}
    </Sheet>
  );
}

/* ---------------- 事件 ---------------- */
function EventSheet({ app }: { app: AppStore }) {
  const [delArm, setDelArm] = useState(false);
  const editing = app.editingEvent;
  const [title, setTitle] = useState(editing?.title ?? '');
  const [detail, setDetail] = useState(editing?.detail ?? '');
  const [tag, setTag] = useState(editing?.tag ?? '其他');
  const [time, setTime] = useState(editing?.time ?? nowHM());
  const [feeling, setFeeling] = useState<Feeling | null>(editing?.feeling ?? null);

  const save = () => void guard(app, async () => {
    // 先点体感、文字可选：有体感即可保存
    if (!title.trim() && !feeling) { app.toast('先点体感或写标题'); return; }
    const fields = {
      date: editing?.date ?? app.today,
      time, title: title.trim(), detail: detail.trim(), tag, feeling,
    };
    if (editing) await app.repo!.updateEvent({ id: editing.id, ...fields });
    else await app.repo!.addEvent(fields);
    await app.refresh();
    app.closeSheets();
    app.toast('已记下');
  });

  return (
    <Sheet app={app} name="event">
      <h3>{editing ? '事件' : '记事件'}</h3>
      <div className="feelingrow" style={{ marginTop: 14 }}>
        {FEELINGS.map((f) => (
          <button key={f.k} className={feeling === f.k ? 'on' : ''}
            onClick={() => setFeeling(feeling === f.k ? null : f.k)}>{f.label}</button>
        ))}
      </div>
      <div className="field"><label>标题</label>
        <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
      <div className="field"><label>详情</label>
        <textarea rows={3} value={detail} onChange={(e) => setDetail(e.target.value)} /></div>
      <div className="field"><label>标签</label>
        <div className="typechips on">
          {EVENT_TAGS.map((t) => (
            <button key={t} className={tag === t ? 'on' : ''} onClick={() => setTag(t)}>{t}</button>
          ))}
        </div>
      </div>
      <div className="field"><label>时间</label>
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></div>
      <div className="sheetbtnrow">
        <button className="btn ghost" onClick={app.backSheet}>收起</button>
        <button className="btn accent" onClick={save}>保存</button>
      </div>
      {editing && (
        <button className="btn ghost danger"
          style={{ width: '100%', justifyContent: 'center', padding: 13, marginTop: 10 }}
          onClick={() => {
            if (!delArm) { setDelArm(true); return; }
            void guard(app, async () => {
              await app.repo!.deleteEvent(editing.id);
              await app.refresh();
              app.closeSheets();
              app.toast('已删除');
            }, '删除失败');
          }}>{delArm ? '再点一次删除事件' : '删除事件'}</button>
      )}
    </Sheet>
  );
}

/* ---------------- 反思 ---------------- */
function ReflectSheet({ app }: { app: AppStore }) {
  const [q1, setQ1] = useState(app.reflection?.q1 ?? '');
  const [q2, setQ2] = useState(app.reflection?.q2 ?? '');
  const [q3, setQ3] = useState(app.reflection?.q3 ?? '');
  const [feeling, setFeeling] = useState<Feeling | null>(app.reflection?.feeling ?? null);
  const [eventLine, setEventLine] = useState('');
  const [delArm, setDelArm] = useState(false);
  const hadReflection = !!(app.reflection
    && (app.reflection.feeling || app.reflection.q1 || app.reflection.q2 || app.reflection.q3));

  const deleteReflection = () => void guard(app, async () => {
    const repoX = app.repo as typeof app.repo & {
      deleteReflection?: (date: string) => Promise<void>;
    };
    if (repoX?.deleteReflection) await repoX.deleteReflection(app.today);
    else {
      await app.repo!.saveReflection({
        date: app.today, q1: '', q2: '', q3: '', feeling: null, updatedAt: Date.now(),
      });
    }
    await app.refresh();
    app.closeSheets();
    app.toast('反思已删除');
  }, '删除失败');

  const save = () => {
    const empty = !feeling && !q1.trim() && !q2.trim() && !q3.trim();
    if (empty && !eventLine.trim()) {
      // 清空体感与文字保存 = 删除反思（P1-1）；从未记过才拦截
      if (hadReflection) { deleteReflection(); return; }
      app.toast('先点体感或写一句'); return;
    }
    void guard(app, async () => {
    if (!empty) {
      await app.repo!.saveReflection({
        date: app.today, q1: q1.trim(), q2: q2.trim(), q3: q3.trim(),
        feeling, updatedAt: Date.now(),
      });
    }
    if (eventLine.trim()) {
      await app.repo!.addEvent({
        date: app.today, time: nowHM(), title: eventLine.trim(),
        detail: '', tag: '其他', feeling,
      });
    }
    await app.refresh();
    app.closeSheets();
    app.toast(empty ? '已记下' : '反思已保存 ✓');
    });
  };

  return (
    <Sheet app={app} name="reflect">
      <h3>今晚的反思</h3>
      <div className="feelingrow" style={{ marginTop: 14 }}>
        {FEELINGS.map((f) => (
          <button key={f.k} className={feeling === f.k ? 'on' : ''}
            onClick={() => setFeeling(feeling === f.k ? null : f.k)}>{f.label}</button>
        ))}
      </div>
      {app.events.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          {app.events.map((ev) => (
            <button key={ev.id} className="hitrow" onClick={() => app.openEvent(ev)}>
              <span className="tag">{ev.tag}</span>
              <span className="info"><span className="name">
                {ev.title || '事件'}</span></span>
              <span className="date">修改 ›</span>
            </button>
          ))}
        </div>
      )}
      <div className="field"><label>一笔事件</label>
        <input type="text" value={eventLine}
          onChange={(e) => setEventLine(e.target.value)} /></div>
      <div className="q"><p>① 今天怎么样？</p>
        <textarea rows={3} value={q1} onChange={(e) => setQ1(e.target.value)} /></div>
      <div className="q"><p>② 学到了什么？</p>
        <textarea rows={2} value={q2} onChange={(e) => setQ2(e.target.value)} /></div>
      <div className="q"><p>③ 明天最重要的一件事</p>
        <input type="text" value={q3} onChange={(e) => setQ3(e.target.value)} /></div>
      <div className="sheetbtnrow stickyfoot">
        <button className="btn ghost" onClick={app.backSheet}>收起</button>
        <button className="btn accent" onClick={save}>保存反思</button>
      </div>
      {hadReflection && (
        <button className="btn ghost danger"
          style={{ width: '100%', justifyContent: 'center', padding: 13, marginTop: 10 }}
          onClick={() => {
            if (!delArm) { setDelArm(true); return; }
            deleteReflection();
          }}>{delArm ? '再点一次删除反思' : '删除反思'}</button>
      )}
    </Sheet>
  );
}

/* ---------------- 全文搜索 ---------------- */
function SearchSheet({ app }: { app: AppStore }) {
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);

  useEffect(() => {
    if (!app.repo || (!query.trim() && !tag)) { setHits(null); return; }
    let alive = true;
    const timer = window.setTimeout(() => {
      app.repo!.search(query, tag)
        .then((list) => { if (alive) setHits(list); })
        .catch(() => { if (alive) setHits([]); });
    }, 200);
    return () => { alive = false; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, tag]);

  return (
    <Sheet app={app} name="search" className="searchsheet">
      <h3>搜索</h3>
      <div className="searchbox">
        <input type="text" aria-label="搜索关键词" placeholder="事件 / 反思 / 食物 / 运动"
          value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="filterchips">
        {['', ...EVENT_TAGS].map((t) => (
          <button key={t || 'all'} className={tag === t ? 'on' : ''}
            onClick={() => setTag(t)}>{t || '全部标签'}</button>
        ))}
      </div>
      {hits !== null && (hits.length === 0 ? (
        <div className="emptyline">未记录</div>
      ) : (
        <div>
          {hits.map((h, i) => (
            <button className="hitrow" key={`${h.kind}-${h.date}-${i}`}
              onClick={() => app.openDay(h.date)}>
              <span className="tag">{SEARCH_KIND_LABEL[h.kind]}{h.tag ? ` · ${h.tag}` : ''}</span>
              <span className="info">
                <span className="name">{h.title}</span>
                {h.detail && <span className="sub" style={{ display: 'block' }}>{h.detail}</span>}
              </span>
              <span className="date">{h.date}</span>
            </button>
          ))}
        </div>
      ))}
      <div className="sheetbtnrow">
        <button className="btn ghost" onClick={app.backSheet}>收起</button>
      </div>
    </Sheet>
  );
}

/* ---------------- 动作历史 ---------------- */
function ExerciseHistorySheet({ app }: { app: AppStore }) {
  const [sessions, setSessions] = useState<StrengthSession[] | null>(null);
  const [sel, setSel] = useState(app.exerciseName);
  useEffect(() => {
    let alive = true;
    app.repo?.allStrength()
      .then((list) => { if (alive) setSessions(list ?? []); })
      .catch(() => { if (alive) setSessions([]); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const names = sessions ? exerciseNames(sessions) : [];
  const current = sel && names.includes(sel) ? sel : (names[0] ?? '');
  const rows = sessions && current ? exerciseHistory(sessions, current) : [];
  const chrono = [...rows].reverse();
  const maxVolume = Math.max(1, ...chrono.map((r) => r.volume));

  return (
    <Sheet app={app} name="exerciseHistory">
      <h3>动作历史</h3>
      {!sessions ? <div className="emptyline">加载中</div>
        : names.length === 0 ? <div className="emptyline">未记录</div>
        : (
          <>
            <div className="filterchips" style={{ marginTop: 14 }}>
              {names.map((n) => (
                <button key={n} className={current === n ? 'on' : ''}
                  onClick={() => setSel(n)}>{n}</button>
              ))}
            </div>
            {chrono.length > 1 && (
              <div className="histbars" aria-hidden="true">
                {chrono.map((r, i) => (
                  <i key={i} style={{ height: `${Math.max(6, (r.volume / maxVolume) * 100)}%` }} />
                ))}
              </div>
            )}
            <div>
              {rows.map((r, i) => (
                <div className="tplrow" key={`${r.date}-${i}`}>
                  <div className="info">
                    <div className="name">{r.date}</div>
                    <div className="sub">
                      {r.sets.map((set) =>
                        `${set.weightKg == null ? '自重' : `${set.weightKg}kg`}×${set.reps}`,
                      ).join(' · ')}
                    </div>
                  </div>
                  <span className="sub">
                    {r.setCount} 组 · {r.totalReps} 次
                    {r.volume > 0 ? ` · 容量 ${Math.round(r.volume)}` : ''}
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

export default function Sheets({ app }: { app: AppStore }) {
  // key 随打开/关闭变化：每次打开弹窗组件重挂载，状态从真实数据重新初始化
  // （如添加食物每次打开都无预选，清空/导入后不残留旧食物列表）
  const inStack = (name: Exclude<SheetName, null>) => app.sheetStack.includes(name);
  const k = (name: Exclude<SheetName, null>) => (inStack(name) ? name : `${name}-closed`);
  return (
    <>
      <div className={`sheet-mask ${app.sheet ? 'on' : ''}`} onClick={app.backSheet} />
      <FoodSheet key={inStack('food') ? `food-${app.curMeal}` : 'food-closed'} app={app} />
      <MealsSheet key={k('meals')} app={app} />
      <TrainSheet key={k('train')} app={app} />
      <CardioSheet key={k('cardio')} app={app} />
      <WeightSheet key={k('weight')} app={app} />
      <EventSheet key={inStack('event')
        ? `event-${app.editingEvent?.id ?? 'new'}` : 'event-closed'} app={app} />
      <ReflectSheet key={k('reflect')} app={app} />
      <SearchSheet key={k('search')} app={app} />
      <ExerciseHistorySheet key={k('exerciseHistory')} app={app} />
      <DetailSheets key={`detail-${app.sheetStack.some((s) =>
        ['sleep', 'steps', 'screen', 'weightDetail', 'day', 'healthAuth'].includes(s)) ? 'open' : 'closed'}`} app={app} />
      <SettingsSheets key={`settings-${app.sheetStack.some((s) =>
        ['settings', 'goalSettings', 'diagnostics', 'keepalive'].includes(s)) ? 'open' : 'closed'}`} app={app} />
    </>
  );
}
