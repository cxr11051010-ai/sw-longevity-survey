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
  await delay(150);
  console.log('=== 1209 版 F 段核验 ===');
  t('脚本加载无异常', !loadErr, loadErr);
  const form = window.FORMS.lianhe_202611;
  t('表单版本为 2026-12-09', form.version === '2026-12-09', form.version);
  const mf = form.sections.find((s) => s.id === 'MF');
  const byNo = {};
  mf.questions.forEach((q) => { byNo[q.no] = q; });
  t('F19-1 存在且为 grid', byNo['F19-1'] && byNo['F19-1'].type === 'grid');
  t('F19-1 行数 = 20', byNo['F19-1'].rowsFixed.length === 20, String(byNo['F19-1'].rowsFixed.length));
  t('F19-1 列数 = 3（频率/主要来源/备注）', byNo['F19-1'].columns.length === 3, byNo['F19-1'].columns.map((c)=>c.label).join(','));
  t('F19-1 频率含「每天至少2次」与「每天1次」', byNo['F19-1'].columns[0].options.indexOf('每天至少2次') === 0 && byNo['F19-1'].columns[0].options.includes('每天1次'));
  t('F19-1 主要来源含「网购」', byNo['F19-1'].columns[1].options.includes('网购'));
  t('F19-1 首行为米饭等大米制品（含米粥）', byNo['F19-1'].rowsFixed[0].includes('米粥'), byNo['F19-1'].rowsFixed[0]);
  t('F19-1 末行为食用油', byNo['F19-1'].rowsFixed[19].includes('食用油'));
  t('F19-2 单选 7 项且末项「不喝」', byNo['F19-2'].type === 'radio' && byNo['F19-2'].options.length === 7 && byNo['F19-2'].options[6] === '不喝');
  t('F19-3 单选 4 项', byNo['F19-3'].type === 'radio' && byNo['F19-3'].options.length === 4);
  t('F19-3 跳转：F19-2 选「不喝」时隐藏', window.isQuestionVisible(byNo['F19-3'], { F19_2: 7 }) === false);
  t('F19-3 跳转：F19-2 选「绿茶」时显示', window.isQuestionVisible(byNo['F19-3'], { F19_2: 2 }) === true);
  t('F20 为开放文本题', byNo['F20'] && byNo['F20'].type === 'textarea');
  t('F21 为开放文本题', byNo['F21'] && byNo['F21'].type === 'textarea');
  t('清单B 旧题已删除（无「是否知道」题）', !mf.questions.some((q) => q.label && q.label.includes('清单B')));
  t('清单C 旧表已删除（无植物泡饮表格题）', !mf.questions.some((q) => q.type === 'grid' && q.label && q.label.includes('泡饮')));
  const f41 = form.sections.flatMap((s) => s.questions).find((q) => q.id === 'F41');
  t('F41 已去掉「地方食养植物」', !f41.options.includes('地方食养植物'));

  /* 渲染：F 段整节 */
  const host = document.querySelector('#form-body');
  host.innerHTML = '';
  let err = null;
  try { window.Forms.renderSection(host, form, mf.questions, {}, { mode: 'edit', onChange: () => {} }); } catch (e) { err = e.message; }
  t('F 段整节渲染无异常', !err, err);
  const gridRows = host.querySelectorAll('.grid-wrap');
  t('F 段网格题渲染出 1 张（F19-1 已固定 20 行）', gridRows.length >= 1, String(gridRows.length));
  const ta = host.querySelectorAll('textarea.in-text');
  t('F 段渲染出 3 个文本框（F20/F21/F60）', ta.length === 3, String(ta.length));

  /* 旧记录兼容：F20 存着旧 grid 数组，不应渲染成 [object Object] */
  const legacy = { F20: [{ code: 'A01', know: '知道' }], F21: [{ name: '藤茶' }] };
  host.innerHTML = '';
  try { window.Forms.renderSection(host, form, [byNo['F20'], byNo['F21']], legacy, { mode: 'edit', onChange: () => {} }); } catch (e) { err = e.message; }
  const tas = [...host.querySelectorAll('textarea.in-text')];
  t('旧 grid 值不再污染 F20/F21 输入框', tas.length === 2 && tas.every((x) => x.value === ''), tas.map((x) => x.value).join('|'));

  /* 全表单逐节渲染（回归） */
  let allErr = null;
  const groups = [[form.meta || [], 'meta']].concat(form.sections.map((s) => [s.questions, s.id]));
  for (const [qs, sid] of groups) {
    host.innerHTML = '';
    try { window.Forms.renderSection(host, form, qs, {}, { mode: 'edit', onChange: () => {} }); } catch (e) { allErr = sid + ': ' + e.message; break; }
  }
  t('联合问卷全 12 节渲染无异常', !allErr, allErr);

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项:'); failedNames.forEach((n) => console.log('  - ' + n)); process.exit(1); }
})();
