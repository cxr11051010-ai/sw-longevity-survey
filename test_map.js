/* 回归测试：CachedLayer 的 Leaflet tile 契约。
 * 这个测试专门防住「地图空白」这个 bug —— 之前 createTile 返回的 <img> 没有 src，
 * 导致 done() 永不回调、瓦片永远停在 loading。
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

const src = fs.readFileSync(path.join(APP, 'js/maps.js'), 'utf8');

console.log('=== 1. createTile 必须设置 src ===');
// 截取 createTile 函数体：从 createTile 定义到紧跟其后的 _loadFromCache 定义处
const ctStart = src.indexOf('createTile(coords, done) {');
const ctEnd = src.indexOf('async _loadFromCache', ctStart);
const ctBody = src.slice(ctStart, ctEnd);
const idxSrc = ctBody.indexOf('tile.src');
const idxRet = ctBody.indexOf('return tile');
t('createTile 内设置了 tile.src', idxSrc > -1, ctBody.match(/tile\.src\s*=[^;]*/)?.[0] || '未找到 src 赋值');
t('src 使用 tileUrl() 组装', /tile\.src\s*=\s*tileUrl\(/.test(ctBody));
t('返回前已赋 src（在 return tile 之前）', idxSrc > -1 && idxRet > -1 && idxSrc < idxRet,
  'src@' + idxSrc + ' return@' + idxRet);
t('不再有「既无 src 又异步返回」的旧实现',
  !/this\._loadTile\(tile, coords, done\);\s*return tile;/.test(src));
t('旧的无条件占位 done 已移除',
  !/setTimeout\(\(\) => done\(null, img\), 0\)/.test(src));

console.log('\n=== 2. done 回调必须幂等且带防重入 ===');
t('有 finished 标志位', /let finished = false/.test(ctBody));
t('finish() 有防重入', /if \(finished\) return;\s*\n\s*finished = true;/.test(ctBody.replace(/\r/g, '')));
t('done 只经由 finish 包装调用', (ctBody.match(/done\(/g) || []).length === 1);

console.log('\n=== 3. 错误路径必须也回调 done（否则瓦片卡住） ===');
t('onerror 路径调用 finish', /tile\.onerror\s*=\s*\(\)\s*=>\s*finish\(/.test(ctBody));
t('缓存解码失败也回调', /cached tile decode failed/.test(src));
t('缓存读取异常被 catch 且不阻塞在线加载', /catch \(e\) \{\s*\n\s*return;\s*\/\/ 缓存异常不影响在线加载/.test(src.replace(/\r/g, '')));

console.log('\n=== 4. 缓存命中时替换为 blob URL（离线可用） ===');
t('命中缓存时创建 objectURL', /URL\.createObjectURL\(hit\.blob\)/.test(src));
t('用完 revoke 释放', /URL\.revokeObjectURL\(url\)/.test(src));
t('未命中时保持在线图（提前 return）', /if \(!hit \|\| !hit\.blob\) return;/.test(src));

console.log('\n=== 5. 运行时行为：拿真实 Leaflet 跑一次 createTile ===');
(async () => {
  try {
    const dom = new JSDOM('<!DOCTYPE html><body><div id="map"></div></body>', {
      url: 'http://127.0.0.1:8099/', pretendToBeVisual: true, runScripts: 'outside-only',
    });
    const w = dom.window;

    // 注入最小 Leaflet 桩：只保留 TileLayer.extend 的继承语义
    w.eval(`
      window.L = {
        TileLayer: function () {},
        GridLayer: function () {},
        Util: { formatNum: function (n) { return n; } },
      };
      window.L.TileLayer.extend = function (proto) {
        function Child() { if (proto.initialize) proto.initialize.apply(this, arguments); }
        Object.assign(Child.prototype, proto);
        Child.prototype._getKey = function () { return 'TESTKEY'; };
        return Child;
      };
      window.DB = { tiles: { get: async function () { return null; } } };
      window.SUBS = ['0','1','2','3','4','5','6','7'];
      window.URL.createObjectURL = function () { return 'blob:fake'; };
      window.URL.revokeObjectURL = function () {};
    `);

    // 提取 tileUrl + CachedLayer 定义并在桩环境里求值
    const tileUrlFnSrc = src.slice(src.indexOf('function tileUrl'), src.indexOf('/* ---------- 带缓存的瓦片层'));
    const layerSrc = src.slice(src.indexOf('const CachedLayer'), src.indexOf('function makeCached'));
    w.eval(tileUrlFnSrc + '\nwindow.tileUrl = tileUrl;');
    w.eval(layerSrc + '\nwindow.__CL = CachedLayer;');

    const CL = w.__CL;
    const inst = new CL();
    inst._tdtLayer = 'vec_w';

    const coords = { x: 104, y: 54, z: 7 };
    let doneCalled = 0, doneErr = undefined, returnedTile = null, srcAtReturn = null;

    returnedTile = inst.createTile(coords, (err, tile) => {
      doneCalled++;
      doneErr = err;
      t('done 回调拿到的是同一个 tile 元素', tile === returnedTile);
    });
    srcAtReturn = returnedTile.getAttribute('src');

    t('返回的是 <img>', returnedTile && returnedTile.tagName === 'IMG');
    t('返回瞬间 src 已有值（关键修复点）', !!srcAtReturn, 'src=' + String(srcAtReturn).slice(0, 90));
    t('src 指向天地图', String(srcAtReturn).includes('tianditu.gov.cn'));
    t('src 带正确图层参数 T=vec_w', String(srcAtReturn).includes('T=vec_w'));
    t('src 带 tk=Key', String(srcAtReturn).includes('tk=TESTKEY'));

    // 手动模拟浏览器 load 事件 → done 应被调用一次
    returnedTile.onload();
    t('onload 后 done 被调用', doneCalled === 1, 'called ' + doneCalled);
    t('成功时 err 为 null', doneErr === null);
    // 再触发一次不应重复回调
    returnedTile.onload();
    t('重复 load 不会重复回调 done（幂等）', doneCalled === 1, 'called ' + doneCalled);

    // 错误路径
    const inst2 = new CL();
    inst2._tdtLayer = 'ter_w';
    let doneCalled2 = 0, doneErr2 = undefined;
    const tile2 = inst2.createTile({ x: 1, y: 1, z: 5 }, (err) => { doneCalled2++; doneErr2 = err; });
    tile2.onerror();
    t('error 路径也会回调 done', doneCalled2 === 1);
    t('error 路径 err 非空', doneErr2 instanceof w.Error);

    console.log('\n=========================');
    console.log(`通过 ${pass} 项，失败 ${fail} 项`);
    fs.writeFileSync(path.join(__dirname, 'test_map_result.json'),
      JSON.stringify({ pass, fail, failed: failures }, null, 2), 'utf8');
    process.exit(fail ? 1 : 0);
  } catch (e) {
    console.error('\n测试异常:', e);
    fs.writeFileSync(path.join(__dirname, 'test_map_result.json'),
      JSON.stringify({ pass, fail, failed: failures, error: String(e && e.stack || e) }, null, 2), 'utf8');
    process.exit(2);
  }
})();
