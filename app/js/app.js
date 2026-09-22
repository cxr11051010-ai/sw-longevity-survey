/* ============================================================
 * app.js — 应用主控（路由 / 页面 / 业务流程）
 * ============================================================ */
'use strict';

const App = (() => {
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];

  const state = {
    profile: { interviewer: '', org: '', county: '', township: '', village: '' },
    serverUrl: '',
    mapInited: false,
    wizard: null,          // {formId, values, sectionIdx, recordId, isEdit}
    installEvt: null,
    recordsCache: [],
    track: { recording: false, points: [], startTime: 0, lastSaveTs: 0, timerId: null },
  };

  /* ---------------- 工具 ---------------- */
  function toast(msg, ms = 2200) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('show'), ms);
  }

  function uid(prefix = 'R') {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function fmtTime(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  const TYPE_META = {
    questionnaire: { name: '问卷', icon: '📋' },
    note: { name: '笔记', icon: '📝' },
    photo: { name: '照片', icon: '📷' },
    audio: { name: '语音', icon: '🎙️' },
    waypoint: { name: '样点', icon: '📍' },
    track: { name: '轨迹', icon: '🧭' },
  };

  async function loadProfile() {
    state.profile = await DB.kv.get('profile', state.profile);
    state.serverUrl = await DB.kv.get('serverUrl', '');
    $('#profile-interviewer').value = state.profile.interviewer || '';
    $('#profile-org').value = state.profile.org || '';
    $('#profile-county').value = state.profile.county || '';
    $('#profile-township').value = state.profile.township || '';
    $('#profile-village').value = state.profile.village || '';
    $('#server-url').value = state.serverUrl || '';
  }

  async function saveProfile() {
    state.profile = {
      interviewer: $('#profile-interviewer').value.trim(),
      org: $('#profile-org').value.trim(),
      county: $('#profile-county').value.trim(),
      township: $('#profile-township').value.trim(),
      village: $('#profile-village').value.trim(),
    };
    await DB.kv.set('profile', state.profile);
    state.serverUrl = $('#server-url').value.trim();
    await DB.kv.set('serverUrl', state.serverUrl);
    toast('已保存');
  }

  /* ---------------- 路由 ---------------- */
  const ROUTES = {
    home: { el: '#page-home', title: '工作台', tab: true },
    map: { el: '#page-map', title: '地图与定位', tab: true },
    records: { el: '#page-records', title: '采集记录', tab: true },
    me: { el: '#page-me', title: '设置与数据', tab: true },
    form: { el: '#page-form', title: '问卷调查' },
    record: { el: '#page-record', title: '记录详情' },
    note: { el: '#page-note', title: '文字笔记' },
    photo: { el: '#page-photo', title: '照片采集' },
    audio: { el: '#page-audio', title: '语音采集' },
    waypoint: { el: '#page-waypoint', title: '标记样点' },
  };

  function navigate(hash) { location.hash = hash; }

  function parseRoute() {
    const h = location.hash.replace(/^#\/?/, '') || 'home';
    const parts = h.split('/');
    return { name: parts[0], args: parts.slice(1) };
  }

  function renderRoute() {
    const r = parseRoute();
    const route = ROUTES[r.name] || ROUTES.home;
    $$('.page').forEach((p) => p.classList.remove('active'));
    $(route.el).classList.add('active');
    $('#app').classList.toggle('subpage', !route.tab);
    $('#page-title').textContent = route.title;
    $$('.tabbar .tab').forEach((t) => t.classList.toggle('active', t.dataset.route === r.name));
    window.scrollTo(0, 0);

    switch (r.name) {
      case 'map': enterMap(); break;
      case 'records': renderRecordsList(); break;
      case 'form': enterForm(r.args); break;
      case 'record': renderRecordDetail(r.args[0]); break;
      case 'note': prepCapturePage('note'); break;
      case 'photo': prepCapturePage('photo'); break;
      case 'audio': prepAudio(); break;
      case 'waypoint': prepWaypoint(); break;
      case 'me': renderMe(); break;
      case 'home': renderHome(); break;
    }
  }

  /* ---------------- 工作台 ---------------- */
  async function renderHome() {
    // GPS 卡片
    updateGpsCard();
    // 统计
    const recs = await DB.records.all();
    state.recordsCache = recs;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const todayCount = recs.filter((r) => r.createdAt >= today.getTime()).length;
    const unsynced = recs.filter((r) => !r.synced).length;
    $('#stat-today').textContent = todayCount;
    $('#stat-total').textContent = recs.length;
    $('#stat-unsynced').textContent = unsynced;
    const est = await DB.storageEstimate();
    $('#stat-storage').textContent = Media.humanSize(est.usage);
    // 当前村
    $('#home-village').textContent = state.profile.village
      ? `${state.profile.county || ''}${state.profile.township || ''}${state.profile.village || ''}`.trim()
      : '未设置（请在“我的”中填写）';
    // 安装横幅
    $('#install-banner').style.display = state.installEvt ? '' : 'none';
    // 在线状态
    updateOnlineBadge();
    // 顶部大标题日期与全部记录数
    const now = new Date();
    const month = now.getMonth() + 1;
    const date = now.getDate();
    const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()];
    $('#home-date').textContent = `${month}月${date}日 · ${week}`;
    const allCount = $('#all-count');
    if (allCount) allCount.textContent = recs.length;
  }

  function updateOnlineBadge() {
    const badge = $('#net-badge');
    const on = navigator.onLine;
    badge.textContent = on ? '在线' : '离线（数据保存在本机）';
    badge.className = 'net-badge ' + (on ? 'on' : 'off');
  }

  function updateGpsCard() {
    const s = Geo.status();
    const p = s.last;
    const box = $('#gps-card');
    if (p) {
      box.classList.remove('no-fix', 'perm-warn', 'perm-err');
      $('#gps-coords').textContent = `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`;
      $('#gps-acc').textContent = `精度 ±${Math.round(p.acc)} m` + (p.alt != null ? ` · 海拔 ${Math.round(p.alt)} m` : '');
      $('#gps-time').textContent = '更新于 ' + new Date(p.ts).toLocaleTimeString('zh-CN');
      $('#gps-dms').textContent = Geo.fmtDMS(p.lat, true) + ' ' + Geo.fmtDMS(p.lng, false);
    } else {
      box.classList.add('no-fix');
      const blocked = s.perm === Geo.PERM.DENIED || s.perm === Geo.PERM.UNSUPPORTED || s.perm === Geo.PERM.INSECURE;
      box.classList.toggle('perm-warn', s.perm === Geo.PERM.PROMPT);
      box.classList.toggle('perm-err', blocked);
      $('#gps-coords').textContent = gpsHeadline(s);
      $('#gps-acc').textContent = s.hint || '';
      $('#gps-time').textContent = '';
      $('#gps-dms').textContent = '';
    }
    // 权限提示条：未授权/被拒绝/环境不支持时出现
    const permBox = $('#gps-perm');
    if (permBox) {
      permBox.style.display = s.needAction ? '' : 'none';
      $('#gps-perm-text').textContent = s.hint;
      $('#gps-perm-btn').textContent = s.perm === Geo.PERM.DENIED ? '去授权 / 我已开启' : '开启定位';
    }
  }

  /** 无定位时卡片主标题 */
  function gpsHeadline(s) {
    switch (s.perm) {
      case Geo.PERM.DENIED: return '定位权限未开启';
      case Geo.PERM.UNSUPPORTED: return '此设备不支持定位';
      case Geo.PERM.INSECURE: return '需用 https 网址打开';
      case Geo.PERM.PROMPT: return '等待授权定位';
      default: return '正在搜索卫星…';
    }
  }

  /** 采集页顶部迷你GPS条 */
  function updateMiniGps(textEl) {
    if (!textEl) return;
    const s = Geo.status();
    const row = textEl.closest('.gps-mini');
    textEl.textContent = s.last ? Geo.fmtPos(s.last) : (s.hint || 'GPS定位中…');
    if (row) {
      row.classList.toggle('perm-warn', s.needAction);
      const btn = row.querySelector('[data-gps-ask]');
      if (btn) btn.style.display = s.needAction ? '' : 'none';
    }
  }

  function updateAllGpsUI() {
    if ($('#page-home').classList.contains('active')) updateGpsCard();
    if ($('#page-waypoint').classList.contains('active')) refreshWaypointGps();
    if ($('#page-note').classList.contains('active')) updateMiniGps($('#note-gps'));
    if ($('#page-photo').classList.contains('active')) updateMiniGps($('#photo-gps'));
    if ($('#page-audio').classList.contains('active')) updateMiniGps($('#audio-gps'));
    if ($('#page-me').classList.contains('active')) renderGpsPanel();
    updateMapGpsWarn();
  }

  /** 地图页：定位权限未就绪时给出提示条 */
  function updateMapGpsWarn() {
    const box = $('#map-gps-warn');
    if (!box) return;
    const s = Geo.status();
    const show = !s.last && s.needAction;
    box.style.display = show ? '' : 'none';
    if (show) {
      $('#map-gps-warn-text').textContent = s.hint;
      $('#map-gps-warn-btn').textContent = s.perm === Geo.PERM.DENIED ? '去授权' : '开启定位';
    }
  }

  /** 「我的」页定位状态面板 */
  function renderGpsPanel() {
    const s = Geo.status();
    const label = {
      [Geo.PERM.GRANTED]: '✓ 已授权',
      [Geo.PERM.PROMPT]: '未询问（可点下方按钮申请）',
      [Geo.PERM.DENIED]: '✗ 已拒绝（需去设置里改）',
      [Geo.PERM.UNSUPPORTED]: '✗ 设备/浏览器不支持',
      [Geo.PERM.INSECURE]: '✗ 非 HTTPS 环境，浏览器禁用定位',
      [Geo.PERM.UNKNOWN]: '检查中…',
    }[s.perm] || s.perm;
    const el = $('#me-gps-perm');
    if (el) {
      el.textContent = label;
      el.style.color = s.perm === Geo.PERM.GRANTED ? 'var(--accent-mint)'
        : s.needAction ? '#ffe9a8' : 'var(--danger)';
    }
    const hint = $('#me-gps-hint');
    if (hint) hint.textContent = s.hint || '定位正常。';
    const pos = $('#me-gps-pos');
    if (pos) {
      pos.textContent = s.last
        ? `最近定位：${Geo.fmtPos(s.last)} · ${new Date(s.last.ts).toLocaleTimeString('zh-CN')}${s.watching ? ' · 持续定位中' : ''}`
        : '最近定位：尚未获得';
    }
    const ask = $('#me-gps-ask');
    if (ask) ask.textContent = s.perm === Geo.PERM.DENIED ? '我已去设置开启，重试' : '请求定位权限';
  }

  /** 统一的「申请定位权限」入口，带结果反馈 */
  async function askGpsPermission() {
    const s = await Geo.request();
    if (s.perm === Geo.PERM.DENIED) toast('定位被拒绝：' + (s.hint || ''), 4200);
    else if (s.last) toast(`定位成功：${Geo.fmtPos(s.last)}`);
    else toast(s.hint || '已授权，正在搜索卫星…', 3200);
    updateAllGpsUI();
  }

  async function retryGps() {
    const s = await Geo.retry();
    if (s.perm === Geo.PERM.DENIED || s.perm === Geo.PERM.UNSUPPORTED || s.perm === Geo.PERM.INSECURE) {
      toast(s.hint, 4200);
    } else if (s.last) {
      toast(`定位已更新：${Geo.fmtPos(s.last)}`);
    } else {
      toast('正在重新定位…', 2600);
    }
    updateAllGpsUI();
  }

  /* ---------------- 地图页 ---------------- */
  async function enterMap() {
    if (!state.mapInited) {
      await Maps.init($('#map-div'), {});
      state.mapInited = true;
      Maps.refreshMarkers(state.recordsCache, (r) => navigate('#/record/' + r.id));
      Geo.onChange((pos) => { Maps.updateGps(pos, false); });
    }
    setTimeout(() => Maps.getMap().invalidateSize(), 60);
    Maps.refreshMarkers(state.recordsCache, (r) => navigate('#/record/' + r.id));
    if (Geo.last) Maps.updateGps(Geo.last, false);
    Maps.refreshTrack(state.track.recording ? state.track.points : null);
    $('#map-key-warn').style.display = Maps.hasKey() ? 'none' : '';
    updateMapGpsWarn();
    $$('.basemap-chip').forEach((c) => c.classList.toggle('active', c.dataset.kind === Maps.getCurrentKind()));
    updateTrackUI();
  }

  function updateTrackUI() {
    const btn = $('#track-btn');
    btn.textContent = state.track.recording ? `⏹ 结束轨迹（${Media.fmtDuration(trackElapsed())}）` : '⏺ 记录轨迹';
    btn.classList.toggle('recording', state.track.recording);
  }

  function trackElapsed() { return Math.round((Date.now() - state.track.startTime) / 1000); }

  function startTrack() {
    if (!Geo.last) { toast(Geo.hint || '尚未获得GPS定位，请稍候', 3200); return; }
    state.track.recording = true;
    state.track.points = [{ lat: Geo.last.lat, lng: Geo.last.lng, t: Date.now(), acc: Geo.last.acc }];
    state.track.startTime = Date.now();
    state.track.lastSaveTs = Date.now();
    Geo.onChange((p) => {
      if (!state.track.recording) return;
      const lastP = state.track.points[state.track.points.length - 1];
      const moved = Geo.distance({ lat: lastP.lat, lng: lastP.lng }, p);
      if (moved > 3 || Date.now() - state.track.lastSaveTs > 15000) {
        state.track.points.push({ lat: p.lat, lng: p.lng, t: Date.now(), acc: p.acc });
        state.track.lastSaveTs = Date.now();
        Maps.refreshTrack(state.track.points);
      }
    });
    state.track.timerId = setInterval(updateTrackUI, 1000);
    Maps.refreshTrack(state.track.points);
    updateTrackUI();
    toast('开始记录轨迹');
  }

  async function stopTrack() {
    if (!state.track.recording) return;
    state.track.recording = false;
    clearInterval(state.track.timerId);
    const pts = state.track.points;
    const duration = Math.round((Date.now() - state.track.startTime) / 1000);
    let dist = 0;
    for (let i = 1; i < pts.length; i++) dist += Geo.distance(pts[i - 1], pts[i]);
    if (pts.length < 2) {
      toast('轨迹点太少，未保存');
      Maps.refreshTrack(null);
      updateTrackUI();
      return;
    }
    const rec = {
      id: uid(),
      type: 'track',
      title: `轨迹 ${new Date().toLocaleDateString('zh-CN')} ${Media.fmtDuration(duration)} / ${(dist / 1000).toFixed(2)}km`,
      village: state.profile.village || '',
      data: { points: pts, distance: Math.round(dist), duration },
      gps: { lat: pts[0].lat, lng: pts[0].lng, acc: pts[0].acc || null, alt: null, ts: pts[0].t },
      createdAt: Date.now(), updatedAt: Date.now(), synced: false,
    };
    await DB.records.put(rec);
    Maps.refreshTrack(null);
    updateTrackUI();
    toast(`轨迹已保存：${(dist / 1000).toFixed(2)} km`);
  }

  /* ---------------- 离线地图管理 ---------------- */
  const PRESETS = [
    { name: '当前视野', getBbox: () => Maps.getBBox() },
    { name: '桂东北·漓江-桂江-贺江流域', bbox: { west: 110.0, east: 112.3, south: 23.6, north: 26.0 } },
    { name: '桂西北·都阳山-红水河流域', bbox: { west: 105.6, east: 108.4, south: 23.3, north: 25.4 } },
    { name: '桂东·黔江-浔江-西江流域', bbox: { west: 108.5, east: 111.2, south: 22.6, north: 24.6 } },
    { name: '桂西南·左江-右江流域', bbox: { west: 104.6, east: 108.3, south: 21.6, north: 24.1 } },
    { name: '环北部湾区（南北钦防）', bbox: { west: 107.8, east: 110.2, south: 20.9, north: 22.7 } },
    { name: '广西壮族自治区全域', bbox: { west: 104.4, east: 112.3, south: 20.4, north: 26.6 } },
  ];

  function offlinePanelHTML() {
    return `
      <div class="panel" id="offline-panel">
        <div class="panel-head"><b>离线地图管理</b><button class="panel-close" id="offline-close">✕</button></div>
        <div class="panel-body">
          <div class="field"><label>选择区域</label>
            <select id="offline-preset">${PRESETS.map((p, i) => `<option value="${i}">${esc(p.name)}</option>`).join('')}</select>
          </div>
          <div class="two-col">
            <div class="field"><label>最小层级</label>
              <select id="offline-zmin">${[4,5,6,7,8,9,10,11,12].map((z) => `<option value="${z}" ${z === 7 ? 'selected' : ''}>${z}</option>`).join('')}</select>
            </div>
            <div class="field"><label>最大层级</label>
              <select id="offline-zmax">${[9,10,11,12,13,14,15,16,17].map((z) => `<option value="${z}" ${z === 13 ? 'selected' : ''}>${z}</option>`).join('')}</select>
            </div>
          </div>
          <div class="hint">提示：区域越大、层级越高，瓦片越多。全村级详查建议先下载流域级 4-11 级，再对工作村用“当前视野”下载 12-15 级。</div>
          <div id="offline-estimate" class="estimate"></div>
          <div class="btn-row">
            <button class="btn btn-primary" id="offline-start">开始下载</button>
            <button class="btn btn-danger" id="offline-cancel" style="display:none">取消</button>
          </div>
          <div class="progress-wrap" id="offline-progress-wrap" style="display:none">
            <div class="progress"><div class="progress-bar" id="offline-bar"></div></div>
            <div class="progress-text" id="offline-text"></div>
          </div>
          <div class="divider"></div>
          <button class="btn btn-outline" id="tiles-clear">清除全部离线瓦片</button>
        </div>
      </div>`;
  }

  function bindOfflinePanel() {
    const wrap = $('#map-panel-host');
    wrap.innerHTML = offlinePanelHTML();
    $('#offline-close').onclick = () => { wrap.innerHTML = ''; Maps.disableDrawRect(); };
    const updateEstimate = () => {
      const preset = PRESETS[Number($('#offline-preset').value)];
      const zmin = Number($('#offline-zmin').value);
      const zmax = Number($('#offline-zmax').value);
      let bbox = null;
      try { bbox = preset.bbox || preset.getBbox(); } catch (e) { /* map未就绪 */ }
      if (!bbox) { $('#offline-estimate').textContent = '请先打开地图'; return; }
      const n = Maps.estimateTiles(bbox, zmin, zmax, 2);
      $('#offline-estimate').innerHTML = `预计下载 <b>${n.toLocaleString()}</b> 个瓦片（底图+注记两层）` +
        (n > 30000 ? '<br><span class="warn-text">⚠ 数量较大，建议缩小范围或降低最大层级</span>' : '');
    };
    $('#offline-preset').onchange = updateEstimate;
    $('#offline-zmin').onchange = updateEstimate;
    $('#offline-zmax').onchange = updateEstimate;
    updateEstimate();
    $('#offline-start').onclick = async () => {
      const preset = PRESETS[Number($('#offline-preset').value)];
      const zmin = Number($('#offline-zmin').value);
      const zmax = Number($('#offline-zmax').value);
      let bbox = preset.bbox || preset.getBbox();
      if (!Maps.hasKey()) { toast('请先在“我的-天地图Key”中配置'); return; }
      if (!confirm(`确认下载该区域 z${zmin}-z${zmax} 瓦片？请保持App前台运行。`)) return;
      $('#offline-progress-wrap').style.display = '';
      $('#offline-cancel').style.display = '';
      $('#offline-start').disabled = true;
      try {
        await Maps.downloadArea(bbox, zmin, zmax, ['vec', 'ter', 'img'], (p) => {
          const pct = p.total ? Math.round(p.done / p.total * 100) : 0;
          $('#offline-bar').style.width = pct + '%';
          $('#offline-text').textContent = `${p.done}/${p.total}（${pct}%）失败:${p.fail}`;
        });
        toast('离线瓦片下载完成');
      } catch (e) {
        toast('下载失败：' + e.message);
      } finally {
        $('#offline-start').disabled = false;
        $('#offline-cancel').style.display = 'none';
      }
    };
    $('#offline-cancel').onclick = () => { Maps.cancelDownload(); $('#offline-cancel').style.display = 'none'; };
    $('#tiles-clear').onclick = async () => {
      if (!confirm('确定清除全部离线瓦片？')) return;
      await DB.tiles.clear();
      toast('已清除');
    };
  }

  /* ---------------- 记录列表 ---------------- */
  let recordFilter = 'all';
  let recordSearch = '';

  async function renderRecordsList() {
    const recs = await DB.records.all();
    state.recordsCache = recs;
    const list = $('#records-list');
    let filtered = recs.slice().sort((a, b) => b.createdAt - a.createdAt);
    if (recordFilter !== 'all') filtered = filtered.filter((r) => r.type === recordFilter);
    if (recordSearch) filtered = filtered.filter((r) => (r.village || '').includes(recordSearch) || (r.title || '').includes(recordSearch));
    $$('#records-filters .chip').forEach((c) => c.classList.toggle('active', c.dataset.f === recordFilter));
    if (!filtered.length) {
      list.innerHTML = '<div class="empty">暂无记录<br><span class="empty-sub">回到工作台开始采集吧</span></div>';
      return;
    }
    list.innerHTML = filtered.map((r) => {
      const tm = TYPE_META[r.type] || TYPE_META.note;
      return `<div class="rec-item" data-id="${r.id}">
        <div class="rec-icon" style="background:${(Maps.TYPE_STYLE[r.type] || Maps.TYPE_STYLE.note).color}">${tm.icon}</div>
        <div class="rec-main">
          <div class="rec-title">${esc(r.title || tm.name)}</div>
          <div class="rec-sub">${esc(r.village || '')} · ${fmtTime(r.createdAt)}${r.gps ? ' · 📍' : ''}</div>
        </div>
        <div class="rec-sync ${r.synced ? 'ok' : ''}" title="${r.synced ? '已同步' : '未同步'}"></div>
      </div>`;
    }).join('');
    list.querySelectorAll('.rec-item').forEach((item) => {
      item.onclick = () => navigate('#/record/' + item.dataset.id);
    });
  }

  /* ---------------- 记录详情 ---------------- */
  async function renderRecordDetail(id) {
    const r = await DB.records.get(id);
    const box = $('#record-body');
    if (!r) { box.innerHTML = '<div class="empty">记录不存在</div>'; return; }
    state.currentRecord = r;
    const tm = TYPE_META[r.type] || TYPE_META.note;
    let body = `<div class="detail-head">
      <span class="rec-icon big" style="background:${(Maps.TYPE_STYLE[r.type] || Maps.TYPE_STYLE.note).color}">${tm.icon}</span>
      <div><div class="detail-title">${esc(r.title || '')}</div>
      <div class="detail-sub">${tm.name} · ${fmtTime(r.createdAt)} · ${r.synced ? '已同步' : '未同步'}</div></div>
    </div>`;
    if (r.gps) {
      body += `<div class="detail-gps">📍 ${r.gps.lat.toFixed(6)}, ${r.gps.lng.toFixed(6)}（±${Math.round(r.gps.acc || 0)}m）${r.gps.alt != null ? ` · 海拔${Math.round(r.gps.alt)}m` : ''}</div>`;
    }

    if (r.type === 'questionnaire') {
      const form = FORMS[r.formId] || ACTIVE_FORM;
      const values = Object.assign({}, r.data);
      // 预填附件照片
      const mediaList = await DB.media.byRecord(r.id);
      for (const m of mediaList) {
        if (m.qid) {
          values[m.qid + '_photo'] = await Media.blobToDataURL(m.blob);
        }
      }
      // 调查信息
      const metaBox = document.createElement('div');
      Forms.renderSection(metaBox, form, form.meta, values, { mode: 'view' });
      body += `<h3 class="detail-sec">调查信息</h3>` + metaBox.innerHTML;
      for (const sec of form.sections) {
        const secBox = document.createElement('div');
        Forms.renderSection(secBox, form, sec.questions, values, { mode: 'view' });
        body += `<h3 class="detail-sec">${esc(sec.title)}</h3>` + secBox.innerHTML;
      }
    } else if (r.type === 'note') {
      body += `<div class="detail-note">${esc(r.data.text || '').replace(/\n/g, '<br>')}</div>`;
    } else if (r.type === 'photo') {
      const mediaList = await DB.media.byRecord(r.id);
      for (const m of mediaList) {
        const url = URL.createObjectURL(m.blob);
        body += `<img class="detail-photo" src="${url}" alt="${esc(m.name || '')}">`;
      }
      if (r.data.caption) body += `<div class="detail-note">${esc(r.data.caption)}</div>`;
    } else if (r.type === 'audio') {
      const mediaList = await DB.media.byRecord(r.id);
      for (const m of mediaList) {
        const url = URL.createObjectURL(m.blob);
        body += `<audio controls src="${url}" class="detail-audio"></audio>`;
      }
      if (r.data.caption) body += `<div class="detail-note">${esc(r.data.caption)}</div>`;
      if (r.data.duration) body += `<div class="hint">时长 ${Media.fmtDuration(r.data.duration)}</div>`;
    } else if (r.type === 'waypoint') {
      body += `<div class="detail-note"><b>${esc(r.data.wname || '')}</b>（${esc(r.data.wtype || '样点')}）<br>${esc(r.data.note || '')}</div>`;
    } else if (r.type === 'track') {
      const km = ((r.data.distance || 0) / 1000).toFixed(2);
      body += `<div class="detail-note">轨迹点数 ${r.data.points.length} · 距离 ${km} km · 时长 ${Media.fmtDuration(r.data.duration || 0)}</div>`;
      const pts = r.data.points.map((p) => [p.lat, p.lng]);
      body += `<div id="detail-mini-map" style="height:220px;border-radius:12px"></div>`;
    }
    box.innerHTML = body;
    $('#record-actions').style.display = '';
    $('#record-edit-btn').style.display = r.type === 'questionnaire' ? '' : 'none';

    if (r.type === 'track' && r.data.points.length >= 2 && Maps.hasKey()) {
      const mini = L.map('detail-mini-map', { zoomControl: false, attributionControl: false });
      const conf = Maps.LAYERS.vec;
      // 迷你地图直接在线加载（详情查看通常在有网环境）
      if (navigator.onLine && Maps.hasKey()) {
        const key = Maps.getKey();
        L.tileLayer(`https://t0.tianditu.gov.cn/DataServer?T=vec_w&x={x}&y={y}&l={z}&tk=${key}`, { maxZoom: 18 }).addTo(mini);
        L.tileLayer(`https://t0.tianditu.gov.cn/DataServer?T=cva_w&x={x}&y={y}&l={z}&tk=${key}`, { maxZoom: 18 }).addTo(mini);
      }
      L.polyline(pts, { color: '#C62828', weight: 4 }).addTo(mini);
      mini.fitBounds(L.latLngBounds(pts).pad(0.2));
    }
  }

  async function deleteCurrentRecord() {
    const r = state.currentRecord;
    if (!r) return;
    if (!confirm(`确定删除该记录？\n${r.title || r.id}\n\n⚠ 删除后不可恢复，建议先导出备份。`)) return;
    const meds = await DB.media.byRecord(r.id);
    for (const m of meds) await DB.media.del(m.id);
    await DB.records.del(r.id);
    toast('已删除');
    navigate('#/records');
  }

  function exportCurrentRecord() {
    const r = state.currentRecord;
    if (!r) return;
    const blob = new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' });
    Exporter.downloadFile(`${r.id}.json`, blob);
  }

  /* ---------------- 问卷向导 ---------------- */
  function formSectionQuestions(form, idx) {
    if (idx === 0) return form.meta.map((m) => Object.assign({}, m, { required: m.required }));
    return form.sections[idx - 1].questions;
  }
  function formSectionTitle(form, idx) {
    return idx === 0 ? '调查信息' : `${['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'][idx - 1] || idx}、${form.sections[idx - 1].title}`;
  }

  async function enterForm(args) {
    const formId = args[0] || ACTIVE_FORM_ID;
    const form = FORMS[formId];
    if (!form) { toast('未找到该表单'); navigate('#/home'); return; }
    const editId = args[1] === 'edit' ? args[2] : null;
    $('#form-formtitle').textContent = form.title + '（' + form.version + '版）';

    if (editId) {
      const rec = await DB.records.get(editId);
      if (!rec) { toast('记录不存在'); navigate('#/records'); return; }
      const values = Object.assign({}, rec.data);
      const mediaList = await DB.media.byRecord(rec.id);
      for (const m of mediaList) {
        if (m.qid) values[m.qid + '_photo'] = await Media.blobToDataURL(m.blob);
      }
      state.wizard = { formId, values, sectionIdx: 0, recordId: rec.id, isEdit: true };
    } else {
      // 草稿恢复
      const draft = await DB.kv.get('draft_' + formId, null);
      const values = {};
      prefillMetaDefaults(values);
      if (draft && draft.values && Object.keys(draft.values).length > 1) {
        if (confirm(`检测到 ${fmtTime(draft.savedAt)} 保存的未完成草稿，是否恢复？\n（取消则重新开始）`)) {
          Object.assign(values, draft.values);
          state.wizard = { formId, values, sectionIdx: draft.sectionIdx || 0, recordId: null, isEdit: false };
          renderWizardSection();
          return;
        }
        await DB.kv.set('draft_' + formId, null);
      }
      state.wizard = { formId, values, sectionIdx: 0, recordId: null, isEdit: false };
    }
    renderWizardSection();
  }

  function prefillMetaDefaults(values) {
    const form = ACTIVE_FORM;
    const p = state.profile;
    (form.meta || []).forEach((m) => {
      if (m.defaultFrom === 'county' && p.county) values[m.id] = p.county;
      if (m.defaultFrom === 'township' && p.township) values[m.id] = p.township;
      if (m.defaultFrom === 'village' && p.village) values[m.id] = p.village;
      if (m.defaultFrom === 'interviewer' && p.interviewer) values[m.id] = p.interviewer;
      if (m.defaultFrom === 'today') values[m.id] = new Date().toISOString().slice(0, 10);
    });
  }

  let draftTimer = null;
  function scheduleDraftSave() {
    if (!state.wizard || state.wizard.isEdit) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      DB.kv.set('draft_' + state.wizard.formId, {
        values: state.wizard.values,
        sectionIdx: state.wizard.sectionIdx,
        savedAt: Date.now(),
      });
    }, 800);
  }

  function renderWizardSection() {
    const w = state.wizard;
    const form = FORMS[w.formId];
    const total = form.sections.length + 1;
    $('#form-progress').textContent = `${w.sectionIdx + 1} / ${total}`;
    $('#form-sectitle').textContent = formSectionTitle(form, w.sectionIdx);
    const qs = formSectionQuestions(form, w.sectionIdx);
    const host = $('#form-body');
    Forms.renderSection(host, form, qs, w.values, {
      mode: 'edit',
      onChange: () => scheduleDraftSave(),
    });
    $('#form-prev').style.visibility = w.sectionIdx === 0 ? 'hidden' : 'visible';
    $('#form-next').textContent = w.sectionIdx === total - 1 ? '✓ 提交问卷' : '下一步 →';
  }

  function findQuestionSection(form, qid) {
    const all = [...(form.meta || []), ...form.sections.flatMap((s) => s.questions)];
    const q = all.find((x) => x.id === qid);
    if (!q) return 0;
    if (form.meta.includes(q)) return 0;
    return form.sections.findIndex((s) => s.questions.includes(q)) + 1;
  }

  async function wizardNext() {
    const w = state.wizard;
    const form = FORMS[w.formId];
    const total = form.sections.length + 1;
    const qs = formSectionQuestions(form, w.sectionIdx);
    const subForm = { meta: [], sections: [{ questions: qs }] };
    const v = w.values;
    const res = Forms.validate(subForm, v);
    if (!res.ok) {
      toast(res.errors[0].msg, 3000);
      const first = host => host.querySelector('.q-card.q-error');
      // 标红未填题
      $$('#form-body .q-card').forEach((c) => c.classList.remove('q-error'));
      res.errors.forEach((e) => {
        const card = $(`#form-body .q-card[data-qid="${e.qid}"]`);
        if (card) card.classList.add('q-error');
      });
      const firstCard = $('#form-body .q-card.q-error');
      if (firstCard) firstCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    $$('#form-body .q-card').forEach((c) => c.classList.remove('q-error'));
    if (w.sectionIdx < total - 1) {
      w.sectionIdx++;
      renderWizardSection();
      window.scrollTo(0, 0);
    } else {
      submitQuestionnaire();
    }
  }

  function wizardPrev() {
    if (state.wizard.sectionIdx > 0) {
      state.wizard.sectionIdx--;
      renderWizardSection();
      window.scrollTo(0, 0);
    }
  }

  async function submitQuestionnaire() {
    const w = state.wizard;
    const form = FORMS[w.formId];
    // 全量校验
    const res = Forms.validate(form, w.values);
    if (!res.ok) {
      const goSec = findQuestionSection(form, res.errors[0].qid);
      if (!confirm(`还有 ${res.errors.length} 项必填未完成，第一项是：\n${res.errors[0].msg}\n\n是否跳转去补填？（取消则放弃提交）`)) return;
      w.sectionIdx = goSec;
      renderWizardSection();
      setTimeout(() => {
        const card = $(`#form-body .q-card[data-qid="${res.errors[0].qid}"]`);
        if (card) { card.classList.add('q-error'); card.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      }, 100);
      return;
    }
    // GPS
    const pos = await Geo.snapshot(50, 5000);
    const data = JSON.parse(JSON.stringify(w.values, (k, v) => (k.endsWith('_photo') ? undefined : v)));
    const now = Date.now();
    let recordId = w.recordId;
    if (w.isEdit && recordId) {
      const rec = await DB.records.get(recordId);
      rec.data = data;
      rec.updatedAt = now;
      rec.synced = false;
      rec.village = [data.county, data.township, data.village].filter(Boolean).join('') || rec.village;
      rec.title = `${data.hhid || ''} ${data.resp_name || ''}`.trim() || rec.title;
      await DB.records.put(rec);
      toast('问卷已更新');
    } else {
      recordId = uid();
      const rec = {
        id: recordId,
        type: 'questionnaire',
        formId: w.formId,
        title: `${data.hhid || '问卷'} ${data.resp_name || ''}`.trim() || '问卷记录',
        village: [data.county, data.township, data.village].filter(Boolean).join(''),
        data,
        gps: pos ? { lat: pos.lat, lng: pos.lng, acc: pos.acc, alt: pos.alt, ts: pos.ts } : null,
        createdAt: now, updatedAt: now, synced: false,
      };
      await DB.records.put(rec);
      await DB.kv.set('draft_' + w.formId, null);
      toast('问卷已提交 ✓');
    }
    // 保存附件照片
    for (const key of Object.keys(w.values)) {
      if (key.endsWith('_photo') && w.values[key]) {
        const qid = key.replace('_photo', '');
        const blob = Media.dataURLtoBlob(w.values[key]);
        await DB.media.put({
          id: recordId + ':' + qid, recordId, qid,
          kind: 'photo', name: qid + '.jpg', mime: blob.type,
          blob, size: blob.size, createdAt: Date.now(),
        });
      }
    }
    state.wizard = null;
    navigate('#/record/' + recordId);
  }

  /* ---------------- 笔记 / 照片 / 语音 / 样点 ---------------- */
  function prepCapturePage(kind) {
    if (kind === 'note' && $('#note-gps')) updateMiniGps($('#note-gps'));
    if (kind === 'photo' && $('#photo-gps')) updateMiniGps($('#photo-gps'));
    if (kind === 'photo') {
      const input = $('#photo-input');
      input.value = '';
      const preview = $('#photo-preview');
      preview.innerHTML = '';
      input.onchange = async () => {
        const f = input.files[0];
        if (!f) return;
        preview.innerHTML = '<div class="hint">处理中…</div>';
        try {
          const { blob } = await Media.compressImage(f, 1600, 0.85);
          const url = URL.createObjectURL(blob);
          preview.innerHTML = `<img src="${url}">`;
          preview._blob = blob;
        } catch (e) {
          preview.innerHTML = '<div class="hint">读取失败，请重试</div>';
        }
      };
    }
  }

  async function saveNote() {
    const text = $('#note-text').value.trim();
    if (!text) { toast('请输入内容'); return; }
    const title = ($('#note-title').value.trim()) || text.slice(0, 15);
    const pos = await Geo.snapshot(80, 4000);
    await DB.records.put({
      id: uid(), type: 'note', title,
      village: state.profile.village || '',
      data: { text },
      gps: pos ? { lat: pos.lat, lng: pos.lng, acc: pos.acc, alt: pos.alt, ts: pos.ts } : null,
      createdAt: Date.now(), updatedAt: Date.now(), synced: false,
    });
    $('#note-text').value = '';
    $('#note-title').value = '';
    toast('笔记已保存 ✓');
    navigate('#/records');
  }

  async function savePhoto() {
    const blob = $('#photo-preview')._blob;
    if (!blob) { toast('请先拍摄照片'); return; }
    const caption = $('#photo-caption').value.trim();
    const pos = await Geo.snapshot(80, 4000);
    const id = uid();
    await DB.records.put({
      id, type: 'photo', title: caption || '照片记录',
      village: state.profile.village || '',
      data: { caption },
      gps: pos ? { lat: pos.lat, lng: pos.lng, acc: pos.acc, alt: pos.alt, ts: pos.ts } : null,
      createdAt: Date.now(), updatedAt: Date.now(), synced: false,
    });
    await DB.media.put({
      id: id + ':photo', recordId: id, kind: 'photo',
      name: `photo_${Exporter.timestamp()}.jpg`, mime: blob.type,
      blob, size: blob.size, createdAt: Date.now(),
    });
    $('#photo-caption').value = '';
    $('#photo-preview').innerHTML = '';
    $('#photo-preview')._blob = null;
    toast('照片已保存 ✓');
    navigate('#/records');
  }

  /* —— 语音 —— */
  let recorder = null;

  /** 把麦克风失败翻译成现场人员能照做的提示 */
  function micErrorText(e) {
    const name = (e && e.name) || '';
    const msg = (e && e.message) || '';
    if (name === 'NotAllowedError' || /denied|permission/i.test(msg)) {
      return '未获得麦克风权限：请到手机「设置 → 应用 → 西南科考采集v2.0 → 权限」里允许录音，然后重试';
    }
    if (name === 'NotFoundError' || /no.*(device|microphone)/i.test(msg)) {
      return '没找到麦克风设备';
    }
    if (name === 'NotReadableError') {
      return '麦克风被其他应用占用，请先关闭其他录音/通话应用';
    }
    return '无法启动录音：' + (msg || name || '未知错误');
  }
  function prepAudio() {
    updateMiniGps($('#audio-gps'));
    $('#audio-result').style.display = 'none';
    $('#audio-record-btn').textContent = '🎙️ 开始录音';
    $('#audio-record-btn').disabled = !Media.Recorder.available();
    $('#audio-tip').textContent = Media.Recorder.available() ? '' : '此设备/浏览器不支持录音，请使用手机Chrome或Safari';
  }

  async function toggleRecord() {
    const btn = $('#audio-record-btn');
    if (!recorder || !recorder.recorder) {
      recorder = new Media.Recorder();
      try {
        await recorder.start();
      } catch (e) {
        recorder = null;
        toast(micErrorText(e));
        return;
      }
      btn.textContent = `⏹ 停止（${Media.fmtDuration(0)}）`;
      recorder._ui = setInterval(() => { btn.textContent = `⏹ 停止（${Media.fmtDuration(recorder.elapsed)}）`; }, 500);
    } else {
      clearInterval(recorder._ui);
      const res = await recorder.stop();
      recorder = null;
      btn.textContent = '🎙️ 重新录音';
      $('#audio-result').style.display = '';
      const url = URL.createObjectURL(res.blob);
      $('#audio-player').src = url;
      $('#audio-result')._res = res;
      $('#audio-duration').textContent = `时长 ${Media.fmtDuration(res.duration)} · ${Media.humanSize(res.blob.size)}`;
    }
  }

  async function saveAudio() {
    const res = $('#audio-result')._res;
    if (!res) { toast('请先录音'); return; }
    const caption = $('#audio-caption').value.trim();
    const pos = await Geo.snapshot(80, 4000);
    const id = uid();
    await DB.records.put({
      id, type: 'audio', title: caption || '语音记录',
      village: state.profile.village || '',
      data: { caption, duration: res.duration },
      gps: pos ? { lat: pos.lat, lng: pos.lng, acc: pos.acc, alt: pos.alt, ts: pos.ts } : null,
      createdAt: Date.now(), updatedAt: Date.now(), synced: false,
    });
    await DB.media.put({
      id: id + ':audio', recordId: id, kind: 'audio',
      name: `audio_${Exporter.timestamp()}.${res.ext}`, mime: res.mime,
      blob: res.blob, size: res.blob.size, createdAt: Date.now(),
    });
    $('#audio-caption').value = '';
    $('#audio-result').style.display = 'none';
    $('#audio-result')._res = null;
    toast('语音已保存 ✓');
    navigate('#/records');
  }

  /* —— 样点 —— */
  function prepWaypoint() {
    refreshWaypointGps();
  }
  function refreshWaypointGps() {
    updateMiniGps($('#wp-gps-text'));
  }
  async function saveWaypoint() {
    const name = $('#wp-name').value.trim();
    if (!name) { toast('请输入样点名称'); return; }
    let lat = parseFloat($('#wp-lat').value);
    let lng = parseFloat($('#wp-lng').value);
    if (!lat || !lng) {
      const p = await Geo.snapshot(80, 4000);
      if (!p) { toast('无GPS定位，请手动输入坐标'); return; }
      lat = p.lat; lng = p.lng;
    }
    const wtype = $('#wp-type').value;
    const note = $('#wp-note').value.trim();
    const id = uid();
    await DB.records.put({
      id, type: 'waypoint', title: name,
      village: state.profile.village || '',
      data: { wname: name, wtype, note },
      gps: { lat, lng, acc: Geo.last ? Geo.last.acc : null, alt: Geo.last ? Geo.last.alt : null, ts: Date.now() },
      createdAt: Date.now(), updatedAt: Date.now(), synced: false,
    });
    $('#wp-name').value = ''; $('#wp-note').value = '';
    toast('样点已保存 ✓');
    navigate('#/records');
  }

  /* ---------------- 我的（设置与数据） ---------------- */
  async function renderMe() {
    const est = await DB.storageEstimate();
    const tileCount = await DB.tiles.count();
    const recCount = await DB.records.count();
    $('#me-storage').textContent = `${Media.humanSize(est.usage)} / 配额约 ${Media.humanSize(est.quota)}`;
    $('#me-tiles').textContent = `${tileCount.toLocaleString()} 块`;
    $('#me-records').textContent = `${recCount} 条`;
    const hasKey = await DB.kv.get('tdt_key', '');
    const tdtInput = $('#tdt-key');
    tdtInput.value = hasKey || '';
    tdtInput.placeholder = Maps.usingDefaultKey()
      ? '已使用课题组默认Key，此处可留空'
      : '粘贴你自己的天地图Key';
    $('#tdt-key-status').textContent = !Maps.hasKey()
      ? '未配置（无Key时地图仅显示经纬网）'
      : hasKey ? '✓ 已配置（自定义Key）' : '✓ 已使用课题组默认Key';
    renderGpsPanel();
  }

  async function saveTdtKey() {
    const key = $('#tdt-key').value.trim();
    await Maps.setKey(key);
    const status = $('#tdt-key-status');
    status.textContent = !Maps.hasKey()
      ? '未配置（无Key时地图仅显示经纬网）'
      : Maps.usingDefaultKey() ? '✓ 已使用课题组默认Key' : '✓ 已配置（自定义Key）';
    $('#tdt-key').placeholder = Maps.usingDefaultKey()
      ? '已使用课题组默认Key，此处可留空'
      : '粘贴你自己的天地图Key';
    toast(key ? 'Key已保存' : '已恢复课题组默认Key');
  }

  async function doExport(kind) {
    try {
      if (kind === 'backup') {
        const r = await Exporter.exportBackup();
        toast(`备份完成：${r.records} 条记录 / ${r.media} 个媒体文件`);
      } else if (kind === 'csv') {
        const recs = (await DB.records.all()).filter((r) => r.type === 'questionnaire');
        if (!recs.length) { toast('暂无问卷记录'); return; }
        const csv = Exporter.buildQuestionnaireCSV(recs, FORMS[ACTIVE_FORM_ID]);
        Exporter.downloadFile(`问卷数据_${Exporter.timestamp()}.csv`, new Blob([csv], { type: 'text/csv' }));
        toast(`已导出 ${recs.length} 份问卷`);
      } else if (kind === 'codebook') {
        const csv = Exporter.buildCodebookCSV(FORMS[ACTIVE_FORM_ID]);
        Exporter.downloadFile(`问卷编码簿_${Exporter.timestamp()}.csv`, new Blob([csv], { type: 'text/csv' }));
        toast('编码簿已导出');
      } else if (kind === 'index') {
        const csv = await Exporter.buildRecordsIndexCSV();
        Exporter.downloadFile(`记录清单_${Exporter.timestamp()}.csv`, new Blob([csv], { type: 'text/csv' }));
        toast('记录清单已导出');
      }
    } catch (e) {
      toast('导出失败：' + e.message);
    }
  }

  async function doImport(file) {
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const r = await Exporter.importBackup(json);
      toast(`导入完成：新增 ${r.added} 条（重复跳过 ${r.skipped}），媒体 ${r.mediaAdded} 个`);
    } catch (e) {
      toast('导入失败：' + e.message);
    }
  }

  async function doSync() {
    if (!state.serverUrl) { toast('请先填写服务器地址'); return; }
    if (!navigator.onLine) { toast('当前离线，无法同步'); return; }
    toast('同步中…');
    const r = await Exporter.syncUpload(state.serverUrl);
    toast(`同步完成：成功 ${r.ok} / 失败 ${r.fail}（共 ${r.total}）`);
  }

  /* ---------------- 事件绑定 ---------------- */
  function bindEvents() {
    // 底部标签
    $$('.tabbar .tab').forEach((t) => {
      t.addEventListener('click', () => navigate('#/' + t.dataset.route));
    });
    // 顶部返回
    $('#back-btn').addEventListener('click', () => { history.length > 1 ? history.back() : navigate('#/home'); });

    // 工作台
    $$('.quick-btn').forEach((b) => b.addEventListener('click', () => navigate(b.dataset.go)));
    $('#gps-refresh').addEventListener('click', retryGps);
    $('#gps-perm-btn').addEventListener('click', askGpsPermission);
    $('#gps-perm-help').addEventListener('click', () => {
      navigate('#/me');
      renderGpsPanel();
      setTimeout(() => {
        const card = $('#me-gps-perm') && $('#me-gps-perm').closest('.card');
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 120);
    });
    // 采集页 / 样点页的「开启定位」
    $$('[data-gps-ask]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); askGpsPermission(); }));
    // 我的页
    $('#me-gps-ask').addEventListener('click', askGpsPermission);
    $('#me-gps-retry').addEventListener('click', retryGps);
    $('#map-gps-warn-btn').addEventListener('click', () => { askGpsPermission(); updateMapGpsWarn(); });
    $('#install-banner-btn').addEventListener('click', async () => {
      if (state.installEvt) {
        state.installEvt.prompt();
        const c = await state.installEvt.userChoice;
        if (c.outcome === 'accepted') $('#install-banner').style.display = 'none';
        state.installEvt = null;
      }
    });
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.installEvt = e;
      $('#install-banner').style.display = '';
    });
    window.addEventListener('online', updateOnlineBadge);
    window.addEventListener('offline', updateOnlineBadge);

    // 地图页
    $$('.basemap-chip').forEach((c) => c.addEventListener('click', () => Maps.setBasemap(c.dataset.kind).then(enterMap)));
    $('#gps-locate-btn').addEventListener('click', async () => {
      if (Maps.flyToGps()) return;
      await retryGps();
      Maps.flyToGps();
    });
    $('#offline-btn').addEventListener('click', bindOfflinePanel);
    $('#track-btn').addEventListener('click', () => {
      state.track.recording ? stopTrack() : startTrack();
    });

    // 记录页
    $$('#records-filters .chip').forEach((c) => c.addEventListener('click', () => { recordFilter = c.dataset.f; renderRecordsList(); }));
    $('#records-search').addEventListener('input', (e) => { recordSearch = e.target.value.trim(); renderRecordsList(); });

    // 记录详情
    $('#record-del').addEventListener('click', deleteCurrentRecord);
    $('#record-export').addEventListener('click', exportCurrentRecord);
    $('#record-edit-btn').addEventListener('click', () => {
      const r = state.currentRecord;
      if (r) navigate(`#/form/${r.formId || ACTIVE_FORM_ID}/edit/${r.id}`);
    });

    // 表单向导
    $('#form-prev').addEventListener('click', wizardPrev);
    $('#form-next').addEventListener('click', wizardNext);
    $('#form-exit').addEventListener('click', () => {
      if (confirm('退出后草稿已自动保存，下次进入可恢复。确定退出？')) navigate('#/home');
    });

    // 采集页
    $('#note-save').addEventListener('click', saveNote);
    $('#photo-save').addEventListener('click', savePhoto);
    $('#audio-record-btn').addEventListener('click', toggleRecord);
    $('#audio-save').addEventListener('click', saveAudio);
    $('#wp-gps-refresh').addEventListener('click', retryGps);
    $('#wp-save').addEventListener('click', saveWaypoint);

    // 设置页
    $('#profile-save').addEventListener('click', saveProfile);
    $('#tdt-key-save').addEventListener('click', saveTdtKey);
    $$('.export-btn').forEach((b) => b.addEventListener('click', () => doExport(b.dataset.kind)));
    $('#import-file').addEventListener('change', (e) => {
      const f = e.target.files[0];
      if (f) doImport(f);
      e.target.value = '';
    });
    $('#sync-btn').addEventListener('click', doSync);
    $('#wipe-btn').addEventListener('click', async () => {
      if (!confirm('⚠ 将删除本机全部采集记录与媒体文件！\n（离线瓦片与设置保留）\n\n强烈建议先导出完整备份！确定继续？')) return;
      if (!confirm('再次确认：真的要清空所有数据吗？此操作不可恢复！')) return;
      await Exporter.wipeAll();
      toast('已清空');
      renderMe();
    });

    // GPS 位置/状态变化 → 各页面同步刷新
    Geo.onChange(() => updateAllGpsUI());
    Geo.onStatus(() => updateAllGpsUI());
  }

  /* ---------------- 启动 ---------------- */
  async function boot() {
    await loadProfile();
    bindEvents();
    window.addEventListener('hashchange', renderRoute);
    renderRoute();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('SW注册失败', e));
    }
    // 定位：先查权限 → 未授权时主动申请一次（手机/浏览器会弹出授权框），
    // 之后再进入 watchPosition 持续定位。
    const s = await Geo.start();
    updateAllGpsUI();
    if (s.perm === Geo.PERM.PROMPT) {
      Geo.request().then(() => updateAllGpsUI());
    }
  }

  document.addEventListener('DOMContentLoaded', boot);

  // 暴露少量内部函数，便于自动化测试与调试（不影响运行时行为）
  return { state, __renderWizardSection: renderWizardSection, __toast: toast };
})();
