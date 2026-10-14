/* 集成测试：v2.1 三项现场改进（真实 index.html + 真实 app.js）
 *
 * 用户原话：
 *   1) 「在地图上样点旁边记录图片」
 *   2) 「缺少对不同人员的访谈，可以多几个入口进去」
 *   3) 「问卷太长了，需要有翻页后退的选项，现在是要求一定要填写完毕才能进入后续」
 *
 * 这个测试把这三条固化成断言，防止以后改回「硬卡必填」「样点没照片」。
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

/** 启动真实 App 实例；带 marker 捕获与可控 confirm */
function bootApp({ permState = 'granted' } = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(APP, 'index.html'), 'utf8'), {
    url: 'https://localhost/', runScripts: 'outside-only', pretendToBeVisual: true,
  });
  const w = dom.window;

  // --- IndexedDB 内存桩 ---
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
  const coords = { latitude: 24.5, longitude: 108.9, accuracy: 9, altitude: 300, heading: null, speed: null };
  w.navigator.geolocation = {
    watchPosition(onPos) { setTimeout(() => onPos({ coords, timestamp: Date.now() }), 5); return 1; },
    clearWatch() {},
    getCurrentPosition(onPos) { setTimeout(() => onPos({ coords, timestamp: Date.now() }), 5); },
  };
  w.navigator.mediaDevices = { getUserMedia: () => Promise.reject(new Error('no mic')) };
  w.MediaRecorder = function () {}; w.MediaRecorder.isTypeSupported = () => false;
  w.__confirmAnswer = true;
  w.__confirmQueue = [];   // 依次取用；空则回落到 __confirmAnswer
  w.confirm = () => (w.__confirmQueue.length ? w.__confirmQueue.shift() : w.__confirmAnswer !== false);
  w.alert = () => {};
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = () => {};
  let n = 0;
  w.URL.createObjectURL = () => 'blob:test' + (++n);
  w.URL.revokeObjectURL = () => {};

  // --- Leaflet 桩：保留 divIcon 的 html，便于断言标记内容 ---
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
      polyline: () => ({ addTo(){} }),
      divIcon: (o) => o,
      latLngBounds: () => ({ getWest:()=>104, getEast:()=>109, getSouth:()=>21, getNorth:()=>25, pad(){return this;} }),
      LatLng: function(a,b){ this.lat=a; this.lng=b; },
      TileLayer: function(){}, GridLayer: function(){},
      Util: { formatNum: (n) => n }, drawLocal: {},
    };
    window.__LAYER_METHODS = { addTo(){ return this; }, on(){ return this; }, off(){ return this; }, setUrl(){ return this; }, redraw(){ return this; }, update(){ return this; }, setZIndex(){ return this; }, _getKey(){ return 'TESTKEY'; } };
    window.L.TileLayer.extend = function(p){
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

  // 图片压缩在 jsdom 里没有 canvas，替换为直通桩（被测的是采集链路，不是压缩算法）
  if (w.Media && w.Media.compressImage) {
    w.Media.compressImage = async () => ({ blob: new w.Blob(['fake-jpeg-bytes'], { type: 'image/jpeg' }), width: 100, height: 100 });
  }

  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));

  const go = async (hash) => { w.location.hash = hash; w.dispatchEvent(new w.Event('hashchange')); await delay(120); };
  const pick = (input, files) => {
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    input.dispatchEvent(new w.Event('change', { bubbles: true }));
  };
  const mkFile = (name) => new w.File([new w.Blob(['x'], { type: 'image/jpeg' })], name, { type: 'image/jpeg' });

  return { w, err, go, pick, mkFile, $: (s) => w.document.querySelector(s), $$: (s) => [...w.document.querySelectorAll(s)] };
}

(async () => {
  console.log('=== 1. 问卷：章节自由跳转（不再逐页硬卡） ===');
  const app = bootApp();
  t('App 无脚本异常', !app.err, app.err && app.err.message);
  await delay(150);

  await app.go('#/form/changshou_202607');
  t('进入问卷第一屏', app.$('#form-progress').textContent.trim() === '1 / 9', app.$('#form-progress').textContent);

  const chips = app.$$('#form-nav .nav-chip');
  t('章节导航渲染 9 个按钮', chips.length === 9, 'got ' + chips.length);
  t('首个章节高亮且标记为当前', chips[0].classList.contains('active'));
  t('未填写部分标记为 partial/empty（便于找回补填）',
    chips.slice(1).some((c) => c.classList.contains('empty') || c.classList.contains('partial')));

  chips[5].click();
  await delay(80);
  t('点第 6 个章节直接跳过去（不做必填校验）', app.$('#form-progress').textContent.trim() === '6 / 9', app.$('#form-progress').textContent);
  t('章节标题同步更新', app.$('#form-sectitle').textContent.trim().length > 2, app.$('#form-sectitle').textContent);

  console.log('\n=== 2. 必填软校验：可跳过、可回头补 ===');
  const wiz = app.w.App.state.wizard;
  wiz.sectionIdx = 0;
  app.w.App.__renderWizardSection();
  await delay(60);
  app.$$('#form-body .in-text').forEach((i) => { i.value = ''; });

  app.w.__confirmAnswer = false;             // 用户选「留在本页」
  app.$('#form-next').click();
  await delay(100);
  t('选择留下 → 仍停在第1屏', app.$('#form-progress').textContent.trim() === '1 / 9', app.$('#form-progress').textContent);
  t('未填题被标红', app.$$('#form-body .q-card.q-error').length > 0);

  app.w.__confirmAnswer = true;              // 用户选「先跳过」
  app.$('#form-next').click();
  await delay(100);
  t('确认跳过 → 前进到第2屏', app.$('#form-progress').textContent.trim() === '2 / 9', app.$('#form-progress').textContent);

  console.log('\n=== 3. 提交：未填完可存为「不完整」并留痕 ===');
  const form = app.w.FORMS.changshou_202607;
  form.meta.forEach((m) => { wiz.values[m.id] = m.id === 'survey_date' ? '2026-10-14' : '测试'; });
  wiz.values.hhid = 'GXB-2026-001';
  wiz.values.resp_name = '张三';
  wiz.sectionIdx = form.sections.length;     // 最后一屏
  app.w.App.__renderWizardSection();
  await delay(60);
  t('末屏按钮为「提交问卷」', /提交问卷/.test(app.$('#form-next').textContent), app.$('#form-next').textContent);
  // 三次确认：① 本节必填没填完，跳过？→ 是；② 跳去补填？→ 不；③ 存为「不完整」？→ 是
  app.w.__confirmQueue = [true, false, true];
  app.$('#form-next').click();
  await delay(500);
  {
    const recs = await app.w.DB.records.all();
    const q = recs.find((r) => r.type === 'questionnaire');
    t('生成了问卷记录', !!q);
    t('记录被标记为不完整', q && q.incomplete === true);
    t('记录带缺项数量', q && q.missingCount > 0, q && String(q.missingCount));
    t('提交后跳到详情页', /#\/record\//.test(app.w.location.hash), app.w.location.hash);
    t('详情页显著提示不完整', /不完整记录/.test(app.$('#record-body').textContent));
    t('详情页提供「同户再录一位」', !!app.$('#detail-add-resp'));
  }

  console.log('\n=== 4. 多人访谈：同一户再录一位（clone 路由） ===');
  await app.go(`#/form/changshou_202607/clone/${(await app.w.DB.records.all()).find((r) => r.type === 'questionnaire').id}`);
  {
    const w2 = app.w.App.state.wizard;
    t('clone 后进入新问卷（无 recordId）', w2 && w2.recordId === null);
    t('带入户编号', w2.values.hhid === 'GXB-2026-001', w2.values.hhid);
    t('清空受访者姓名（必须重填）', !w2.values.resp_name, w2.values.resp_name);
    t('保留调查信息', w2.values.survey_date === '2026-10-14' || !!w2.values.survey_date, w2.values.survey_date);
    t('落在调查信息屏', w2.sectionIdx === 0);
    t('提示已带入户编号', /入户编号/.test(app.$('#toast').textContent), app.$('#toast').textContent);
  }

  console.log('\n=== 5. 多人访谈：工作台与记录页的多个入口 ===');
  await app.go('#/home');
  {
    const recs = await app.w.DB.records.all();
    const qCount = recs.filter((r) => r.type === 'questionnaire').length;
    t('访谈卡片显示累计份数', app.$('#iv-total').textContent === String(qCount), app.$('#iv-total').textContent + ' vs ' + qCount);
    t('访谈卡片显示今日人数', app.$('#iv-today').textContent === String(qCount), app.$('#iv-today').textContent);
    t('最近访谈显示户号', /GXB-2026-001/.test(app.$('#iv-last').textContent), app.$('#iv-last').textContent);
    t('「同一户再录一位」按钮已启用', app.$('#iv-again').disabled === false);
    t('按钮文案带出户号', /GXB-2026-001/.test(app.$('#iv-again').textContent), app.$('#iv-again').textContent);
    app.$('#iv-again').click();
    await delay(150);
    t('点按钮直达 clone 路由', /clone\//.test(app.w.location.hash), app.w.location.hash);
  }
  await app.go('#/records');
  t('记录页有「新建访谈」入口', !!app.$('#records-new-iv'));
  t('记录页有「同户再录一位」入口', !!app.$('#records-same-house'));

  console.log('\n=== 6. 样点：现场照片采集与保存 ===');
  await app.go('#/waypoint');
  app.$('#wp-name').value = '坡纳村取水点';
  app.$('#wp-lat').value = '24.5';
  app.$('#wp-lng').value = '108.9';
  t('初始提示尚未添加照片', /尚未添加/.test(app.$('#wp-photo-preview').textContent));

  app.pick(app.$('#wp-photo-input'), [app.mkFile('a.jpg')]);
  await delay(150);
  t('拍照后出现 1 张预览', app.$$('#wp-photo-preview .wp-photo-cell').length === 1);
  app.pick(app.$('#wp-photo-file'), [app.mkFile('b.jpg'), app.mkFile('c.jpg')]);
  await delay(200);
  t('从相册可一次加多张', app.$$('#wp-photo-preview .wp-photo-cell').length === 3);

  app.$$('#wp-photo-preview .wp-photo-del')[0].click();
  await delay(80);
  t('可删除单张', app.$$('#wp-photo-preview .wp-photo-cell').length === 2);

  app.$('#wp-save').click();
  await delay(400);
  let wpRec = null;
  {
    const recs = await app.w.DB.records.all();
    wpRec = recs.find((r) => r.type === 'waypoint');
    t('样点已保存', !!wpRec);
    t('样点记录了照片张数', wpRec && wpRec.data.photoCount === 2, wpRec && String(wpRec.data.photoCount));
    const meds = await app.w.DB.media.byRecord(wpRec.id);
    t('照片写入媒体库', meds.length === 2, meds.length + ' 张');
    t('照片标记为 waypoint 附件', meds.every((m) => m.qid === 'waypoint' && m.kind === 'photo'));
    t('保存后预览清空', app.$$('#wp-photo-preview .wp-photo-cell').length === 0);
  }

  console.log('\n=== 7. 样点详情页：看图与补拍 ===');
  await app.go('#/record/' + wpRec.id);
  t('详情页显示现场照片', app.$$('#record-body .detail-photo-grid img').length === 2,
    app.$$('#record-body .detail-photo-grid img').length + ' 张');
  t('详情页有补拍按钮', !!app.$('#detail-add-photo'));
  app.pick(app.$('#detail-photo-input'), [app.mkFile('d.jpg')]);
  await delay(400);
  {
    const meds = await app.w.DB.media.byRecord(wpRec.id);
    t('补拍照片已入库（共 3 张）', meds.length === 3, meds.length + ' 张');
    t('补拍后详情页刷新', app.$$('#record-body .detail-photo-grid img').length === 3,
      app.$$('#record-body .detail-photo-grid img').length + ' 张');
  }

  console.log('\n=== 8. 地图：样点标记直接用照片显示 ===');
  await app.go('#/map');
  await delay(300);
  {
    const ms = app.w.__markers;
    const wpMarker = ms.find((m) => m.icon && /rec-pin-photo/.test(m.icon.html || ''));
    t('地图上该样点用照片缩略图渲染', !!wpMarker, '标记数 ' + ms.length);
    t('缩略图标记带图片 src', wpMarker && /<img src="blob:/.test(wpMarker.icon.html), wpMarker && wpMarker.icon.html.slice(0, 70));
    t('缩略图标记定位在样点坐标', wpMarker && Math.abs(wpMarker.ll[0] - 24.5) < 0.001 && Math.abs(wpMarker.ll[1] - 108.9) < 0.001,
      wpMarker && JSON.stringify(wpMarker.ll));
    t('点击标记弹出图片卡片（含入口按钮）', wpMarker && /rec-pop/.test(wpMarker.popup || '') && /查看 \/ 编辑/.test(wpMarker.popup || ''));
    t('无照片的问卷标记仍用小图标', ms.some((m) => m.icon && /class="rec-pin"/.test(m.icon.html || '')));
  }

  console.log('\n=== 9. 导出：不完整记录可被筛出 ===');
  {
    const recs = await app.w.DB.records.all();
    const csv = app.w.Exporter.buildQuestionnaireCSV(recs.filter((r) => r.type === 'questionnaire'), app.w.FORMS.changshou_202607);
    t('CSV 表头含「完整性」列', csv.split('\r\n')[0].includes('完整性'), csv.split('\r\n')[0].slice(0, 200));
    t('不完整记录在 CSV 中被标注', /不完整/.test(csv));
  }

  console.log('\n=========================');
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  if (fail) { console.log('失败项：'); failures.forEach((f) => console.log('  - ' + f)); }
  fs.writeFileSync(path.join(__dirname, 'test_interview_result.json'),
    JSON.stringify({ pass, fail, failed: failures }, null, 2), 'utf8');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('\n测试异常:', e);
  fs.writeFileSync(path.join(__dirname, 'test_interview_result.json'),
    JSON.stringify({ pass, fail, failed: failures, error: String((e && e.stack) || e) }, null, 2), 'utf8');
  process.exit(2);
});
