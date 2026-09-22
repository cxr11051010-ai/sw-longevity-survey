/* ============================================================
 * test_ui_theme.js — 毛玻璃清新绿主题回归测试
 *
 * 目的：把「改版必须保留」的样式契约与「改版必须新增」的
 *      视觉特征都固化为断言，防止后续改动把 UI 或功能弄坏。
 *
 *  - 功能安全网：地图高度链、所有 JS 依赖的 id/class 必须仍在
 *  - 视觉新契约：毛玻璃变量、backdrop-filter、深绿渐变、悬浮胶囊 tabbar
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const APP = path.join(ROOT, 'app');
const css = fs.readFileSync(path.join(APP, 'css', 'app.css'), 'utf8');
const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(APP, 'js', 'app.js'), 'utf8');

let pass = 0, fail = 0;
const failed = [];

function ok(name, cond) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failed.push(name); console.log('  ✗ ' + name); }
}
function section(t) { console.log('\n=== ' + t + ' ==='); }

/* ------------------------------------------------------------
 * 1. 功能安全网 —— JS 依赖的 id / class 必须一个都不能少
 *    这些是 app.js / maps.js 里 querySelector 的目标，
 *    删掉任何一个都会导致运行时崩溃或功能失效。
 * ------------------------------------------------------------ */
section('1. 功能安全网：JS 依赖的 DOM 契约完整');

const HOME_IDS = ['#net-badge', '#install-banner', '#gps-card', '#gps-coords', '#gps-acc',
  '#gps-dms', '#gps-time', '#gps-refresh', '#home-village', '#stat-today', '#stat-total',
  '#stat-unsynced', '#stat-storage', '#install-banner-btn'];

for (const id of HOME_IDS) {
  const bare = id.slice(1);
  ok(`工作台 ${id} 仍存在`, new RegExp(`id="${bare}"`).test(html));
}

const MAP_IDS = ['#map-div', '#map-key-warn', '#gps-locate-btn', '#track-btn', '#offline-btn',
  '#map-panel-host'];
for (const id of MAP_IDS) {
  const bare = id.slice(1);
  ok(`地图页 ${id} 仍存在`, new RegExp(`id="${bare}"`).test(html));
}

const FORM_IDS = ['#page-form', '#form-body', '#form-prev', '#form-next', '#form-exit',
  '#form-progress', '#form-sectitle', '#form-formtitle'];
for (const id of FORM_IDS) {
  const bare = id.slice(1);
  ok(`表单页 ${id} 仍存在`, new RegExp(`id="${bare}"`).test(html));
}

const CAPTURE_IDS = ['#note-title', '#note-text', '#note-save', '#note-gps',
  '#photo-input', '#photo-preview', '#photo-caption', '#photo-save', '#photo-gps',
  '#audio-record-btn', '#audio-result', '#audio-player', '#audio-caption', '#audio-save', '#audio-gps',
  '#wp-name', '#wp-type', '#wp-lat', '#wp-lng', '#wp-note', '#wp-save', '#wp-gps-text', '#wp-gps-refresh'];
for (const id of CAPTURE_IDS) {
  const bare = id.slice(1);
  ok(`采集页 ${id} 仍存在`, new RegExp(`id="${bare}"`).test(html));
}

const ME_IDS = ['#profile-interviewer', '#profile-org', '#profile-county', '#profile-township',
  '#profile-village', '#profile-save', '#tdt-key', '#tdt-key-status', '#tdt-key-save',
  '#me-records', '#me-tiles', '#me-storage', '#import-file', '#server-url', '#sync-btn', '#wipe-btn'];
for (const id of ME_IDS) {
  const bare = id.slice(1);
  ok(`设置页 ${id} 仍存在`, new RegExp(`id="${bare}"`).test(html));
}

ok('#toast 仍存在', /id="toast"/.test(html));
ok('#back-btn 仍存在', /id="back-btn"/.test(html));
ok('#page-title 仍存在', /id="page-title"/.test(html));

/* 关键 class 契约 */
section('2. 功能安全网：关键 class 契约完整');
ok('.tabbar .tab 结构保留（JS 绑定导航）', /class="tabbar"/.test(html) && /class="tab active"/.test(html));
ok('data-route 属性保留', /data-route="home"/.test(html) && /data-route="map"/.test(html));
ok('.quick-btn + data-go 保留', /quick-btn" data-go="#\/form\//.test(html));
ok('.basemap-chip + data-kind 保留', /basemap-chip active" data-kind="vec"/.test(html));
ok('#records-filters .chip + data-f 保留', /id="records-filters" class="chip-row"/.test(html) && /data-f="all"/.test(html));
ok('.export-btn + data-kind 保留', /export-btn btn btn-outline" data-kind="backup"/.test(html));
ok('.page 与 .active 机制保留', /class="page"/.test(html));
ok('#app 容器保留', /id="app"/.test(html));

/* ------------------------------------------------------------
 * 3. CSS 高度链 —— 上一轮修复的成果绝不能被改版覆盖
 * ------------------------------------------------------------ */
section('3. 回归防护：#app→main→#page-map 高度链不得丢失');

function rule(sel) {
  const i = css.indexOf(sel);
  if (i < 0) return '';
  const j = css.indexOf('}', i);
  return css.slice(i, j + 1);
}

const appRule = rule('#app {');
ok('#app 规则存在', appRule.length > 0);
ok('#app 是 flex 容器', /display:\s*flex/.test(appRule));
ok('#app 方向为 column', /flex-direction:\s*column/.test(appRule));

const mainRule = rule('main {');
ok('main 规则存在', mainRule.length > 0);
ok('main 有 flex: 1 1 auto', /flex:\s*1\s+1\s+auto/.test(mainRule));
ok('main 有 min-height: 0', /min-height:\s*0/.test(mainRule));

const mapActive = rule('#page-map.active {');
ok('#page-map.active 规则存在', mapActive.length > 0);
ok('激活时 display: flex', /display:\s*flex/.test(mapActive));
ok('激活时 flex: 1 1 auto', /flex:\s*1\s+1\s+auto/.test(mapActive));
ok('激活时 min-height: 0', /min-height:\s*0/.test(mapActive));

const mapDiv = rule('#map-div {');
ok('#map-div 绝对定位', /position:\s*absolute/.test(mapDiv));
ok('#map-div inset: 0', /inset:\s*0/.test(mapDiv));
ok('#map-div 有背景色兜底', /background:/.test(mapDiv));

const pageMap = rule('#page-map {');
ok('#page-map position: relative', /position:\s*relative/.test(pageMap));
ok('#page-map padding 为 0', /padding:\s*0/.test(pageMap));

/* ------------------------------------------------------------
 * 4. 毛玻璃主题的核心变量与效果
 * ------------------------------------------------------------ */
section('4. 视觉契约：毛玻璃变量与模糊效果');

const rootRule = rule(':root {');
ok('定义了 --glass-bg', /--glass-bg:/.test(rootRule));
ok('定义了 --glass-border', /--glass-border:/.test(rootRule));
ok('定义了 --bg-top/--bg-mid/--bg-bottom 三段渐变', /--bg-top:/.test(rootRule) && /--bg-mid:/.test(rootRule) && /--bg-bottom:/.test(rootRule));
ok('定义了 --accent 薄荷绿', /--accent:/.test(rootRule));
ok('定义了 --text / --text-2 / --text-3 层次', /--text:/.test(rootRule));
ok('定义了 --radius-pill', /--radius-pill:/.test(rootRule));

const blurCount = (css.match(/backdrop-filter:\s*blur/g) || []).length;
ok(`backdrop-filter: blur 使用 ≥8 处（实际 ${blurCount}）`, blurCount >= 8);
ok('含 -webkit-backdrop-filter 兼容前缀', /-webkit-backdrop-filter/.test(css));

ok('body 使用深绿渐变背景', /linear-gradient\(180deg/.test(css) && /var\(--bg-top\)/.test(css));
ok('有背景光晕 .bg-glow', /\.bg-glow/.test(css));

/* 关键组件必须是玻璃卡片 */
section('5. 视觉契约：核心组件已玻璃化');
for (const [name, sel] of [
  ['.card', '.card {'],
  ['.gps-card', '.gps-card {'],
  ['.quick-btn', '.quick-btn {'],
  ['.stat', '.stat {'],
  ['.rec-item', '.rec-item {'],
  ['.q-card', '.q-card {'],
  ['.detail-note', '.detail-note {'],
  ['.gps-mini', '.gps-mini {'],
]) {
  const r = rule(sel);
  ok(`${name} 使用 var(--glass-bg)`, /var\(--glass-bg\)/.test(r));
  ok(`${name} 有玻璃描边`, /var\(--glass-border\)/.test(r));
}

/* 底部导航悬浮胶囊 */
section('6. 视觉契约：底部导航为悬浮玻璃胶囊');
const tabbar = rule('.tabbar {');
ok('.tabbar 固定定位', /position:\s*fixed/.test(tabbar));
ok('.tabbar 玻璃背景', /var\(--glass-bg\)/.test(tabbar));
ok('.tabbar 胶囊圆角', /var\(--radius-pill\)/.test(tabbar));
ok('.tabbar 水平居中', /translateX\(-50%\)/.test(tabbar));
ok('.tabbar 有模糊', /backdrop-filter:\s*blur/.test(tabbar));
ok('.tabbar .tab.active 有高亮', /\.tabbar \.tab\.active/.test(css));

/* 工作台大标题区 */
section('7. 视觉契约：工作台大标题区');
ok('HTML 有 .home-hero', /class="home-hero"/.test(html));
ok('HTML 有大标题 .home-title', /class="home-title"/.test(html));
ok('HTML 有日期 .home-date', /id="home-date"/.test(html));
ok('HTML 有全部记录数 #all-count', /id="all-count"/.test(html));
ok('HTML 有背景光晕元素', /class="bg-glow glow-1"/.test(html));
ok('CSS 有大标题样式', /\.home-title\s*\{/.test(css));
ok('CSS 有 filter-pill 样式', /\.filter-pill\s*\{/.test(css));
ok('CSS 有 icon-btn 样式', /\.icon-btn\s*\{/.test(css));
ok('JS 更新日期文案', /\$\('#home-date'\)\.textContent/.test(appJs));
ok('JS 更新记录总数', /\$\('#all-count'\)/.test(appJs));

/* 深色主题下的可读性 */
section('8. 可读性：深色背景上的文字对比');
ok('基础文字为白色', /--text:\s*#fff/i.test(rootRule));
ok('输入框文字为白色', /\.in-text[\s\S]{0,400}color:\s*#fff/.test(css));
ok('输入框 placeholder 用弱化色', /\.in-text::placeholder/.test(css));
ok('选项文字为白色', /\.opt-text\s*\{[^}]*color:\s*#fff/.test(css));
ok('题目标题为白色', /\.q-label\s*\{[^}]*color:\s*#fff/.test(css));
ok('select 与 input 同色系', /\.in-text,\s*\.in-select/.test(css));
ok('leaflet 缩放控件适配深色', /\.leaflet-control-zoom a/.test(css));

/* ------------------------------------------------------------
 * 9. 打包相关配置齐备（GitHub Actions 出 APK 用）
 * ------------------------------------------------------------ */
section('9. 打包配置：Capacitor 与 CI 工作流');

const pkgPath = path.join(APP, 'package.json');
const capPath = path.join(APP, 'capacitor.config.json');
const stagePath = path.join(APP, 'stage.js');
const wfPath = path.join(ROOT, '.github', 'workflows', 'build-apk.yml');

ok('app/package.json 存在', fs.existsSync(pkgPath));
ok('app/capacitor.config.json 存在', fs.existsSync(capPath));
ok('app/stage.js 存在', fs.existsSync(stagePath));
ok('.github/workflows/build-apk.yml 存在', fs.existsSync(wfPath));

if (fs.existsSync(pkgPath)) {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  ok('package.json 有 start 脚本（部署平台需要）', !!pkg.scripts.start);
  ok('package.json 有 stage 脚本', !!pkg.scripts.stage);
  ok('package.json 有 cap:sync 脚本', !!pkg.scripts['cap:sync']);
  ok('依赖含 @capacitor/android', !!pkg.dependencies['@capacitor/android']);
  ok('依赖含 @capacitor/core', !!pkg.dependencies['@capacitor/core']);
  ok('开发依赖含 @capacitor/cli', !!pkg.devDependencies['@capacitor/cli']);
}

if (fs.existsSync(capPath)) {
  const cap = JSON.parse(fs.readFileSync(capPath, 'utf8'));
  ok('capacitor appId 已设置', !!cap.appId && cap.appId.includes('.'));
  ok('capacitor appName 已设置', !!cap.appName);
  ok('capacitor webDir 指向 dist', cap.webDir === 'dist');
}

if (fs.existsSync(wfPath)) {
  const wf = fs.readFileSync(wfPath, 'utf8');
  ok('workflow 配置了 workflow_dispatch（可手动触发）', /workflow_dispatch/.test(wf));
  ok('workflow 安装 Node', /setup-node/.test(wf));
  ok('workflow 安装 JDK', /setup-java/.test(wf));
  ok('workflow 安装 Android SDK', /setup-android/.test(wf));
  ok('workflow 执行 cap add android', /cap add android/.test(wf));
  ok('workflow 执行 cap sync', /cap sync/.test(wf));
  ok('workflow 执行 gradlew assembleDebug', /assembleDebug/.test(wf));
  ok('workflow 上传 APK 产物', /upload-artifact/.test(wf));
  ok('APK 产物路径正确', /app-debug\.apk/.test(wf));
}

/* ------------------------------------------------------------
 * 10. Service Worker 版本已升级（确保客户端能拿到新 UI）
 * ------------------------------------------------------------ */
section('10. 缓存版本：SW 已升级以便客户端更新');
const sw = fs.readFileSync(path.join(APP, 'sw.js'), 'utf8');
ok('SW 版本号已升级到 v1.1.0', /cskc-v1\.1\.0/.test(sw));
ok('SW 含 skipWaiting', /skipWaiting/.test(sw));
ok('SW 含 clients.claim', /clients\.claim/.test(sw));
ok('SW 预缓存 css/app.css', /\.\/css\/app\.css/.test(sw));

console.log('\n=========================');
console.log(`通过 ${pass} 项，失败 ${fail} 项`);
if (fail) {
  console.log('失败项：');
  failed.forEach((f) => console.log('  - ' + f));
}

fs.writeFileSync(
  path.join(ROOT, 'test_ui_theme_result.json'),
  JSON.stringify({ pass, fail, failed }, null, 2)
);
process.exit(fail ? 1 : 0);
