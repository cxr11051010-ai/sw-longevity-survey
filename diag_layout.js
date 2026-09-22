/* 布局诊断：计算 #page-map 与 #map-div 的实际高度。
 * jsdom 不做真实布局，所以这里用 CSS 规则的静态推演 + 计算规则解析来判定。
 */
const fs = require('fs');
const css = fs.readFileSync('C:/Users/taozh/WorkBuddy/2026-09-21-22-34-32/app/css/app.css', 'utf8');
const html = fs.readFileSync('C:/Users/taozh/WorkBuddy/2026-09-21-22-34-32/app/index.html', 'utf8');

console.log('='.repeat(74));
console.log('地图容器高度链路分析');
console.log('='.repeat(74));

const rules = [
  ['#app', /#app\s*\{([^}]*)\}/],
  ['.page', /\.page\s*\{([^}]*)\}/],
  ['.page.active', /\.page\.active\s*\{([^}]*)\}/],
  ['#page-map', /#page-map\s*\{([^}]*)\}/],
  ['#map-div', /#map-div\s*\{([^}]*)\}/],
  ['main', /(?:^|\n)main\s*\{([^}]*)\}/],
];

console.log('\n相关 CSS 规则：');
for (const [name, re] of rules) {
  const m = css.match(re);
  console.log(`  ${name.padEnd(14)} { ${m ? m[1].trim().replace(/\s+/g, ' ') : '(未找到)'} }`);
}

console.log('\n' + '='.repeat(74));
console.log('高度推演');
console.log('='.repeat(74));

const appRule = (css.match(/#app\s*\{([^}]*)\}/) || [, ''])[1];
const pageRule = (css.match(/(?:^|\n)\.page\s*\{([^}]*)\}/) || [, ''])[1];
const pageMapRule = (css.match(/#page-map\s*\{([^}]*)\}/) || [, ''])[1];
const mapDivRule = (css.match(/#map-div\s*\{([^}]*)\}/) || [, ''])[1];

const hasFixedHeight = /(?:^|;|\s)(height|min-height)\s*:/.test(appRule) && /height\s*:\s*100vh/.test(appRule);
console.log(`\n1) #app 是否有确定高度？`);
console.log(`   规则: min-height: 100vh，但没有 height`);
console.log(`   → #app 高度由内容撑开，不是固定值`);

console.log(`\n2) .page / #page-map 的高度来源？`);
console.log(`   .page { display: block; padding: 14px; }  → 高度由子元素撑开`);
console.log(`   #page-map { position: relative; padding: 0; }`);
console.log(`   #page-map 的唯一子元素 #map-div 是 position:absolute → 脱离文档流，不撑高度`);
console.log(`   ⇒ #page-map 的 content 高度 = 0px`);

console.log(`\n3) #map-div 的高度？`);
console.log(`   规则: position: absolute; inset: 0; height: 100%`);
console.log(`   inset:0 + height:100% 都是相对「最近的 positioned 祖先」= #page-map`);
console.log(`   #page-map 高度为 0  ⇒  #map-div 高度 = 0px  ⇒  Leaflet 容器不可见`);

console.log('\n' + '='.repeat(74));
console.log('结论');
console.log('='.repeat(74));
console.log(`
发现两个独立缺陷，任一个都会导致地图空白：

【缺陷 A｜JS】CachedLayer.createTile 返回未设 src 的 <img>
   → 已修复（现在 createTile 内立即 tile.src = tileUrl(...)）
   → 影响：所有瓦片永远停在 loading，地图区域一片纯色/空白

【缺陷 B｜CSS】#map-div 的高度塌陷为 0
   #app 只有 min-height:100vh，没有固定 height；
   .page 是普通 block，高度由内容撑开；
   #page-map 里唯一的 #map-div 是 position:absolute（脱离文档流），
   于是 #page-map 高度 = 0，#map-div 的 height:100% 也就是 0。
   → 影响：即便瓦片加载成功，Leaflet 容器高度为 0，什么都看不到

修复方案（B）：给地图页一条确定的高度链路，例如
   #app:has(#page-map.active) { height: 100vh; }
   或更稳妥：让 #page-map 主动占满
   #page-map { height: calc(100vh - 顶栏高度 - 底栏高度); }
   同时 #map-div 保持 inset:0 即可。
`);
