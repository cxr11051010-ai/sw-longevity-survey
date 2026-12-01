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
ok('.quick-btn 结构保留（问卷入口改为弹选择器）', /quick-btn" id="quick-survey"/.test(html) && /data-go="#\/note"/.test(html));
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

/* 浅色主题下的可读性（v2.4.3：深色 → 浅色，浅底黑字野外更易读） */
section('8. 可读性：浅色背景上的文字对比');
ok('基础文字为深色', /--text:\s*#1c2b22/i.test(rootRule));
ok('背景为浅色渐变（非纯白）', /--bg-top:\s*#eef5ec/i.test(rootRule) && /--bg-bottom:\s*#f8f3e0/i.test(rootRule));
ok('输入框为白底深字', /\.in-text[\s\S]{0,400}color:\s*var\(--text\)/.test(css));
ok('输入框 placeholder 用弱化色', /\.in-text::placeholder/.test(css));
ok('选项文字为深色', /\.opt-text\s*\{[^}]*color:\s*var\(--text\)/.test(css));
ok('题目标题为深色', /\.q-label\s*\{[^}]*color:\s*var\(--text\)/.test(css));
ok('select 与 input 同色系', /\.in-text,\s*\.in-select/.test(css));
ok('leaflet 缩放控件适配浅色', /\.leaflet-control-zoom a/.test(css));
ok('主按钮为深绿底白字', /\.btn-primary\s*\{[^}]*background:\s*var\(--accent\)/.test(css));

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
// 断言「不低于 v2.3.0」，避免每次发版都要改测试字面量
const swVerMatch = sw.match(/CACHE_NAME\s*=\s*'cskc-v(\d+)\.(\d+)\.(\d+)'/);
ok('SW 版本号不低于 v2.3.0', !!swVerMatch && (() => {
  const [a, b, c] = [Number(swVerMatch[1]), Number(swVerMatch[2]), Number(swVerMatch[3])];
  return a > 2 || (a === 2 && (b > 3 || (b === 3 && c >= 0)));
})());
ok('SW 含 skipWaiting', /skipWaiting/.test(sw));
ok('SW 含 clients.claim', /clients\.claim/.test(sw));
ok('SW 预缓存 css/app.css', /\.\/css\/app\.css/.test(sw));

/* ------------------------------------------------------------
 * 11. 运行时权限链路（v2.0 修复项，不得回退）
 *     Android 缺 ACCESS_FINE/COARSE_LOCATION 时，WebView 的
 *     navigator.geolocation 既不弹授权框也拿不到位置；
 *     缺 RECORD_AUDIO 时 getUserMedia({audio:true}) 同样静默失败。
 *     app/android/ 不入库，靠 patch-android.js 在 CI 里补。
 * ------------------------------------------------------------ */
section('11. 运行时权限链路：UI 入口 / 补丁脚本 / CI 步骤');

const geo = fs.readFileSync(path.join(APP, 'js', 'geo.js'), 'utf8');

// 11.1 UI 必须给用户「开启定位」的入口
const PERM_IDS = ['#gps-perm', '#gps-perm-text', '#gps-perm-btn', '#gps-perm-help',
  '#map-gps-warn', '#map-gps-warn-text', '#map-gps-warn-btn',
  '#me-gps-perm', '#me-gps-hint', '#me-gps-pos', '#me-gps-ask', '#me-gps-retry'];
for (const id of PERM_IDS) {
  const bare = id.slice(1);
  ok(`定位权限 UI ${id} 存在`, new RegExp(`id="${bare}"`).test(html));
}
ok('采集页有 data-gps-ask 快捷授权按钮', (html.match(/data-gps-ask/g) || []).length >= 4);
ok('既有 #gps-refresh 文案改为「重新定位」', /id="gps-refresh"[^>]*>重新定位</.test(html));
ok('CSS 有 .gps-perm 权限提示条样式', /\.gps-perm\s*\{/.test(css));

// 11.2 geo.js 的能力契约
ok('geo.js 导出 snapshot（保存记录要用）', /status, snapshot,/.test(geo));
ok('geo.js 导出 request（用户手势内申请权限）', /\bstart, request, retry\b/.test(geo));
ok('geo.js 导出 onStatus', /onChange, onStatus, status/.test(geo));
ok('geo.js 区分非安全上下文', /INSECURE/.test(geo) && /isSecure/.test(geo));
ok('geo.js 识别微信内置浏览器', /MicroMessenger/.test(geo));
ok('geo.js 失败后自动降级重试', /RETRY_DELAYS/.test(geo) && /scheduleRetry/.test(geo));
ok('geo.js 被拒后停止 watch，不反复报错', /lastError = ERR\.DENIED;[\s\S]{0,80}stopWatch\(\)/.test(geo));
ok('geo.js 不再把错误直接抛给 UI（无中文硬编码失败串）', !/定位失败：/.test(appJs));

// 11.3 补丁脚本 + CI 步骤
const patchPath = path.join(APP, 'patch-android.js');
ok('app/patch-android.js 存在', fs.existsSync(patchPath));
if (fs.existsSync(patchPath)) {
  const patch = fs.readFileSync(patchPath, 'utf8');
  ok('补丁声明 ACCESS_FINE_LOCATION', /ACCESS_FINE_LOCATION/.test(patch));
  ok('补丁声明 ACCESS_COARSE_LOCATION', /ACCESS_COARSE_LOCATION/.test(patch));
  // 录音与定位是同一类坑：WebView 里 getUserMedia({audio:true}) 需要这两条声明
  ok('补丁声明 RECORD_AUDIO（语音采集必需）', /RECORD_AUDIO/.test(patch));
  ok('补丁声明 MODIFY_AUDIO_SETTINGS', /MODIFY_AUDIO_SETTINGS/.test(patch));
  ok('补丁写入 versionCode/versionName', /versionCode/.test(patch) && /versionName/.test(patch));
  ok('补丁进程内直接改文件（无 shell 依赖）', /writeFileSync/.test(patch));
  ok('补丁是幂等的（已存在则跳过）', /已存在（幂等/.test(patch));
}

// 11.3b 录音失败要给可操作提示（权限被拒 ≠ 设备不支持）
{
  const media = fs.readFileSync(path.join(APP, 'js', 'media.js'), 'utf8');
  ok('media.js 用 getUserMedia 取麦克风', /getUserMedia\(\{\s*audio:\s*true\s*\}\)/.test(media));
  ok('app.js 有麦克风失败文案翻译函数', /function micErrorText/.test(appJs));
  ok('麦克风被拒时提示去系统设置授权', /未获得麦克风权限/.test(appJs) && /设置/.test(appJs));
  ok('录音失败后清空 recorder，避免半初始化状态', /recorder = null;\s*\n\s*toast\(micErrorText/.test(appJs));
}

if (fs.existsSync(pkgPath)) {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  ok('package.json 有 cap:patch 脚本', /patch-android\.js/.test(pkg.scripts['cap:patch'] || ''));
  ok('cap:sync 串上补丁（本地构包同样生效）', /cap:patch|patch-android\.js/.test(pkg.scripts['cap:sync'] || ''));
  ok('version 不低于 2.3.0（与发版同步）', /^2\.(3\.[1-9]|[4-9]\.\d+)$/.test(pkg.version) || parseFloat(pkg.version) >= 2.3, pkg.version);
}

if (fs.existsSync(capPath)) {
  const cap = JSON.parse(fs.readFileSync(capPath, 'utf8'));
  ok('应用名已改为「西南科考采集v2.0」', cap.appName === '西南科考采集v2.0', cap.appName);
}

if (fs.existsSync(wfPath)) {
  const wf = fs.readFileSync(wfPath, 'utf8');
  const patchStep = wf.indexOf('patch-android.js');
  const buildStep = wf.indexOf('assembleDebug');
  ok('workflow 执行 patch-android.js', patchStep > -1);
  ok('补丁在 gradle 构建之前执行', patchStep > -1 && patchStep < buildStep);
}

// 11.4 app.js 里 $('#id') 引用的元素必须真实存在（静态页或 JS 动态生成）
{
  const JS_FILES = ['js/app.js', 'js/geo.js', 'js/maps.js', 'js/forms.js', 'js/export.js', 'js/media.js'];
  const known = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const jsSrc = JS_FILES.map((f) => fs.readFileSync(path.join(APP, f), 'utf8')).join('\n');
  // JS 里动态拼出来的 HTML 片段也算（如离线地图面板）
  for (const m of jsSrc.matchAll(/id="([^"]+)"/g)) known.add(m[1]);
  const missing = [];
  for (const f of JS_FILES) {
    const src = fs.readFileSync(path.join(APP, f), 'utf8');
    for (const m of src.matchAll(/\$\(['"]#([A-Za-z][\w-]*)['"]\)/g)) {
      if (!known.has(m[1])) missing.push(`${f} → #${m[1]}`);
    }
  }
  ok('app 内所有 $("#id") 选择器都有对应元素', missing.length === 0, missing.join('; '));
}

/* ------------------------------------------------------------
 * 12. v2.1 新功能契约：多人访谈入口
 *     现场一户常有几位老人，必须能方便地连续建档，
 *     而不是每录一位都要从零重填户信息。
 * ------------------------------------------------------------ */
section('12. v2.1：多人访谈入口');

const IV_IDS = ['#home-interview', '#iv-today', '#iv-total', '#iv-last', '#iv-new', '#iv-again', '#iv-hint',
  '#records-new-iv', '#records-same-house'];
for (const id of IV_IDS) {
  const bare = id.slice(1);
  ok(`访谈入口 ${id} 仍存在`, new RegExp(`id="${bare}"`).test(html));
}
ok('问卷详情页提供「同户再录一位」', /detail-add-resp/.test(appJs) && /同一户再录/.test(appJs));
ok('路由支持 clone（同户新建一份）', /clone\//.test(appJs) && /args\[1\] === 'clone'/.test(appJs));
ok('clone 时清空受访者姓名、保留户信息', /values\.resp_name = ''/.test(appJs));
ok('工作台卡片统计今日/累计访谈人数', /renderInterviewCard/.test(appJs) && /iv-today/.test(appJs));
ok('CSS 有访谈卡片样式', /\.iv-card\s*\{/.test(css));
ok('CSS 有记录页工具条样式', /\.rec-toolbar\s*\{/.test(css));

/* ------------------------------------------------------------
 * 13. v2.1 新功能契约：样点现场照片 + 地图缩略图标记
 * ------------------------------------------------------------ */
section('13. v2.1：样点照片与地图缩略图');

const WP_PHOTO_IDS = ['#wp-photo-btn', '#wp-photo-add', '#wp-photo-input', '#wp-photo-file', '#wp-photo-preview'];
for (const id of WP_PHOTO_IDS) {
  const bare = id.slice(1);
  ok(`样点照片 ${id} 仍存在`, new RegExp(`id="${bare}"`).test(html));
}
{
  const maps = fs.readFileSync(path.join(APP, 'js', 'maps.js'), 'utf8');
  ok('地图用照片作样点标记（.rec-pin-photo）', /rec-pin-photo/.test(maps));
  ok('地图缩略图按引用判断后才释放 blob URL', /_thumbRef/.test(maps) && /releaseThumbUrls/.test(maps));
  ok('带照片的标记用 popup 展示图片', /bindPopup/.test(maps) && /rec-pop/.test(maps));
  ok('app.js 构建样点缩略图缓存', /async function ensureThumbs/.test(appJs));
  ok('样点保存时把照片写入 media', /qid: 'waypoint'/.test(appJs));
  ok('详情页可给样点补拍照片', /appendWaypointPhotos/.test(appJs) && /detail-add-photo/.test(appJs));
  ok('CSS 有样点照片网格样式', /\.wp-photo-grid\s*\{/.test(css));
  ok('CSS 有照片标记样式', /\.rec-pin-photo\s*\{/.test(css));
}

/* ------------------------------------------------------------
 * 14. v2.1 新功能契约：长问卷可自由翻页、可跳过必填
 * ------------------------------------------------------------ */
section('14. v2.1：问卷自由翻页与软校验');

ok('问卷页有章节导航容器 #form-nav', /id="form-nav"/.test(html));
{
  const headIdx = html.indexOf('class="form-head"');
  const navIdx = html.indexOf('id="form-nav"');
  const bodyIdx = html.indexOf('id="form-body"');
  ok('导航条置于问卷头部内（随头部一起吸顶）', headIdx > -1 && navIdx > headIdx && navIdx < bodyIdx);
}
ok('点章节直接跳转（不校验）', /function renderFormNav/.test(appJs) && /w\.sectionIdx = i/.test(appJs));
ok('导航条标出每节完成度', /sectionStat/.test(appJs) && /nav-chip/.test(appJs));
ok('v2.3 · 「下一步」零拦截（不再弹 confirm）', /async function wizardNext/.test(appJs) && !/本部分还有/.test(appJs));
ok('v2.3 · 跳过时只给轻提示不阻断', /maybeHintSkipped/.test(appJs) && /已跳过/.test(appJs));
ok('v2.3 · 提交时不再 confirm 强迫补齐', /不拦截/.test(appJs) && /const incomplete = !res\.ok/.test(appJs));
ok('v2.3 · 渲染层不再输出必填星号', !/q-req/.test(fs.readFileSync(path.join(APP, 'js/forms.js'), 'utf8')));
ok('v2.3 · 校验函数不再读 required 拦截', /所有题目都可跳过/.test(fs.readFileSync(path.join(APP, 'js/forms.js'), 'utf8')));
ok('记录带 incomplete / missingCount 标记', /incomplete,/.test(appJs) && /missingCount/.test(appJs));
ok('详情页显著提示不完整记录', /detail-flag/.test(appJs));
ok('CSS 有章节导航样式', /\.nav-chip\s*\{/.test(css));
{
  const exp = fs.readFileSync(path.join(APP, 'js', 'export.js'), 'utf8');
  ok('问卷 CSV 导出含「完整性」列', /'完整性'/.test(exp));
}
{
  const fjs = fs.readFileSync(path.join(APP, 'js', 'forms.js'), 'utf8');
  ok('forms.js 导出完成度判定函数', /isQuestionVisible, questionHasValue/.test(fjs));
}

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
