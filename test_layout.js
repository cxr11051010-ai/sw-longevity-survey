/* CSS 布局回归测试：确保 #page-map / #map-div 拥有确定的高度链路。*/
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync('C:/Users/taozh/WorkBuddy/2026-09-21-22-34-32/app/css/app.css', 'utf8');
const html = fs.readFileSync('C:/Users/taozh/WorkBuddy/2026-09-21-22-34-32/app/index.html', 'utf8');

let pass = 0, fail = 0; const failures = [];
function t(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (extra ? ' → ' + extra : '')); console.log('  ✗ ' + name + (extra ? ' → ' + extra : '')); }
}
function rule(sel) {
  const re = new RegExp('(?:^|\\n)' + sel.replace(/[.#:*]/g, (c) => '\\' + c) + '\\s*\\{([^}]*)\\}', 'm');
  const m = css.match(re);
  return m ? m[1].replace(/\s+/g, ' ').trim() : null;
}

console.log('=== 1. #app 必须是 flex column（提供高度分配基础）===');
const app = rule('#app');
t('#app 规则存在', !!app, app);
t('#app 是 flex 容器', /display:\s*flex/.test(app || ''));
t('#app 方向为 column', /flex-direction:\s*column/.test(app || ''));

console.log('\n=== 2. main 必须能撑满剩余高度 ===');
const main = rule('main');
t('main 规则存在', !!main, main);
t('main 有 flex: 1 1 auto', /flex:\s*1\s+1\s+auto/.test(main || ''));
t('main 有 min-height: 0（允许 flex 收缩，避免溢出）', /min-height:\s*0/.test(main || ''));

console.log('\n=== 3. #page-map 激活时必须占满 main（关键修复点）===');
const pageMapActive = rule('#page-map.active') || css.match(/#page-map\.active\s*\{([^}]*)\}/)?.[1];
t('#page-map.active 规则存在', !!pageMapActive, pageMapActive);
t('激活时 display: flex', /display:\s*flex/.test(pageMapActive || ''));
t('激活时 flex: 1 1 auto', /flex:\s*1\s+1\s+auto/.test(pageMapActive || ''));
t('激活时 min-height: 0', /min-height:\s*0/.test(pageMapActive || ''));

console.log('\n=== 4. #map-div 必须铺满并且有背景色（可见占位）===');
const mapDiv = rule('#map-div');
t('#map-div 规则存在', !!mapDiv, mapDiv);
t('绝对定位', /position:\s*absolute/.test(mapDiv || ''));
t('inset: 0', /inset:\s*0/.test(mapDiv || ''));
t('width/height 100%', /width:\s*100%/.test(mapDiv || '') && /height:\s*100%/.test(mapDiv || ''));
t('有背景色（未加载时也可见）', /background/.test(mapDiv || ''));

console.log('\n=== 5. #page-map 本身提供定位上下文 ===');
const pageMap = rule('#page-map');
t('#page-map 有 position: relative', /position:\s*relative/.test(pageMap || ''), pageMap);
t('#page-map padding 为 0（地图贴边）', /padding:\s*0/.test(pageMap || ''));

console.log('\n=== 6. Leaflet 样式与容器类 ===');
t('index.html 引入 leaflet.css', /leaflet\.css/.test(html));
t('CSS 中有 leaflet-container 尺寸兜底', /leaflet-container[\s\S]{0,120}height:\s*100%/.test(css));
t('index.html 有 #map-div', /id="map-div"/.test(html));
t('#map-div 位于 #page-map 内', /id="page-map"[\s\S]{0,200}id="map-div"/.test(html));

console.log('\n=== 7. 回归防护：不得退回「无高度链路」写法 ===');
t('#app 不再只有 min-height（已加 flex）', !/^#app \{ max-width: 560px; margin: 0 auto; min-height: 100vh; position: relative; \}$/m.test(css));
t('#map-div 不再缺少 width', /width:\s*100%/.test(mapDiv || ''));

console.log('\n=========================');
console.log(`通过 ${pass} 项，失败 ${fail} 项`);
fs.writeFileSync(path.join(__dirname, 'test_layout_result.json'),
  JSON.stringify({ pass, fail, failed: failures }, null, 2), 'utf8');
process.exit(fail ? 1 : 0);
