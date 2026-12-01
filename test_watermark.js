/* test_watermark.js — 照片水印（v2.4.2）：compressImage 烙印时间/经纬度、stampLines 行构造
 * jsdom 无 canvas/Image 资源加载，全部 stub 后验证绘制调用。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('C:/Users/taozh/.workbuddy/binaries/node/workspace/node_modules/jsdom');

const APP = path.join(__dirname, 'app');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const window = dom.window;

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  [' + extra + ']' : '')); }
}

/* ---- stub：canvas 2d 上下文（记录绘制调用；getImageData 可控亮度） ---- */
const drawCalls = { drawImage: 0, fillRect: 0, fillText: [], strokeText: [], lum: 60 };
function makeCtx() {
  const c = {
    drawImage() { drawCalls.drawImage++; },
    fillRect() { drawCalls.fillRect++; },
    fillText(text, x, y) { drawCalls.fillText.push({ text: String(text), x, y }); },
    strokeText(text, x, y) { drawCalls.strokeText.push({ text: String(text), x, y }); },
    getImageData(x, y, rw, rh) {
      const v = drawCalls.lum; // 模拟均匀亮度（60=暗 / 220=亮）
      return { data: new Uint8ClampedArray(rw * rh * 4).fill(v) };
    },
    fillStyle: null, strokeStyle: null, font: null, textBaseline: null, textAlign: null, lineWidth: null,
  };
  window.__lastCtx = c;
  return c;
}
window.HTMLCanvasElement.prototype.getContext = function () { return makeCtx(); };
window.HTMLCanvasElement.prototype.toBlob = function (cb, type, q) {
  setTimeout(() => cb(new window.Blob([new Uint8Array([0xFF, 0xD8, 0xFF])], { type: type || 'image/jpeg' })), 0);
};

/* ---- stub：Image 构造器（src 赋值即触发 onload，宽高 1600x1200） ---- */
class FakeImage {
  constructor() { this.width = 1600; this.height = 1200; }
  set src(v) { setTimeout(() => { if (this.onload) this.onload(); }, 0); }
}
window.Image = FakeImage;
if (!window.URL.createObjectURL) {
  window.URL.createObjectURL = () => 'blob:fake';
  window.URL.revokeObjectURL = () => {};
}

/* ---- stub：IndexedDB（照抄 test_dom 简版） ---- */
function makeIDB() {
  const stores = new Map();
  function store(name) {
    if (!stores.has(name)) stores.set(name, new Map());
    const data = stores.get(name);
    return {
      put(v) { const k = v.id !== undefined ? v.id : v.key !== undefined ? v.key : v.k; data.set(k, v); return req(v); },
      get(k) { return req(data.get(k)); },
      delete(k) { data.delete(k); return req(true); },
      getAll() { return req([...data.values()]); },
      clear() { data.clear(); return req(true); },
      count() { return req(data.size); },
      index() { return { getAll: () => req([...data.values()]) }; },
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
          objectStoreNames: { contains: () => true },
          createObjectStore() { return null; },
          transaction(name) { return store(name); },
        };
        if (r.onupgradeneeded) r.onupgradeneeded();
        if (r.onsuccess) r.onsuccess();
      }, 0);
      return r;
    },
    deleteDatabase() { const r = { onsuccess: null }; setTimeout(() => { if (r.onsuccess) r.onsuccess(); }, 0); return r; },
  };
}
window.indexedDB = makeIDB();

/* ---- 加载 app 脚本（geo 在 media 前，同运行时顺序） ---- */
const ctx = { console, window, document: window.document, navigator: window.navigator,
  location: window.location, setTimeout, clearTimeout, Date, Math, JSON, Promise, Blob: window.Blob };
ctx.Image = window.Image;   // FakeImage（下方赋值后此处引用同一对象）
ctx.URL = window.URL;
ctx.window = window; ctx.globalThis = window; ctx.self = window;
vm.createContext(ctx);
const scripts = ['js/db.js', 'js/geo.js', 'js/media.js'];
for (const f of scripts) {
  vm.runInContext(fs.readFileSync(path.join(APP, f), 'utf8'), ctx, { filename: f });
}
vm.runInContext('window.Geo = Geo; window.Media = Media;', ctx);

const w = window;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log('\n=== 1. stampLines 行构造 ===');
  // Geo.status().last：真实 geo.js 需要定位授权才填 last。直接探测。
  const st = w.Geo.status();
  const l1 = w.Media.stampLines('演示村');
  ok('至少输出时间行', l1.length >= 1, JSON.stringify(l1));
  ok('时间行含村名前缀', /演示村 · \d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(l1[0]), l1[0]);
  ok('时间格式 YYYY-MM-DD HH:MM', /^\S+ · \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(l1[0]) || /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(l1[0]), l1[0]);
  const l2 = w.Media.stampLines('');
  ok('village 空时不带前缀', !l2[0].startsWith(' · '), l2[0]);

  console.log('\n=== 2. compressImage 水印烙印（右下角 · 右对齐 · 自适应字色） ===');
  const fakeFile = new w.Blob([new Uint8Array(64)], { type: 'image/jpeg' });

  drawCalls.fillText = []; drawCalls.strokeText = []; drawCalls.fillRect = 0; drawCalls.drawImage = 0;
  const r1 = await w.Media.compressImage(fakeFile, 1600, 0.85);
  ok('无水印：不绘制文字', drawCalls.fillText.length === 0);
  ok('无水印：仍正常压缩出图', r1 && r1.blob && r1.blob.size > 0);
  ok('压缩尺寸按最长边缩放', r1.w === 1600 && r1.h === 1200, r1.w + 'x' + r1.h);

  drawCalls.fillText = []; drawCalls.strokeText = []; drawCalls.fillRect = 0;
  drawCalls.lum = 60; // 暗背景
  const lines = ['演示村 · 2026-12-01 16:41', '40.001595, 116.378972（±64m）'];
  const r2 = await w.Media.compressImage(fakeFile, 1600, 0.85, lines);
  ok('有水印：绘制 2 行文字', drawCalls.fillText.length === 2, drawCalls.fillText.length);
  ok('每行都带描边（strokeText 2 次）', drawCalls.strokeText.length === 2, drawCalls.strokeText.length);
  ok('无底条（fillRect 0 次）', drawCalls.fillRect === 0, drawCalls.fillRect);
  ok('第1行 = 村名 · 时间', drawCalls.fillText[0] && drawCalls.fillText[0].text === lines[0]);
  ok('第2行 = 经纬度（±精度）', drawCalls.fillText[1] && drawCalls.fillText[1].text === lines[1]);
  ok('右下角：x 贴近右边缘', drawCalls.fillText[0] && drawCalls.fillText[0].x > 1400, drawCalls.fillText[0] && drawCalls.fillText[0].x);
  ok('右下角：y 在下半图', drawCalls.fillText[1] && drawCalls.fillText[1].y > 600, drawCalls.fillText[1] && drawCalls.fillText[1].y);
  ok('暗背景 → 白字', window.__lastCtx.fillStyle === '#FFFFFF', window.__lastCtx.fillStyle);
  ok('暗背景 → 黑描边', String(window.__lastCtx.strokeStyle).includes('0,0,0'), window.__lastCtx.strokeStyle);
  ok('带水印仍正常出图', r2 && r2.blob && r2.blob.size > 0);

  drawCalls.fillText = []; drawCalls.strokeText = []; drawCalls.lum = 220; // 亮背景
  await w.Media.compressImage(fakeFile, 1600, 0.85, lines);
  ok('亮背景 → 深色字', window.__lastCtx.fillStyle === '#1A1A1A', window.__lastCtx.fillStyle);
  ok('亮背景 → 白描边', String(window.__lastCtx.strokeStyle).includes('255,255,255'), window.__lastCtx.strokeStyle);

  console.log('\n=== 3. 竖图字号自适应 ===');
  class TallImage { constructor() { this.width = 1200; this.height = 1600; } set src(v) { setTimeout(() => { if (this.onload) this.onload(); }, 0); } }
  window.Image = TallImage;
  vm.runInContext('Image = window.Image;', ctx);
  drawCalls.fillText = []; drawCalls.fillRect = 0;
  await w.Media.compressImage(fakeFile, 1600, 0.85, ['t1', 't2']);
  ok('竖图同样绘制 2 行', drawCalls.fillText.length === 2);
  ok('竖图坐标行位于下半图', drawCalls.fillText[1] && drawCalls.fillText[1].y > 800, drawCalls.fillText[1] && drawCalls.fillText[1].y);

  console.log('\n========================================');
  console.log(`通过 ${pass} / ${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(1); });
