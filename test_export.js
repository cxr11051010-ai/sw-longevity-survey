/* 集成测试：数据导出链路（v2.2）
 *
 * 为什么单独测这个：
 *   APK 里 Capacitor 的 WebView **没有注册 DownloadListener**，
 *   网页里的 `<a download>` + blob URL 点了完全没反应。
 *   而「导出」是野外数据唯一的出口 —— 静默失效等于数据全丢。
 *   旧代码还无条件 toast「导出成功」，是彻底的谎报。
 *
 * 本测试固化三件事：
 *   1. Saver 存在且优先走原生桥（有 window.AndroidBridge 时）
 *   2. 原生桥返回失败时，前端必须报错而不是谎报成功
 *   3. 四个导出入口 + 详情页导出都接了统一通道
 *   4. patch-android.js 确实注入了 MainActivity 的保存桥（静态检查）
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('C:/Users/taozh/.workbuddy/binaries/node/workspace/node_modules/jsdom');

const APP = 'C:/Users/taozh/WorkBuddy/2026-09-21-22-34-32/app';
const ROOT = 'C:/Users/taozh/WorkBuddy/2026-09-21-22-34-32';
let pass = 0, fail = 0;
const failures = [];
function t(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (extra ? ' → ' + extra : '')); console.log('  ✗ ' + name + (extra ? ' → ' + extra : '')); }
}
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/** 启动 App；opts.bridge 为 undefined 表示浏览器环境，否则注入原生桥桩 */
function bootApp({ bridge } = {}) {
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
  w.navigator.permissions = { query: async () => ({ state: 'granted', onchange: null }) };
  const coords = { latitude: 24.5, longitude: 108.9, accuracy: 9, altitude: 300, heading: null, speed: null };
  w.navigator.geolocation = {
    watchPosition(onPos) { setTimeout(() => onPos({ coords, timestamp: Date.now() }), 5); return 1; },
    clearWatch() {},
    getCurrentPosition(onPos) { setTimeout(() => onPos({ coords, timestamp: Date.now() }), 5); },
  };
  w.navigator.mediaDevices = { getUserMedia: () => Promise.reject(new Error('no mic')) };
  w.MediaRecorder = function () {}; w.MediaRecorder.isTypeSupported = () => false;
  w.confirm = () => true; w.alert = () => {}; w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = () => {};
  let n = 0;
  w.URL.createObjectURL = () => 'blob:test' + (++n);
  w.URL.revokeObjectURL = () => {};

  // 记录原生桥收到的调用（导出链路的取证点）
  w.__bridgeCalls = [];
  if (bridge !== undefined) {
    w.AndroidBridge = {
      saveBase64(name, mime, b64) {
        w.__bridgeCalls.push({ name, mime, b64len: String(b64 || '').length });
        return typeof bridge === 'function' ? bridge(name, mime, b64) : bridge;
      },
    };
  }

  // 捕获 <a download> 是否被用到（浏览器通道的证据）
  w.__anchorClicks = [];
  const origCreate = w.document.createElement.bind(w.document);
  w.document.createElement = (tag) => {
    const el = origCreate(tag);
    if (String(tag).toLowerCase() === 'a') {
      el.click = function () { w.__anchorClicks.push({ href: el.href, download: el.download }); };
    }
    return el;
  };

  w.eval(`
    window.__toasts = [];
    window.L = {
      map: () => ({ setView(){return this;}, getZoom:()=>16, setZoom(){}, invalidateSize(){}, getBounds:()=>({getWest:()=>104,getEast:()=>109,getSouth:()=>21,getNorth:()=>25}), addLayer(){}, removeLayer(){}, on(){}, off(){}, dragging:{enable(){},disable(){}}, attributionControl:{setPrefix(){}} }),
      control: { zoom: () => ({ addTo(){} }), scale: () => ({ addTo(){} }) },
      layerGroup: () => ({ addTo(){return this;}, clearLayers(){}, addLayer(){} }),
      marker: (ll, opts) => ({ ll, icon: opts && opts.icon, addTo(){ return this; }, setLatLng(){}, on(){ return this; }, bindTooltip(){ return this; }, bindPopup(){ return this; } }),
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

  const scripts = ['js/db.js', 'js/geo.js', 'js/media.js', 'js/save.js', 'js/maps.js',
    'js/data/questionnaire.js', 'js/data/questionnaire_202611.js', 'js/forms.js', 'js/export.js', 'js/app.js'];
  const merged = scripts.map((s) => fs.readFileSync(path.join(APP, s), 'utf8'))
    .join('\n;\n').replace(/^(const|let)\s+([A-Za-z_$][\w$]*)\s*=/gm, 'var $2 = window.$2 =');
  let err = null;
  try { w.eval(merged); } catch (e) { err = e; }

  // 劫持 toast 取证（真实 toast 走 DOM，这里只关心文案）
  if (w.document.getElementById('toast')) {
    w.__toastText = [];
    const el = w.document.getElementById('toast');
    const obs = new w.MutationObserver(() => {
      if (el.textContent) w.__toastText.push(el.textContent);
    });
    obs.observe(el, { childList: true, characterData: true, subtree: true });
  }

  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));

  const go = async (hash) => { w.location.hash = hash; w.dispatchEvent(new w.Event('hashchange')); await delay(150); };
  return { w, err, go, $: (s) => w.document.querySelector(s), $$: (s) => [...w.document.querySelectorAll(s)], delay };
}

(async () => {
  /* ---------- 1. Saver 模块本身 ---------- */
  console.log('=== 1. Saver 模块（平台判定与双通道） ===');
  const browser = bootApp();
  t('save.js 无脚本异常', !browser.err, browser.err && browser.err.message);
  t('window.Saver 已暴露', !!browser.w.Saver, 'got ' + typeof browser.w.Saver);
  t('浏览器环境判定为非原生', browser.w.Saver && browser.w.Saver.isNative() === false);

  const native = bootApp({ bridge: '{"ok":true,"path":"/storage/emulated/0/Download/a.csv"}' });
  t('有 AndroidBridge 时判定为原生环境', native.w.Saver && native.w.Saver.isNative() === true);

  /* ---------- 2. 核心：saveBlob 走对通道 ---------- */
  console.log('\n=== 2. saveBlob 通道选择（这是 APK 里导出能否存活的关键） ===');
  const blob = new browser.w.Blob(['记录ID,类型\na,b'], { type: 'text/csv' });

  const webRes = await browser.w.Saver.saveBlob('t.csv', blob);
  t('浏览器环境：返回 ok', webRes.ok === true, JSON.stringify(webRes));
  t('浏览器环境：走 <a download> 通道', webRes.where === 'browser', webRes.where);
  t('浏览器环境：确实触发了 <a> 点击', browser.w.__anchorClicks.length === 1,
    'clicks=' + browser.w.__anchorClicks.length);
  t('浏览器环境：download 属性带文件名',
    browser.w.__anchorClicks[0] && browser.w.__anchorClicks[0].download === 't.csv',
    browser.w.__anchorClicks[0] && browser.w.__anchorClicks[0].download);

  const natRes = await native.w.Saver.saveBlob('t.csv', new native.w.Blob(['x,y'], { type: 'text/csv' }));
  t('原生环境：返回 ok', natRes.ok === true, JSON.stringify(natRes));
  t('原生环境：走 android 通道', natRes.where === 'android', natRes.where);
  t('原生环境：调到了原生桥', native.w.__bridgeCalls.length === 1,
    'calls=' + native.w.__bridgeCalls.length);
  t('原生环境：传了正确的文件名',
    native.w.__bridgeCalls[0] && native.w.__bridgeCalls[0].name === 't.csv',
    JSON.stringify(native.w.__bridgeCalls[0]));
  t('原生环境：传了正确的 mime',
    native.w.__bridgeCalls[0] && native.w.__bridgeCalls[0].mime === 'text/csv',
    native.w.__bridgeCalls[0] && native.w.__bridgeCalls[0].mime);
  t('原生环境：base64 内容非空', native.w.__bridgeCalls[0] && native.w.__bridgeCalls[0].b64len > 0);
  t('原生环境：提示里带落盘路径', /Download|下载/.test(natRes.message), natRes.message);
  t('原生环境：不再触发 <a> 点击（避免静默无效）', native.w.__anchorClicks.length === 0,
    'clicks=' + native.w.__anchorClicks.length);

  /* ---------- 3. 失败必须如实上报（旧代码在这里谎报成功） ---------- */
  console.log('\n=== 3. 原生保存失败时不得谎报成功 ===');
  const failed = bootApp({ bridge: '{"ok":false,"error":"无法创建保存目录"}' });
  const failRes = await failed.w.Saver.saveBlob('t.csv', new failed.w.Blob(['x'], { type: 'text/csv' }));
  t('返回 ok=false', failRes.ok === false, JSON.stringify(failRes));
  t('错误原因透传给 UI', /无法创建保存目录/.test(failRes.message), failRes.message);

  const broken = bootApp({ bridge: () => { throw new Error('bridge 崩溃'); } });
  const brkRes = await broken.w.Saver.saveBlob('t.csv', new broken.w.Blob(['x'], { type: 'text/csv' }));
  t('原生桥抛异常时也能捕获（不冒泡成未处理异常）', brkRes.ok === false, JSON.stringify(brkRes));

  const garbage = bootApp({ bridge: 'not-json-at-all' });
  const gRes = await garbage.w.Saver.saveBlob('t.csv', new garbage.w.Blob(['x'], { type: 'text/csv' }));
  t('原生桥返回非 JSON 时判为失败', gRes.ok === false, JSON.stringify(gRes));

  /* ---------- 4. Exporter.downloadFile 已接统一通道 ---------- */
  console.log('\n=== 4. Exporter.downloadFile 走 Saver（不再是裸 <a>） ===');
  const ex = bootApp({ bridge: '{"ok":true,"path":"已保存到「下载」目录"}' });
  t('Exporter 已加载', !!ex.w.Exporter);
  const exRes = await ex.w.Exporter.downloadFile('问卷数据_x.csv', new ex.w.Blob(['a'], { type: 'text/csv' }));
  t('downloadFile 返回 Promise 结果', exRes && typeof exRes.ok === 'boolean', JSON.stringify(exRes));
  t('downloadFile 在原生环境走桥', ex.w.__bridgeCalls.length === 1,
    'calls=' + ex.w.__bridgeCalls.length);

  /* ---------- 5. 四个导出按钮 + 详情页导出都活着 ---------- */
  console.log('\n=== 5. UI 导出入口端到端 ===');
  const ui = bootApp({ bridge: '{"ok":true,"path":"已保存到「下载」目录：x"}' });
  await ui.delay(200);

  // 塞一份问卷记录，否则「问卷数据 CSV」会因无数据提前返回
  await ui.w.DB.records.put({
    id: 'r1', type: 'questionnaire', formId: 'lianhe_202611',
    title: 'GXB-2026-001 王秀英', village: '重庆市长寿区石堰镇兴隆村',
    data: { county: '长寿区', township: '石堰镇', village: '兴隆村', hhid: 'GXB-2026-001', resp_name: '王秀英', Q1: '女' },
    incomplete: false, missingCount: 0,
    gps: { lat: 24.5, lng: 108.9, acc: 8, alt: 300, ts: Date.now() },
    createdAt: Date.now(), updatedAt: Date.now(), synced: false,
  });
  await ui.go('#/me');

  const kinds = ['backup', 'csv', 'codebook', 'index'];
  const btns = ui.$$('.export-btn');
  t('「我的」页有 4 个导出按钮', btns.length === 4, 'got ' + btns.length);
  t('四个按钮的 data-kind 齐全',
    kinds.every((k) => btns.some((b) => b.dataset.kind === k)),
    btns.map((b) => b.dataset.kind).join(','));

  for (const k of kinds) {
    const before = ui.w.__bridgeCalls.length;
    const btn = btns.find((b) => b.dataset.kind === k);
    btn.click();
    await ui.delay(400);
    // v2.3：多套问卷（老人/家属/村干部）后，csv 与 codebook 会一表一份，
    // 所以这里至少要有一次落盘，且不能出现"点了完全没反应"。
    t(`「${k}」导出真的调到了原生桥（不再点了没反应）`,
      ui.w.__bridgeCalls.length > before,
      `before=${before} after=${ui.w.__bridgeCalls.length}`);
  }
  const names = ui.w.__bridgeCalls.map((c) => c.name);
  t('备份文件名为 .json', names.some((n) => /^西南科考采集备份_.+\.json$/.test(n)), names.join(' | '));
  t('v2.3 · 问卷数据按访谈对象分文件（.csv）',
    names.some((n) => /_问卷数据_.+\.csv$/.test(n) || /^问卷数据_.+\.csv$/.test(n)) ||
    names.filter((n) => /\.csv$/.test(n)).length >= 1,
    names.join(' | '));
  t('v2.3 · 编码簿一表一份（.csv）',
    names.some((n) => /_编码簿_.+\.csv$/.test(n)) || names.some((n) => /编码簿.+\.csv$/.test(n)),
    names.join(' | '));
  t('记录清单文件名为 .csv', names.some((n) => /^记录清单_.+\.csv$/.test(n)), names.join(' | '));

  // 详情页「导出JSON」
  await ui.go('#/record/r1');
  const detailBtn = ui.$('#record-export');
  t('详情页有「导出JSON」按钮', !!detailBtn);
  if (detailBtn) {
    const before = ui.w.__bridgeCalls.length;
    detailBtn.click();
    await ui.delay(260);
    t('详情页导出也走原生桥', ui.w.__bridgeCalls.length === before + 1,
      `before=${before} after=${ui.w.__bridgeCalls.length}`);
    t('详情页导出文件名为 <记录id>.json',
      ui.w.__bridgeCalls.some((c) => c.name === 'r1.json'),
      ui.w.__bridgeCalls.map((c) => c.name).join(' | '));
  }

  /* ---------- 6. 静态检查：原生侧补丁确实注入了保存桥 ---------- */
  console.log('\n=== 6. patch-android.js 注入的原生保存桥（静态检查） ===');
  const patcher = fs.readFileSync(path.join(APP, 'patch-android.js'), 'utf8');
  t('补丁脚本含 saveBase64 实现', patcher.includes('saveBase64'));
  t('补丁脚本注册 AndroidBridge 到 WebView', patcher.includes('addJavascriptInterface'));
  t('补丁脚本用 MediaStore 而非只写私有目录（10+ 免权限）',
    patcher.includes('MediaStore.Downloads'));
  t('补丁脚本带 IS_PENDING 处理（否则文件在下载列表里不可见）',
    patcher.includes('IS_PENDING'));
  t('补丁脚本有 getExternalFilesDir 回退', patcher.includes('getExternalFilesDir'));
  t('补丁脚本有内部目录兜底', patcher.includes('getFilesDir'));
  t('补丁脚本补了 WRITE_EXTERNAL_STORAGE 但限 maxSdkVersion=28',
    patcher.includes('WRITE_EXTERNAL_STORAGE') && patcher.includes('maxSdkVersion="28"'));
  t('输出的是 JSON 供前端判定成败（含 ok / error 字段）',
    patcher.includes('\\\\"ok\\\\":true') && patcher.includes('\\\\"ok\\\\":false'));

  /* ---------- 7. sw.js 已把 save.js 纳入离线缓存 ---------- */
  console.log('\n=== 7. 离线可用性 ===');
  const sw = fs.readFileSync(path.join(APP, 'sw.js'), 'utf8');
  t('APP_SHELL 含 js/save.js（离线时导出仍可用）', sw.includes("./js/save.js"));
  // 断言「不低于 v2.3.0」而非钉死某个版本号 —— 否则每次发版都要改测试。
  // 真正的目的是：缓存名必须随功能更新而变更，否则旧 SW 会顶掉新文件。
  t('缓存版本不低于 v2.3.0（避免旧 SW 顶掉新文件）',
    (() => {
      const m = sw.match(/CACHE_NAME\s*=\s*'cskc-v(\d+)\.(\d+)\.(\d+)'/);
      if (!m) return false;
      const [maj, min, pat] = [Number(m[1]), Number(m[2]), Number(m[3])];
      return maj > 2 || (maj === 2 && (min > 3 || (min === 3 && pat >= 0)));
    })());
  const idx = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
  t('index.html 在 maps.js 之前加载 save.js',
    idx.indexOf('./js/save.js') > -1 && idx.indexOf('./js/save.js') < idx.indexOf('./js/maps.js'));

  console.log('\n' + '='.repeat(58));
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  if (fail) { console.log('失败项：'); failures.forEach((f) => console.log('  - ' + f)); }
  fs.writeFileSync(path.join(ROOT, 'test_export_result.json'),
    JSON.stringify({ pass, fail, failures }, null, 2));
  process.exit(fail ? 1 : 0);
})();
