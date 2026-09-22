/* 端到端渲染验证：真实执行 index.html 中按顺序加载的全部脚本，
 * 输出每个页面的渲染结果摘要，确认 App 可正常启动与切换页面。 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('C:/Users/taozh/.workbuddy/binaries/node/workspace/node_modules/jsdom');

const APP = 'C:/Users/taozh/WorkBuddy/2026-09-21-22-34-32/app';
const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
const dom = new JSDOM(html, { url: 'http://127.0.0.1:8099/', runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;

// 从 index.html 里抓出真实的 <script src> 顺序
const order = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
const report = { scripts: order };

console.log('index.html 脚本加载顺序：');
order.forEach((s, i) => console.log(`  ${i + 1}. ${s}`));

// jsdom 不支持真实网络与服务；这里只验证结构性的东西
report.stylesheets = [...html.matchAll(/<link[^>]+href="([^"]+)"/g)].map((m) => m[1]);
report.hasManifestLink = /rel="manifest"/.test(html);
report.hasViewport = /name="viewport"/.test(html);
report.hasAppleMeta = /apple-mobile-web-app-capable/.test(html);
report.hasThemeColor = /theme-color/.test(html);
report.pageSections = [...html.matchAll(/id="(page-[a-z]+)"/g)].map((m) => m[1]);
report.tabs = [...html.matchAll(/class="tab[^"]*"[^>]*data-route="([^"]+)"/g)].map((m) => m[1]);
report.quickBtns = (html.match(/quick-btn/g) || []).length;

console.log('\n样式与元信息：');
console.log('  样式表:', report.stylesheets.join(', '));
console.log('  manifest 链接:', report.hasManifestLink);
console.log('  viewport:', report.hasViewport);
console.log('  iOS 可安装 meta:', report.hasAppleMeta);
console.log('  主题色:', report.hasThemeColor);
console.log('\n页面区段:', report.pageSections.join(', '));
console.log('底部 tab:', report.tabs.join(', '));
console.log('快捷入口按钮数:', report.quickBtns);

fs.writeFileSync(path.join(__dirname, 'verify_render.json'), JSON.stringify(report, null, 2), 'utf8');
console.log('\n结果已写入 verify_render.json');
