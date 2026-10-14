/* ============================================================
 * DOM集成测试：用 jsdom 真实加载 App，模拟用户操作全流程
 * ============================================================ */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('C:/Users/taozh/.workbuddy/binaries/node/workspace/node_modules/jsdom');

const APP = 'C:/Users/taozh/WorkBuddy/2026-09-21-22-34-32/app';

let pass = 0, fail = 0;
const failedNames = [];
function t(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failedNames.push(name + (extra ? ' → ' + extra : '')); console.log('  ✗ ' + name + (extra ? ' → ' + extra : '')); }
}

/* ---- 构造一个足够用的浏览器环境桩 ---- */
const dom = new JSDOM(fs.readFileSync(path.join(APP, 'index.html'), 'utf8'), {
  url: 'http://127.0.0.1:8099/',
  runScripts: 'outside-only',
  pretendToBeVisual: true,
});
const { window } = dom;

/* IndexedDB 桩（内存实现，够验证读写流程） */
function makeIDB(window) {
  const stores = { records: new Map(), media: new Map(), tiles: new Map(), kv: new Map() };
  function makeStore(name) {
    const data = stores[name];
    return {
      put(v) { const k = v.id !== undefined ? v.id : v.key !== undefined ? v.key : v.k; data.set(k, v); return req(v); },
      get(k) { return req(data.get(k)); },
      delete(k) { data.delete(k); return req(true); },
      getAll() { return req([...data.values()]); },
      clear() { data.clear(); return req(true); },
      count() { return req(data.size); },
      index() { return { getAll: (k) => req([...data.values()].filter((v) => v.recordId === k)) }; },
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
          objectStoreNames: { contains: (n) => n in stores },
          createObjectStore: () => ({}),
          transaction: () => ({ objectStore: (n) => makeStore(n), oncomplete: null, onerror: null, onabort: null }),
        };
        // 触发 oncomplete
        const origT = r.result.transaction;
        r.result.transaction = (...a) => {
          const tx = origT(...a);
          setTimeout(() => { if (tx.oncomplete) tx.oncomplete(); }, 1);
          return tx;
        };
        if (r.onsuccess) r.onsuccess();
      }, 0);
      return r;
    },
  };
}

window.indexedDB = makeIDB(window);
window.navigator.storage = { persist: () => Promise.resolve(true), estimate: () => Promise.resolve({ usage: 1234567, quota: 50000000 }) };
window.navigator.geolocation = {
  watchPosition(success) {
    setTimeout(() => success({ coords: { latitude: 24.123456, longitude: 108.654321, accuracy: 12, altitude: 320, heading: null, speed: null }, timestamp: Date.now() }), 10);
    return 1;
  },
};
window.navigator.mediaDevices = { getUserMedia: () => Promise.reject(new Error('测试环境无麦克风')) };
window.MediaRecorder = function () {};
window.MediaRecorder.isTypeSupported = () => false;
window.confirm = () => true;
window.alert = () => {};
window.URL.createObjectURL = () => 'blob:test';
window.URL.revokeObjectURL = () => {};
window.scrollTo = () => {};
if (!window.Element.prototype.scrollIntoView) window.Element.prototype.scrollIntoView = () => {};
window.HTMLElement.prototype.scrollIntoView = () => {};

/* 加载全部应用脚本 */
const scripts = ['lib/leaflet.js', 'js/db.js', 'js/geo.js', 'js/media.js', 'js/maps.js',
  'js/data/questionnaire.js', 'js/forms.js', 'js/export.js', 'js/app.js'];

// Leaflet 依赖真实DOM测量，用轻量桩替换
const leafletStub = `
window.L = {
  map: () => ({ setView(){return this;}, getZoom:()=>16, setZoom(){}, invalidateSize(){}, getBounds:()=>({getWest:()=>104,getEast:()=>109,getSouth:()=>21,getNorth:()=>25}), addLayer(){}, removeLayer(){}, on(){}, off(){}, dragging:{enable(){},disable(){}}, attributionControl:{setPrefix(){}} }),
  control: { zoom: () => ({ addTo(){} }), scale: () => ({ addTo(){} }) },
  layerGroup: () => ({ addTo(){return this;}, clearLayers(){}, addLayer(){} }),
  marker: () => ({ setLatLng(){}, bindTooltip(){return this;}, on(){} }),
  circle: () => ({ setLatLng(){}, setRadius(){} }),
  polyline: () => ({ addTo(){} }),
  divIcon: () => ({}),
  latLngBounds: (a) => ({ getWest:()=>104, getEast:()=>109, getSouth:()=>21, getNorth:()=>25, pad(){return this;} }),
  LatLng: function(lat,lng){ this.lat=lat; this.lng=lng; },
  TileLayer: function(){ this.extend = (o)=>o; },
  GridLayer: function(){},
  Util: { formatNum: (n) => n },
  drawLocal: {},
};
window.L.TileLayer.extend = function(proto) { return function(){ Object.assign(this, proto.prototype||{}); this.initialize && this.initialize(); }; };
window.L.GridLayer.extend = window.L.TileLayer.extend;
`;

let loadErr = null;
// 模拟构建时注入的天地图 Key（真实环境由 tdt-key.js 提供；源码里不保留任何 Key）
const TEST_TDT_KEY = '0123456789abcdef0123456789abcdef';
window.__TDT_KEY__ = TEST_TDT_KEY;
try {
  // 浏览器中多个 <script> 共享同一全局作用域；这里把全部脚本拼成一段一次性求值，
  // 完全复现该语义（否则 const/function 无法跨脚本互见）。
  const parts = [leafletStub];
  for (const s of scripts) {
    if (s === 'lib/leaflet.js') continue;
    parts.push(fs.readFileSync(path.join(APP, s), 'utf8'));
  }
  // 把顶层 const/let 声明改为 window 属性，便于测试代码从外部访问
  const merged = parts.join('\n;\n').replace(
    /^(const|let)\s+([A-Za-z_$][\w$]*)\s*=/gm,
    'var $2 = window.$2 ='
  );
  window.eval(merged);
} catch (e) { loadErr = `加载脚本失败: ${e.message}`; }
t('全部脚本可加载无异常', !loadErr, loadErr);

// 触发 DOMContentLoaded
const { document } = window;
document.dispatchEvent(new window.Event('DOMContentLoaded'));

function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }

(async () => {
  await delay(80);

  console.log('\n=== 1. 启动与路由 ===');
  t('App 对象已创建', typeof window.App === 'object');
  t('工作台为默认激活页', document.querySelector('#page-home').classList.contains('active'));
  t('底部导航有4项', document.querySelectorAll('.tabbar .tab').length === 4);
  t('GPS已获取并渲染坐标', /24\.12|正在搜索/.test(document.querySelector('#gps-coords').textContent), document.querySelector('#gps-coords').textContent);
  t('快捷入口6个', document.querySelectorAll('.quick-btn').length === 6);

  console.log('\n=== 2. 记录列表空态 ===');
  window.location.hash = '#/records';
  window.dispatchEvent(new window.Event('hashchange'));
  await delay(60);
  t('记录页激活', document.querySelector('#page-records').classList.contains('active'));
  t('空态提示显示', document.querySelector('#records-list').innerHTML.includes('暂无记录'));

  console.log('\n=== 3. 笔记保存流程（含GPS） ===');
  window.location.hash = '#/note';
  window.dispatchEvent(new window.Event('hashchange'));
  await delay(60);
  document.querySelector('#note-title').value = '巴马坡纳村访谈';
  document.querySelector('#note-text').value = '村医提到老人普遍饮用山泉水，日常劳作以种玉米为主。';
  document.querySelector('#note-save').click();
  await delay(200);
  const DB = window.DB;
  const recs = await DB.records.all();
  t('笔记已写入数据库', recs.length === 1, 'count=' + recs.length);
  const note = recs[0];
  t('笔记类型正确', note && note.type === 'note');
  t('笔记内容正确', note && note.data.text.includes('山泉水'));
  t('笔记自动附带GPS', !!(note && note.gps && note.gps.lat), JSON.stringify(note && note.gps));
  t('笔记GPS纬度正确', note && note.gps && Math.abs(note.gps.lat - 24.123456) < 1e-6);
  t('笔记有创建时间', note && typeof note.createdAt === 'number');

  console.log('\n=== 4. 样点保存（手动坐标优先） ===');
  window.location.hash = '#/waypoint';
  window.dispatchEvent(new window.Event('hashchange'));
  await delay(60);
  document.querySelector('#wp-name').value = '坡纳村取水点';
  document.querySelector('#wp-type').value = '水源';
  document.querySelector('#wp-lat').value = '24.200000';
  document.querySelector('#wp-lng').value = '108.700000';
  document.querySelector('#wp-save').click();
  await delay(200);
  const recs2 = await DB.records.all();
  const wp = recs2.find((r) => r.type === 'waypoint');
  t('样点已保存', !!wp);
  t('手动坐标生效', wp && Math.abs(wp.gps.lat - 24.2) < 1e-6 && Math.abs(wp.gps.lng - 108.7) < 1e-6, wp && JSON.stringify(wp.gps));
  t('样点类型保存', wp && wp.data.wtype === '水源');

  console.log('\n=== 5. 问卷向导：渲染调查信息屏 ===');
  window.location.hash = '#/form/changshou_202607';
  window.dispatchEvent(new window.Event('hashchange'));
  await delay(150);
  t('问卷页激活', document.querySelector('#page-form').classList.contains('active'));
  t('标题显示问卷名', document.querySelector('#form-formtitle').textContent.includes('长寿人群调查问卷'));
  t('进度显示 1 / 9', document.querySelector('#form-progress').textContent.trim() === '1 / 9', document.querySelector('#form-progress').textContent);
  t('章节标题为 调查信息', document.querySelector('#form-sectitle').textContent === '调查信息');
  const metaCards = document.querySelectorAll('#form-body .q-card');
  t('调查信息屏渲染8个字段', metaCards.length === 8, 'got ' + metaCards.length);
  t('必填标记存在', document.querySelectorAll('#form-body .q-req').length > 0);

  console.log('\n=== 5b. 章节导航：长问卷可自由跳转（不校验必填） ===');
  const navChips = document.querySelectorAll('#form-nav .nav-chip');
  t('渲染 9 个章节按钮（调查信息 + 8 部分）', navChips.length === 9, 'got ' + navChips.length);
  t('当前章节唯一高亮', document.querySelectorAll('#form-nav .nav-chip.active').length === 1);
  navChips[3].click();
  await delay(60);
  t('点章节按钮直接跳到该部分', document.querySelector('#form-progress').textContent.trim() === '4 / 9', document.querySelector('#form-progress').textContent);
  document.querySelector('#form-prev').click();
  await delay(60);
  t('「上一步」可用（回到第3屏）', document.querySelector('#form-progress').textContent.trim() === '3 / 9', document.querySelector('#form-progress').textContent);
  navChips[0].click();
  await delay(60);
  t('可跳回第1屏', document.querySelector('#form-progress').textContent.trim() === '1 / 9');

  console.log('\n=== 6. 必填校验：软校验（可跳过，不再硬卡） ===');
  // 清空所有输入后点下一步
  document.querySelectorAll('#form-body .in-text').forEach((i) => { i.value = ''; });
  window.__confirmAnswer = false;
  window.confirm = () => window.__confirmAnswer;
  document.querySelector('#form-next').click();
  await delay(80);
  t('未填必填项时停留在第1屏', document.querySelector('#form-progress').textContent.trim() === '1 / 9', document.querySelector('#form-progress').textContent);
  t('未填项被标红', document.querySelectorAll('#form-body .q-card.q-error').length > 0, document.querySelectorAll('#form-body .q-card.q-error').length + ' 个');
  // 用户选择「先跳过」
  window.__confirmAnswer = true;
  document.querySelector('#form-next').click();
  await delay(80);
  t('确认后允许跳过必填（进入第2屏）', document.querySelector('#form-progress').textContent.trim() === '2 / 9', document.querySelector('#form-progress').textContent);
  document.querySelector('#form-prev').click();
  await delay(60);
  t('跳过后仍可后退回来补填', document.querySelector('#form-progress').textContent.trim() === '1 / 9');

  console.log('\n=== 7. 填写后进入第二部分（选择题渲染） ===');
  const W = window.App.state.wizard;
  t('wizard 状态已建立', !!W);
  // 直接写值（模拟填写）
  const form = window.FORMS.changshou_202607;
  form.meta.forEach((m) => { W.values[m.id] = m.id === 'survey_date' ? '2026-09-21' : '测试值'; });
  document.querySelector('#form-next').click();
  await delay(120);
  t('进入第2屏（第一部分）', document.querySelector('#form-progress').textContent.trim() === '2 / 9', document.querySelector('#form-progress').textContent);
  t('章节标题为个人基本情况', document.querySelector('#form-sectitle').textContent.includes('个人基本情况'), document.querySelector('#form-sectitle').textContent);
  t('Q1 单选题渲染2个选项', document.querySelectorAll('#form-body .q-card[data-qid="Q1"] .opt-row').length === 2);
  t('Q4 民族下拉渲染', !!document.querySelector('#form-body .q-card[data-qid="Q4"] select'));
  t('Q5 教育程度渲染6选项', document.querySelectorAll('#form-body .q-card[data-qid="Q5"] .opt-row').length === 6);

  console.log('\n=== 8. 单选点击交互 ===');
  const q1Rows = document.querySelectorAll('#form-body .q-card[data-qid="Q1"] .opt-row');
  q1Rows[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await delay(40);
  t('点击后写入值', W.values.Q1 === 1, 'Q1=' + W.values.Q1);
  t('点击后高亮样式生效', document.querySelectorAll('#form-body .q-card[data-qid="Q1"] .opt-row')[0].classList.contains('sel'));
  q1Rows[1].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await delay(40);
  t('改选后值更新', W.values.Q1 === 2, 'Q1=' + W.values.Q1);
  t('改选后唯一高亮', document.querySelectorAll('#form-body .q-card[data-qid="Q1"] .opt-row.sel').length === 1);

  console.log('\n=== 9. 跳转逻辑实测（Q25/Q26） ===');
  // 跳到第四部分（健康）
  W.sectionIdx = 4;
  document.querySelector('#form-prev').click();
  await delay(60);
  // 用直接渲染验证
  W.sectionIdx = 4;
  window.dispatchEvent(new window.Event('hashchange'));
  window.location.hash = '#/form/changshou_202607';
  await delay(50);
  // 直接调用引擎渲染第四部分
  const secIdx = 4;
  const secQs = form.sections[secIdx - 1].questions;
  const host = document.querySelector('#form-body');
  host.innerHTML = '';
  W.values.Q25 = 2;
  window.Forms.renderSection(host, form, secQs, W.values, { mode: 'edit', onChange: () => {} });
  t('Q25=2(无) 时 Q26 不渲染', !document.querySelector('#form-body .q-card[data-qid="Q26"]'));
  host.innerHTML = '';
  W.values.Q25 = 1;
  window.Forms.renderSection(host, form, secQs, W.values, { mode: 'edit', onChange: () => {} });
  t('Q25=1(有) 时 Q26 显示', !!document.querySelector('#form-body .q-card[data-qid="Q26"]'));

  console.log('\n=== 10. 慢性病分组矩阵联锁 ===');
  const q22 = secQs.find((q) => q.id === 'Q22');
  host.innerHTML = '';
  window.Forms.renderSection(host, form, [q22], W.values, { mode: 'edit', onChange: () => {} });
  const mgRows = document.querySelectorAll('#form-body .mg-row');
  t('渲染25种疾病行', mgRows.length === 25, 'got ' + mgRows.length);
  t('每行4个选择组', mgRows[0].querySelectorAll('.mg-sel').length === 4);
  // 第一组选"有"(1) → 后三组启用
  const row0 = mgRows[0].querySelectorAll('.mg-sel');
  t('初始时后3组禁用（第1组未选）', row0[1].disabled === true && row0[2].disabled === true && row0[3].disabled === true);
  row0[0].value = '1';
  row0[0].dispatchEvent(new window.Event('change', { bubbles: true }));
  await delay(40);
  const row0b = document.querySelectorAll('#form-body .mg-row')[0].querySelectorAll('.mg-sel');
  t('第1组选"有"后第2组启用', row0b[1].disabled === false);
  t('第1组选"有"后第3组启用', row0b[2].disabled === false);
  t('第1组选"有"后第4组启用', row0b[3].disabled === false);
  // 选"没有"(2) → 后三组重新禁用
  row0b[0].value = '2';
  row0b[0].dispatchEvent(new window.Event('change', { bubbles: true }));
  await delay(40);
  const row0c = document.querySelectorAll('#form-body .mg-row')[0].querySelectorAll('.mg-sel');
  t('第1组选"没有"后第2组禁用', row0c[1].disabled === true);
  t('值被正确清空', W.values.Q22[0][1] === undefined);

  console.log('\n=== 11. 动态网格（Q19 居住史） ===');
  const q19 = form.sections[2].questions.find((q) => q.id === 'Q19');
  host.innerHTML = '';
  delete W.values.Q19;
  window.Forms.renderSection(host, form, [q19], W.values, { mode: 'edit', onChange: () => {} });
  t('初始渲染1行', document.querySelectorAll('#form-body .grid-row').length === 1, document.querySelectorAll('#form-body .grid-row').length);
  const addBtn = document.querySelector('#form-body .grid-add');
  t('存在"添加"按钮', !!addBtn);
  t('添加按钮文案正确', addBtn && addBtn.textContent.includes('添加一段居住地'), addBtn && addBtn.textContent);
  addBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await delay(40);
  t('点击后新增1行', document.querySelectorAll('#form-body .grid-row').length === 2, document.querySelectorAll('#form-body .grid-row').length);
  const row2 = document.querySelectorAll('#form-body .grid-row')[1];
  t('新行有5个输入单元', row2.querySelectorAll('.grid-cell').length === 5, row2.querySelectorAll('.grid-cell').length);
  t('新行有删除按钮', !!row2.querySelector('.grid-del'));
  row2.querySelector('.grid-del').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await delay(40);
  t('删除后回到1行', document.querySelectorAll('#form-body .grid-row').length === 1, document.querySelectorAll('#form-body .grid-row').length);

  console.log('\n=== 12. 矩阵量表（Q39 抑郁量表） ===');
  const q39 = secQs.find((q) => q.id === 'Q39');
  host.innerHTML = '';
  window.Forms.renderSection(host, form, [q39], W.values, { mode: 'edit', onChange: () => {} });
  t('渲染9个行标签', document.querySelectorAll('#form-body .mx-rh').length === 9, document.querySelectorAll('#form-body .mx-rh').length);
  t('渲染6列表头选项', document.querySelectorAll('#form-body thead th').length === 7, '含角格: ' + document.querySelectorAll('#form-body thead th').length);
  const cells = document.querySelectorAll('#form-body tbody tr:first-child .mx-cell');
  t('首行6个可选格', cells.length === 6, cells.length);
  cells[2].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await delay(40);
  t('点击后选中第3项', W.values.Q39 && W.values.Q39[0] === 3, JSON.stringify(W.values.Q39));
  t('选中格样式生效', document.querySelectorAll('#form-body tbody tr:first-child .mx-cell')[2].classList.contains('sel'));
  t('图例显示', document.querySelector('#form-body .mx-legend').textContent.includes('总是'));

  console.log('\n=== 13. 多选 + 其他说明（Q13） ===');
  const q13 = form.sections[1].questions.find((q) => q.id === 'Q13');
  host.innerHTML = '';
  delete W.values.Q13;
  window.Forms.renderSection(host, form, [q13], W.values, { mode: 'edit', onChange: () => {} });
  t('Q13 渲染10个选项', document.querySelectorAll('#form-body .opt-row').length === 10, document.querySelectorAll('#form-body .opt-row').length);
  t('存在其他说明输入框', !!document.querySelector('#form-body .other-input'));
  const otherInp = document.querySelector('#form-body .other-input');
  t('其他输入框初始隐藏', otherInp.style.display === 'none', "'" + otherInp.style.display + "'");
  // 勾选含"请注明"的选项(index 7 = 第8项 其他亲属（请注明）)
  const rows13 = document.querySelectorAll('#form-body .opt-row');
  rows13[7].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await delay(40);
  t('勾选后有值', Array.isArray(W.values.Q13) && W.values.Q13.includes(8), JSON.stringify(W.values.Q13));
  t('勾选后其他框显示', document.querySelector('#form-body .other-input').style.display === '', "'" + document.querySelector('#form-body .other-input').style.display + "'");
  rows13[7].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await delay(40);
  t('取消勾选后值移除', W.values.Q13.length === 0, JSON.stringify(W.values.Q13));

  console.log('\n=== 14. 评分题（Q20） ===');
  const q20 = secQs.find((q) => q.id === 'Q20');
  host.innerHTML = '';
  window.Forms.renderSection(host, form, [q20], W.values, { mode: 'edit', onChange: () => {} });
  const ratingCells = document.querySelectorAll('#form-body .rating-cell');
  t('渲染5个评分格', ratingCells.length === 5, ratingCells.length);
  t('左右锚点文字', document.querySelectorAll('#form-body .rating-anchor').length === 2);
  ratingCells[4].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await delay(40);
  t('点击写入分值5', W.values.Q20 === 5, 'Q20=' + W.values.Q20);

  console.log('\n=== 15. 查看模式渲染（displayValue） ===');
  W.values.Q1 = 1;
  const dispQ1 = window.Forms.displayValue(form.sections[0].questions[0], W.values, 1);
  t('单选显示选项文本', dispQ1 === '男', dispQ1);
  const dispMulti = window.Forms.displayValue(q13, W.values, [1, 3]);
  t('多选显示文本拼接', dispMulti === '独居；成年儿子（及其配偶/子女）', dispMulti);
  const dispRating = window.Forms.displayValue(q20, W.values, 4);
  t('评分显示"4 分"', dispRating === '4 分', dispRating);
  const dispMatrix = window.Forms.displayValue(q39, W.values, { 0: 3, 1: 2 });
  t('矩阵显示行+第3项文本', dispMatrix.includes('您会因一些小事而烦恼吗？：有时'), dispMatrix.split('\n')[0]);
  t('矩阵显示行+第2项文本', dispMatrix.includes('您现在做事时是不是很难集中精力？：经常'), dispMatrix.split('\n')[1]);
  const dispGrid = window.Forms.displayValue(q19, W.values, [{ place: '都安县', in: '199003' }]);
  t('网格显示行号+内容', dispGrid.includes('#1') && dispGrid.includes('都安县') && dispGrid.includes('199003'), dispGrid);

  console.log('\n=== 16. 导出功能 ===');
  // 补一份完整问卷记录用于导出测试
  const W2 = { values: {} };
  form.meta.forEach((m) => { W2.values[m.id] = 'X'; });
  W2.values.Q1 = 1; W2.values.Q2 = '194003'; W2.values.Q3 = 1; W2.values.Q4 = 2;
  W2.values.Q22 = { 0: [1, 1, 1, 1], 4: [2] };
  W2.values.Q13 = [1, 8]; W2.values.Q13_other = '邻居';
  W2.values.Q19 = [{ place: '都安', in: '195003', urban: 1, out: '999999', reason: 6 }];
  const rec = {
    id: 'Q_TEST_1', type: 'questionnaire', formId: 'changshou_202607',
    title: '测试问卷 李某', village: '广西都安县xx村',
    data: JSON.parse(JSON.stringify(W2.values)),
    gps: { lat: 24.1, lng: 108.2, acc: 15, alt: 300, ts: Date.now() },
    createdAt: Date.now(), updatedAt: Date.now(), synced: false,
  };
  await DB.records.put(rec);

  const allRecs = await DB.records.all();
  const qRecs = allRecs.filter((r) => r.type === 'questionnaire');
  const csv = window.Exporter.buildQuestionnaireCSV(qRecs, form);
  t('问卷CSV有BOM头', csv.charCodeAt(0) === 0xFEFF);
  t('CSV含记录ID列', csv.includes('记录ID'));
  t('CSV含经纬度数据', csv.includes('108.2') && csv.includes('24.1'));
  t('CSV含Q1-L列头', csv.includes('Q1'));
  t('CSV含其他说明列', csv.includes('Q13_other'));
  t('CSV含采集地点列', csv.includes('采集地点'));
  t('CSV含村名', csv.includes('广西都安县xx村'));
  t('CSV含选项代码(非文本)', /,1,/.test(csv), 'Q1应存代码1');

  const codebook = window.Exporter.buildCodebookCSV(form);
  t('编码簿含BOM', codebook.charCodeAt(0) === 0xFEFF);
  t('编码簿含题号', codebook.includes('Q1') && codebook.includes('Q75'));
  t('编码簿含选项含义', codebook.includes('男') && codebook.includes('女'));
  t('编码簿含矩阵说明', codebook.includes('JSON对象'));
  t('编码簿含分组矩阵组名', codebook.includes('是否有病') && codebook.includes('影响日常生活'));

  const indexCsv = await window.Exporter.buildRecordsIndexCSV();
  t('记录清单含全部记录', indexCsv.includes('Q_TEST_1') && indexCsv.includes('note'));
  t('记录清单含类型列', indexCsv.includes('类型'));

  const backup = await window.Exporter.buildBackup();
  t('备份含records数组', Array.isArray(backup.records) && backup.records.length >= 3, backup.records.length);
  t('备份含media数组', Array.isArray(backup.media));
  t('备份含版本号', backup.schema === 1);
  t('备份含导出时间', !!backup.exportedAt);

  console.log('\n=== 17. 导入去重 ===');
  const r1 = await window.Exporter.importBackup(backup);
  t('重复导入全部跳过', r1.added === 0 && r1.skipped === backup.records.length, JSON.stringify(r1));
  const newBackup = JSON.parse(JSON.stringify(backup));
  newBackup.records = [Object.assign({}, backup.records[0], { id: 'NEW_1' })];
  newBackup.media = [];
  const r2 = await window.Exporter.importBackup(newBackup);
  t('新记录可导入', r2.added === 1, JSON.stringify(r2));

  console.log('\n=== 18. 记录列表渲染与筛选 ===');
  window.location.hash = '#/records';
  window.dispatchEvent(new window.Event('hashchange'));
  await delay(120);
  const items = document.querySelectorAll('#records-list .rec-item');
  t('列表渲染记录条目', items.length >= 4, 'got ' + items.length);
  t('条目含标题', document.querySelector('#records-list .rec-title') !== null);
  t('条目含同步状态点', document.querySelector('#records-list .rec-sync') !== null);
  // 筛选
  document.querySelector('#records-filters .chip[data-f="note"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await delay(80);
  const noteItems = document.querySelectorAll('#records-list .rec-item');
  // 注：第17组的 NEW_1 由 backup.records[0]（笔记）克隆而来，故笔记共2条 —— 正好验证导入生效
  t('筛选"笔记"只剩笔记类型', [...noteItems].every((el) => el.innerHTML.includes('📝')), 'got ' + noteItems.length + ' 条');
  t('笔记条数与数据一致', noteItems.length === (await DB.records.all()).filter((r) => r.type === 'note').length, 'got ' + noteItems.length);
  document.querySelector('#records-filters .chip[data-f="all"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await delay(80);
  t('回到"全部"', document.querySelectorAll('#records-list .rec-item').length >= 4);

  console.log('\n=== 19. 搜索功能 ===');
  const searchBox = document.querySelector('#records-search');
  searchBox.value = '坡纳';
  searchBox.dispatchEvent(new window.Event('input', { bubbles: true }));
  await delay(80);
  const found = document.querySelectorAll('#records-list .rec-item');
  t('搜索结果匹配', found.length >= 1, 'got ' + found.length);

  console.log('\n=== 20. 记录详情渲染 ===');
  window.location.hash = '#/record/Q_TEST_1';
  window.dispatchEvent(new window.Event('hashchange'));
  await delay(150);
  const detail = document.querySelector('#record-body');
  t('详情页显示标题', detail.innerHTML.includes('测试问卷'));
  t('详情页显示GPS', detail.innerHTML.includes('108.200000') || detail.innerHTML.includes('24.100000'));
  t('详情页渲染章节', detail.innerHTML.includes('个人基本情况'));
  t('详情页显示选项文本(非代码)', detail.innerHTML.includes('男'));
  t('详情页显示编辑按钮', document.querySelector('#record-edit-btn').style.display !== 'none');
  t('详情页显示删除按钮', !!document.querySelector('#record-del'));

  console.log('\n=== 21. 设置页 ===');
  window.location.hash = '#/me';
  window.dispatchEvent(new window.Event('hashchange'));
  await delay(150);
  t('设置页激活', document.querySelector('#page-me').classList.contains('active'));
  t('显示记录数', /\d+ 条/.test(document.querySelector('#me-records').textContent), document.querySelector('#me-records').textContent);
  t('显示瓦片数', document.querySelector('#me-tiles').textContent.includes('块'));
  t('显示存储用量', document.querySelector('#me-storage').textContent.includes('MB') || document.querySelector('#me-storage').textContent.includes('KB'), document.querySelector('#me-storage').textContent);
  t('有4个导出按钮', document.querySelectorAll('.export-btn').length === 4);
  t('有Key配置入口', !!document.querySelector('#tdt-key'));

  console.log('\n=== 22. 调查员信息持久化 ===');
  document.querySelector('#profile-interviewer').value = '张三';
  document.querySelector('#profile-village').value = '坡纳村';
  document.querySelector('#profile-save').click();
  await delay(120);
  const savedProfile = await DB.kv.get('profile', null);
  t('调查员信息已存KV', savedProfile && savedProfile.interviewer === '张三', JSON.stringify(savedProfile));
  t('工作村已存KV', savedProfile && savedProfile.village === '坡纳村');

  console.log('\n=== 23. 新问卷自动带入调查员信息 ===');
  await DB.kv.set('draft_changshou_202607', null);
  window.location.hash = '#/home';
  window.dispatchEvent(new window.Event('hashchange'));
  await delay(60);
  window.location.hash = '#/form/changshou_202607';
  window.dispatchEvent(new window.Event('hashchange'));
  await delay(150);
  const W3 = window.App.state.wizard;
  t('新问卷自动带入调查员', W3.values.interviewer === '张三', 'got ' + W3.values.interviewer);
  t('新问卷自动带入村名', W3.values.village === '坡纳村', 'got ' + W3.values.village);
  t('新问卷自动带入日期', /^\d{4}-\d{2}-\d{2}$/.test(W3.values.survey_date || ''), W3.values.survey_date);

  console.log('\n=== 24. 全量必填校验 ===');
  const fullCheck = window.Forms.validate(form, W3.values);
  t('空问卷校验不通过', fullCheck.ok === false);
  t('给出未填项数量', fullCheck.errors.length > 50, fullCheck.errors.length + ' 项');
  t('错误信息含题目标题', fullCheck.errors[0].msg.length > 3, fullCheck.errors[0].msg);

  console.log('\n=== 25. 草稿自动保存（真实点击触发） ===');
  // 用 App 真实的问卷渲染函数重建当前屏（跳到最后一段，保证有可点击选项）
  const renderFn = window.App && window.App.__renderWizardSection;
  t('App 暴露了 renderWizardSection（供测试/调试）', typeof renderFn === 'function');
  window.App.state.wizard.sectionIdx = 1;   // 第一部分「个人基本情况」含单选题
  if (typeof renderFn === 'function') renderFn();
  await delay(80);
  const draftRows = document.querySelectorAll('#form-body .opt-row');
  t('当前屏有可点击选项', draftRows.length > 0, draftRows.length + ' 个');
  t('当前屏为问卷渲染(非残留)', document.querySelectorAll('#form-body .q-card').length > 0, document.querySelectorAll('#form-body .q-card').length + ' 张');
  draftRows[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await delay(1400);
  const draft = await DB.kv.get('draft_changshou_202607', null);
  t('草稿已自动保存', !!draft, JSON.stringify(draft && { keys: Object.keys(draft.values).length, savedAt: !!draft.savedAt, sectionIdx: draft.sectionIdx }));
  t('草稿含已填题数', draft && Object.keys(draft.values).length >= 3, draft && Object.keys(draft.values).length);
  t('草稿记录了当前屏位置', draft && draft.sectionIdx === 1, draft && draft.sectionIdx);
  t('草稿含时间戳', draft && typeof draft.savedAt === 'number');
  t('草稿含刚才点击写入的值', draft && draft.values.Q1 === 1, draft && 'Q1=' + draft.values.Q1);

  console.log('\n=== 26. 离线能力（Service Worker 注册） ===');
  const swCode = fs.readFileSync(path.join(APP, 'sw.js'), 'utf8');
  t('SW 缓存应用外壳', swCode.includes('APP_SHELL'));
  t('SW 缓存 index.html', swCode.includes("'./index.html'"));
  t('SW 缓存全部JS模块', ['db.js', 'geo.js', 'media.js', 'maps.js', 'forms.js', 'export.js', 'app.js', 'questionnaire.js']
    .every((f) => swCode.includes(f)));
  t('SW 缓存图标', swCode.includes('icon-192.png') && swCode.includes('icon-maskable-512.png'));
  t('SW 排除跨域瓦片请求', swCode.includes('url.origin !== self.location.origin'));
  t('SW 有离线导航兜底', swCode.includes("e.request.mode === 'navigate'"));
  t('SW 有旧缓存清理', swCode.includes('caches.delete(k)'));

  const manifest = JSON.parse(fs.readFileSync(path.join(APP, 'manifest.webmanifest'), 'utf8'));
  t('manifest 名称正确', manifest.name === '西南科考采集v2.0', manifest.name);
  t('manifest standalone 显示', manifest.display === 'standalone');
  t('manifest 有192与512图标', manifest.icons.some((i) => i.sizes === '192x192') && manifest.icons.some((i) => i.sizes === '512x512'));
  t('manifest 有 maskable 图标', manifest.icons.some((i) => i.purpose === 'maskable'));
  t('manifest 中文语言', manifest.lang === 'zh-CN');

  console.log('\n=== 27. 地图合规性检查 ===');
  const mapsCode = fs.readFileSync(path.join(APP, 'js/maps.js'), 'utf8');
  t('使用天地图（合规源）', mapsCode.includes('tianditu.gov.cn'));
  t('Key 不写入源码（留空常量 + 构建时注入）',
    /const DEFAULT_TDT_KEY\s*=\s*''/.test(mapsCode) && !/['"][0-9a-f]{32}['"]/.test(mapsCode),
    'DEFAULT_TDT_KEY 已置空，且源码内无 32 位十六进制串');
  t('支持构建时注入 window.__TDT_KEY__', mapsCode.includes('__TDT_KEY__'));
  t('无违规境外地图源', !/google|openstreetmap|mapbox|bing\.com/i.test(mapsCode));
  t('提供政区图', mapsCode.includes("vec_w"));
  t('提供地形图', mapsCode.includes("ter_w"));
  t('提供影像图', mapsCode.includes("img_w"));
  t('使用 CGCS2000 兼容坐标(GPS原始)', !/gcj02|wgs84.*transform|bd09/i.test(mapsCode));

  console.log('\n=== 28. 天地图 Key 三态逻辑 ===');
  t('导出 getKey 方法', typeof window.Maps.getKey === 'function');
  t('导出 usingDefaultKey 方法', typeof window.Maps.usingDefaultKey === 'function');
  t('导出 DEFAULT_TDT_KEY 常量且为空', window.Maps.DEFAULT_TDT_KEY === '', JSON.stringify(window.Maps.DEFAULT_TDT_KEY));
  // 未自定义时 → 用注入的 Key
  await DB.kv.set('tdt_key', '');
  await window.Maps.setKey('');
  t('清空自定义后回落注入Key', window.Maps.hasKey() && window.Maps.usingDefaultKey() && window.Maps.getKey() === TEST_TDT_KEY, window.Maps.getKey());
  t('注入Key时不写回本机KV', (await DB.kv.get('tdt_key', '')) === '', JSON.stringify(await DB.kv.get('tdt_key', '')));
  // 自定义时 → 覆盖默认
  await window.Maps.setKey('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  t('自定义Key生效', window.Maps.getKey() === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  t('自定义Key已持久化', (await DB.kv.get('tdt_key', '')) === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  t('自定义时不标记为默认', !window.Maps.usingDefaultKey());
  // 恢复到默认，避免影响后续
  await window.Maps.setKey('');

  console.log('\n=========================');
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  fs.writeFileSync(path.join(__dirname, 'test_dom_result.json'),
    JSON.stringify({ pass, fail, failed: failedNames }, null, 2), 'utf8');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('\n测试执行异常:', e);
  fs.writeFileSync(path.join(__dirname, 'test_dom_result.json'),
    JSON.stringify({ pass, fail, failed: failedNames, error: String(e && e.stack || e) }, null, 2), 'utf8');
  process.exit(2);
});
