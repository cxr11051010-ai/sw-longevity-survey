/* 集成测试：v2.3.1 录音可靠性（真实 index.html + 真实 app.js）
 *
 * 现场反馈原话：「我录音了但是没记录下来」——点了「保存语音」，记录里却没有。
 *
 * 根因（已核实）：
 *   旧 saveAudio() 里 `await Geo.snapshot(80, 4000)` 最长阻塞 4 秒，
 *   而这 4 秒里音频只存在于内存的 `$('#audio-result')._res`；
 *   若期间离开页面或 Promise reject，函数中断且异常被完全吞掉
 *   （绑定处没有 .catch），DB 里一个字都没写，录音随内存回收永久消失。
 *
 * 本测试固化三条修复，防止以后改回「依赖第二次手动保存」「先等 GPS 再落盘」的老样子：
 *   1. 停止即自动落盘（不依赖第二次点按钮）
 *   2. 录制中增量落盘（App 被杀/断电可恢复）
 *   3. 任何失败都必须报错（不再静默）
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

/* 所有启动过的 App 实例都登记在这里，结束时统一关闭 jsdom 窗口与计时器。
   不这样做，FakeMediaRecorder 的 setInterval 会让 Node 进程一直不退出。 */
const w_all = [];
function cleanup() {
  w_all.forEach(({ w }) => {
    try {
      (w.__recInstances || []).forEach((r) => { if (r._timer) clearInterval(r._timer); });
      if (w.App && w.App.__killRecorderForTest) w.App.__killRecorderForTest();
    } catch (e) { /* 忽略 */ }
  });
}

/** 启动带「可工作麦克风」的 App 实例（旧测试桩里 getUserMedia 一律 reject，无法测录音） */
function bootApp(opts) {
  const o = opts || {};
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
      _stores: stores,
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
  const idb = makeIDB();
  w.indexedDB = idb;
  w.navigator.storage = { persist: () => Promise.resolve(true), estimate: () => Promise.resolve({ usage: 1000, quota: 50000000 }) };
  w.navigator.permissions = { query: async () => ({ state: 'granted', onchange: null }) };

  let curLat = 24.5;
  const coords = () => ({ latitude: curLat, longitude: 108.9, accuracy: 9, altitude: 300, heading: null, speed: null });
  // o.geoFails=true 时模拟野外无 GPS（getCurrentPosition 永远失败）
  w.navigator.geolocation = {
    watchPosition(onPos, onErr) {
      if (o.geoFails) { setTimeout(() => onErr && onErr({ code: 2, message: 'no fix' }), o.geoDelay || 5); return 1; }
      setTimeout(() => onPos({ coords: coords(), timestamp: Date.now() }), o.geoDelay || 5);
      return 1;
    },
    clearWatch() {},
    getCurrentPosition(onPos, onErr) {
      if (o.geoFails) { setTimeout(() => onErr && onErr({ code: 2, message: 'no fix' }), o.geoDelay || 5); return; }
      setTimeout(() => onPos({ coords: coords(), timestamp: Date.now() }), o.geoDelay || 5);
    },
  };

  /* ---- 可工作的麦克风桩 ---- */
  w.__recInstances = [];
  w.navigator.mediaDevices = {
    getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop() {} }] }),
  };
  class FakeMediaRecorder {
    constructor(stream, cfg) {
      this.stream = stream; this.cfg = cfg || {}; this.state = 'inactive';
      this.ondataavailable = null; this.onstop = null;
      this.chunks = 0;
      w.__recInstances.push(this);
    }
    static isTypeSupported(m) { return /webm/.test(m); }
    start(timeslice) {
      this.state = 'recording'; this.timeslice = timeslice;
      // 模拟每秒产出一个音频分片
      this._timer = setInterval(() => {
        this.chunks++;
        if (this.ondataavailable) {
          this.ondataavailable({ data: new w.Blob(['chunk' + this.chunks], { type: 'audio/webm' }) });
        }
      }, 60);
    }
    stop() {
      this.state = 'inactive';
      clearInterval(this._timer);
      // 停止时补最后一个分片
      this.chunks++;
      if (this.ondataavailable) this.ondataavailable({ data: new w.Blob(['chunk' + this.chunks], { type: 'audio/webm' }) });
      setTimeout(() => { if (this.onstop) this.onstop(); }, 5);
    }
    /** 测试用：强制再产出一个分片 */
    emitChunk() {
      this.chunks++;
      if (this.ondataavailable) this.ondataavailable({ data: new w.Blob(['chunk' + this.chunks], { type: 'audio/webm' }) });
    }
  }
  w.MediaRecorder = FakeMediaRecorder;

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

  // 记录所有 toast 文案，便于断言"失败必须有提示"
  w.__toasts = [];

  w.eval(`
    window.__markers = [];
    window.L = {
      map: () => ({ setView(){return this;}, getZoom:()=>16, setZoom(){}, invalidateSize(){}, getBounds:()=>({getWest:()=>104,getEast:()=>109,getSouth:()=>21,getNorth:()=>25}), addLayer(){}, removeLayer(){}, on(){}, off(){}, dragging:{enable(){},disable(){}}, attributionControl:{setPrefix(){}} }),
      control: { zoom: () => ({ addTo(){} }), scale: () => ({ addTo(){} }) },
      layerGroup: () => ({ addTo(){return this;}, clearLayers(){ window.__markers.length = 0; }, addLayer(m){ window.__markers.push(m); } }),
      marker: (ll, opts) => ({ ll, icon: opts && opts.icon, addTo(){ return this; }, setLatLng(){}, on(){ return this; }, bindTooltip(){ return this; }, bindPopup(){ return this; } }),
      circle: () => ({ setLatLng(){}, setRadius(){}, addTo(){ return this; } }),
      polyline: () => ({ addTo(){ return this; }, setLatLngs(){ return this; } }),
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

  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));

  const go = async (hash) => { w.location.hash = hash; w.dispatchEvent(new w.Event('hashchange')); await delay(160); };
  const $ = (s) => w.document.querySelector(s);
  const click = (sel) => { const el = $(sel); if (el) el.dispatchEvent(new w.Event('click', { bubbles: true })); };
  const inst = { w, dom, err, go, $, click, idb, delay };
  w_all.push(inst);
  return inst;
}

(async () => {
  /* ============================================================
   * 一、停止即自动落盘（核心修复）
   * ============================================================ */
  console.log('\n=== 1. 停止录音后立即自动保存（不再依赖第二次点击） ===');
  {
    const { w, err, go, $, click } = bootApp();
    t('App 启动无脚本错误', !err, err && err.message);
    await go('#/audio');

    click('#audio-record-btn');
    await delay(120);
    t('点「开始录音」进入录音态（按钮显示停止）', /停止/.test($('#audio-record-btn').textContent));

    // 录音中产出若干分片
    await delay(180);
    click('#audio-record-btn');   // 停止
    await delay(320);

    const recs = await w.DB.records.all();
    const audioRecs = recs.filter((r) => r.type === 'audio');
    t('停止后记录立即出现在数据库（无需再点保存）', audioRecs.length === 1,
      `实际 audio 记录 ${audioRecs.length} 条`);

    if (audioRecs.length) {
      const rid = audioRecs[0].id;
      const meds = await w.DB.media.all();
      const am = meds.filter((m) => m.recordId === rid && m.kind === 'audio');
      t('对应音频媒体也一并落盘', am.length === 1, `实际 ${am.length} 个`);
      t('媒体带 blob 且大小非 0', !!(am[0] && am[0].blob && am[0].blob.size > 0));
      t('媒体 mime 为 audio/webm', !!(am[0] && /audio\/webm/.test(am[0].mime)), am[0] && am[0].mime);
      t('媒体文件名以 audio_ 开头且带扩展名', !!(am[0] && /^audio_\d{8}_\d{4}\.webm$/.test(am[0].name)), am[0] && am[0].name);
      t('记录带时长信息', audioRecs[0].data && typeof audioRecs[0].data.duration === 'number');
      t('记录默认标题为「语音记录」', audioRecs[0].title === '语音记录', audioRecs[0].title);
    }

    t('页面显示「已自动保存」徽标', $('#audio-saved-badge') && $('#audio-saved-badge').style.display !== 'none');
  }

  /* ============================================================
   * 二、GPS 不通也必须保存成功（旧实现的致命点）
   * ============================================================ */
  console.log('\n=== 2. 无 GPS 时录音仍必须保存（旧实现会在此丢数据） ===');
  {
    const { w, err, go, $, click } = bootApp({ geoFails: true, geoDelay: 30 });
    t('启动无错误', !err, err && err.message);
    await go('#/audio');

    click('#audio-record-btn');
    await delay(150);
    click('#audio-record-btn');
    await delay(400);

    const recs = await w.DB.records.all();
    const audioRecs = recs.filter((r) => r.type === 'audio');
    t('GPS 定位失败时录音仍然保存成功', audioRecs.length === 1, `实际 ${audioRecs.length} 条`);
    if (audioRecs.length) {
      const meds = await w.DB.media.all();
      t('音频媒体也已落盘（未因等待 GPS 而中断）',
        meds.filter((m) => m.recordId === audioRecs[0].id && m.kind === 'audio').length === 1);
    }
  }

  /* ============================================================
   * 三、录制中增量落盘 + 崩溃恢复
   * ============================================================ */
  console.log('\n=== 3. 录制中增量落盘：中断后可恢复 ===');
  {
    const { w, err, go, $, click } = bootApp();
    await go('#/audio');

    click('#audio-record-btn');
    // 注意：recoverAudioIfAny 有「时长 < 2 秒视为无意义」的守卫，
    // 所以这里要真等够 2 秒以上，否则测的是守卫而不是恢复路径。
    await delay(2200);
    // 手动触发一次增量落盘（真实实现是每 5 秒自动触发）
    const flushed = await w.App.__flushAudioForTest(true);
    t('录制中可增量落盘（flushAudioDraft 返回 true）', flushed === true);

    const kv = await w.DB.kv.get('active_recording', null);
    t('KV 里出现 active_recording 草稿', !!(kv && kv.b64), JSON.stringify(kv && Object.keys(kv)));
    t('草稿带 mime 与时长', !!(kv && kv.mime && typeof kv.duration === 'number'));
    t('草稿时长已达 2 秒以上（能通过恢复守卫）', !!(kv && kv.duration >= 2), kv && String(kv.duration));

    // 模拟 App 被杀：丢掉内存里的 recorder 引用而不调 stop()，
    // 以此验证「KV 里的草稿能被恢复」这条路径。
    w.App.__killRecorderForTest();
    const recovered = await w.App.__recoverAudioForTest();
    t('恢复函数返回 true（识别到中断录音并保存）', recovered === true, String(recovered));

    const recs = await w.DB.records.all();
    t('恢复后产生一条 audio 记录', recs.filter((r) => r.type === 'audio').length >= 1);
  }

  /* ============================================================
   * 四、空闲时恢复函数不得误报
   * ============================================================ */
  console.log('\n=== 4. 没有残留录音时不得误打扰用户 ===');
  {
    const { w, go } = bootApp();
    await go('#/audio');
    await w.App.__clearAudioKVForTest();
    const rec = await w.App.__recoverAudioForTest();
    t('无残留时恢复函数返回 false', rec === false, String(rec));
    t('无残留时不弹 confirm', w.__confirmCalls.length === 0, w.__confirmCalls.join(' | '));
  }

  /* ============================================================
   * 五、失败必须可见（不再静默）
   * ============================================================ */
  console.log('\n=== 5. 任何保存失败都必须给出提示（不再静默） ===');
  {
    const appSrc = fs.readFileSync(path.join(APP, 'js', 'app.js'), 'utf8');
    // 旧实现是先 await GPS 再落盘；修复后 GPS 挪到 persistAudioRecord 之后。
    // 断言 saveAudio 函数体内不再出现「先等 GPS」的写法。
    const saveAudioBody = (appSrc.match(/async function saveAudio\(\)[\s\S]*?\n  \}/) || [''])[0];
    t('saveAudio 里不再先 await Geo.snapshot 再落盘',
      saveAudioBody.length > 0 && !/await Geo\.snapshot/.test(saveAudioBody),
      saveAudioBody.length ? '' : '未能定位 saveAudio 函数体');
    t('落盘发生在取 GPS 之前（persistAudioRecord 内不含 Geo.snapshot）',
      (() => {
        const body = (appSrc.match(/async function persistAudioRecord[\s\S]*?\n  \}/) || [''])[0];
        return body.length > 0 && !/Geo\.snapshot/.test(body);
      })());
    t('persistAudioRecord 只做落盘（独立函数）', /async function persistAudioRecord/.test(appSrc));
    t('GPS 改为后台补写（backfillAudioGps）', /async function backfillAudioGps/.test(appSrc));
    t('boot 挂了 visibilitychange 时落盘录音', /visibilitychange'[\s\S]{0,200}flushAudioDraft\(true\)/.test(appSrc));
    t('boot 挂了 pagehide 时落盘录音', /pagehide'[\s\S]{0,120}flushAudioDraft\(true\)/.test(appSrc));
    t('boot 挂了 beforeunload 时落盘录音', /beforeunload'[\s\S]{0,120}flushAudioDraft\(true\)/.test(appSrc));
    t('事件绑定包了异常捕获（guarded）', /const guarded = \(fn\)/.test(appSrc));
    t('audio-save 绑定走 guarded', /audio-save'\)\.addEventListener\('click', guarded\(saveAudio\)\)/.test(appSrc));
    t('audio-record-btn 绑定走 guarded', /audio-record-btn'\)\.addEventListener\('click', guarded\(toggleRecord\)\)/.test(appSrc));
    t('空录音有明确提示而非静默返回', /没有录到声音/.test(appSrc));

    const idxSrc = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
    t('index.html 有已保存徽标容器', /id="audio-saved-badge"/.test(idxSrc));
    t('index.html 有丢弃按钮', /id="audio-discard"/.test(idxSrc));
    t('index.html 说明文字标注可稍后补充', /可稍后在记录详情里补充/.test(idxSrc));

    const cssSrc = fs.readFileSync(path.join(APP, 'css', 'app.css'), 'utf8');
    t('CSS 有 .audio-saved-badge 样式', /\.audio-saved-badge\s*\{/.test(cssSrc));
  }

  /* ============================================================
   * 六、Recorder 契约
   * ============================================================ */
  console.log('\n=== 6. Recorder 支持录制中分片回调 ===');
  {
    const mediaSrc = fs.readFileSync(path.join(APP, 'js', 'media.js'), 'utf8');
    t('Recorder 有 onChunk 回调机制', /this\.onChunk/.test(mediaSrc));
    t('ondataavailable 里调用 onChunk', /ondataavailable[\s\S]{0,300}this\.onChunk\(/.test(mediaSrc));
    t('有 snapshotBlob（不停止录音即可取当前内容）', /snapshotBlob\(\)/.test(mediaSrc));
    t('有 abort（放弃录音并释放麦克风）', /abort\(\)\s*\{/.test(mediaSrc));
    t('onChunk 抛错不影响录音本身（有 try/catch）',
      /try \{ this\.onChunk\([\s\S]{0,120}\} catch/.test(mediaSrc));
  }

  console.log('\n' + '='.repeat(58));
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  if (fail) {
    console.log('失败项：');
    failures.forEach((f) => console.log('  - ' + f));
  }
  // 每个 App 实例都留了 jsdom 窗口与模拟录音器的计时器，
  // 显式收尾，否则进程可能挂着不退出（表现成 CI 超时）。
  cleanup();
  w_all.forEach((x) => { try { x.dom.window.close(); } catch (e) {} });
  process.exit(fail ? 1 : 0);
})();
