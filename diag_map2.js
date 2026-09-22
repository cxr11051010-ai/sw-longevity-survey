/* 真机行为模拟：验证 CachedLayer 在「无 src 的 img」下能否触发 done，
 * 以及修正后的实现是否能正常加载。
 */
const fs = require('fs');
const { JSDOM } = require('C:/Users/taozh/.workbuddy/binaries/node/workspace/node_modules/jsdom');

const dom = new JSDOM('<!DOCTYPE html><body><div id="c"></div></body>', {
  url: 'http://127.0.0.1:8099/',
  pretendToBeVisual: true,
});
const { window: w } = dom;

console.log('='.repeat(72));
console.log('模拟浏览器对「无 src 的 img」的行为');
console.log('='.repeat(72));

const img = w.document.createElement('img');
img.alt = '';
w.document.getElementById('c').appendChild(img);

let loadFired = false, errorFired = false;
img.onload = () => { loadFired = true; };
img.onerror = () => { errorFired = true; };

console.log('\n场景 A：插入 DOM 但从不设置 src（当前 CachedLayer 的异步竞态窗口）');
setTimeout(() => {
  console.log('   load 事件触发:', loadFired);
  console.log('   error 事件触发:', errorFired);
  console.log('   →', (!loadFired && !errorFired)
    ? '两者都没触发 → done() 永不被调用 → 该瓦片永远停在 loading，不渲染 ✗'
    : '有事件触发');

  console.log('\n场景 B：给 img 设置 src（修正后应立即赋值）');
  const img2 = w.document.createElement('img');
  img2.alt = '';
  w.document.getElementById('c').appendChild(img2);
  let loaded2 = false;
  img2.onload = () => { loaded2 = true; };
  // 用一个 data URI 模拟可加载的图片
  img2.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  console.log('   src 立即赋值 =', JSON.stringify(img2.getAttribute('src')).slice(0, 40) + '…');

  setTimeout(() => {
    console.log('   load 事件触发:', loaded2);
    console.log('   →', loaded2 ? '正常加载 ✓' : '未加载（jsdom 限制，真实浏览器会触发）');

    console.log('\n' + '='.repeat(72));
    console.log('根因小结');
    console.log('='.repeat(72));
    console.log(`
CachedLayer.createTile 声明了 2 个参数 (coords, done)，
Leaflet 因此判定「本层自行加载」，跳过自动赋 src：
    this.createTile.length < 2 && x(this._tileReady...)   ← 条件不成立，跳过

而 CachedLayer 内部把赋 src 放在 async _loadTile 里（先 await DB.tiles.get），
从 createTile 返回到 _loadTile 真正赋 src 之间存在一段异步间隙。
Leaflet 在这个间隙里就把 img 插进了 DOM —— 一个「无 src 的 img」既不触发
load 也不触发 error，于是 done(null, img) 永不执行，瓦片永远不被标记为 loaded，
地图呈现空白。

即便缓存命中/网络成功，最坏情况下也要等 fetch 全过程；
若 fetch 因 CORS 失败（catch 分支不调用 done），同样永久卡住。
`);
  }, 300);
}, 300);
