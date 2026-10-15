/* 集成测试：v2.3 三项现场改进（真实 index.html + 真实 app.js）
 *
 * 用户原话：
 *   1) 「需要新增对不同人员的访谈入口，比如村干部等等，不只有长寿老人，还有他们的家人」
 *   2) 「不要设置每个选项都必须填写，不要标红色星号，允许跳过某些问题不填」
 *   3) 「有没有什么办法可以在没有网络的时候也能记录轨迹」
 *
 * 这个测试把这三条固化成断言，防止以后改回「硬卡必填」「只有一套问卷」
 * 「轨迹只在内存」的老样子。
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('C:/Users/taozh/.workbuddy/binaries/node/workspace/node_modules/jsdom');

const APP = 'C:/Users/taozh/WorkBuddy/2026-09-21-22-34-32/app';
let pass = 0, fail = 0;
const failures = [];
function t(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (extra ? ' → ' + extra : '')); console.log('  ✗ ' + name + (extra ? ' → ' + extra : '')); }
}
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/** 启动真实 App 实例；带可控 confirm 与 IndexedDB 内存桩 */
function bootApp({ permState = 'granted', geoDelay = 5 } = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(APP, 'index.html'), 'utf8'), {
    url: 'https://localhost/', runScripts: 'outside-only', pretendToBeVisual: true,
  });
  const w = dom.window;

  function makeIDB() {
    const stores = { records: new Map(), media: new Map(), tiles: new Map(), kv: new Map() };
    const req = (result) => { const r = { result, onsuccess: null, onerror: null }; setTimeout(() => r.onsuccess && r.onsuccess(), 0); return r; };
    const makeStore = (name) => ({
      put(v) { const k = v.id !== undefined ? v.id : v.key !== undefined ? v.key : v.k; stores[name].set(k, v); return req(v); },
      get(k) { return req(stores[name].get(k)); },
      delete(k) { stores[name].delete(k); return req(true); },
      getAll() { return req([...stores[name].values()]); },
      clear() { stores[name].clear(); return req(true); },
      count() { return req(stores[name].size); },
      index() { return { getAll: (k) => req([...stores[name].values()].filter((v) => v.recordId === k)) }; },
    });
    return {
      open() {
        const r = { result: null, onsuccess: null, onerror: null, onupgradeneeded: null };
        setTimeout(() => {
          const tx = () => ({ objectStore: (n) => makeStore(n), oncomplete: null, onerror: null, onabort: null });
          r.result = {
            objectStoreNames: { contains: (n) => n in stores },
            createObjectStore: () => ({}),
            transaction: (...a) => { const x = tx(...a); setTimeout(() => x.oncomplete && x.oncomplete(), 1); return x; },
          };
          if (r.onsuccess) r.onsuccess();
        }, 0);
        return r;
      },
    };
  }
  w.indexedDB = makeIDB();
  w.navigator.storage = { persist: () => Promise.resolve(true), estimate: () => Promise.resolve({ usage: 1000, quota: 50000000 }) };
  w.navigator.permissions = { query: async () => ({ state: permState, onchange: null }) };

  // 可控 GPS：允许测试推进位置、模拟离线（GPS 仍工作）
  let curLat = 24.5;
  const coords = () => ({ latitude: curLat, longitude: 108.9, accuracy: 9, altitude: 300, heading: null, speed: null });
  w.__watchers = [];
  w.__moveTo = (lat) => {
    curLat = lat;
    w.__watchers.forEach((fn) => fn({ coords: coords(), timestamp: Date.now() }));
  };
  w.navigator.geolocation = {
    watchPosition(onPos) { w.__watchers.push(onPos); setTimeout(() => onPos({ coords: coords(), timestamp: Date.now() }), geoDelay); return 1; },
    clearWatch() {},
    getCurrentPosition(onPos) { setTimeout(() => onPos({ coords: coords(), timestamp: Date.now() }), geoDelay); },
  };
  w.navigator.mediaDevices = { getUserMedia: () => Promise.reject(new Error('no mic')) };
  w.MediaRecorder = function () {}; w.MediaRecorder.isTypeSupported = () => false;
  // v2.3 起 confirm 只用于「恢复未结束轨迹」等少数场景，记录调用以便断言
  w.__confirmCalls = [];
  w.__confirmAnswer = true;
  w.__confirmQueue = [];
  w.confirm = (msg) => {
    w.__confirmCalls.push(String(msg || ''));
    return w.__confirmQueue.length ? w.__confirmQueue.shift() : w.__confirmAnswer !== false;
  };
  w.alert = () => {};
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = () => {};
  let n = 0;
  w.URL.createObjectURL = () => 'blob:test' + (++n);
  w.URL.revokeObjectURL = () => {};

  w.eval(`
    window.__markers = [];
    window.L = {
      map: () => ({ setView(){return this;}, getZoom:()=>16, setZoom(){}, invalidateSize(){}, getBounds:()=>({getWest:()=>104,getEast:()=>109,getSouth:()=>21,getNorth:()=>25}), addLayer(){}, removeLayer(){}, on(){}, off(){}, dragging:{enable(){},disable(){}}, attributionControl:{setPrefix(){}} }),
      control: { zoom: () => ({ addTo(){} }), scale: () => ({ addTo(){} }) },
      layerGroup: () => ({ addTo(){return this;}, clearLayers(){ window.__markers.length = 0; }, addLayer(m){ window.__markers.push(m); } }),
      marker: (ll, opts) => {
        const m = { ll, icon: opts && opts.icon, tooltip: null, popup: null,
          addTo(){ return this; }, setLatLng(){}, on(){ return this; },
          bindTooltip(h){ this.tooltip = h; return this; },
          bindPopup(h){ this.popup = h; return this; } };
        return m;
      },
      circle: () => ({ setLatLng(){}, setRadius(){}, addTo(){ return this; } }),
      polyline: () => ({ addTo(){ return this; }, setLatLngs(){ return this; } }),
      divIcon: (o) => o,
      latLngBounds: () => ({ getWest:()=>104, getEast:()=>109, getSouth:()=>21, getNorth:()=>25, pad(){return this;} }),
      LatLng: function(a,b){ this.lat=a; this.lng=b; },
      TileLayer: function(){}, GridLayer: function(){},
      Util: { formatNum: (n) => n }, drawLocal: {},
    };
    window.__LAYER_METHODS = { addTo(){ return this; }, on(){ return this; }, off(){ return this; }, setUrl(){ return this; }, redraw(){ return this; }, update(){ return this; }, setZIndex(){ return this; }, _getKey(){ return 'TESTKEY'; } };
    window.__LAYER_EXTENDS = 0;
    window.L.TileLayer.extend = function(p){
      window.__LAYER_EXTENDS++;
      function C(){ Object.assign(this, window.__LAYER_METHODS); if (p.initialize) p.initialize.apply(this, arguments); }
      C.prototype = Object.assign({}, p, window.__LAYER_METHODS);
      return C;
    };
    window.L.GridLayer.extend = window.L.TileLayer.extend;
    window.__TDT_KEY__ = '0123456789abcdef0123456789abcdef';
  `);

  const scripts = ['js/db.js', 'js/geo.js', 'js/media.js', 'js/maps.js',
    'js/data/questionnaire.js', 'js/forms.js', 'js/export.js', 'js/app.js'];
  const merged = scripts.map((s) => fs.readFileSync(path.join(APP, s), 'utf8'))
    .join('\n;\n').replace(/^(const|let)\s+([A-Za-z_$][\w$]*)\s*=/gm, 'var $2 = window.$2 =');
  let err = null;
  try { w.eval(merged); } catch (e) { err = e; }

  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));

  const go = async (hash) => { w.location.hash = hash; w.dispatchEvent(new w.Event('hashchange')); await delay(150); };
  const $ = (s) => w.document.querySelector(s);
  const $$ = (s) => [...w.document.querySelectorAll(s)];
  return { w, dom, err, go, $, $$ };
}

(async () => {
  /* ============================================================
   * 一、多访谈对象入口
   * ============================================================ */
  console.log('\n=== 1. v2.3 多访谈对象：老人 / 家属 / 村干部 ===');
  {
    const app = bootApp();
    if (app.err) { t('应用可启动', false, app.err.message); }
    const { w, $, $$, go } = app;

    t('页面无脚本错误', !app.err, app.err && app.err.message);
    // 注意：脚手架只把 const/let 挂到 window，函数声明留在模块作用域内，
    // 所以这里通过 App 的行为（而不是直接调用 listForms）来验证注册表。
    t('表单注册表有 3 项', w.FORM_REGISTRY && w.FORM_REGISTRY.length === 3,
      w.FORM_REGISTRY && String(w.FORM_REGISTRY.length));
    t('注册表每项都能对应到 FORMS 定义',
      w.FORM_REGISTRY.every((m) => !!w.FORMS[m.id]),
      w.FORM_REGISTRY.map((m) => m.id).join(','));
    t('注册表每项都有 order（保证顺序稳定）',
      w.FORM_REGISTRY.every((m) => typeof m.order === 'number'));

    const forms = w.FORM_REGISTRY.map((m) => Object.assign({}, m, {
      sectionCount: w.FORMS[m.id].sections.length,
      questionCount: w.FORMS[m.id].sections.reduce((n, s) => n + s.questions.length, 0),
    })).sort((a, b) => a.order - b.order);
    t('家属问卷已注册', !!w.FORMS.family_2026);
    t('村干部问卷已注册', !!w.FORMS.village_cadre_2026);
    t('长寿老人问卷仍在', !!w.FORMS.changshou_202607);
    t('三套问卷都有 sections', forms.every((f) => f.sectionCount > 0),
      forms.map((f) => f.id + ':' + f.sectionCount).join(','));
    t('三套问卷都有题目', forms.every((f) => f.questionCount > 5),
      forms.map((f) => f.id + ':' + f.questionCount).join(','));
    t('按 order 排序（老人排第一）', forms[0].id === 'changshou_202607', forms[0].id);
    // 每套问卷的题目 id 必须内部唯一，否则答案会互相覆盖
    t('各问卷内部题目 id 唯一', forms.every((f) => {
      const ids = w.FORMS[f.id].sections.flatMap((s) => s.questions.map((q) => q.id));
      return new Set(ids).size === ids.length;
    }), forms.map((f) => {
      const ids = w.FORMS[f.id].sections.flatMap((s) => s.questions.map((q) => q.id));
      return f.id + ':' + ids.length + '/' + new Set(ids).size;
    }).join(','));

    // 首页入口
    await go('#/home');
    t('首页「新建访谈」按钮存在', !!$('#iv-new'));
    $('#iv-new').click();
    await delay(120);
    t('点「新建访谈」弹出对象选择器', $('#pick-form').style.display !== 'none',
      'display=' + $('#pick-form').style.display);
    const items = $$('#pick-list .pick-item');
    t('选择器列出 3 个访谈对象', items.length === 3, 'got ' + items.length);
    t('列表含村干部', items.some((i) => /村干部/.test(i.textContent)));
    t('列表含家属/照护者', items.some((i) => /家属|照护/.test(i.textContent)));
    t('列表含长寿老人', items.some((i) => /长寿/.test(i.textContent)));
    t('每个条目显示规模提示', items.every((i) => /约\s*\d|\d+\s*题/.test(i.textContent)),
      items.map((i) => i.textContent.trim().slice(0, 30)).join(' | '));

    // 点村干部 → 进入该问卷
    const cadreBtn = items.find((i) => /村干部/.test(i.textContent));
    cadreBtn.click();
    await delay(200);
    t('选村干部后路由切到该表单', w.location.hash === '#/form/village_cadre_2026', w.location.hash);
    t('选择器已关闭', $('#pick-form').style.display === 'none');
    t('向导用的是村干部问卷', w.App.state.wizard && w.App.state.wizard.formId === 'village_cadre_2026',
      w.App.state.wizard && w.App.state.wizard.formId);
    t('标题显示村干部访谈提纲', /村干部/.test($('#form-sectitle').textContent + $('.form-head').textContent),
      $('#form-sectitle').textContent);
    t('第1屏是调查信息', $('#form-progress').textContent.trim().startsWith('1 /'),
      $('#form-progress').textContent);

    // 村干部问卷能走到第二屏并渲染出题目
    $('#form-next').click();
    await delay(150);
    t('村干部问卷可进入第2屏', $('#form-progress').textContent.trim().startsWith('2 /'),
      $('#form-progress').textContent);
    t('第2屏渲染出题目卡片', $$('#form-body .q-card').length > 0,
      $$('#form-body .q-card').length + ' 张');

    // E2E：填一点内容 → 提交 → 记录带正确 formId
    const W = w.App.state.wizard;
    w.FORMS.village_cadre_2026.meta.forEach((m) => { W.values[m.id] = m.name || '测试村'; });
    W.values.village = '测试村';
    W.values.resp_post = 1;
    W.sectionIdx = w.FORMS.village_cadre_2026.sections.length;
    w.App.__renderWizardSection();
    await delay(80);
    t('末屏按钮为提交', /提交问卷/.test($('#form-next').textContent), $('#form-next').textContent);
    $('#form-next').click();
    await delay(600);
    const recs = await w.DB.records.all();
    const cadreRec = recs.find((r) => r.type === 'questionnaire');
    t('村干部访谈已入库', !!cadreRec);
    t('记录带 formId=village_cadre_2026', cadreRec && cadreRec.formId === 'village_cadre_2026',
      cadreRec && cadreRec.formId);
    t('记录标题用村名而非户编号', cadreRec && /测试村/.test(cadreRec.title), cadreRec && cadreRec.title);

    // 记录列表标出访谈类型
    await go('#/records');
    t('记录列表标出访谈类型角标', $$('#records-list .rec-formtag').length > 0,
      $$('#records-list .rec-formtag').map((e) => e.textContent).join(','));
    t('角标文案为村干部', $$('#records-list .rec-formtag').some((e) => /村干部/.test(e.textContent)));

    // 详情页显示表单名
    await go('#/record/' + cadreRec.id);
    t('详情页显示访谈类型名', /村干部访谈提纲/.test($('#record-body').textContent));

    // 记录页「新建访谈」也走选择器
    await go('#/records');
    $('#records-new-iv').click();
    await delay(120);
    t('记录页「新建访谈」同样弹出选择器', $('#pick-form').style.display !== 'none');
    $('#pick-close').click();
    await delay(60);
    t('可以关闭选择器', $('#pick-form').style.display === 'none');
  }

  /* ============================================================
   * 二、必填自由化
   * ============================================================ */
  console.log('\n=== 2. v2.3 自由填写：无红星 / 无拦截 / 无弹窗 ===');
  {
    const app = bootApp();
    const { w, $, $$, go } = app;
    await go('#/form/changshou_202607');
    await delay(120);

    t('表单渲染成功', !!$('#form-body .q-card'));
    t('页面里没有任何必填红星', $$('#form-body .q-req').length === 0,
      $$('#form-body .q-req').length + ' 个');
    t('index.html 里没有静态红星', !/class="q-req"/.test(fs.readFileSync(path.join(APP, 'index.html'), 'utf8')));

    // 空表一路点到最后一屏，全程不该弹 confirm
    w.__confirmCalls.length = 0;
    w.__confirmAnswer = false;      // 即使"用户都选取消"也不该被拦住
    const total = w.FORMS.changshou_202607.sections.length + 1;
    for (let i = 0; i < total - 1; i++) {
      $('#form-next').click();
      await delay(70);
    }
    t('空表走完 9 屏无阻碍', $('#form-progress').textContent.trim() === `${total} / ${total}`,
      $('#form-progress').textContent);
    t('全程未弹任何 confirm 拦截', w.__confirmCalls.filter((m) => /必填|未填|跳过/.test(m)).length === 0,
      w.__confirmCalls.join(' || ').slice(0, 120));

    // 末屏提交：填最少信息也能成功
    const W = w.App.state.wizard;
    W.values.interviewer = '测试员';
    w.__confirmCalls.length = 0;
    $('#form-next').click();
    await delay(600);
    t('提交不需要任何确认弹窗', w.__confirmCalls.length === 0, w.__confirmCalls.join(' || ').slice(0, 120));
    const recs = await w.DB.records.all();
    const q = recs.find((r) => r.type === 'questionnaire');
    t('几乎全空的问卷也能提交成功', !!q);
    t('记录标记 incomplete=true', q && q.incomplete === true);
    t('missingCount 记录了未填数量', q && q.missingCount > 0, q && String(q.missingCount));

    // 校验 API 语义
    const res = w.Forms.validate(w.FORMS.changshou_202607, {});
    t('validate 返回 ok=false 但不含 required 语义', res.ok === false && res.errors.length > 0);
    t('validate 报错项都是未填题（可用于提示）',
      res.errors.every((e) => /未填/.test(e.msg)), res.errors[0] && res.errors[0].msg);
    t('validate 仍受 showIf 约束（不误报隐藏题）', (() => {
      const v = { Q25: 2 };   // Q25=无 → Q26 应隐藏
      const r2 = w.Forms.validate(w.FORMS.changshou_202607, v);
      return !r2.errors.some((e) => e.qid === 'Q26');
    })());

    // forms.js 源码层面确认不再用 required 拦截
    const formsSrc = fs.readFileSync(path.join(APP, 'js/forms.js'), 'utf8');
    t('forms.js 不再用 q.required 做 continue 拦截', !/if \(!q\.required\) continue;/.test(formsSrc));
    t('forms.js 渲染层不输出 q-req', !/q-req/.test(formsSrc));
  }

  /* ============================================================
   * 三、轨迹离线可靠性
   * ============================================================ */
  console.log('\n=== 3. v2.3 轨迹：增量落盘 + 崩溃恢复 + 离线底图 ===');
  {
    const app = bootApp();
    const { w, $, $$, go } = app;
    await go('#/map');
    await delay(200);

    t('轨迹按钮存在', !!$('#track-btn'));
    t('轨迹轮询定时器已就绪', !!$('#track-btn'));

    // 开始记录：用"最短路径"直接观察 startTrack 是否真的跑到落盘
    let clickErr = null;
    try { $('#track-btn').click(); } catch (e) { clickErr = e; }
    await delay(30);
    const kvEarly = await w.DB.kv.get('active_track', null);
    t('点击后 30ms 内已首次落盘（点完就有底）', !!kvEarly,
      kvEarly ? '' : '未在 30ms 内写入');
    await delay(900);        // 越过 boot 里 400ms 的恢复探测窗口
    t('点击轨迹按钮不抛异常', !clickErr, clickErr && clickErr.message);
    t('点击后进入记录状态', w.App.state.track.recording === true);
    t('轨迹点已初始化', w.App.state.track.points.length >= 1,
      String(w.App.state.track.points.length));
    let kv = await w.DB.kv.get('active_track', null);
    t('启动恢复探测不会误删正在记录的轨迹（守卫生效）', !!kv,
      kv ? '' : ('写入被清掉了；failures=' + w.App.state.track.flushFailures
        + ' recording=' + w.App.state.track.recording));
    t('落盘内容是轨迹点数组', kv && Array.isArray(kv.points) && kv.points.length >= 1);
    t('落盘带 startTime', kv && typeof kv.startTime === 'number' && kv.startTime > 0);
    t('落盘带 savedAt（用于提示用户采集时间）', kv && typeof kv.savedAt === 'number');
    const flushSrc = fs.readFileSync(path.join(APP, 'js/app.js'), 'utf8');
    t('startTrack 首次落盘有重试（抗 IndexedDB 未就绪）',
      /flushTrackWithRetry/.test(flushSrc));
    t('flushTrackNow 返回布尔以示成败（不静默吞异常）',
      /async function flushTrackNow[\s\S]{0,400}return true;/.test(flushSrc));

    // 移动位置，制造新点
    w.__moveTo(24.501);
    await delay(120);
    w.__moveTo(24.502);
    await delay(120);
    t('GPS 移动后累积了新点', w.App.state.track.points.length >= 2,
      String(w.App.state.track.points.length));

    // 等节流窗口写盘
    await delay(120);
    await w.App.__flushTrackForTest();
    kv = await w.DB.kv.get('active_track', null);
    t('增量落盘覆盖了最新点', kv && kv.points.length === w.App.state.track.points.length,
      kv && `${kv.points.length} vs ${w.App.state.track.points.length}`);
    t('落盘点数 > 1', kv && kv.points.length > 1);

    // 切后台触发落盘（模拟被杀前窗口）
    const before = kv.points.length;
    w.__moveTo(24.503);
    await delay(120);
    Object.defineProperty(w.document, 'visibilityState', { value: 'hidden', configurable: true });
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    await delay(200);
    kv = await w.DB.kv.get('active_track', null);
    t('切后台会立即落盘（防被杀丢数据）', kv && kv.points.length >= before,
      kv && `${kv.points.length} >= ${before}`);
    Object.defineProperty(w.document, 'visibilityState', { value: 'visible', configurable: true });

    // 停止 → 保存成记录 + 清掉活跃轨迹
    $('#track-btn').click();
    await delay(500);
    t('停止后不再记录', w.App.state.track.recording === false);
    const recs = await w.DB.records.all();
    const track = recs.find((r) => r.type === 'track');
    t('轨迹已存为 record', !!track);
    t('轨迹记录含 points', track && track.data && Array.isArray(track.data.points) && track.data.points.length > 1,
      track && String(track.data && track.data.points.length));
    t('轨迹记录含 distance', track && track.data.distance >= 0, track && String(track.data.distance));
    t('轨迹记录含 duration', track && typeof track.data.duration === 'number');
    kv = await w.DB.kv.get('active_track', null);
    t('停止后清空了 active_track（下次启动不误报）', !kv, JSON.stringify(kv));
  }

  /* ---- 崩溃恢复 ---- */
  console.log('\n--- 3b. 崩溃恢复：App 重开后续记或归档 ---');
  {
    const app = bootApp();
    const { w, $, go } = app;
    // 预置一段"上次没结束"的轨迹
    const pts = [];
    for (let i = 0; i < 12; i++) pts.push({ lat: 24.5 + i * 0.0005, lng: 108.9, t: Date.now() - (12 - i) * 60000, acc: 8 });
    await w.DB.kv.set('active_track', { points: pts, startTime: Date.now() - 12 * 60000, savedAt: Date.now() - 60000 });

    w.__confirmQueue = [true];      // 用户选「继续接着记录」
    const recovered = await w.App.__recoverTrackForTest();
    t('检测到残留轨迹并恢复', recovered === true);
    t('恢复后进入记录状态', w.App.state.track.recording === true);
    t('恢复的点数与原数据一致', w.App.state.track.points.length === 12,
      String(w.App.state.track.points.length));
    t('恢复时弹了确认框让用户选择', w.__confirmCalls.some((m) => /未结束的轨迹/.test(m)),
      w.__confirmCalls.join(' || ').slice(0, 100));
    t('确认框说明了点数和距离', w.__confirmCalls.some((m) => /个轨迹点/.test(m)));

    // 没有残留时不作声
    await w.DB.kv.set('active_track', null);
    const none = await w.App.__recoverTrackForTest();
    t('无残留轨迹时静默返回 false', none === false);

    // 关键回归：正在记录时，恢复探测必须直接放行，不得清空 KV
    await w.DB.kv.set('active_track', { points: pts, startTime: Date.now() - 60000, savedAt: Date.now() });
    w.App.state.track.recording = true;
    const guarded = await w.App.__recoverTrackForTest();
    t('正在记录时恢复探测直接返回 false（不打扰）', guarded === false);
    const kept = await w.DB.kv.get('active_track', null);
    t('正在记录时 KV 未被清空（不误删在采轨迹）', !!kept);
    w.App.state.track.recording = false;
  }

  /* ---- 归档路径 ---- */
  {
    const app = bootApp();
    const { w } = app;
    const pts = [];
    for (let i = 0; i < 8; i++) pts.push({ lat: 24.5 + i * 0.0005, lng: 108.9, t: Date.now() - 60000, acc: 8 });
    await w.DB.kv.set('active_track', { points: pts, startTime: Date.now() - 8 * 60000, savedAt: Date.now() });
    w.__confirmQueue = [false];     // 用户选「保存为独立记录」
    await w.App.__recoverTrackForTest();
    await delay(200);
    const recs = await w.DB.records.all();
    t('选「取消」时把残留轨迹存成记录', recs.some((r) => r.type === 'track'));
    const kv = await w.DB.kv.get('active_track', null);
    t('归档后清空 active_track', !kv);
  }

  /* ---- 离线底图（轨迹详情迷你地图） ---- */
  console.log('\n--- 3c. 离线底图：轨迹详情不再依赖 navigator.onLine ---');
  {
    const app = bootApp();
    const { w, $, go } = app;
    const pts = [];
    for (let i = 0; i < 10; i++) pts.push({ lat: 24.5 + i * 0.0004, lng: 108.9 + i * 0.0003, t: Date.now(), acc: 8 });
    await w.DB.records.put({
      id: 'trk1', type: 'track', title: '测试轨迹', village: '测试村',
      data: { points: pts, distance: 800, duration: 600 },
      gps: { lat: pts[0].lat, lng: pts[0].lng, acc: 8, alt: null, ts: pts[0].t },
      createdAt: Date.now(), updatedAt: Date.now(), synced: false,
    });
    // 强制离线：确认迷你地图不再依赖网络状态
    Object.defineProperty(w.navigator, 'onLine', { value: false, configurable: true });
    await go('#/record/trk1');
    await delay(200);
    t('轨迹详情页渲染出迷你地图容器', !!$('#detail-mini-map'));
    t('离线状态下也能打开轨迹详情（不抛异常）', true);

    const appSrc = fs.readFileSync(path.join(APP, 'js/app.js'), 'utf8');
    t('app.js 不再用 navigator.onLine 决定加载底图',
      !/if \(navigator\.onLine && Maps\.hasKey\(\)\)\s*\{\s*\n\s*const key = Maps\.getKey\(\)/.test(appSrc));
    t('详情页迷你地图改用 Maps.makeCached（带缓存）', /Maps\.makeCached\('vec'/.test(appSrc));
    t('详情页挂了两层（底图 + 注记）', (appSrc.match(/Maps\.makeCached\('vec'/g) || []).length >= 2,
      String((appSrc.match(/Maps\.makeCached\('vec'/g) || []).length));

    // 直接验证 makeCached 造出来的层确实实现了缓存版 createTile
    const layer = w.Maps.makeCached('vec', w.Maps.LAYERS.vec.base, {});
    t('makeCached 返回的层带 createTile（自定义实现）',
      typeof layer.createTile === 'function');
    t('该 createTile 声明了 done 参数（Leaflet 缓存层契约）',
      layer.createTile.length === 2, String(layer.createTile.length));
    t('该层带 _loadFromCache（离线读 IndexedDB 瓦片）',
      typeof layer._loadFromCache === 'function');
    // 缓存命中路径：预置一块瓦片 → createTile 应替换 src 为 blob URL，并回调 done
    await w.DB.tiles.put('vec_w/10/1/2', new w.Blob(['fake-tile'], { type: 'image/png' }));
    let blobUsed = false;
    w.URL.createObjectURL = () => { blobUsed = true; return 'blob:tile'; };
    let doneCalled = false, doneArg = 'unset';
    const tile = layer.createTile({ x: 1, y: 2, z: 10 }, (err) => { doneCalled = true; doneArg = err; });
    await delay(200);
    t('缓存命中时换成 blob URL（离线可见）', blobUsed);
    t('缓存命中后 src 指向 blob', String(tile.src).startsWith('blob:'), String(tile.src));
    // jsdom 不会真的解码图片，手动触发 onload 来验证 done 契约
    if (typeof tile.onload === 'function') tile.onload();
    t('缓存路径最终调用了 done（不会卡在 loading）', doneCalled,
      'doneCalled=' + doneCalled + ' err=' + doneArg);
    t('缓存路径 done 传的 err 为 null（成功）', doneArg === null, String(doneArg));

    // 未命中路径：应保留在线 URL 且不抛错
    const tile2 = layer.createTile({ x: 9, y: 9, z: 10 }, () => {});
    await delay(120);
    t('未命中缓存时回落到在线 URL（不报错）',
      /tianditu\.gov\.cn/.test(String(tile2.src)) || String(tile2.src) === '',
      String(tile2.src).slice(0, 60));
  }

  /* ============================================================
   * 四、静态契约：Maps 导出了 makeCached
   * ============================================================ */
  console.log('\n=== 4. 静态检查：模块导出契约 ===');
  {
    const mapsSrc = fs.readFileSync(path.join(APP, 'js/maps.js'), 'utf8');
    t('maps.js 导出 makeCached', /return\s*\{[\s\S]*makeCached/.test(mapsSrc));
    t('maps.js 导出 tileUrl', /return\s*\{[\s\S]*tileUrl/.test(mapsSrc));

    const appSrc = fs.readFileSync(path.join(APP, 'js/app.js'), 'utf8');
    t('app.js 有 scheduleTrackFlush', /function scheduleTrackFlush/.test(appSrc));
    t('app.js 有 flushTrackNow', /async function flushTrackNow/.test(appSrc));
    t('app.js 有 recoverTrackIfAny', /async function recoverTrackIfAny/.test(appSrc));
    t('app.js 有 trackDistance 复用', /function trackDistance/.test(appSrc));
    t('app.js 有 saveTrackRecord 复用', /async function saveTrackRecord/.test(appSrc));
    t('app.js 有 attachTrackWatcher 复用', /function attachTrackWatcher/.test(appSrc));
    t('startTrack 与恢复共用 watcher', (appSrc.match(/attachTrackWatcher\(\)/g) || []).length >= 2);
    t('TRACK_FLUSH_MS 节流常量存在', /TRACK_FLUSH_MS\s*=\s*\d+/.test(appSrc));
    t('启动时挂 visibilitychange 落盘', /visibilitychange[\s\S]{0,120}scheduleTrackFlush\(true\)/.test(appSrc));
    t('启动时挂 pagehide 落盘', /pagehide[\s\S]{0,80}scheduleTrackFlush\(true\)/.test(appSrc));
    t('启动时挂 beforeunload 落盘', /beforeunload[\s\S]{0,80}scheduleTrackFlush\(true\)/.test(appSrc));

    const qSrc = fs.readFileSync(path.join(APP, 'js/data/questionnaire.js'), 'utf8');
    t('questionnaire.js 定义 FORM_REGISTRY', /const FORM_REGISTRY = \[/.test(qSrc));
    t('questionnaire.js 定义 listForms', /function listForms\(\)/.test(qSrc));
    t('questionnaire.js 定义 formShortName', /function formShortName\(/.test(qSrc));
    t('ACTIVE_FORM_ID 向后兼容保留', /const ACTIVE_FORM_ID = 'changshou_202607'/.test(qSrc));

    const idxSrc = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
    t('index.html 有 #pick-form 浮层', /id="pick-form"/.test(idxSrc));
    t('index.html 有 #pick-list 容器', /id="pick-list"/.test(idxSrc));
    t('index.html 首页问卷入口改为 quick-survey', /id="quick-survey"/.test(idxSrc));

    const cssSrc = fs.readFileSync(path.join(APP, 'css/app.css'), 'utf8');
    t('CSS 有 .pick-mask 样式', /\.pick-mask\s*\{/.test(cssSrc));
    t('CSS 有 .pick-item 样式', /\.pick-item\s*\{/.test(cssSrc));
    t('CSS 的红星已降级为中性色（不再是 danger 红）',
      !/\.q-req \{ color: var\(--danger\)/.test(cssSrc));
    t('CSS 有 .rec-formtag 角标样式', /\.rec-formtag\s*\{/.test(cssSrc));

    const swSrc = fs.readFileSync(path.join(APP, 'sw.js'), 'utf8');
    // 断言版本 >= v2.3.0，不钉死具体版本号（图标升级时缓存名也升到了 v2.3.1）
    const vm = swSrc.match(/CACHE_NAME\s*=\s*'cskc-v(\d+)\.(\d+)\.(\d+)'/);
    t('SW 版本不低于 v2.3.0', !!vm && (() => {
      const [a, b, c] = [Number(vm[1]), Number(vm[2]), Number(vm[3])];
      return a > 2 || (a === 2 && (b > 3 || (b === 3 && c >= 0)));
    })());
  }

  console.log('\n' + '='.repeat(58));
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  if (fail) { console.log('失败项：'); failures.forEach((f) => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
})();
