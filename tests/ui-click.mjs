// 日迹 2.0.0 界面自动点击自测：headless Chromium + CDP，412dp 宽
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const APP = '/home/hatch/workspace/goals/ai/app';
const CHROME = process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('python3', ['-m', 'http.server', '4173', '--directory', APP + '/dist'], { stdio: 'ignore' });
fs.rmSync('/tmp/riji-profile', { recursive: true, force: true });
const chrome = spawn(CHROME, [
  '--headless', '--disable-gpu', '--no-sandbox',
  '--remote-debugging-port=9222', '--user-data-dir=/tmp/riji-profile', 'about:blank',
], { stdio: 'ignore' });

let passed = 0, failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed++; console.log('  ✓', name); }
  else { failed++; console.log('  ✗', name, extra); }
};

async function main() {
  let targets = null;
  for (let i = 0; i < 60 && !targets; i++) {
    try { targets = await (await fetch('http://127.0.0.1:9222/json')).json(); }
    catch { await sleep(1000); }
  }
  if (!targets) throw new Error('chrome 调试端口未起来');
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const pending = new Map();
  const consoleErrors = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      consoleErrors.push('exception: ' + (msg.params.exceptionDetails.exception?.description ?? ''));
    }
  });
  const send = (method, params = {}) => new Promise((resolve) => {
    const i = ++id; pending.set(i, resolve);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
    return r.result?.result?.value;
  };
  const waitFor = async (expr, label, timeout = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (await ev(expr)) return true;
      await sleep(200);
    }
    console.log('  (waitFor 超时:', label, ')');
    return false;
  };
  const bodyHas = (t) => ev(`(document.body?.innerText ?? '').includes(${JSON.stringify(t)})`);
  const clickText = async (text, scope = 'document') => {
    const ok = await ev(`(() => {
      const els = [...${scope}.querySelectorAll('button, .day, .event, .food, .card.tappable, .factgrid button')];
      const el = els.find(e => e.offsetParent !== null && e.innerText && e.innerText.trim().startsWith(${JSON.stringify(text)}));
      if (!el) return false; el.scrollIntoView({block:'center'}); el.click(); return true;
    })()`);
    await sleep(350);
    return ok;
  };
  const setByLabel = async (label, value) => ev(`(() => {
    const fields = [...document.querySelectorAll('.sheet.on .field')];
    const f = fields.find(x => x.querySelector('label')?.innerText.includes(${JSON.stringify(label)}));
    const input = f?.querySelector('input, textarea');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(
      input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  const clickNav = async (label) => {
    await ev(`[...document.querySelectorAll('nav button')]
      .find(b=>b.innerText.trim()===${JSON.stringify(label)})?.click()`);
    await sleep(400);
  };
  const sheetTitle = () => ev(`document.querySelector('.sheet.on h3')?.innerText ?? ''`);
  const closeSheet = async () => { await ev(`document.querySelector('.sheet.on .modalclose')?.click()`); await sleep(350); };

  console.log('== hero 纯函数 nextAction ==');
  const { nextAction } = await import('../src/components/hero.ts');
  const H = (h, over = {}) => nextAction(new Date(2026, 11, 30, h, 0), {
    breakfast: false, lunch: false, dinner: false, snack: false,
    weight: false, exercise: false, reflection: false, ...over,
  }).kind;
  check('早上未记早餐→早餐', H(8) === 'breakfast');
  check('已记早餐未到午餐→体重', H(8, { breakfast: true }) === 'weight');
  check('早餐体重已记未到午餐→不提醒午餐', H(9, { breakfast: true, weight: true }) !== 'lunch');
  check('午餐时段未记午餐→午餐', H(12) === 'lunch');
  check('记完午餐→不再提醒午餐', H(12, { lunch: true }) !== 'lunch');
  check('午餐体重运动已记→加餐不优先', H(13, { lunch: true, weight: true, exercise: true }) !== 'snack');
  check('晚间未写反思→反思', H(19, { dinner: true }) === 'reflect');
  check('晚餐未记→晚餐', H(19) === 'dinner');
  check('核心全记完→完成', H(21, {
    breakfast: true, lunch: true, dinner: true, weight: true, reflection: true,
  }) === 'done');
  check('凌晨1点补昨晚晚餐（逻辑日）', H(1) === 'dinner');
  check('凌晨1点晚餐已记→反思', H(1, { dinner: true }) === 'reflect');

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: 'http://127.0.0.1:4173/' });
  await waitFor(`(document.body?.innerText ?? '').includes('快捷记录')`, 'app ready');

  console.log('== hero 真实时间 + 快捷固定顺序 ==');
  const heroNow = await ev(`document.querySelector('.hero .now')?.innerText ?? ''`);
  const hmCandidates = [-60000, 0, 60000].map((off) => {
    const d = new Date(Date.now() + off);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  });
  check('hero 显示真实当前时间 HH:MM', hmCandidates.some((t) => heroNow.includes(t)), heroNow);
  check('快捷记录固定顺序', await ev(
    `[...document.querySelectorAll('.qa')].map(e => e.innerText.trim()).join(',')
     === '早餐,午餐,晚餐,加餐,力量,有氧,反思,体重'`));

  // 以下流程 mock 到 2026-12-30（周三）12:00，断言与真实时段无关
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const RealDate = Date;
    const fixed = new RealDate(2026, 11, 30, 12, 0, 0, 0).getTime();
    class MockDate extends RealDate {
      constructor(...args) { super(...(args.length ? args : [fixed])); }
      static now() { return fixed; }
    }
    window.Date = MockDate;
  })();` });
  await send('Page.reload');
  await waitFor(`(document.body?.innerText ?? '').includes('快捷记录')`, 'app ready mock noon');
  check('mock 12:00 hero 提醒午餐', await ev(
    `document.querySelector('.hero .now')?.innerText.includes('12:00')
     && document.querySelector('.hero .big')?.innerText.includes('该记午餐了')`));

  check('核心三件 chips 0/3', await ev(
    `(document.querySelector('.corechips')?.textContent ?? '').replace(/\\s+/g,'') === '吃练想0/3'`),
    await ev(`document.querySelector('.corechips')?.textContent`));
  console.log('== 空状态 ==');
  check('今日页真实日期+空状态', await ev(
    `document.body.innerText.includes('12 月 30 日')
     && [...document.querySelectorAll('.factgrid .v')].every(v => v.innerText === '—')`));
  check('无示例数字 6,420/7h12m/示例', !(await ev(`/6,420|7h12m|3h05m|示例/.test((document.body?.innerText ?? ''))`)));
  check('营养环 0', await ev(`document.querySelector('.ring .center b')?.innerText === '0'`));
  check('无目标空状态引导设置', await ev(
    `[...document.querySelectorAll('button')].some(b => b.innerText.trim() === '设置饮食目标')
     && document.querySelector('.macros').innerText.includes('/—g')`));
  check('今日事实六格含生命体征', await ev(
    `[...document.querySelectorAll('.factgrid .k')].map(e=>e.innerText).join(',')
     === '睡眠,步数,屏幕,体重,静息心率,血氧'`));
  check('生命体征空状态区分未授权', await ev(
    `document.querySelector('.factgrid').innerText.includes('未授权')`));
  check('营养卡每餐详情与饮食目标次级入口', await ev(
    `[...document.querySelectorAll('button')].some(b=>b.innerText.trim()==='每餐详情 ›')
     && [...document.querySelectorAll('button')].some(b=>b.innerText.trim()==='设置饮食目标')`));
  check('底栏图标文字同中轴', await ev(`(() => {
    const b=document.querySelector('nav button'); if(!b) return false;
    const ic=b.querySelector('.ic').getBoundingClientRect();
    const tx=b.querySelectorAll('span')[1].getBoundingClientRect();
    return Math.abs((ic.left+ic.right)/2-(tx.left+tx.right)/2)<2;
  })()`));
  check('营养四项两行排版（名称一行/数值百分比一行/进度条对齐）', await ev(`(() => {
      const ms=[...document.querySelectorAll('.macro')];
      const labels=ms.map(m=>m.querySelector('.macroline b')?.innerText).join(',');
      const vals=ms.map(m=>m.querySelector('.macroval')?.innerText ?? '');
      const bars=ms.map(m=>Math.round(m.querySelector('.bar').getBoundingClientRect().top));
      return ms.length===4 && labels==='蛋白质,碳水,脂肪,膳食纤维'
        && vals.every(v=>/^\\d+\\/(—|\\d+)g/.test(v))
        && [...document.querySelectorAll('.macroval')].every(e=>getComputedStyle(e).whiteSpace==='nowrap')
        && bars[0]===bars[1] && bars[2]===bars[3] && bars[2]>bars[0]
        && ms.every(m=>m.scrollWidth<=m.clientWidth+1);
    })()`),
    await ev(`document.querySelector('.macros')?.innerText`));
  check('睡眠/步数/屏幕为 —', await ev(
    `[...document.querySelectorAll('.factgrid .v')].filter(v=>v.innerText==='—').length >= 3`));
  await sleep(700);
  const shot0 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(APP + '/test-artifacts/today-empty-412.png', Buffer.from(shot0.result.data, 'base64'));
  check('无横向溢出 412', await ev(`document.documentElement.scrollWidth <= 412`),
    await ev(`document.documentElement.scrollWidth`));
  await clickNav('日历');
  await sleep(600);
  check('日历图例存在（类别名）', await ev(
    `[...document.querySelectorAll('.callegend-item')].map(e => e.innerText.trim()).join(',')
     === '饮食,运动,睡眠,事件,反思,体重'`));
  check('日历当月统计空状态', await ev(
    `document.querySelector('.monthstats')?.innerText.includes('12 月统计')
     && document.querySelector('.monthstats')?.innerText.includes('未记录')`));
  await clickNav('今日');
  await sleep(400);

  console.log('== 记餐：内置食物搜索/分类 ==');
  await clickText('午餐');
  check('记餐弹窗打开', (await sheetTitle()).includes('午餐'));
  check('内置37种食物在库', await ev(
    `document.querySelectorAll('.sheet.on .food').length === 37`),
    await ev(`document.querySelectorAll('.sheet.on .food').length`));
  // 食物编辑居中弹窗（点铅笔立即可见，不必滑到列表底）
  await ev(`(() => { const row=[...document.querySelectorAll('.sheet.on .food')]
    .find(e=>e.innerText.includes('鸡胸肉（熟）'));
    row?.querySelector('[aria-label="食物操作"]')?.click(); })()`);
  await sleep(300);
  check('修改删除收进二级菜单', await ev(
    `!!document.querySelector('.sheet.on .foodmenu [aria-label="修改食物"]')
     && !!document.querySelector('.sheet.on .foodmenu [aria-label="删除食物"]')`));
  await ev(`document.querySelector('.sheet.on .foodmenu [aria-label="修改食物"]')?.click()`);
  await sleep(400);
  check('食物编辑居中弹窗立即出现', await ev(`(() => {
    const m=document.querySelector('.editmodal'); if(!m) return false;
    const r=m.getBoundingClientRect();
    return m.innerText.includes('修改食物') && r.top>=0 && r.bottom<=window.innerHeight
      && Math.abs((r.left+r.right)/2 - window.innerWidth/2) < 4;
  })()`));
  await clickText('取消');
  check('编辑弹窗取消关闭', await ev(`!document.querySelector('.editmodal')`));
  // 内置食物删除保护：首点只警告不删
  await ev(`(() => { const row=[...document.querySelectorAll('.sheet.on .food')]
    .find(e=>e.innerText.includes('鸡胸肉（熟）'));
    row?.querySelector('[aria-label="食物操作"]')?.click(); })()`);
  await sleep(300);
  await ev(`document.querySelector('.sheet.on .foodmenu [aria-label="删除食物"]')?.click()`);
  await sleep(400);
  check('内置食物首点删除只警告', await ev(
    `document.querySelector('.toast')?.innerText.includes('内置食物')
     && document.querySelectorAll('.sheet.on .food').length===37`));
  await closeSheet(); await clickText('午餐'); await sleep(400);
  await ev(`(() => { const i=document.querySelector('.sheet.on .searchbox input');
    const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    set.call(i,'鸡胸'); i.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await sleep(400);
  check('搜索鸡胸只剩1种', await ev(
    `document.querySelectorAll('.sheet.on .food').length === 1`));
  await ev(`(() => { const i=document.querySelector('.sheet.on .searchbox input');
    const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    set.call(i,''); i.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await sleep(300);
  await clickText('主食');
  check('分类主食含米饭不含鸡胸', await ev(
    `document.querySelector('.sheet.on').innerText.includes('米饭（熟）')
     && !document.querySelector('.sheet.on').innerText.includes('鸡胸肉')`));
  await clickText('全部');
  await clickText('鸡胸肉（熟）');
  check('选中内置预览吸底显示 248 kcal', await waitFor(
    `document.querySelector('.sheet.on .portionline')?.innerText.includes('248 kcal')`, 'preview'));
  await clickText('添加');
  check('添加后营养环 248', await waitFor(
    `document.querySelector('.ring .center b')?.innerText === '248'`, 'ring 248'));
  check('记完午餐 hero 不再提醒午餐', await ev(
    `!document.querySelector('.hero .big')?.innerText.includes('午餐')`),
    await ev(`document.querySelector('.hero .big')?.innerText`));

  console.log('== 添加食物：无预选 + 吸底操作区 ==');
  await clickText('午餐');
  check('记餐打开默认常吃清单+搜索备选', await ev(
    `document.querySelector('.sheet.on').innerText.includes('常吃')
     && document.querySelector('.sheet.on').innerText.includes('鸡胸肉（熟）')
     && !document.querySelector('.sheet.on').innerText.includes('米饭（熟）')
     && [...document.querySelectorAll('.sheet.on button')]
       .some(b => b.innerText.trim() === '搜索全部食物')`));
  check('食物弹窗无预选', await ev(
    `document.querySelectorAll('.sheet.on .food.sel').length === 0
     && !document.querySelector('.sheet.on .sheetfoot .stepper')`));
  await clickText('鸡胸肉');
  const addVisible = `(() => {
    const b = [...document.querySelectorAll('.sheet.on button')]
      .find((x) => x.innerText.trim() === '添加');
    if (!b) return false;
    const r = b.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return r.top >= 0 && r.bottom <= window.innerHeight
      && (at === b || b.contains(at))
      && !!document.querySelector('.sheet.on .sheetfoot .stepper');
  })()`;
  check('选中后份量+添加按钮首屏可见可点', await ev(addVisible));
  await send('Emulation.setDeviceMetricsOverride', { width: 412, height: 412, deviceScaleFactor: 2, mobile: true });
  await sleep(400);
  check('412 高度下添加按钮仍可见可点', await ev(addVisible));
  await send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2, mobile: true });
  await sleep(400);
  await closeSheet();

  console.log('== 每餐详情与删除 ==');
  await clickText('每餐详情'); await sleep(400);
  check('每餐详情含条目', await bodyHas('鸡胸肉（熟） 150g'));
  check('每餐详情无重复营养行', await ev(
    `(document.querySelector('.sheet.on').innerText.match(/蛋白/g) ?? []).length === 2`),
    await ev(`document.querySelector('.sheet.on').innerText`));
  await ev(`document.querySelector('.sheet.on .entryrow .delbtn')?.click()`); await sleep(300);
  check('删除饮食首点只进入确认态', await ev(
    `!!document.querySelector('.sheet.on .entryrow .delbtn.arm')`));
  await ev(`document.querySelector('.sheet.on .entryrow .delbtn')?.click()`); await sleep(500);
  check('删除条目后午餐未记录', await ev(
    `document.querySelector('.sheet.on')?.innerText.includes('未记录')`));
  await closeSheet();
  check('删除后营养环回 0', await ev(`document.querySelector('.ring .center b')?.innerText === '0'`));

  console.log('== 体重/事件/反思/力量/有氧 ==');
  await clickText('体重');
  await ev(`document.querySelector('.sheet.on .field input')?.focus()`);
  await sleep(300);
  check('键盘聚焦时隐藏底部导航', await ev(
    `getComputedStyle(document.querySelector('nav')).display === 'none'`));
  await ev(`document.activeElement?.blur()`);
  await sleep(300);
  check('失焦后底部导航恢复', await ev(
    `getComputedStyle(document.querySelector('nav')).display !== 'none'`));
  await setByLabel('体重（kg）', '72.5'); await setByLabel('备注', '晨起');
  await clickText('保存');
  check('体重显示 72.5 kg', await waitFor(`(document.body?.innerText ?? '').includes('72.5 kg')`, 'weight'));
  check('有体重后默认目标立即生效 1644', await waitFor(
    `document.querySelector('.ring .center span')?.innerText.includes('/ 1644 kcal')`, 'default goal'));
  check('目标已生效按钮变调整饮食目标', await ev(
    `[...document.querySelectorAll('button')].some(b=>b.innerText.trim()==='调整饮食目标')`));
  await ev(`[...document.querySelectorAll('.factgrid button')].find(b=>b.innerText.includes('体重'))?.click()`);
  await sleep(500);
  check('体重曲线弹窗', (await sheetTitle()).includes('体重曲线'));
  check('曲线有数据点', await ev(`!!document.querySelector('.sheet.on svg circle')`));
  await closeSheet();

  await clickText('＋ 记事件');
  check('事件先点体感三档可见', await ev(
    `document.querySelectorAll('.sheet.on .feelingrow button').length === 3`));
  await clickText('挺好');
  await setByLabel('标题', '定版 0.2.0'); await setByLabel('详情', '真实数据版');
  await clickText('学习');
  await clickText('保存');
  check('事件已记', await waitFor(`(document.body?.innerText ?? '').includes('定版 0.2.0')`, 'event'));

  await clickText('今日反思');
  await clickText('保存反思');
  check('反思全空拦截保存', await ev(
    `document.querySelector('.toast')?.innerText.includes('先点体感或写一句')
     && !!document.querySelector('.sheet.on')
     && !document.body.innerText.includes('反思已保存')`));
  await clickText('一般');
  await setByLabel('一笔事件', '反思一笔');
  await ev(`(() => { const t=document.querySelectorAll('.sheet.on textarea')[0];
    const s=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
    s.call(t,'今天不错'); t.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await clickText('保存反思');
  check('反思预览含体感与一笔事件', await waitFor(
    `(document.body?.innerText ?? '').includes('今天不错')
     && (document.body?.innerText ?? '').includes('一般')
     && (document.body?.innerText ?? '').includes('反思一笔')`, 'reflect'));

  await clickText('力量');
  check('力量页无中间重复部位选择', await ev(
    `document.querySelectorAll('.sheet.on select').length === 0`));
  check('力量输入框占位可见', await ev(
    `document.querySelector('.sheet.on .exhead input')?.placeholder==='动作名'
     && document.querySelectorAll('.sheet.on .setrow input')[0]?.placeholder==='重量'
     && document.querySelectorAll('.sheet.on .setrow input')[1]?.placeholder==='次数'`));
  check('力量弹窗有收起入口', await ev(
    `[...document.querySelectorAll('.sheet.on button')].some(b => b.innerText.trim() === '收起')`));
  await clickText('收起');
  check('点收起关闭力量弹窗', await ev(`!document.querySelector('.sheet.on')`));
  await clickText('力量');
  await clickText('背');
  await ev(`(() => { const set=(el,v)=>{const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
      s.call(el,v); el.dispatchEvent(new Event('input',{bubbles:true}));};
    set(document.querySelector('.sheet.on .exhead input'),'高位下拉');
    const ins=document.querySelectorAll('.sheet.on .setrow input'); set(ins[0],'55'); set(ins[1],'10'); })()`);
  await clickText('＋ 加一组');
  await clickText('保存训练');
  check('力量已记', await waitFor(`(document.body?.innerText ?? '').includes('高位下拉')`, 'strength'));

  await clickText('有氧');
  await setByLabel('时长', '30'); await setByLabel('层数', '60');
  await clickText('保存有氧');
  check('有氧已记', await waitFor(`(document.body?.innerText ?? '').includes('爬楼 · 30 分钟')`, 'cardio'));

  console.log('== 健康授权引导 / 屏幕空状态 ==');
  await ev(`[...document.querySelectorAll('.factgrid button')].find(b=>b.innerText.includes('睡眠'))?.click()`);
  await sleep(400);
  check('未授权点睡眠弹授权引导', await bodyHas('授权 Health Connect'));
  await closeSheet();
  await ev(`[...document.querySelectorAll('.factgrid button')].find(b=>b.innerText.includes('屏幕'))?.click()`);
  await sleep(400);
  check('屏幕空状态未授权+去授权入口', (await sheetTitle()).includes('屏幕')
    && await ev(`document.querySelector('.sheet.on').innerText.includes('未授权')
      && [...document.querySelectorAll('.sheet.on button')]
        .some(b => b.innerText.trim() === '去授权')`));
  await closeSheet();

  console.log('== 日历 / 回顾 ==');
  await clickNav('日历');
  await sleep(600);
  check('日历摘要含事件', await bodyHas('定版 0.2.0'));
  check('日历图例+彩色圆点', await ev(`(() => {
    const dots = [...document.querySelectorAll('.cal .day.today .cdot')];
    const cats = dots.map((d) => d.dataset.cat);
    const colors = new Set(dots.map((d) => getComputedStyle(d).backgroundColor));
    return document.querySelectorAll('.callegend-item').length === 6
      && cats.includes('exercise') && cats.includes('event') && cats.includes('weight')
      && cats.includes('reflection')
      && colors.size === dots.length && dots.length >= 3;
  })()`));
  await waitFor(`(document.querySelector('.monthstats')?.innerText ?? '').includes('训练')`, 'month stats');
  check('日历当月统计真实数据', await ev(
    `(document.querySelector('.monthstats')?.innerText ?? '').replace(/\\s+/g, '')
       .includes('记录1天')
     && (document.querySelector('.monthstats')?.innerText ?? '').replace(/\\s+/g, '')
       .includes('训练2次')`),
    await ev(`document.querySelector('.monthstats')?.innerText`));
  await ev(`document.querySelector('.cal .day.today')?.click()`); await sleep(500);
  check('再点今天开全天详细', (await sheetTitle()).includes('全天记录'));
  check('全天含力量与反思', await ev(
    `document.querySelector('.sheet.on').innerText.includes('高位下拉')
     && document.querySelector('.sheet.on').innerText.includes('今天不错')`));
  check('全天详情一天叙事段', await ev(
    `document.querySelector('.sheet.on .narrative')?.innerText.includes('练了背')
     && document.querySelector('.sheet.on .narrative')?.innerText
       .includes('反思里写道：「今天不错」')`),
    await ev(`document.querySelector('.sheet.on .narrative')?.innerText`));
  await closeSheet();
  await clickNav('回顾');
  await sleep(700);
  check('回顾本周训练 2 次', await bodyHas('2 次'));
  check('回顾洞察结论条置顶', await ev(`(() => {
      const card=document.querySelector('.insightcard');
      const tiles=document.querySelector('.tiles');
      return !!card && !!tiles
        && card.getBoundingClientRect().top < tiles.getBoundingClientRect().top
        && (card.innerText.includes('收集期') || card.innerText.includes('蛋白质'))
        && !!card.querySelector('.insightmain') && !!card.querySelector('.insightmeta');
    })()`),
    await ev(`document.querySelector('.insightcard')?.innerText`));
  await clickNav('今日'); await sleep(500);
  check('今日页今日档案叙事可见', await ev(
    `document.body.innerText.includes('今日档案')
     && document.querySelector('.narrative')?.innerText.includes('练了背')`),
    await ev(`document.querySelector('.narrative')?.innerText`));
  check('睡眠/步数详情无数据源行', await ev(
    `![...document.querySelectorAll('.sheet')].some(sh =>
       /· 睡眠|· 步数/.test(sh.innerText) && sh.innerText.includes('数据源'))`));
  await clickNav('回顾'); await sleep(700);
  check('完整度柱存在', await ev(`document.querySelectorAll('.week .col').length === 7`));
  check('完整度核心三件区', await bodyHas('核心三件'));
  const futureGrey = `(() => {
    const cols = [...document.querySelectorAll('.week .col.future')];
    return cols.length > 0 && cols.every((c) => {
      const bar = c.querySelector('i');
      return bar.getBoundingClientRect().height === 0
        && getComputedStyle(bar).backgroundColor === 'rgba(0, 0, 0, 0)';
    });
  })()`;
  check('回顾本周未来柱不画/置灰', await ev(futureGrey));
  await clickText('本月');
  await waitFor(`document.querySelectorAll('.week .col').length === 31`, 'month bars');
  check('回顾本月含未来日且未来柱不画/置灰', await ev(futureGrey));
  await clickText('本年');
  await sleep(700);
  check('回顾本年洞察（年报基础版）', await ev(
    `!!document.querySelector('.insightcard')
     && document.querySelector('.insightcard').innerText.includes('本年')`),
    await ev(`document.querySelector('.insightcard')?.innerText`));
  await clickText('去年今日');
  await sleep(600);
  check('去年今日空状态', await bodyHas('未记录'));


  console.log('== 第三阶段：回顾趋势/相关性/上月今日/搜索 ==');
  await clickText('上月今日');
  await sleep(600);
  check('上月今日空状态无全天按钮', await ev(
    `document.body.innerText.includes('未记录')
     && ![...document.querySelectorAll('button')]
       .some(b => b.innerText.trim().startsWith('全天记录'))`));
  await clickText('本周');
  await sleep(700);
  check('回顾趋势卡+相关性数据不足不给结论', await ev(
    `document.body.innerText.includes('趋势')
     && document.body.innerText.includes('平均步数')
     && document.body.innerText.includes('核心三件均值')
     && document.body.innerText.includes('数据不足')
     && !document.body.innerText.includes('可能有关')`),
    await ev(`document.body.innerText.slice(0, 800)`));
  const shotReview = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(APP + '/test-artifacts/review-412.png', Buffer.from(shotReview.result.data, 'base64'));
  check('回顾截图已保存+无溢出', fs.existsSync(APP + '/test-artifacts/review-412.png')
    && await ev(`document.documentElement.scrollWidth <= 412`));

  await clickText('搜索');
  await sleep(400);
  check('搜索弹窗+标签筛选', (await sheetTitle()).includes('搜索')
    && await ev(`[...document.querySelectorAll('.sheet.on .filterchips button')]
      .some(b => b.innerText.trim() === '学习')`));
  await ev(`(() => { const i=document.querySelector('.sheet.on .searchbox input');
    const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    set.call(i,'定版'); i.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  check('搜索命中事件', await waitFor(
    `document.querySelector('.sheet.on')?.innerText.includes('定版 0.2.0')`, 'search hit'));
  await ev(`document.querySelector('.sheet.on .hitrow')?.click()`); await sleep(500);
  check('搜索结果跳全天详情', (await sheetTitle()).includes('全天记录')
    && await ev(`document.querySelector('.sheet.on').innerText.includes('定版 0.2.0')`));
  await closeSheet();
  check('全天详情返回逐层回搜索', (await sheetTitle()).includes('搜索'));
  await closeSheet(); await sleep(300);
  await clickText('搜索'); await sleep(400);
  await clickText('学习'); await sleep(600);
  check('标签筛选命中学习事件', await ev(
    `document.querySelector('.sheet.on').innerText.includes('定版 0.2.0')`));
  await clickText('工作'); await sleep(600);
  check('标签筛选无命中空状态', await ev(
    `document.querySelector('.sheet.on').innerText.includes('未记录')`));
  await closeSheet();

  console.log('== 第三阶段：餐模板/常吃 ==');
  await clickNav('今日'); await sleep(400);
  await clickText('午餐');
  await clickText('鸡胸肉（熟）');
  await clickText('添加');
  check('模板前置记餐环 248', await waitFor(
    `document.querySelector('.ring .center b')?.innerText === '248'`, 'ring 248 again'));
  await clickText('每餐详情'); await sleep(400);
  await clickText('存为模板');
  await clickText('保存模板');
  check('餐模板已保存', await waitFor(
    `document.querySelector('.toast')?.innerText.includes('模板已保存')`, 'meal tpl toast'));
  await ev(`document.querySelector('.sheet.on .entryrow .delbtn')?.click()`); await sleep(300);
  check('删除饮食首点只进入确认态', await ev(
    `!!document.querySelector('.sheet.on .entryrow .delbtn.arm')`));
  await ev(`document.querySelector('.sheet.on .entryrow .delbtn')?.click()`); await sleep(500);
  await closeSheet();
  check('删条目后环回 0', await ev(`document.querySelector('.ring .center b')?.innerText === '0'`));
  await clickText('午餐'); await sleep(500);
  check('食物弹窗出现餐模板', await ev(
    `document.querySelector('.sheet.on').innerText.includes('午餐模板')`));
  check('删条目次数回退后常吃回退搜索全部', await ev(
    `document.querySelector('.sheet.on').innerText.includes('鸡胸肉（熟）')
     && !!document.querySelector('.sheet.on .searchbox input')`),
    await ev(`document.querySelector('.sheet.on').innerText.slice(0, 500)`));
  await ev(`(() => { const row=[...document.querySelectorAll('.sheet.on .food')]
    .find(e=>e.innerText.includes('鸡胸肉（熟）'));
    row?.querySelector('.quickaddbtn')?.click(); })()`);
  await sleep(500);
  check('常吃直加显示已添加克数可撤销', await ev(
    `document.querySelector('.sheet.on').innerText.includes('已添加')
     && [...document.querySelectorAll('.sheet.on button')]
       .some(b=>b.innerText.trim()==='撤销')`));
  await ev(`[...document.querySelectorAll('.sheet.on button')]
    .find(b=>b.innerText.trim()==='撤销')?.click()`);
  await sleep(500);
  check('撤销直加后已添加消失', await ev(
    `!document.querySelector('.sheet.on').innerText.includes('已添加')`));
  await clickText('搜索全部食物'); await sleep(300);
  await clickText('全部'); await sleep(300);
  await clickText('加入');
  check('一键加入餐模板环 248', await waitFor(
    `document.querySelector('.ring .center b')?.innerText === '248'`, 'ring tpl 248'));

  console.log('== 第三阶段：训练模板/复制上次/动作历史 ==');
  await clickText('力量'); await sleep(400);
  await clickText('复制上次训练');
  check('无历史复制给出明确状态', await waitFor(
    `document.querySelector('.toast')?.innerText.includes('无训练历史')`, 'no hist toast'));
  await clickText('背');
  await ev(`(() => { const set=(el,v)=>{const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
      s.call(el,v); el.dispatchEvent(new Event('input',{bubbles:true}));};
    set(document.querySelector('.sheet.on .exhead input'),'高位下拉');
    const ins=document.querySelectorAll('.sheet.on .setrow input'); set(ins[0],'55'); set(ins[1],'10'); })()`);
  await clickText('存为模板');
  check('训练模板已保存并列出', await waitFor(
    `document.querySelector('.sheet.on').innerText.includes('背模板')`, 'strength tpl row'));
  await clickText('收起');
  await clickText('力量'); await sleep(500);
  await clickText('套用'); await sleep(400);
  check('套用模板预填动作与重量次数', await ev(
    `document.querySelector('.sheet.on .exhead input')?.value === '高位下拉'
     && document.querySelectorAll('.sheet.on .setrow input')[0]?.value === '55'
     && document.querySelectorAll('.sheet.on .setrow input')[1]?.value === '10'`));
  await clickText('动作历史'); await sleep(600);
  check('动作历史列表与容量', (await sheetTitle()).includes('动作历史')
    && await ev(`document.querySelector('.sheet.on').innerText.includes('高位下拉')
      && document.querySelector('.sheet.on').innerText.includes('55kg×10')
      && document.querySelector('.sheet.on').innerText.includes('容量 1100')`),
    await ev(`document.querySelector('.sheet.on')?.innerText.slice(0, 500)`));
  await clickText('收起');
  check('动作历史收起逐层回力量', (await sheetTitle()).includes('记力量'));
  await clickText('收起');

  console.log('== 设置重组：总设置分类 / 目标独立 ==');
  await ev(`document.querySelector('.gearbtn')?.click()`); await sleep(500);
  check('设置弹窗', (await sheetTitle()).includes('设置'));
  check('设置全屏页+分组集中', await ev(`(() => {
    const sh=document.querySelector('.sheet.on');
    return sh.classList.contains('fullpage')
      && sh.getBoundingClientRect().width===window.innerWidth
      && ['权限获取','提醒与备份','数据','其他'].every(x=>sh.innerText.includes(x));
  })()`));
  check('导出标题+导入恢复同级显眼', await ev(
    `document.querySelector('.sheet.on').innerText.includes('导出数据')
     && [...document.querySelectorAll('.sheet.on button')]
       .some(b => b.innerText.trim() === '导入恢复')`));
  check('设置计数中文名+无权限长串', await ev(
    `document.querySelector('.sheet.on').innerText.includes('饮食记录')
     && !document.querySelector('.sheet.on').innerText.includes('android.permission')`));
  check('导入按钮完整露出可点', await ev(`(() => {
    const b = [...document.querySelectorAll('.sheet.on button')]
      .find((x) => x.innerText.trim() === '导入恢复');
    if (!b) return false;
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return r.top >= 0 && r.bottom <= window.innerHeight && (at === b || b.contains(at));
  })()`));
  check('总设置分门别类且不含饮食目标', await ev(`(() => {
    const txt=document.querySelector('.sheet.on').innerText;
    return ['权限获取','提醒与备份','数据','其他'].every(x=>txt.includes(x))
      && !txt.includes('自定义倍数') && !txt.includes('保存目标')
      && txt.includes('日迹 2.0.0');
  })()`));
  check('提醒默认关闭状态明确', await ev(
    `document.querySelector('.sheet.on').innerText.includes('已关闭 · 21:30')`));
  check('健康数据天数口径名', await ev(
    `document.querySelector('.sheet.on').innerText.includes('健康数据天数')`));
  await clickText('同步健康');
  await sleep(600);
  check('手动同步有结果 toast', await ev(
    `/同步|未授权|不可用/.test(document.querySelector('.toast')?.innerText ?? '')`),
    await ev(`document.querySelector('.toast')?.innerText`));
  const shotSet0 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(APP + '/test-artifacts/settings-412.png', Buffer.from(shotSet0.result.data, 'base64'));
  const shotSetFull = await send('Page.captureScreenshot',
    { format: 'png', captureBeyondViewport: true });
  fs.writeFileSync(APP + '/test-artifacts/settings-full-412.png',
    Buffer.from(shotSetFull.result.data, 'base64'));
  check('设置全屏页全长截图', fs.existsSync(APP + '/test-artifacts/settings-full-412.png'));
  check('总设置截图已保存+无溢出', fs.existsSync(APP + '/test-artifacts/settings-412.png')
    && await ev(`document.documentElement.scrollWidth <= 412`));
  await closeSheet(); await clickNav('今日'); await sleep(400);

  console.log('== 设置饮食目标：推荐在前/高级折叠/切换预览 ==');
  await clickText('调整饮食目标'); await sleep(500);
  check('目标页标题', (await sheetTitle()).includes('设置饮食目标'));
  check('饮食目标全屏页形态一致', await ev(
    `document.querySelector('.sheet.on').classList.contains('fullpage')`));
  check('默认推荐方案可见且高级折叠', await ev(`(() => {
    const txt=document.querySelector('.sheet.on').innerText;
    return txt.includes('推荐方案') && txt.includes('按身高、年龄和活动量')
      && txt.includes('高级设置') && !txt.includes('自定义倍数')
      && !txt.includes('运动消耗账本')
      && !txt.includes('晚间提醒') && !txt.includes('自动备份')
      && !txt.includes('权限获取') && !txt.includes('导入恢复');
  })()`));
  check('历史口径说明', await ev(
    `document.querySelector('.sheet.on').innerText
      .includes('改目标从今天起生效，之前的日期仍按当时目标算')`));
  check('当前默认计划 v1 回显 1644', await ev(
    `document.querySelector('.sheet.on').innerText.includes('v1')
     && document.querySelector('.sheet.on').innerText.includes('1644 kcal')`),
    await ev(`document.querySelector('.sheet.on').innerText.slice(0, 600)`));
  const shotGoal = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(APP + '/test-artifacts/goal-412.png', Buffer.from(shotGoal.result.data, 'base64'));
  check('目标页截图已保存', fs.existsSync(APP + '/test-artifacts/goal-412.png'));
  // 填档案生成推荐 -> 切换预览数值
  await setByLabel('身高（cm）', '175');
  await setByLabel('年龄', '30');
  await sleep(400);
  check('系统推荐范围与维持消耗', await ev(
    `document.querySelector('.sheet.on').innerText.includes('推荐范围')
     && document.querySelector('.sheet.on').innerText.includes('2301 kcal')`),
    await ev(`document.querySelector('.sheet.on').innerText.slice(0, 900)`));
  check('切换预览新旧 kcal 与三大营养素', await ev(`(() => {
    const txt=document.querySelector('.sheet.on').innerText.replace(/\\s+/g,' ');
    return txt.includes('切换预览') && txt.includes('当前 1644 kcal')
      && txt.includes('新方案 2301 kcal') && txt.includes('+657 kcal')
      && txt.includes('蛋白 131→131g') && txt.includes('碳水 181→314g')
      && txt.includes('脂肪 44→58g');
  })()`), await ev(`document.querySelector('.switchpreview')?.innerText`));
  // 取消切换不生效
  await clickText('取消切换'); await sleep(400);
  check('取消切换预览消失', await ev(`!document.querySelector('.switchpreview')`));
  await clickText('收起'); await sleep(400);
  check('取消后今日页仍 1644', await ev(
    `document.querySelector('.ring .center span')?.innerText.includes('/ 1644 kcal')`));
  // 重新打开：档案未保存需重填，确认使用新方案
  await clickText('调整饮食目标'); await sleep(500);
  await setByLabel('身高（cm）', '175');
  await setByLabel('年龄', '30');
  await sleep(400);
  await clickText('减脂'); await sleep(300);
  check('减脂推荐热量下调', await ev(
    `document.querySelector('.sheet.on').innerText.includes('1801 kcal')`));
  await clickText('维持'); await sleep(300);
  await ev(`document.querySelector('.switchpreview .btn.accent')?.click()`);
  await sleep(600);
  check('确认新方案保存 v2', await waitFor(
    `document.querySelector('.sheet.on').innerText.includes('v2')`, 'plan v2'));
  await clickText('收起'); await sleep(400);
  check('确认后今日页回显新目标', await ev(
    `document.querySelector('.ring .center span')?.innerText.includes('/ 2302 kcal')`),
    await ev(`document.querySelector('.ring .center')?.innerText`));
  check('自适应数据不足提示状态', await bodyHas('记录不足，未校正'));
  // 高级设置展开：另一模式 + 账本
  await clickText('调整饮食目标'); await sleep(500);
  await clickText('高级设置'); await sleep(400);
  check('高级展开含自定义与账本及人话解释', await ev(`(() => {
    const txt=document.querySelector('.sheet.on').innerText;
    return txt.includes('自定义倍数') && txt.includes('按每公斤体重定蛋白')
      && txt.includes('运动消耗账本') && txt.includes('根据近几周摄入和体重变化');
  })()`));
  check('自定义模式不显示增肌分段在账本区', await ev(
    `document.querySelector('.advancedbox')?.innerText.includes('自适应')
     && document.querySelector('.advancedbox')?.innerText.includes('静态')`));
  await clickText('切换到自定义倍数'); await sleep(400);
  await setByLabel('蛋白质（g/kg）', '1.8');
  await setByLabel('碳水（g/kg）', '2.5');
  await setByLabel('脂肪（g/kg）', '0.6');
  await sleep(400);
  check('切自定义预览 2301→1644', await ev(`(() => {
    const txt=document.querySelector('.switchpreview')?.innerText.replace(/\\s+/g,' ') ?? '';
    return txt.includes('当前 2301 kcal') && txt.includes('新方案 1644 kcal');
  })()`), await ev(`document.querySelector('.switchpreview')?.innerText`));
  await clickText('取消切换'); await sleep(400);
  check('取消切自定义后仍推荐方案', await ev(
    `document.querySelector('.sheet.on').innerText.includes('推荐方案')
     && !document.querySelector('.switchpreview')`));
  // 高级里切静态账本并保存
  await clickText('静态'); await sleep(300);
  check('静态账本人话解释', await ev(
    `document.querySelector('.sheet.on').innerText.includes('运动当天按消耗打折加回热量')`));
  await clickText('确认使用新方案'); await sleep(600);
  check('切换静态账本 v3', await waitFor(
    `document.querySelector('.sheet.on').innerText.includes('v3')
     && document.querySelector('.sheet.on').innerText.includes('静态')`, 'plan v3'));
  await clickText('收起'); await sleep(400);

  console.log('== 总设置：提醒 + 保活 + 备份 + 诊断 ==');
  await ev(`document.querySelector('.gearbtn')?.click()`); await sleep(500);
  await clickText('开启');
  await ev(`(() => { const i=document.querySelector('.sheet.on input[type=time]');
    const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    set.call(i,'21:30'); i.dispatchEvent(new Event('input',{bubbles:true}));
    i.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await clickText('保存提醒');
  check('提醒已开启', await waitFor(
    `document.querySelector('.toast')?.innerText.includes('提醒已开启')`, 'reminder toast'));
  await clickText('查看');
  check('保活清单按品牌通用组', await ev(
    `document.querySelector('.sheet.on').innerText.includes('优化电池使用')
     && document.querySelector('.sheet.on').innerText.includes('自启动')
     && !document.querySelector('.sheet.on').innerText.includes('快速冻结')`));
  check('保活勾选目标>=40dp', await ev(`(() => {
    const b=document.querySelector('.sheet.on .checkbtn');
    return b && b.getBoundingClientRect().width>=40;
  })()`));
  await clickText('返回');
  check('保活返回逐层回设置', (await sheetTitle()).includes('设置'));
  await clickText('每周');
  await sleep(500);
  check('首次备份文案（从未导出）', await ev(
    `document.querySelector('.sheet.on').innerText.includes('首次备份')
     && [...document.querySelectorAll('.sheet.on button')]
       .some(b => b.innerText.trim() === '立即导出备份')`));
  await clickText('诊断');
  await sleep(800);
  check('诊断原始JSON默认折叠', await ev(
    `!document.querySelector('.diagpre')
     && document.querySelector('.sheet.on').innerText.includes('开发者详情')
     && !document.querySelector('.sheet.on').innerText.includes('counts30')`));
  await clickText('开发者详情'); await sleep(300);
  check('诊断开发者区展开原始JSON', await ev(
    `(document.querySelector('.diagpre')?.innerText.length ?? 0) > 20`));
  check('诊断无横向溢出', await ev(`document.documentElement.scrollWidth <= 412`));
  await clickText('返回');
  check('诊断返回逐层回设置（不跳层）', (await sheetTitle()).includes('设置')
    && await ev(`document.querySelector('.sheet.on').innerText.includes('权限获取')`));
  await clickText('JSON');
  await sleep(600);
  check('导出 JSON 无崩溃', (await sheetTitle()).includes('设置'));
  await sleep(500);
  check('导出后首次备份解除', await ev(
    `!document.querySelector('.sheet.on').innerText.includes('首次备份')
     && !document.querySelector('.sheet.on').innerText.includes('备份到期')`));
  await closeSheet();
  await clickNav('今日'); await sleep(400);
  check('静态账本运动计入今日目标', await ev(
    `document.querySelector('.ring .center span')?.innerText.includes('/ 2486 kcal')
     && document.body.innerText.includes('运动计入 +184')`),
    await ev(`document.querySelector('.ring .center')?.innerText + ' | ' + (document.querySelector('.goalnote')?.innerText ?? '')`));
  await ev(`document.querySelector('.gearbtn')?.click()`); await sleep(500);

  console.log('== 清空 ==');
  await clickText('清空所有数据');
  await setByLabel('输入「清空」确认', '清空');
  await ev(`[...document.querySelectorAll('.sheet.on button')].filter(b=>b.innerText.trim()==='清空所有数据').pop()?.click()`);
  await sleep(700);
  await closeSheet();
  await clickNav('今日');
  await sleep(500);
  check('清空后事件消失', !(await bodyHas('定版 0.2.0')));
  check('清空后体重 —', await ev(
    `[...document.querySelectorAll('.factgrid .v')].filter(v=>v.innerText==='—').length >= 4`));
  check('清空后目标空状态恢复', await ev(
    `[...document.querySelectorAll('button')].some(b => b.innerText.trim() === '设置饮食目标')`));
  check('清空后 hero 回到午餐（mock 12:00）', await ev(
    `document.querySelector('.hero .big')?.innerText.includes('该记午餐了')`));
  await clickText('午餐');
  check('清空后内置食物保留', await ev(
    `document.querySelectorAll('.sheet.on .food').length === 37`));
  check('清空后餐模板消失', await ev(
    `!document.querySelector('.sheet.on').innerText.includes('午餐模板')`));
  await closeSheet();

  console.log('== 导入 + 复制昨天 ==');
  const dates = await ev(`(() => { const f=(d)=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
    const t=new Date(); const y=new Date(t); y.setDate(y.getDate()-1);
    return { today: f(t), yesterday: f(y), hour: t.getHours() }; })()`);
  const heroMeal = dates.hour < 10 ? 'breakfast' : dates.hour < 15 ? 'lunch' : 'dinner';
  const importData = {
    app: 'riji', schemaVersion: 1, exportedAt: new Date().toISOString(), timezone: 'Asia/Shanghai',
    tables: {
      foods: [], weights: [], events: [], reflections: [], strength: [], cardio: [], healthDays: [],
      goals: { kcal: 2100, p: 150, c: 230, f: 60, fib: 30 },
      mealEntries: [{
        id: 'test-entry-1', date: dates.yesterday, meal: heroMeal, snackSlot: null,
        foodId: null, foodName: '导入米饭', grams: 200,
        kcal: 232, p: 6, c: 52, f: 1, fib: 2, createdAt: Date.now(),
      }],
    },
  };
  fs.writeFileSync('/tmp/riji-import.json', JSON.stringify(importData));
  await ev(`document.querySelector('.gearbtn')?.click()`); await sleep(500);
  const doc = await send('DOM.getDocument');
  const inputNode = await send('DOM.querySelector', {
    nodeId: doc.result.root.nodeId, selector: '.sheet.on input[type=file]',
  });
  await send('DOM.setFileInputFiles', { nodeId: inputNode.result.nodeId, files: ['/tmp/riji-import.json'] });
  await sleep(600);
  check('导入二次确认出现', await bodyHas('覆盖导入'));
  await clickText('覆盖导入');
  await sleep(700);
  await closeSheet();
  check('导入后出现复制昨天整天按钮', await waitFor(
    `(document.body?.innerText ?? '').includes('复制昨天整天')`, 'copy btn'));
  await clickText('复制昨天整天');
  check('复制后营养环 232', await waitFor(
    `document.querySelector('.ring .center b')?.innerText === '232'`, 'ring 232'));
  check('复制午餐后 hero 切到下一件', await ev(
    `!document.querySelector('.hero .big')?.innerText.includes('午餐')`),
    await ev(`document.querySelector('.hero .big')?.innerText`));

  console.log('== 2.0.0 完成标记/反思删除/圆点胶囊/回顶部 ==');
  await clickText('完成今日记录'); await sleep(500);
  check('完成今日记录真状态+hero联动', await ev(
    `document.body.innerText.includes('已完成今日记录')
     && document.querySelector('.hero .big')?.innerText.includes('今天记完了')`));
  await clickText('已完成今日记录'); await sleep(500);
  check('完成可撤销', await ev(
    `[...document.querySelectorAll('button')]
      .some(b=>b.innerText.trim()==='完成今日记录')`));
  await clickText('今日反思'); await sleep(300);
  await clickText('一般'); await clickText('保存反思'); await sleep(500);
  await clickText('今日反思'); await sleep(300);
  check('反思回显+删除入口', await ev(
    `[...document.querySelectorAll('.sheet.on button')]
      .some(b=>b.innerText.trim()==='删除反思')`));
  await clickText('删除反思'); await sleep(300);
  await clickText('再点一次删除反思'); await sleep(500);
  check('反思已删除', await ev(
    `document.querySelector('.toast')?.innerText.includes('反思已删除')
     && !document.querySelector('.reflectpreview')`));
  await clickNav('日历'); await sleep(600);
  check('日历圆点两行结构+不溢出', await ev(`(() => {
    const cal=document.querySelector('.cal'); if(!cal) return false;
    const cr=cal.getBoundingClientRect();
    const days=[...document.querySelectorAll('.cal .day')];
    return days.every(d=>d.getBoundingClientRect().right<=cr.right+1)
      && !!document.querySelector('.cal .dotrow');
  })()`));
  check('日历营养胶囊热量单独+四宏共用', await ev(
    `!!document.querySelector('.capsule.nut-kcal')
     && !!document.querySelector('.capsule.nut-macros')
     && document.querySelector('.capsule.nut-macros').innerText.includes('蛋白')`));
  await clickNav('今日'); await sleep(400);
  await ev(`window.scrollTo(0, document.body.scrollHeight)`); await sleep(300);
  await clickNav('今日'); await sleep(600);
  check('点当前页签回顶部', await ev(`window.scrollY < 50`),
    await ev(`window.scrollY`));

  console.log('== 截图 ==');
  await ev(`document.querySelector('.macros')?.scrollIntoView({block:'center'})`);
  await sleep(600);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(APP + '/test-artifacts/today-412.png', Buffer.from(shot.result.data, 'base64'));
  check('截图已保存', fs.existsSync(APP + '/test-artifacts/today-412.png'));
  check('无横向溢出（终）', await ev(`document.documentElement.scrollWidth <= 412`));
  await send('Emulation.setDeviceMetricsOverride', { width: 317, height: 915, deviceScaleFactor: 2, mobile: true });
  await sleep(500);
  await ev(`document.querySelector('.macros')?.scrollIntoView({block:'center'})`);
  await sleep(500);
  check('字体放大营养两行不截断', await ev(`(() => {
      const ms=[...document.querySelectorAll('.macro')];
      return ms.length===4 && ms.every(m=>m.scrollWidth<=m.clientWidth+1)
        && document.documentElement.scrollWidth<=317;
    })()`));
  const shot2 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(APP + '/test-artifacts/today-font130.png', Buffer.from(shot2.result.data, 'base64'));
  check('字体放大一档(317有效宽)无横向溢出', await ev(`document.documentElement.scrollWidth <= 317`),
    await ev(`document.documentElement.scrollWidth`));
  await clickNav('回顾'); await sleep(700);
  const shot3 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(APP + '/test-artifacts/review-font130.png', Buffer.from(shot3.result.data, 'base64'));
  check('回顾字体放大截图+无溢出', fs.existsSync(APP + '/test-artifacts/review-font130.png')
    && await ev(`document.documentElement.scrollWidth <= 317`),
    await ev(`document.documentElement.scrollWidth`));
  await ev(`document.querySelector('.gearbtn')?.click()`); await sleep(600);
  const shot4 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(APP + '/test-artifacts/settings-font130.png', Buffer.from(shot4.result.data, 'base64'));
  check('设置字体放大截图+无溢出', fs.existsSync(APP + '/test-artifacts/settings-font130.png')
    && await ev(`document.documentElement.scrollWidth <= 317`),
    await ev(`document.documentElement.scrollWidth`));
  await closeSheet();
  await send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2, mobile: true });
  await sleep(400);
  await clickNav('日历'); await sleep(600);
  const shot5 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(APP + '/test-artifacts/calendar-412.png', Buffer.from(shot5.result.data, 'base64'));
  check('日历截图+月份头居中', fs.existsSync(APP + '/test-artifacts/calendar-412.png')
    && await ev(`(() => { const n=document.querySelector('.calnav'); if(!n) return false;
      const r=n.getBoundingClientRect();
      return Math.abs((r.left+r.right)/2 - window.innerWidth/2) < 30; })()`));

  // 360dp 窄屏（vivo Y100 一类）+ 800dp 宽屏：截图与横向溢出
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 2, mobile: true });
  await sleep(400);
  await clickNav('今日'); await sleep(600);
  const shot360a = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(APP + '/test-artifacts/today-360.png', Buffer.from(shot360a.result.data, 'base64'));
  check('360窄屏今日截图+无溢出', fs.existsSync(APP + '/test-artifacts/today-360.png')
    && await ev(`document.documentElement.scrollWidth <= 360`),
    await ev(`document.documentElement.scrollWidth`));
  await clickNav('回顾'); await sleep(600);
  const shot360b = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(APP + '/test-artifacts/review-360.png', Buffer.from(shot360b.result.data, 'base64'));
  check('360窄屏回顾截图+无溢出', fs.existsSync(APP + '/test-artifacts/review-360.png')
    && await ev(`document.documentElement.scrollWidth <= 360`),
    await ev(`document.documentElement.scrollWidth`));
  await clickNav('日历'); await sleep(600);
  const shot360c = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(APP + '/test-artifacts/calendar-360.png', Buffer.from(shot360c.result.data, 'base64'));
  check('360窄屏日历截图+无溢出', fs.existsSync(APP + '/test-artifacts/calendar-360.png')
    && await ev(`document.documentElement.scrollWidth <= 360`),
    await ev(`document.documentElement.scrollWidth`));
  await send('Emulation.setDeviceMetricsOverride', { width: 800, height: 1000, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  await clickNav('今日'); await sleep(600);
  const shotWide = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(APP + '/test-artifacts/today-wide800.png', Buffer.from(shotWide.result.data, 'base64'));
  check('800宽屏截图+无溢出+内容居中限宽', fs.existsSync(APP + '/test-artifacts/today-wide800.png')
    && await ev(`document.documentElement.scrollWidth <= 800
      && document.querySelector('.wrap').getBoundingClientRect().width <= 560`),
    await ev(`document.querySelector('.wrap')?.getBoundingClientRect().width`));
  await send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2, mobile: true });

  const realErrors = consoleErrors.filter((e) => !/HealthConnect|UsageStats|not implemented|favicon/i.test(e));
  check('无控制台错误', realErrors.length === 0, realErrors.join(' | ').slice(0, 300));

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  ws.close();
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('测试脚本错误', e); process.exitCode = 2; })
  .finally(() => { chrome.kill(); server.kill(); });
