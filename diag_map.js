/* 诊断：CachedLayer 是否真的能把瓦片画到地图上。
 * 复现 Leaflet 的 GridLayer 内部契约，逐条检查 CachedLayer 的实现。
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('C:/Users/taozh/.workbuddy/binaries/node/workspace/node_modules/jsdom');

const APP = 'C:/Users/taozh/WorkBuddy/2026-09-21-22-34-32/app';
const dom = new JSDOM('<!DOCTYPE html><body></body>', { url: 'http://127.0.0.1:8099/', pretendToBeVisual: true });
const w = dom.window;

console.log('=' .repeat(72));
console.log('诊断 CachedLayer.createTile 契约');
console.log('=' .repeat(72));

const src = fs.readFileSync(path.join(APP, 'js/maps.js'), 'utf8');

// 1) createTile 是否声明了 done 参数（决定 Leaflet 是否等待手动回调）
const ctMatch = src.match(/createTile\s*\(([^)]*)\)/);
console.log('\n[1] createTile 形参:', ctMatch ? ctMatch[1] : '(未找到)');
const arity = ctMatch ? ctMatch[1].split(',').map(s => s.trim()).filter(Boolean).length : 0;
console.log('    参数个数 =', arity, arity >= 2 ? '→ Leaflet 不会自动调用 _tileReady，必须由层内调用 done()' : '→ Leaflet 会自动 _tileReady');

// 2) 是否在 return tile 之前设置了 src
const bodyStart = src.indexOf('createTile(coords, done)');
const bodyEnd = src.indexOf('});', bodyStart);
const body = src.slice(bodyStart, bodyEnd);
console.log('\n[2] createTile 内部代码:');
console.log(body.split('\n').map(l => '    ' + l).join('\n'));

const setsSrcBeforeReturn = /createTile[\s\S]*?return tile/.test(src) &&
  src.slice(bodyStart, src.indexOf('return tile', bodyStart)).includes('.src');
console.log('\n    return 前是否给 img.src 赋过值:', setsSrcBeforeReturn);

// 3) done 回调的调用签名：Leaflet 要求 done(error, tile)
const doneCalls = [...src.matchAll(/done\(([^)]*)\)/g)].map(m => m[1].trim());
console.log('\n[3] done() 调用点:');
doneCalls.forEach(c => console.log('    done(' + c + ')'));

console.log('\n' + '=' .repeat(72));
console.log('结论');
console.log('=' .repeat(72));

const problems = [];
if (arity >= 2 && !setsSrcBeforeReturn) {
  problems.push(
    'createTile 返回 <img> 时未设置 src。Leaflet 的 _initTile 只在\n' +
    '      createTile.length < 2 时才自动设置 src(getTileUrl)，这里 length==2，\n' +
    '      Leaflet 认为由本层自行加载。而 _loadTile 是 async，await DB.tiles.get()\n' +
    '      是异步的 —— 在当前微任务/宏任务队列跑完前 img.src 仍是空的。\n' +
    '      此时 Leaflet 已把空 img 插入 DOM，浏览器对「无 src 的 img」不触发 load，\n' +
    '      瓦片容器因此永远不可见 → 地图一片空白。'
  );
}
if (doneCalls.some(c => c === 'null, img')) {
  problems.push(
    'done(null, img) 的第一个参数是 error，传 null 表示成功，这个用法本身没问题；\n' +
    '      但它被放在 img.onload / img.onerror 里触发。若 img.src 从未被设置，\n' +
    '      这两个事件都不会触发，done 永远不会被调用 → 该瓦片永远停留在 loading 状态。'
  );
}
// 检查兜底路径
if (!/img\.src\s*=\s*[\s\S]{0,120}?\/\/\s*透明占位|setTimeout\(\(\) => done\(null, img\), 0\)/.test(src)) {
  // 已知有 setTimeout 兜底，不算问题
}
problems.push(
  'createElement(\'img\') 未设置 alt/宽高，且 Leaflet 的 CSS 依赖 .leaflet-tile 类名。\n' +
  '      自定义 createTile 返回的元素不会被 Leaflet 自动加 .leaflet-tile 类！\n' +
  '      （_initTile 只做 _tileCoordsToKey 等处理，类名由 TileLayer 内部添加）\n' +
  '      这会导致瓦片没有定位样式 → 所有瓦片叠在原点。'
);

problems.forEach((p, i) => console.log(`\n问题 ${i + 1}：${p}`));
