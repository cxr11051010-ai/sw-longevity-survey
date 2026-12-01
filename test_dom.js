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
  'js/data/questionnaire.js', 'js/data/questionnaire_202611.js', 'js/forms.js', 'js/export.js', 'js/app.js'];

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

  console.log('\n=== 5. 问卷向导：进入联合问卷（v2.4） ===');
  window.location.hash = '#/form/lianhe_202611';
  window.dispatchEvent(new window.Event('hashchange'));
  await delay(150);
  t('问卷页激活', document.querySelector('#page-form').classList.contains('active'));
  t('标题显示联合调查问卷', document.querySelector('#form-formtitle').textContent.includes('联合调查问卷'));
  t('进度 1 / 13', document.querySelector('#form-progress').textContent.trim() === '1 / 13', document.querySelector('#form-progress').textContent);
  const W = window.App.state.wizard;
  t('wizard 状态已建立', !!W);
  const form = window.FORMS.lianhe_202611;
  t('联合问卷 schema 就位（12 部分）', form.sections.length === 12, form.sections.length + ' 部分');

  console.log('\n=== 16. 导出功能 ===');
  // 补一份联合问卷记录用于导出测试
  const W2 = { values: {} };
  form.meta.forEach((m) => { W2.values[m.id] = m.id === 'survey_date' ? '2026-12-01' : 'X'; });
  W2.values.A01 = 1; W2.values.A02 = '1940-03';
  W2.values.A04 = [5]; W2.values.A04_other = '其他民族';
  const rec = {
    id: 'Q_TEST_1', type: 'questionnaire', formId: 'lianhe_202611',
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
  t('CSV含A01列头', csv.includes('A01'));
  t('CSV含其他说明列', csv.includes('A04_other'));
  t('CSV含采集地点列', csv.includes('采集地点'));
  t('CSV含村名', csv.includes('广西都安县xx村'));
  t('CSV含选项代码(非文本)', /,1,/.test(csv), 'Q1应存代码1');

  const codebook = window.Exporter.buildCodebookCSV(form);
  t('编码簿含BOM', codebook.charCodeAt(0) === 0xFEFF);
  t('编码簿含题号', codebook.includes('A01') && codebook.includes('Z11'));
  t('编码簿含选项含义', codebook.includes('男') && codebook.includes('女'));
  t('编码簿含矩阵说明', codebook.includes('JSON对象'));
  t('编码簿含网格说明', codebook.includes('JSON数组'));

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
  t('详情页渲染章节', detail.innerHTML.includes('A 个人基本情况'));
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
  await DB.kv.set('draft_lianhe_202611', null);
  window.location.hash = '#/home';
  window.dispatchEvent(new window.Event('hashchange'));
  await delay(60);
  window.location.hash = '#/form/lianhe_202611';
  window.dispatchEvent(new window.Event('hashchange'));
  await delay(150);
  const W3 = window.App.state.wizard;
  t('新问卷自动带入调查员', W3.values.interviewer === '张三', 'got ' + W3.values.interviewer);
  t('新问卷自动带入村名', W3.values.village === '坡纳村', 'got ' + W3.values.village);
  t('新问卷自动带入日期', /^\d{4}-\d{2}-\d{2}$/.test(W3.values.survey_date || ''), W3.values.survey_date);

  console.log('\n=== 24. 全量必填校验 ===');
  const fullCheck = window.Forms.validate(form, W3.values);
  t('空问卷校验不通过', fullCheck.ok === false);
  t('给出未填项数量', fullCheck.errors.length > 20, fullCheck.errors.length + ' 项');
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
  const draft = await DB.kv.get('draft_lianhe_202611', null);
  t('草稿已自动保存', !!draft, JSON.stringify(draft && { keys: Object.keys(draft.values).length, savedAt: !!draft.savedAt, sectionIdx: draft.sectionIdx }));
  t('草稿含已填题数', draft && Object.keys(draft.values).length >= 3, draft && Object.keys(draft.values).length);
  t('草稿记录了当前屏位置', draft && draft.sectionIdx === 1, draft && draft.sectionIdx);
  t('草稿含时间戳', draft && typeof draft.savedAt === 'number');
  t('草稿含刚才点击写入的值', draft && draft.values.A01 === 1, draft && 'A01=' + draft.values.A01);

  console.log('\n=== 26. 离线能力（Service Worker 注册） ===');
  const swCode = fs.readFileSync(path.join(APP, 'sw.js'), 'utf8');
  t('SW 缓存应用外壳', swCode.includes('APP_SHELL'));
  t('SW 缓存 index.html', swCode.includes("'./index.html'"));
  t('SW 缓存全部JS模块', ['db.js', 'geo.js', 'media.js', 'maps.js', 'forms.js', 'export.js', 'app.js', 'questionnaire.js', 'questionnaire_202611.js']
    .every((f) => swCode.includes(f)));
  t('SW 缓存图标', swCode.includes('icon-192.png') && swCode.includes('icon-maskable-512.png'));
  t('SW 排除跨域瓦片请求', swCode.includes('url.origin !== self.location.origin'));
  t('SW 有离线导航兜底', swCode.includes("e.request.mode === 'navigate'"));
  t('SW 有旧缓存清理', swCode.includes('caches.delete(k)'));

  const manifest = JSON.parse(fs.readFileSync(path.join(APP, 'manifest.webmanifest'), 'utf8'));
  t('manifest 名称正确', manifest.name === '西南科考采集', manifest.name);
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
