/* 集成测试：定位权限在真实 DOM 上的表现（v2.0 修复项）
 *
 * 用户报障原话：「现在这个版本无法获取定位，也没提示需要该权限」。
 * 这个测试把「必须提示、必须给授权入口、授权后必须自动恢复」固化为断言，
 * 防止 UI 被改回「静默失败」。
 *
 * 与 test_geo.js 的分工：那边测 geo.js 的状态机；这边测 app.js 的渲染接线。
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

/** 启动一个真实 App 实例（真实 index.html + 真实 app.js/geo.js） */
function bootApp({ permState = 'denied' } = {}) {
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

  // --- 定位桩：可切换权限状态 ---
  const state = { perm: permState, permCb: null };
  w.navigator.permissions = {
    // state 必须是「活」的：真实浏览器里用户在设置里改了权限，st.state 会跟着变
    query: async () => ({
      get state() { return state.perm; },
      set onchange(fn) { state.permCb = fn; },
      get onchange() { return state.permCb; },
    }),
  };
  const geo = {
    watchPosition(onPos, onErr) {
      if (state.perm === 'granted') setTimeout(() => onPos({ coords: { latitude: 24.5, longitude: 108.9, accuracy: 9, altitude: 300, heading: null, speed: null }, timestamp: Date.now() }), 5);
      else setTimeout(() => onErr({ code: 1 }), 5);
      return 1;
    },
    clearWatch() {},
    getCurrentPosition(onPos, onErr) {
      if (state.perm === 'granted') setTimeout(() => onPos({ coords: { latitude: 24.5, longitude: 108.9, accuracy: 9, altitude: 300, heading: null, speed: null }, timestamp: Date.now() }), 5);
      else setTimeout(() => onErr({ code: 1 }), 5);
    },
  };
  w.navigator.geolocation = geo;

  w.navigator.mediaDevices = { getUserMedia: () => Promise.reject(new Error('no mic')) };
  w.MediaRecorder = function () {}; w.MediaRecorder.isTypeSupported = () => false;
  w.confirm = () => true; w.alert = () => {};
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.URL.createObjectURL = () => 'blob:test'; w.URL.revokeObjectURL = () => {};

  // --- 最小 Leaflet 桩 ---
  w.eval(`
    window.L = {
      map: () => ({ setView(){return this;}, getZoom:()=>16, setZoom(){}, invalidateSize(){}, getBounds:()=>({getWest:()=>104,getEast:()=>109,getSouth:()=>21,getNorth:()=>25}), addLayer(){}, removeLayer(){}, on(){}, off(){}, dragging:{enable(){},disable(){}}, attributionControl:{setPrefix(){}} }),
      control: { zoom: () => ({ addTo(){} }), scale: () => ({ addTo(){} }) },
      layerGroup: () => ({ addTo(){return this;}, clearLayers(){}, addLayer(){} }),
      marker: () => ({ setLatLng(){}, bindTooltip(){return this;}, on(){} }),
      circle: () => ({ setLatLng(){}, setRadius(){} }),
      polyline: () => ({ addTo(){} }),
      divIcon: () => ({}),
      latLngBounds: () => ({ getWest:()=>104, getEast:()=>109, getSouth:()=>21, getNorth:()=>25, pad(){return this;} }),
      LatLng: function(a,b){ this.lat=a; this.lng=b; },
      TileLayer: function(){}, GridLayer: function(){},
      Util: { formatNum: (n) => n }, drawLocal: {},
    };
    window.__LAYER_METHODS = {
      addTo(){ return this; }, on(){ return this; }, off(){ return this; },
      setUrl(){ return this; }, redraw(){ return this; }, update(){ return this; },
      setZIndex(){ return this; }, _getKey(){ return 'TESTKEY'; },
    };
    window.L.TileLayer.extend = function(p){
      function C(){ Object.assign(this, window.__LAYER_METHODS); if (p.initialize) p.initialize.apply(this, arguments); }
      C.prototype = Object.assign({}, p, window.__LAYER_METHODS);
      return C;
    };
    window.L.GridLayer.extend = window.L.TileLayer.extend;
    window.__TDT_KEY__ = '0123456789abcdef0123456789abcdef';
  `);

  const scripts = ['js/db.js', 'js/geo.js', 'js/media.js', 'js/maps.js', 'js/app.js'];
  const merged = scripts.map((s) => fs.readFileSync(path.join(APP, s), 'utf8'))
    .join('\n;\n').replace(/^(const|let)\s+([A-Za-z_$][\w$]*)\s*=/gm, 'var $2 = window.$2 =');
  let err = null;
  try { w.eval(merged); } catch (e) { err = e; }

  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));

  return {
    w, err, state, geo,
    $: (sel) => w.document.querySelector(sel),
    /** 模拟用户在系统设置里改为「允许」 */
    async grantAndNotify() {
      state.perm = 'granted';
      if (state.permCb) state.permCb();
    },
  };
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log('=== 1. 权限被拒（用户点过「不允许」）→ 必须有明确提示和授权入口 ===');
  {
    const app = bootApp({ permState: 'denied' });
    t('App 无脚本异常', !app.err, app.err && app.err.message);
    await delay(120);

    t('GPS 卡片主标题提示权限未开启', app.$('#gps-coords').textContent === '定位权限未开启', app.$('#gps-coords').textContent);
    t('副标题给出「去哪里开」的具体路径', /权限/.test(app.$('#gps-acc').textContent), app.$('#gps-acc').textContent);
    t('权限提示条已显示（不再静默）', app.$('#gps-perm').style.display !== 'none');
    t('提示条文案说明如何授权', /允许|设置|权限/.test(app.$('#gps-perm-text').textContent), app.$('#gps-perm-text').textContent);
    t('按钮文案为「去授权 / 我已开启」', /去授权/.test(app.$('#gps-perm-btn').textContent), app.$('#gps-perm-btn').textContent);
    t('卡片加上 perm-err 警示样式', app.$('#gps-card').classList.contains('perm-err'));
    t('不再显示误导性的「正在搜索卫星…」', !/搜索卫星/.test(app.$('#gps-coords').textContent));

    console.log('\n=== 2. 「我的 → 定位权限与状态」面板 ===');
    await app.w.App.state && null;
    app.w.location.hash = '#/me';
    app.w.dispatchEvent(new app.w.Event('hashchange'));
    await delay(80);
    t('权限状态显示「已拒绝」', /已拒绝/.test(app.$('#me-gps-perm').textContent), app.$('#me-gps-perm').textContent);
    t('面板给出可操作说明', app.$('#me-gps-hint').textContent.length > 8, app.$('#me-gps-hint').textContent);
    t('按钮变为「我已去设置开启，重试」', /我已去设置开启/.test(app.$('#me-gps-ask').textContent), app.$('#me-gps-ask').textContent);
    t('最近定位显示「尚未获得」', /尚未获得/.test(app.$('#me-gps-pos').textContent), app.$('#me-gps-pos').textContent);

    console.log('\n=== 3. 用户去设置开启后 → 界面自动恢复（无需重装/重启） ===');
    await app.grantAndNotify();
    await delay(120);
    t('权限状态变为「已授权」', /已授权/.test(app.$('#me-gps-perm').textContent), app.$('#me-gps-perm').textContent);
    t('最近定位显示坐标与精度', /±9m/.test(app.$('#me-gps-pos').textContent), app.$('#me-gps-pos').textContent);
    t('恢复后自动重新 watch（watching=true）', /持续定位中/.test(app.$('#me-gps-pos').textContent), app.$('#me-gps-pos').textContent);

    // 回到工作台：GPS 卡片应恢复为坐标显示
    app.w.location.hash = '#/home';
    app.w.dispatchEvent(new app.w.Event('hashchange'));
    await delay(80);
    t('工作台卡片恢复显示坐标', /24\.5/.test(app.$('#gps-coords').textContent), app.$('#gps-coords').textContent);
    t('恢复后精度正常显示', /±9/.test(app.$('#gps-acc').textContent), app.$('#gps-acc').textContent);
    t('perm-err 样式被移除', !app.$('#gps-card').classList.contains('perm-err'));
    t('权限提示条已自动收起', app.$('#gps-perm').style.display === 'none');
  }

  console.log('\n=== 4. 未询问（首次安装）→ 采集页给出快捷授权按钮 ===');
  {
    const app = bootApp({ permState: 'prompt' });
    await delay(120);
    app.w.location.hash = '#/note';
    app.w.dispatchEvent(new app.w.Event('hashchange'));
    await delay(60);
    const btn = app.w.document.querySelector('#page-note [data-gps-ask]');
    t('笔记页存在快捷授权按钮', !!btn);
    t('未授权时按钮可见', btn && btn.style.display !== 'none', btn && btn.style.display);
    t('迷你GPS条文案说明原因', /允许|权限|打开/.test(app.$('#note-gps').textContent), app.$('#note-gps').textContent);

    app.w.location.hash = '#/waypoint';
    app.w.dispatchEvent(new app.w.Event('hashchange'));
    await delay(60);
    t('样点页同样有快捷授权按钮', !!app.w.document.querySelector('#page-waypoint [data-gps-ask]'));

    console.log('\n=== 5. 地图页在未授权时提示（否则地图上什么都没有） ===');
    app.w.location.hash = '#/map';
    app.w.dispatchEvent(new app.w.Event('hashchange'));
    await delay(120);
    t('地图页权限提示条可见', app.$('#map-gps-warn').style.display !== 'none');
    t('提示条有文案', app.$('#map-gps-warn-text').textContent.length > 5, app.$('#map-gps-warn-text').textContent);
    t('提示条有「开启定位」按钮', /开启定位|去授权/.test(app.$('#map-gps-warn-btn').textContent), app.$('#map-gps-warn-btn').textContent);
  }

  console.log('\n=========================');
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  fs.writeFileSync(path.join(__dirname, 'test_gps_ui_result.json'),
    JSON.stringify({ pass, fail, failed: failures }, null, 2), 'utf8');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('\n测试异常:', e);
  fs.writeFileSync(path.join(__dirname, 'test_gps_ui_result.json'),
    JSON.stringify({ pass, fail, failed: failures, error: String((e && e.stack) || e) }, null, 2), 'utf8');
  process.exit(2);
});
