/* ============================================================
 * verify_theme_render.js — 毛玻璃主题渲染结果核查
 *
 * 静态断言只能证明「写了这些 CSS」，本脚本进一步检查
 * 「写出来的样式组合起来是否自洽」：深色底 + 浅色字、
 * 玻璃卡片有模糊、关键元素可见。输出写入 JSON 供 Read 查看。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const APP = path.join(ROOT, 'app');
const css = fs.readFileSync(path.join(APP, 'css', 'app.css'), 'utf8');
const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');

const out = [];
const P = (s) => out.push(s);

/* ---------- 判断颜色明暗 ---------- */
function hexToRgb(h) {
  h = h.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function luminance([r, g, b]) {
  const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a, b) {
  const l1 = luminance(hexToRgb(a)), l2 = luminance(hexToRgb(b));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/* ---------- 1. 提取主题关键色 ---------- */
P('=== 1. 主题配色提取 ===');
const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
const get = (name) => {
  const m = root.match(new RegExp('--' + name + ':\\s*([^;]+);'));
  return m ? m[1].trim() : null;
};

const bgTop = get('bg-top');
const bgMid = get('bg-mid');
const bgBottom = get('bg-bottom');
const textCol = get('text');
P(`背景三段: ${bgTop} / ${bgMid} / ${bgBottom}`);
P(`主文字色: ${textCol}`);
P(`强调色:   ${get('accent')}`);
P(`玻璃底:   ${get('glass-bg')}`);
P(`玻璃描边: ${get('glass-border')}`);

/* ---------- 2. 对比度计算 ---------- */
P('');
P('=== 2. 文字与背景对比度（WCAG）===');
const cTop = contrast(textCol.replace(/\s/g, ''), bgTop);
const cMid = contrast(textCol.replace(/\s/g, ''), bgMid);
const cBot = contrast(textCol.replace(/\s/g, ''), bgBottom);
P(`白字 vs 背景顶部 ${bgTop}: ${cTop.toFixed(2)}:1  ${cTop >= 4.5 ? '✓ 通过 AA' : '✗ 偏低'}`);
P(`白字 vs 背景中部 ${bgMid}: ${cMid.toFixed(2)}:1  ${cMid >= 4.5 ? '✓ 通过 AA' : '✗ 偏低'}`);
P(`白字 vs 背景底部 ${bgBottom}: ${cBot.toFixed(2)}:1  ${cBot >= 4.5 ? '✓ 通过 AA' : '✗ 偏低'}`);

/* 次文字：半透明白叠在深绿上，实际约等于 0.78 白与背景混合 */
function blend(alpha, bgHex) {
  const bg = hexToRgb(bgHex);
  const mixed = bg.map((c) => Math.round(255 * alpha + c * (1 - alpha)));
  return '#' + mixed.map((c) => c.toString(16).padStart(2, '0')).join('');
}
const text2Blended = blend(0.78, bgMid);
const c2 = contrast(text2Blended, bgMid);
P(`次文字(rgba白.78 混合后 ${text2Blended}) vs ${bgMid}: ${c2.toFixed(2)}:1  ${c2 >= 4.5 ? '✓ 通过 AA' : '✗ 偏低'}`);

const text3Blended = blend(0.55, bgMid);
const c3 = contrast(text3Blended, bgMid);
P(`弱文字(rgba白.55 混合后 ${text3Blended}) vs ${bgMid}: ${c3.toFixed(2)}:1  ${c3 >= 3 ? '✓ 通过 AA(大字/次要)' : '✗ 偏低'}`);

/* ---------- 3. 玻璃卡片叠加后的实际观感 ---------- */
P('');
P('=== 3. 玻璃卡片叠加效果 ===');
/* 玻璃卡 rgba(255,255,255,0.12) 叠在背景上 */
const glassOverMid = blend(0.12, bgMid);
P(`玻璃卡 rgba(白,.12) 叠于 ${bgMid} → 实际呈现色 ${glassOverMid}`);
const cCard = contrast('#ffffff', glassOverMid);
P(`卡内白字 vs 卡片底色: ${cCard.toFixed(2)}:1  ${cCard >= 4.5 ? '✓ 通过 AA' : '✗ 偏低'}`);

/* ---------- 4. 关键组件是否同时具备 3 要素 ---------- */
P('');
P('=== 4. 玻璃组件三要素（底色+描边+模糊）===');
function rule(sel) {
  const i = css.indexOf(sel);
  if (i < 0) return '';
  return css.slice(i, css.indexOf('}', i) + 1);
}
const comps = {
  '卡片 .card': '.card {',
  'GPS卡 .gps-card': '.gps-card {',
  '快捷入口 .quick-btn': '.quick-btn {',
  '统计块 .stat': '.stat {',
  '记录项 .rec-item': '.rec-item {',
  '题目卡 .q-card': '.q-card {',
  '详情正文 .detail-note': '.detail-note {',
  'GPS条 .gps-mini': '.gps-mini {',
  '底部导航 .tabbar': '.tabbar {',
  '离线面板 .panel': '#map-panel-host .panel, .panel {',
};
for (const [name, sel] of Object.entries(comps)) {
  const r = rule(sel);
  const hasBg = /var\(--glass-bg/.test(r) || /rgba\(255, 255, 255, 0\.1/.test(r) || /rgba\(20, 61, 54, 0\.9/.test(r) || /rgba\(0, 0, 0, 0\.1/.test(r);
  const hasBorder = /var\(--glass-border\)/.test(r);
  const hasBlur = /backdrop-filter:\s*blur/.test(r);
  P(`${name}: 底色${hasBg ? '✓' : '✗'} 描边${hasBorder ? '✓' : '✗'} 模糊${hasBlur ? '✓' : '✗'}`);
}

/* ---------- 5. 输入类组件在深色下的可用性 ---------- */
P('');
P('=== 5. 输入控件深色可读性 ===');
const inText = rule('.in-text, .in-select {');
P(`输入框底色: ${(inText.match(/background:\s*([^;]+)/) || [])[1] || '未设置'}`);
P(`输入框文字: ${(inText.match(/color:\s*([^;]+)/) || [])[1] || '未设置'}`);
const ph = rule('.in-text::placeholder {');
P(`占位符颜色: ${(ph.match(/color:\s*([^;]+)/) || [])[1] || '未设置'}`);
const opt = rule('.opt-text {');
P(`选项文字色: ${(opt.match(/color:\s*([^;]+)/) || [])[1] || '未设置'}`);
const ql = rule('.q-label {');
P(`题干文字色: ${(ql.match(/color:\s*([^;]+)/) || [])[1] || '未设置'}`);

/* ---------- 6. 页面结构核查 ---------- */
P('');
P('=== 6. 页面结构核查 ===');
const pageCount = (html.match(/class="page"/g) || []).length;
P(`.page 页面数量: ${pageCount}`);
const secIds = [...html.matchAll(/<section id="([^"]+)"/g)].map((m) => m[1]);
P(`页面 id: ${secIds.join(', ')}`);
P(`首页有 hero 大标题区: ${/class="home-hero"/.test(html) ? '✓' : '✗'}`);
P(`引入 leaflet.css: ${/leaflet\.css/.test(html) ? '✓' : '✗'}`);
P(`引入 app.css: ${/css\/app\.css/.test(html) ? '✓' : '✗'}`);
const scripts = [...html.matchAll(/<script src="\.\/([^"]+)"/g)].map((m) => m[1]);
P(`脚本加载顺序: ${scripts.join(' → ')}`);

/* ---------- 7. 地图容器尺寸保障 ---------- */
P('');
P('=== 7. 地图容器尺寸保障 ===');
P(`#app 为 flex column: ${/display:\s*flex/.test(rule('#app {')) ? '✓' : '✗'}`);
P(`main 有 flex:1: ${/flex:\s*1 1 auto/.test(rule('main {')) ? '✓' : '✗'}`);
P(`#page-map.active 有 flex:1: ${/flex:\s*1 1 auto/.test(rule('#page-map.active {')) ? '✓' : '✗'}`);
P(`#map-div 绝对定位铺满: ${/position:\s*absolute/.test(rule('#map-div {')) && /inset:\s*0/.test(rule('#map-div {')) ? '✓' : '✗'}`);

fs.writeFileSync(path.join(ROOT, 'verify_theme_render.txt'), out.join('\n'), 'utf8');
console.log(out.join('\n'));
