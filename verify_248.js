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
  await delay(200);
  console.log('=== v2.4.8 核验 ===');
  t('脚本加载无异常', !loadErr, loadErr);
  const form = window.FORMS.lianhe_202611;
  const metaIds = form.meta.map((m) => m.id);
  t('meta 含 province / city', metaIds.includes('province') && metaIds.includes('city'), metaIds.join(','));
  t('meta 含 altitude', metaIds.includes('altitude'));
  t('meta 省在县之前', metaIds.indexOf('province') < metaIds.indexOf('county'));

  const qs = form.sections.flatMap((s) => s.questions);
  const d09 = qs.find((q) => q.id === 'D09');
  t('D09 改为 barows', d09.type === 'barows', d09.type);
  t('D09 六行', d09.rows.length === 6, String(d09.rows.length));
  t('D09 每行 3 个选项', d09.rows.every((r) => r.options.length === 3));
  t('D09 洗澡行选项符合原卷', d09.rows[0].options[2] === '两个部位以上需帮助', d09.rows[0].options.join('/'));
  t('D09 吃饭行选项符合原卷', d09.rows[5].options[2] === '完全由他人喂食');

  const host = document.querySelector('#form-body');
  host.innerHTML = '';
  const dsec = form.sections.find((s) => s.id === 'MD');
  window.Forms.renderSection(host, form, [d09], {}, { mode: 'edit', onChange: (id, v) => { host._last = v; } });
  t('渲染出 6 个 bar-row', host.querySelectorAll('.bar-row').length === 6, String(host.querySelectorAll('.bar-row').length));
  t('渲染出 18 个 bar-opt', host.querySelectorAll('.bar-opt').length === 18, String(host.querySelectorAll('.bar-opt').length));

  const values = {};
  window.Forms.renderSection(host, form, [d09], values, { mode: 'edit', onChange: () => {} });
  const rowsEls = [...host.querySelectorAll('.bar-row')];
  rowsEls[0].querySelectorAll('.bar-opt')[1].click();
  t('点第2项写入 {0:2}', values.D09 && values.D09[0] === 2, JSON.stringify(values.D09));
  t('点第2项加 sel 类', rowsEls[0].querySelectorAll('.bar-opt')[1].classList.contains('sel'));
  rowsEls[0].querySelectorAll('.bar-opt')[1].click();
  t('再点一次取消', values.D09 && values.D09[0] === undefined, JSON.stringify(values.D09));

  const legacy = { D09: { 0: 1, 1: 2, 2: 3 } };
  window.Forms.renderSection(host, form, [d09], legacy, { mode: 'edit', onChange: () => {} });
  const selCount = host.querySelectorAll('.bar-opt.sel').length;
  t('旧 matrix 值 {0:1,1:2,2:3} 能回显 3 个选中', selCount === 3, String(selCount));

  const shown = window.Forms.displayValue(d09, { D09: { 0: 2 } }, { 0: 2 });
  t('查看模式显示「洗澡：某一部位需帮助」', shown.includes('洗澡') && shown.includes('某一部位需帮助'), shown);
  t('questionHasValue：空对象不算填', window.questionHasValue(d09, { D09: {} }) === false);
  t('questionHasValue：有值算填', window.questionHasValue(d09, { D09: { 0: 1 } }) === true);

  let allErr = null;
  const groups = [[form.meta || [], 'meta']].concat(form.sections.map((s) => [s.questions, s.id]));
  for (const [qq, sid] of groups) {
    host.innerHTML = '';
    try { window.Forms.renderSection(host, form, qq, {}, { mode: 'edit', onChange: () => {} }); } catch (e) { allErr = sid + ': ' + e.message; break; }
  }
  t('全 12 节 + meta 渲染无异常', !allErr, allErr);

  host.innerHTML = '';
  window.Forms.renderSection(host, form, form.meta, { province: '广西壮族自治区', city: '河池市' }, { mode: 'view' });
  t('查看模式 meta 显示省市', host.innerHTML.includes('广西壮族自治区') && host.innerHTML.includes('河池市'));

  const cb = window.Exporter && window.Exporter.buildCodebookCSV ? window.Exporter.buildCodebookCSV(form) : '';
  t('编码簿含 barows 行', cb.includes('barows'), String(cb.split('\n').filter((l) => l.includes('barows')).length));

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { failedNames.forEach((n) => console.log('  - ' + n)); process.exit(1); }
})();
