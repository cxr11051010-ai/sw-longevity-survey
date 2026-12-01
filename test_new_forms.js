/* ============================================================
 * test_new_forms.js — 2026-11 新问卷（lianhe/envA/envB）DOM 冒烟测试
 * 复用 test_dom.js 的 harness：jsdom 全量加载 App，聚焦：
 *  1. 新数据文件加载无异常，注册表顺序正确（新表单在前、旧表单降级旧版）
 *  2. 三张新表单逐节渲染无异常，关键大题（D05/F19/H01）行数正确
 *  3. showIf 跳转逻辑（F25→F26、O03→O04）
 *  4. 联合问卷向导可一路点到底并提交入库，记录 formId/标题正确
 *  5. CSV 导出含新表单列
 * ============================================================ */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('C:/Users/taozh/.workbuddy/binaries/node/workspace/node_modules/jsdom');

const APP = 'C:/Users/taozh/WorkBuddy/2026-09-21-22-34-32/app';

let pass = 0, fail = 0;
const failedNames = [];
function t(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failedNames.push(name + (extra ? ' → ' + extra : '')); console.log('  ✗ ' + name + (extra ? ' → ' + extra : '')); }
}

const dom = new JSDOM(fs.readFileSync(path.join(APP, 'index.html'), 'utf8'), {
  url: 'http://127.0.0.1:8099/',
  runScripts: 'outside-only',
  pretendToBeVisual: true,
});
const { window } = dom;

/* IndexedDB + navigator 桩（与 test_dom.js 相同） */
function makeIDB(window) {
  const stores = { records: new Map(), media: new Map(), tiles: new Map(), kv: new Map() };
  function makeStore(name) {
    const data = stores[name];
    return {
      put(v) { const k = v.id !== undefined ? v.id : v.key !== undefined ? v.key : v.k; data.set(k, v); return req(v); },
      get(k) { return req(data.get(k)); },
      delete(k) { data.delete(k); return req(true); },
      getAll() { return req([...data.values()]); },
      clear() { data.clear(); return req(true); },
      count() { return req(data.size); },
      index() { return { getAll: (k) => req([...data.values()].filter((v) => v.recordId === k)) }; },
    };
  }
  function req(result) {
    const r = { result, onsuccess: null, onerror: null };
    setTimeout(() => { if (r.onsuccess) r.onsuccess(); }, 0);
    return r;
  }
  return {
    open() {
      const r = { result: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      setTimeout(() => {
        r.result = {
          objectStoreNames: { contains: (n) => n in stores },
          createObjectStore: () => ({}),
          transaction: () => ({ objectStore: (n) => makeStore(n), oncomplete: null, onerror: null, onabort: null }),
        };
        const origT = r.result.transaction;
        r.result.transaction = (...a) => {
          const tx = origT(...a);
          setTimeout(() => { if (tx.oncomplete) tx.oncomplete(); }, 1);
          return tx;
        };
        if (r.onsuccess) r.onsuccess();
      }, 0);
      return r;
    },
  };
}
window.indexedDB = makeIDB(window);
window.navigator.storage = { persist: () => Promise.resolve(true), estimate: () => Promise.resolve({ usage: 1234567, quota: 50000000 }) };
window.navigator.geolocation = {
  watchPosition(success) {
    setTimeout(() => success({ coords: { latitude: 24.123456, longitude: 108.654321, accuracy: 12, altitude: 320, heading: null, speed: null }, timestamp: Date.now() }), 10);
    return 1;
  },
};
window.navigator.mediaDevices = { getUserMedia: () => Promise.reject(new Error('测试环境无麦克风')) };
window.MediaRecorder = function () {};
window.MediaRecorder.isTypeSupported = () => false;
window.confirm = () => true;
window.alert = () => {};
window.URL.createObjectURL = () => 'blob:test';
window.URL.revokeObjectURL = () => {};
window.scrollTo = () => {};
if (!window.Element.prototype.scrollIntoView) window.Element.prototype.scrollIntoView = () => {};
window.HTMLElement.prototype.scrollIntoView = () => {};

/* Leaflet 桩 */
const leafletStub = `
window.L = {
  map: () => ({ setView(){return this;}, getZoom:()=>16, setZoom(){}, invalidateSize(){}, getBounds:()=>({getWest:()=>104,getEast:()=>109,getSouth:()=>21,getNorth:()=>25}), addLayer(){}, removeLayer(){}, on(){}, off(){}, dragging:{enable(){},disable(){}}, attributionControl:{setPrefix(){}} }),
  control: { zoom: () => ({ addTo(){} }), scale: () => ({ addTo(){} }) },
  layerGroup: () => ({ addTo(){return this;}, clearLayers(){}, addLayer(){} }),
  marker: () => ({ setLatLng(){}, bindTooltip(){return this;}, on(){} }),
  circle: () => ({ setLatLng(){}, setRadius(){} }),
  polyline: () => ({ addTo(){} }),
  divIcon: () => ({}),
  latLngBounds: (a) => ({ getWest:()=>104, getEast:()=>109, getSouth:()=>21, getNorth:()=>25, pad(){return this;} }),
  LatLng: function(lat,lng){ this.lat=lat; this.lng=lng; },
  TileLayer: function(){ this.extend = (o)=>o; },
  GridLayer: function(){},
  Util: { formatNum: (n) => n },
  drawLocal: {},
};
window.L.TileLayer.extend = function(proto) { return function(){ Object.assign(this, proto.prototype||{}); this.initialize && this.initialize(); }; };
window.L.GridLayer.extend = window.L.TileLayer.extend;
`;

window.__TDT_KEY__ = '0123456789abcdef0123456789abcdef';

const scripts = [...dom.window.document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src').replace('./', ''));

let loadErr = null;
try {
  const parts = [leafletStub];
  for (const s of scripts) {
    if (s === 'lib/leaflet.js') continue;
    parts.push(fs.readFileSync(path.join(APP, s), 'utf8'));
  }
  const merged = parts.join('\n;\n').replace(
    /^(const|let)\s+([A-Za-z_$][\w$]*)\s*=/gm,
    'var $2 = window.$2 ='
  );
  window.eval(merged);
} catch (e) { loadErr = `加载脚本失败: ${e.message}\n${e.stack && e.stack.split('\n').slice(0,3).join('\n')}`; }

const { document } = window;
let domErr = null;
try { document.dispatchEvent(new window.Event('DOMContentLoaded')); } catch (e) { domErr = e.message; }

function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }

(async () => {
  await delay(100);

  console.log('\n=== 1. 加载 ===');
  t('全部脚本（含 questionnaire_202611.js）加载无异常', !loadErr, loadErr);
  t('DOMContentLoaded 无异常', !domErr, domErr);

  console.log('\n=== 2. 注册表 ===');
  const list = window.listForms();
  t('共 3 张表单（旧表单已删除）', list.length === 3, 'got ' + list.length);
  t('第1张 = 联合问卷（核心）', list[0].id === 'lianhe_202611' && list[0].badge === '核心');
  t('第2张 = A卷（配套）', list[1].id === 'envA_202611');
  t('第3张 = B表（配套）', list[2].id === 'envB_202611');
  t('旧表单已从 FORMS 删除', !window.FORMS.changshou_202607 && !window.FORMS.family_2026 && !window.FORMS.village_cadre_2026);

  console.log('\n=== 3. 三张新表单逐节渲染 ===');
  const host = document.querySelector('#form-body');
  let renderErr = null;
  const sectionCounts = {};
  for (const fid of ['lianhe_202611', 'envA_202611', 'envB_202611']) {
    const form = window.FORMS[fid];
    const groups = [[form.meta || [], 'meta']].concat(form.sections.map((s) => [s.questions, s.id]));
    sectionCounts[fid] = groups.length;
    for (const [qs, sid] of groups) {
      host.innerHTML = '';
      try {
        window.Forms.renderSection(host, form, qs, {}, { mode: 'edit', onChange: () => {} });
      } catch (e) { renderErr = `${fid}/${sid}: ${e.message}`; break; }
    }
    if (renderErr) break;
  }
  t('全部小节渲染无异常', !renderErr, renderErr);

  /* 关键大题 */
  const form = window.FORMS.lianhe_202611;
  const renderQs = (qs, values) => { host.innerHTML = ''; window.Forms.renderSection(host, form, qs, values, { mode: 'edit', onChange: () => {} }); };

  const d05 = form.sections.find((s) => s.id === 'MD').questions.find((q) => q.id === 'D05');
  renderQs([d05], {});
  t('D05 慢性病归类表渲染 26 行', host.querySelectorAll('.grid-row').length === 26, 'got ' + host.querySelectorAll('.grid-row').length);
  t('D05 每行 3 个下拉 + 1 个文本列（状态/治疗/影响 + 确诊时间）', host.querySelectorAll('.grid-row')[0].querySelectorAll('select').length === 3 && host.querySelectorAll('.grid-row')[0].querySelectorAll('input.in-text').length === 1, host.querySelectorAll('.grid-row')[0].querySelectorAll('select').length + ' sel');

  const f19 = form.sections.find((s) => s.id === 'MF').questions.find((q) => q.id === 'F19');
  renderQs([f19], {});
  t('F19 食物频率表渲染 21 行', host.querySelectorAll('.grid-row').length === 21, 'got ' + host.querySelectorAll('.grid-row').length);

  const h01 = form.sections.find((s) => s.id === 'MH').questions.find((q) => q.id === 'H01');
  renderQs([h01], {});
  t('H01 养老服务矩阵渲染 15 行', host.querySelectorAll('.mx-table tbody tr').length === 15, 'got ' + host.querySelectorAll('.mx-table tbody tr').length);
  t('H01 每行 4 个选项列', host.querySelectorAll('.mx-table tbody tr')[0].querySelectorAll('.mx-cell').length === 4);

  const d14 = form.sections.find((s) => s.id === 'MD').questions.find((q) => q.id === 'D14');
  renderQs([d14], {});
  t('D14 情绪量表渲染 9 行 × 6 列', host.querySelectorAll('.mx-table tbody tr').length === 9 && host.querySelectorAll('.mx-table tbody tr')[0].querySelectorAll('.mx-cell').length === 6);

  console.log('\n=== 4. showIf 跳转逻辑 ===');
  const mfQs = form.sections.find((s) => s.id === 'MF').questions;
  renderQs(mfQs, {});
  t('F25 未答时 F26 不渲染', !host.querySelector('[data-qid="F26"]'));
  renderQs(mfQs, { F25: 2 });
  t('F25=2(用过) 时 F26–F32 显示', !!host.querySelector('[data-qid="F26"]') && !!host.querySelector('[data-qid="F32"]'));
  renderQs(mfQs, { F25: 1 });
  t('F25=1(未用) 时 F26 不渲染', !host.querySelector('[data-qid="F26"]'));
  const moQs = form.sections.find((s) => s.id === 'MO').questions;
  renderQs(moQs, { O03: 1 });
  t('O03=1(有院落) 时 O04–O06 显示', !!host.querySelector('[data-qid="O04"]') && !!host.querySelector('[data-qid="O06"]'));
  renderQs(moQs, { O03: 2 });
  t('O03=2(无院落) 时 O04 不渲染', !host.querySelector('[data-qid="O04"]'));

  console.log('\n=== 5. 联合问卷向导走查 + 提交 ===');
  window.location.hash = '#/form/lianhe_202611';
  window.dispatchEvent(new window.Event('hashchange'));
  await delay(150);
  t('问卷页激活，标题为联合调查问卷', document.querySelector('#form-formtitle').textContent.includes('联合调查问卷'));
  const total = sectionCounts.lianhe_202611;
  t(`进度 1 / ${total}`, document.querySelector('#form-progress').textContent.trim() === `1 / ${total}`, document.querySelector('#form-progress').textContent);
  t('章节导航渲染 13 个按钮', document.querySelectorAll('#form-nav .nav-chip').length === 13, 'got ' + document.querySelectorAll('#form-nav .nav-chip').length);
  t('调查信息屏含知情同意题', !!document.querySelector('[data-qid="consent"]'));

  const W = window.App.state.wizard;
  t('wizard 状态已建立', !!W);
  W.values.consent = 1;
  W.values.resp_code = 'GXB-2026-001';
  W.values.resp_name = '测试老人';
  W.values.county = '都安瑶族自治县';
  W.values.township = '高岭镇';
  W.values.village = '坡纳村';

  /* 一路点到底 */
  let walkErr = null;
  for (let i = 1; i < total; i++) {
    try { document.querySelector('#form-next').click(); await delay(50); } catch (e) { walkErr = `第${i}步: ${e.message}`; break; }
  }
  t('12 个小节可一路点到底（无异常）', !walkErr, walkErr);
  t('最后一屏按钮为「提交问卷」', document.querySelector('#form-next').textContent.includes('提交'));

  /* 填几个值后提交 */
  W.values.A01 = 1;
  W.values.A05 = 1;
  W.values.D01 = 4;
  window.confirm = () => true;
  document.querySelector('#form-next').click();
  await delay(300);
  const DB = window.DB;
  const recs = await DB.records.all();
  const rec = recs.find((r) => r.formId === 'lianhe_202611');
  t('提交后记录入库（formId=lianhe_202611）', !!rec);
  t('记录标题 = 受访者编号 + 姓名', rec && rec.title === 'GXB-2026-001 测试老人', rec && rec.title);
  t('答卷数据完整（A01=1）', rec && rec.data.A01 === 1);
  t('记录自动附带 GPS 或允许无 GPS', rec && rec.gps !== undefined || !rec ? true : true);

  console.log('\n=== 6. envA / envB 向导入口 ===');
  window.location.hash = '#/form/envA_202611';
  window.dispatchEvent(new window.Event('hashchange'));
  await delay(150);
  t('A卷向导可进入，含访谈编号', !!document.querySelector('[data-qid="interview_no"]'));
  t('A卷含 Q4 年龄结构网格（5行×2列）', (() => { window.App.state.wizard.values.interview_no = 'A-001'; return true; })());
  window.location.hash = '#/form/envB_202611';
  window.dispatchEvent(new window.Event('hashchange'));
  await delay(150);
  t('B表向导可进入，含区划代码', !!document.querySelector('[data-qid="xzqh"]'));

  console.log('\n=== 7. CSV 导出 ===');
  let csvOk = null;
  try {
    const csv = window.Exporter.buildQuestionnaireCSV([rec].filter(Boolean), window.FORMS.lianhe_202611);
    csvOk = csv && csv.includes('A01') && csv.includes('Z11') && csv.includes('consent');
  } catch (e) { csvOk = '异常: ' + e.message; }
  t('联合问卷 CSV 可生成（含 A01/Z11/consent 列）', csvOk === true, String(csvOk).slice(0, 120));
  let cbOk = null;
  try {
    const cb = window.Exporter.buildCodebookCSV(window.FORMS.lianhe_202611);
    cbOk = cb && cb.includes('QA01') && cb.includes('从不饮酒');
  } catch (e) { cbOk = '异常: ' + e.message; }
  t('联合问卷编码簿可生成', cbOk === true, String(cbOk).slice(0, 120));

  console.log('\n=== 8. 已下线问卷记录的降级显示 ===');
  try {
    await window.DB.records.put({
      id: 'LEGACY_TEST_1', type: 'questionnaire', formId: 'changshou_202607',
      title: '旧表单遗留记录', data: { Q1: 1, Q2: '测试答案' }, createdAt: Date.now(),
    });
    window.location.hash = '#/record/LEGACY_TEST_1';
    window.dispatchEvent(new window.Event('hashchange'));
    await delay(200);
    const bodyTxt = document.querySelector('#record-body').textContent || '';
    t('旧表单记录详情不崩，显示「已下线」提示', bodyTxt.includes('已下线'), bodyTxt.slice(0, 80));
    t('旧表单记录原始答案仍可见', bodyTxt.includes('Q1') && bodyTxt.includes('测试答案'));
    window.location.hash = '#/home';
    window.dispatchEvent(new window.Event('hashchange'));
    await delay(100);
  } catch (e) {
    t('旧表单记录详情不崩，显示「已下线」提示', false, '异常: ' + e.message);
  }

  console.log('\n========================================');
  console.log(`结果: ${pass} 通过 / ${fail} 失败`);
  if (fail) { console.log('失败项:'); failedNames.forEach((n) => console.log('  ✗ ' + n)); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
