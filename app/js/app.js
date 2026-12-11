/* ============================================================
 * app.js — 应用主控（路由 / 页面 / 业务流程）
 * ============================================================ */
'use strict';

const App = (() => {
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];

  const state = {
    profile: { interviewer: '', org: '', province: '', city: '', county: '', township: '', village: '' },
    serverUrl: '',
    mapInited: false,
    wizard: null,          // {formId, values, sectionIdx, recordId, isEdit}
    installEvt: null,
    recordsCache: [],
    thumbs: null,          // { recordId: 缩略图URL }（地图标记用，仅样点）
    thumbsSig: '',         // 缩略图缓存签名（记录变化时重建）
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
    $('#profile-province').value = state.profile.province || '';
    $('#profile-city').value = state.profile.city || '';
    $('#profile-county').value = state.profile.county || '';
    $('#profile-township').value = state.profile.township || '';
    $('#profile-village').value = state.profile.village || '';
    $('#server-url').value = state.serverUrl || '';
  }

  async function saveProfile() {
    state.profile = {
      interviewer: $('#profile-interviewer').value.trim(),
      org: $('#profile-org').value.trim(),
      province: $('#profile-province').value.trim(),
      city: $('#profile-city').value.trim(),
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
    renderInterviewCard(recs);
  }

  /* ---- 访谈登记卡片：一户多位受访者的连续建档入口 ---- */
  function renderInterviewCard(recs) {
    const qs = (recs || []).filter((r) => r.type === 'questionnaire');
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    const todayEl = $('#iv-today');
    const totalEl = $('#iv-total');
    if (!todayEl || !totalEl) return;
    todayEl.textContent = qs.filter((r) => r.createdAt >= dayStart.getTime()).length;
    totalEl.textContent = qs.length;

    const last = qs.slice().sort((a, b) => b.createdAt - a.createdAt)[0];
    const btn = $('#iv-again');
    const hint = $('#iv-hint');
    if (!last) {
      $('#iv-last').textContent = '尚未开始访谈';
      btn.disabled = true;
      delete btn.dataset.src;
      btn.textContent = '↻ 同一户再录一位';
      if (hint) hint.textContent = '要填问卷点下方「问卷」：联合调查问卷（长寿老人本人）、村居环境A卷（村干部/知情人）、村居环境B表。「新建访谈」可自由记录文字与观察（自动附带GPS与时间）。一户有多位受访者时用「同一户再录一位」自动带入户编号与村组信息。';
      return;
    }
    const hh = (last.data && last.data.hhid) || '';
    const rs = (last.data && last.data.resp_name) || '';
    $('#iv-last').textContent = `最近：${[hh, rs].filter(Boolean).join(' · ') || last.title}（${fmtTime(last.createdAt)}）`;
    btn.disabled = false;
    btn.dataset.src = last.id;
    btn.textContent = `↻ 再录一位（${hh || '同一户'}）`;
    if (hint) hint.textContent = '同一户还有别的老人要访谈，点右边按钮即可带入户编号与村组信息新建一份，只改受访者姓名。';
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
      el.style.color = s.perm === Geo.PERM.GRANTED ? 'var(--accent)'
        : s.needAction ? '#8a6d00' : 'var(--danger)';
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

  /** 样点缩略图：按记录签名缓存，避免每次进地图都重新解码 blob */
  async function ensureThumbs(records) {
    const sig = records
      .filter((r) => r.type === 'waypoint')
      .map((r) => r.id + ':' + (r.updatedAt || r.createdAt))
      .join('|');
    if (state.thumbs && state.thumbsSig === sig) return state.thumbs;
    const thumbs = {};
    for (const r of records) {
      if (r.type !== 'waypoint') continue;
      try {
        const meds = await DB.media.byRecord(r.id);
        const photo = (meds || []).find((m) => m.kind === 'photo' && m.blob);
        if (photo) thumbs[r.id] = URL.createObjectURL(photo.blob);
      } catch (e) { /* 单条失败不影响其它标记 */ }
    }
    state.thumbs = thumbs;
    state.thumbsSig = sig;
    return thumbs;
  }

  async function enterMap() {
    if (!state.mapInited) {
      await Maps.init($('#map-div'), {});
      state.mapInited = true;
      Geo.onChange((pos) => { Maps.updateGps(pos, false); });
    }
    setTimeout(() => Maps.getMap().invalidateSize(), 60);
    // 每次都从库里取最新记录：刚保存的样点/照片必须立刻出现在地图上
    const recs = await DB.records.all();
    state.recordsCache = recs;
    const thumbs = await ensureThumbs(recs);
    Maps.refreshMarkers(recs, (r) => navigate('#/record/' + r.id), { thumbs });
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

  /* ---------------- 轨迹持久化（v2.3 离线可靠性核心） ----------------
   * 背景：原实现把 points 只放在内存里，只等 stopTrack() 才写库。
   * 野外常见的情形是：记录两小时后 App 被系统杀掉、手机没电、
   * 手机进水重启 —— 内存里的点全没了，几百米甚至几公里的轨迹白记。
   *
   * 现在改为「增量落盘」：每采到一个点，节流 5 秒写一次 DB.kv。
   * GPS 本身靠卫星，不需要网络，所以这条路在完全离线时照常工作。
   * App 冷启动时若发现残留的活跃轨迹，直接问用户是否续记。
   */
  const TRACK_KV = 'active_track';
  const TRACK_FLUSH_MS = 5000;
  let _trackFlushTimer = null;

  /** 节流写盘：避免每个 GPS 点都触发一次 IndexedDB 事务 */
  function scheduleTrackFlush(force) {
    if (!state.track.recording) return;
    if (_trackFlushTimer && !force) return;
    if (force) {
      if (_trackFlushTimer) { clearTimeout(_trackFlushTimer); _trackFlushTimer = null; }
      return flushTrackNow();
    }
    _trackFlushTimer = setTimeout(() => { _trackFlushTimer = null; flushTrackNow(); }, TRACK_FLUSH_MS);
  }

  /**
   * 落盘一次。返回 true 表示确实写成功了。
   * 首次调用可能撞上 IndexedDB 还没 open 完（DB.open 是异步的），
   * 所以这里不能让异常静默溜走 —— 调用方需要知道成没成。
   */
  async function flushTrackNow() {
    if (!state.track.recording) return false;
    try {
      await DB.kv.set(TRACK_KV, {
        points: state.track.points,
        startTime: state.track.startTime,
        savedAt: Date.now(),
      });
      state.track.persisted = state.track.points.length;
      return true;
    } catch (e) {
      // 写盘失败不打断采集，内存里仍然是完整的；等下一次节流再试
      state.track.flushFailures = (state.track.flushFailures || 0) + 1;
      state.track.lastFlushError = (e && e.message) || String(e);
      return false;
    }
  }

  /**
   * 首次落盘：带几次重试。
   * 现场最常见的是刚进 App 就点「记录轨迹」，这时 IndexedDB 可能还在打开。
   * 不重试的话，用户点完立刻把手机塞回口袋（锁屏）就可能丢掉这几十米。
   */
  async function flushTrackWithRetry(attempts) {
    const max = attempts || 3;
    for (let i = 0; i < max; i++) {
      if (await flushTrackNow()) return true;
      await new Promise((r) => setTimeout(r, 120 * (i + 1)));
    }
    return false;
  }

  async function clearTrackKV() {
    try { await DB.kv.set(TRACK_KV, null); } catch (e) { /* ignore */ }
  }

  /** 冷启动时检查有没有「上次没结束」的轨迹 */
  async function recoverTrackIfAny() {
    // 关键守卫：如果用户已经点了「记录轨迹」（启动探测是延迟执行的，
    // 手快的人完全可能在探测跑到之前就开始记录），
    // 这时 KV 里那份 active_track 是【当前正在采集的】，绝不能当成残留清掉。
    if (state.track.recording) return false;

    let saved = null;
    try { saved = await DB.kv.get(TRACK_KV, null); } catch (e) { saved = null; }
    // 二次守卫：读 KV 是异步的，期间用户可能刚好点了开始记录
    if (state.track.recording) return false;

    if (!saved || !Array.isArray(saved.points) || saved.points.length < 2) {
      if (saved) await clearTrackKV();
      return false;
    }
    const n = saved.points.length;
    const dist = trackDistance(saved.points);
    const dur = saved.savedAt && saved.startTime ? Math.round((saved.savedAt - saved.startTime) / 1000) : 0;
    const when = saved.savedAt ? new Date(saved.savedAt).toLocaleString('zh-CN') : '上次';
    const go = confirm(
      `检测到一段未结束的轨迹：\n\n`
      + `· 采集于 ${when}\n`
      + `· ${n} 个轨迹点 / ${(dist / 1000).toFixed(2)} km / 约 ${Media.fmtDuration(dur)}\n\n`
      + '点「确定」= 继续接着记录（新点追加到后面）\n'
      + '点「取消」= 保存为一条独立轨迹记录，然后清空'
    );
    if (go) {
      state.track.recording = true;
      state.track.points = saved.points;
      state.track.startTime = saved.startTime || Date.now();
      state.track.lastSaveTs = Date.now();
      state.track.persisted = n;
      attachTrackWatcher();
      state.track.timerId = setInterval(updateTrackUI, 1000);
      Maps.refreshTrack(state.track.points);
      updateTrackUI();
      await flushTrackWithRetry();   // 恢复后立即续上落盘链，避免重启又丢
      toast(`已恢复轨迹，继续记录（${n} 个点）`, 3000);
      return true;
    }
    await saveTrackRecord(saved.points, saved.startTime);
    await clearTrackKV();
    toast('上次的轨迹已保存到记录列表', 3200);
    return true;
  }

  function trackDistance(pts) {
    let d = 0;
    for (let i = 1; i < pts.length; i++) d += Geo.distance(pts[i - 1], pts[i]);
    return d;
  }

  /** 抽出来供 stopTrack 与崩溃恢复共用 */
  async function saveTrackRecord(pts, startTime) {
    const duration = startTime ? Math.round((Date.now() - startTime) / 1000) : 0;
    const dist = trackDistance(pts);
    const rec = {
      id: uid(),
      type: 'track',
      title: `轨迹 ${new Date(pts[0].t || Date.now()).toLocaleDateString('zh-CN')} `
        + `${Media.fmtDuration(duration)} / ${(dist / 1000).toFixed(2)}km`,
      village: state.profile.village || '',
      data: { points: pts, distance: Math.round(dist), duration },
      gps: { lat: pts[0].lat, lng: pts[0].lng, acc: pts[0].acc || null, alt: null, ts: pts[0].t },
      createdAt: pts[0].t || Date.now(), updatedAt: Date.now(), synced: false,
    };
    await DB.records.put(rec);
    return { rec, dist, duration };
  }

  /** GPS 订阅：startTrack 与恢复路径共用 */
  function attachTrackWatcher() {
    Geo.onChange((p) => {
      if (!state.track.recording) return;
      const lastP = state.track.points[state.track.points.length - 1];
      const moved = Geo.distance({ lat: lastP.lat, lng: lastP.lng }, p);
      if (moved > 3 || Date.now() - state.track.lastSaveTs > 15000) {
        state.track.points.push({ lat: p.lat, lng: p.lng, t: Date.now(), acc: p.acc });
        state.track.lastSaveTs = Date.now();
        Maps.refreshTrack(state.track.points);
        scheduleTrackFlush();          // v2.3：增量落盘
      }
    });
  }

  function startTrack() {
    if (!Geo.last) { toast(Geo.hint || '尚未获得GPS定位，请稍候', 3200); return; }
    state.track.recording = true;
    state.track.points = [{ lat: Geo.last.lat, lng: Geo.last.lng, t: Date.now(), acc: Geo.last.acc }];
    state.track.startTime = Date.now();
    state.track.lastSaveTs = Date.now();
    attachTrackWatcher();
    state.track.timerId = setInterval(updateTrackUI, 1000);
    Maps.refreshTrack(state.track.points);
    updateTrackUI();
    // 首次落盘必须 await（带重试）：用户很可能点完就走（甚至立刻锁屏），
    // 不 await 的话这次写入有可能还没提交事务就被系统挂起。
    flushTrackWithRetry().then((ok) => {
      toast(ok ? '开始记录轨迹（已自动保存，离线可用）'
        : '开始记录轨迹（本地写入稍后重试，请勿立即退出）', 2800);
    });
  }

  async function stopTrack() {
    if (!state.track.recording) return;
    state.track.recording = false;
    clearInterval(state.track.timerId);
    if (_trackFlushTimer) { clearTimeout(_trackFlushTimer); _trackFlushTimer = null; }
    const pts = state.track.points;
    if (pts.length < 2) {
      toast('轨迹点太少，未保存');
      Maps.refreshTrack(null);
      updateTrackUI();
      await clearTrackKV();
      return;
    }
    const { dist } = await saveTrackRecord(pts, state.track.startTime);
    await clearTrackKV();
    Maps.refreshTrack(null);
    updateTrackUI();
    toast(`轨迹已保存：${(dist / 1000).toFixed(2)} km（${pts.length} 个点）`, 3200);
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
      // v2.3：问卷记录标出访谈对象，多套问卷混排时一眼可辨
      // v2.4：schema 已下线的旧问卷记录标「已下线」，不误套现行问卷
      const tag = (r.type === 'questionnaire' && r.formId && r.formId !== ACTIVE_FORM_ID)
        ? (FORMS[r.formId]
            ? `<span class="rec-formtag">${esc(formShortName(r.formId))}</span>`
            : `<span class="rec-formtag">已下线</span>`)
        : '';
      return `<div class="rec-item" data-id="${r.id}">
        <div class="rec-icon" style="background:${(Maps.TYPE_STYLE[r.type] || Maps.TYPE_STYLE.note).color}">${tm.icon}</div>
        <div class="rec-main">
          <div class="rec-title">${esc(r.title || tm.name)}${tag}</div>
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
    const formLabel = (r.type === 'questionnaire' && r.formId && FORMS[r.formId])
      ? ' · ' + FORMS[r.formId].title : '';
    let body = `<div class="detail-head">
      <span class="rec-icon big" style="background:${(Maps.TYPE_STYLE[r.type] || Maps.TYPE_STYLE.note).color}">${tm.icon}</span>
      <div><div class="detail-title">${esc(r.title || '')}</div>
      <div class="detail-sub">${tm.name}${esc(formLabel)} · ${fmtTime(r.createdAt)} · ${r.synced ? '已同步' : '未同步'}</div></div>
    </div>`;
    if (r.type === 'questionnaire' && r.incomplete) {
      body += `<div class="detail-flag">ⓘ 有 ${r.missingCount || '若干'} 题未填（已按现状保存，可随时回来补录）</div>`;
    }
    if (r.gps) {
      body += `<div class="detail-gps">📍 ${r.gps.lat.toFixed(6)}, ${r.gps.lng.toFixed(6)}（±${Math.round(r.gps.acc || 0)}m）${r.gps.alt != null ? ` · 海拔${Math.round(r.gps.alt)}m` : ''}</div>`;
    }

    if (r.type === 'questionnaire') {
      if (r.formId && !FORMS[r.formId]) {
        /* 该问卷 schema 已下线（如 202607 版旧表单）：原样列出提交的答案，不再误套现行问卷 */
        body += `<div class="detail-flag">ⓘ 该问卷（${esc(r.formId)}）已下线，以下为此前提交的原始数据</div>`;
        const entries = Object.entries(r.data || {});
        if (entries.length) {
          body += '<div class="detail-sec">原始答卷</div>';
          entries.forEach(([k, v]) => {
            const s = (typeof v === 'object' && v !== null) ? JSON.stringify(v) : String(v);
            body += `<div class="detail-note"><b>${esc(k)}</b>：${esc(s)}</div>`;
          });
        } else {
          body += '<div class="hint">（无可展示的答卷数据）</div>';
        }
      } else {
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
      body += `<button class="btn btn-primary btn-block" id="detail-add-resp" type="button">👥 为同一户再录一位受访者</button>
        <div class="hint" style="margin-top:8px">一户有多位老人时用这个按钮：自动带入户编号、县乡村组与调查信息，只需改受访者姓名。</div>`;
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
      const wpMedia = (await DB.media.byRecord(r.id)).filter((m) => m.kind === 'photo');
      body += `<div class="detail-note"><b>${esc(r.data.wname || '')}</b>（${esc(r.data.wtype || '样点')}）<br>${esc(r.data.note || '')}</div>`;
      if (wpMedia.length) {
        body += `<h3 class="detail-sec">现场照片（${wpMedia.length} 张）</h3><div class="detail-photo-grid">`;
        wpMedia.forEach((m) => { body += `<img src="${URL.createObjectURL(m.blob)}" alt="">`; });
        body += '</div>';
      } else {
        body += '<div class="hint">该样点还没有现场照片。</div>';
      }
      body += `<button class="btn btn-outline btn-block" id="detail-add-photo" type="button">📷 添加现场照片</button>
        <input id="detail-photo-input" type="file" accept="image/*" capture="environment" multiple style="display:none">
        <div class="hint" style="margin-top:8px">照片会立即存入该样点，并显示在地图的样点标记上（点标记即见）。</div>`;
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
      // v2.3：改用带 IndexedDB 缓存的图层。原先这里是裸 L.tileLayer，
      // 且用 `navigator.onLine` 决定要不要加载 —— 野外离线时轨迹底图就是一片空白。
      // 现在与主地图走同一套缓存：有网自动下载并缓存，无网读缓存，都没数据才留白。
      Maps.makeCached('vec', conf.base, { zIndex: 1 }).addTo(mini);
      Maps.makeCached('vec', conf.label, { zIndex: 2 }).addTo(mini);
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

  async function exportCurrentRecord() {
    const r = state.currentRecord;
    if (!r) return;
    const blob = new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' });
    const res = await Exporter.downloadFile(`${r.id}.json`, blob);
    toast(res.ok ? '已导出 · ' + res.message : '保存失败：' + res.message, res.ok ? 3000 : 5000);
  }

  /* ---------------- 访谈对象选择器（v2.3） ---------------- */
  /**
   * 「＋ 新建访谈」不再直接进长寿老人问卷，而是先选对象：
   * 老人本人 / 家属照护者 / 村干部。三者共用同一套表单引擎与存储。
   * 之前直接跳 changshou_202607，导致家属和干部没入口。
   */
  function openFormPicker() {
    const list = $('#pick-list');
    if (!list) return;
    const forms = listForms();
    list.innerHTML = '';
    forms.forEach((f) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'pick-item';
      item.style.borderLeftColor = f.color || '#2E7D32';
      item.dataset.formId = f.id;
      item.innerHTML =
        `<span class="pick-ic" style="background:${(f.color || '#2E7D32')}22">${f.icon || '📋'}</span>`
        + '<span class="pick-body">'
        + `<span class="pick-name">${esc(f.title)}`
        + '</span>'
        + `<span class="pick-desc">${esc(f.desc || '')}</span>`
        + `<span class="pick-meta">${esc(f.countLabel || '')} · ${f.sectionCount} 个部分</span>`
        + '</span>'
        + '<span class="pick-arrow">›</span>';
      item.addEventListener('click', () => {
        closeFormPicker();
        navigate('#/form/' + f.id);
      });
      list.appendChild(item);
    });
    $('#pick-form').style.display = '';
  }

  function closeFormPicker() {
    const el = $('#pick-form');
    if (el) el.style.display = 'none';
  }

  /* ---------------- 问卷向导 ---------------- */
  function formSectionQuestions(form, idx) {
    if (idx === 0) return form.meta || [];
    return form.sections[idx - 1].questions;
  }
  function formSectionTitle(form, idx) {
    return idx === 0 ? '调查信息' : `${['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'][idx - 1] || idx}、${form.sections[idx - 1].title}`;
  }

  /**
   * 记录标题：不同表单的主标识字段不同（老人看户编号+姓名，干部看村名+职务）。
   * form.nameKey 优先，其次 hhid+resp_name，最后回落到表单名 + 时间。
   */
  function recordTitle(form, data, fallback) {
    if (form && form.nameKey && data[form.nameKey]) {
      const extra = form.nameKey2 && data[form.nameKey2] ? ' ' + data[form.nameKey2] : '';
      return String(data[form.nameKey]).trim() + extra;
    }
    const t = `${data.hhid || ''} ${data.resp_name || ''}`.trim();
    if (t) return t;
    if (form && form.title) return form.title;
    return fallback || '记录';
  }

  /**
   * 路由形态：
   *   #/form/<formId>                 新建一份问卷
   *   #/form/<formId>/edit/<recordId> 编辑已有问卷
   *   #/form/<formId>/clone/<recordId> 为同一户的【另一位受访者】建档
   *                                    （带入户编号与村组信息，只需改姓名）
   */
  async function enterForm(args) {
    const formId = args[0] || ACTIVE_FORM_ID;
    const form = FORMS[formId];
    if (!form) { toast('未找到该表单'); navigate('#/home'); return; }
    const editId = args[1] === 'edit' ? args[2] : null;
    const cloneId = args[1] === 'clone' ? args[2] : null;
    $('#form-formtitle').textContent = form.title;

    if (cloneId) {
      const src = await DB.records.get(cloneId);
      if (!src) { toast('来源记录不存在'); navigate('#/records'); return; }
      const values = {};
      prefillMetaDefaults(values, form);
      (form.meta || []).forEach((m) => {
        if (src.data && src.data[m.id] != null && src.data[m.id] !== '') values[m.id] = src.data[m.id];
      });
      // 新受访者：姓名必须重填，其余户信息沿用
      values.resp_name = '';
      values.survey_date = new Date().toISOString().slice(0, 10);
      state.wizard = { formId, values, sectionIdx: 0, recordId: null, isEdit: false, cloneFrom: src.id };
      renderWizardSection();
      toast(`已带入户编号 ${values.hhid || '（原记录未填）'}，请填写新受访者姓名`, 4000);
      return;
    }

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
      prefillMetaDefaults(values, form);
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

  function prefillMetaDefaults(values, formArg) {
    const form = formArg || ACTIVE_FORM;
    const p = state.profile;
    (form.meta || []).forEach((m) => {
      if (m.defaultFrom === 'province' && p.province) values[m.id] = p.province;
      if (m.defaultFrom === 'city' && p.city) values[m.id] = p.city;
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

  /** 单节完成度：done=必填齐全；partial=填了一些但缺必填；empty=基本没动 */
  /**
   * v2.3：章节状态不再看 required，只看「填了多少」。
   *   done    = 当前可见题全部填了
   *   partial = 填了一部分（可以随时走）
   *   empty   = 还没动
   * 未填数用 blank 表示，仅作提示，不影响导航。
   */
  function sectionStat(form, idx, values) {
    let filled = 0, blank = 0;
    formSectionQuestions(form, idx).forEach((q) => {
      if (!Forms.isQuestionVisible(q, values)) return;
      if (Forms.questionHasValue(q, values)) filled++;
      else blank++;
    });
    const state = blank === 0 ? 'done' : (filled ? 'partial' : 'empty');
    return { filled, blank, reqMissing: blank, state };
  }


  /**
   * 章节导航条：问卷有 75 题、9 个部分，现场不可能一口气填完。
   * 点任意一节直接跳过去，不做任何校验 —— 填到哪算哪，最后统一提交。
   */
  function renderFormNav() {
    const w = state.wizard;
    if (!w) return;
    const form = FORMS[w.formId];
    const total = form.sections.length + 1;
    const nav = $('#form-nav');
    if (!nav) return;
    nav.innerHTML = '';
    for (let i = 0; i < total; i++) {
      const st = sectionStat(form, i, w.values);
      const sec = i === 0 ? null : form.sections[i - 1];
      const shortName = i === 0 ? '调查信息' : (sec.short || sec.title);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'nav-chip ' + st.state + (i === w.sectionIdx ? ' active' : '');
      chip.title = formSectionTitle(form, i)
        + (st.blank ? `（还有 ${st.blank} 题空着）` : (i === 0 ? '' : '（已填完整）'));
      chip.dataset.sec = String(i);
      chip.innerHTML = `<span class="nav-idx">${i + 1}</span><span class="nav-name">${esc(shortName)}</span>`
        + (st.state === 'partial' ? '<span class="nav-dot"></span>' : '');
      chip.addEventListener('click', () => {
        w.sectionIdx = i;
        renderWizardSection();
        window.scrollTo(0, 0);
      });
      nav.appendChild(chip);
    }
    const active = nav.querySelector('.nav-chip.active');
    if (active && typeof active.scrollIntoView === 'function') {
      try { active.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) { /* jsdom 等环境降级 */ }
    }
  }

  /** 当前取值下本节可见的题目 id 列表（跳转逻辑实时生效用） */
  function visibleQids(qs, values) {
    const ids = [];
    qs.forEach((q) => { if (Forms.isQuestionVisible(q, values)) ids.push(q.id); });
    return ids;
  }

  /** toast 里用的题目简称：去掉【…】前缀并截断 */
  function shortLabel(q) {
    return String(q && q.label || '').replace(/^【[^】]*】/, '').slice(0, 12)
      + (String(q && q.label || '').length > 12 ? '…' : '');
  }

  function renderWizardSection() {
    const w = state.wizard;
    const form = FORMS[w.formId];
    const total = form.sections.length + 1;
    $('#form-progress').textContent = `${w.sectionIdx + 1} / ${total}`;
    $('#form-sectitle').textContent = formSectionTitle(form, w.sectionIdx);
    const qs = formSectionQuestions(form, w.sectionIdx);
    const host = $('#form-body');
    w._visible = visibleQids(qs, w.values); // 渲染时快照，供 onChange 比对可见题集合
    Forms.renderSection(host, form, qs, w.values, {
      mode: 'edit',
      onChange: (qid) => {
        scheduleDraftSave();
        renderFormNav();
        /* v2.4.3 跳转实时生效：闸题答案变化 → 可见题集合变化 →
           立即重渲染本节（保持滚动位置），并 toast 提醒隐藏/新增的题。 */
        const nowVisible = visibleQids(qs, w.values);
        const before = w._visible || nowVisible;
        const hidden = before.filter((id) => !nowVisible.includes(id));
        const shown = nowVisible.filter((id) => !before.includes(id));
        if (hidden.length || shown.length) {
          w._visible = nowVisible;
          const y = window.scrollY;
          renderWizardSection();
          window.scrollTo(0, y);
          if (hidden.length && shown.length) {
            toast(`「${shortLabel(qs.find((x) => x.id === hidden[0]))}」等 ${hidden.length} 题无需填写已隐藏；另新增 ${shown.length} 题需填写`);
          } else if (hidden.length) {
            toast(`按跳转逻辑，「${shortLabel(qs.find((x) => x.id === hidden[0]))}」等 ${hidden.length} 题无需填写，已自动隐藏`);
          } else if (shown.length) {
            toast(`根据刚才的回答，新增 ${shown.length} 题需要填写`);
          }
        }
      },
    });
    $('#form-prev').style.visibility = w.sectionIdx === 0 ? 'hidden' : 'visible';
    $('#form-next').textContent = w.sectionIdx === total - 1 ? '✓ 提交问卷' : '下一步 →';
    renderFormNav();
  }

  function findQuestionSection(form, qid) {
    const all = [...(form.meta || []), ...form.sections.flatMap((s) => s.questions)];
    const q = all.find((x) => x.id === qid);
    if (!q) return 0;
    if (form.meta.includes(q)) return 0;
    return form.sections.findIndex((s) => s.questions.includes(q)) + 1;
  }

  /**
   * v2.3：以下三个函数保留为「高亮」用途（不再用于报错拦截）。
   * 详情页/回顾模式下用 hlUnanswered 把没填的题淡显出来，方便回访补录。
   */
  function clearSectionErrors() {
    $$('#form-body .q-card').forEach((c) => c.classList.remove('q-error'));
  }

  function markSectionErrors(errors) {
    clearSectionErrors();
    errors.forEach((e) => {
      const card = $(`#form-body .q-card[data-qid="${e.qid}"]`);
      if (card) card.classList.add('q-error');
    });
  }

  function scrollToFirstError() {
    const card = $('#form-body .q-card.q-error');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /** 跳到某道题所在的部分并高亮它（回访补录时用） */
  function jumpToQuestion(form, qid) {
    const w = state.wizard;
    w.sectionIdx = findQuestionSection(form, qid);
    renderWizardSection();
    setTimeout(() => {
      const card = $(`#form-body .q-card[data-qid="${qid}"]`);
      if (card) { card.classList.add('q-error'); card.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    }, 100);
  }

  /**
   * 「下一步」= v2.3 起完全不拦人。
   * 所有题目都可跳过（老人拒答、家属不掌握情况都很常见，硬拦只会逼出假数据）。
   * 未填项只在页面顶部给一条轻提示，不弹 confirm。
   */
  async function wizardNext() {
    const w = state.wizard;
    const form = FORMS[w.formId];
    const total = form.sections.length + 1;
    if (w.sectionIdx < total - 1) {
      w.sectionIdx++;
      renderWizardSection();
      window.scrollTo(0, 0);
      maybeHintSkipped();
    } else {
      submitQuestionnaire();
    }
  }

  /** 轻提示：当前向导里累计跳过了多少题（仅信息，不阻断） */
  function maybeHintSkipped() {
    const w = state.wizard;
    if (!w) return;
    const form = FORMS[w.formId];
    const res = Forms.validate(form, w.values);
    if (!res.ok && res.errors.length) {
      toast(`已跳过 ${res.errors.length} 题未填，可随时回来补`, 2000);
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
    // v2.3：不拦截。缺项只记录 missingCount，供导出时筛选回访，绝不强迫补齐。
    const res = Forms.validate(form, w.values);
    const incomplete = !res.ok;
    const missing = res.errors.length;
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
      rec.incomplete = incomplete;
      rec.missingCount = missing;
      rec.village = [data.county, data.township, data.village].filter(Boolean).join('') || rec.village;
      rec.title = recordTitle(form, data, rec.title);
      await DB.records.put(rec);
      toast(incomplete ? `问卷已更新（缺 ${missing} 项，可回访补录）` : '问卷已更新 ✓');
    } else {
      recordId = uid();
      const rec = {
        id: recordId,
        type: 'questionnaire',
        formId: w.formId,
        title: recordTitle(form, data, '问卷记录'),
        village: [data.county, data.township, data.village].filter(Boolean).join(''),
        data,
        incomplete,
        missingCount: missing,
        cloneFrom: w.cloneFrom || null,
        gps: pos ? { lat: pos.lat, lng: pos.lng, acc: pos.acc, alt: pos.alt, ts: pos.ts } : null,
        createdAt: now, updatedAt: now, synced: false,
      };
      await DB.records.put(rec);
      await DB.kv.set('draft_' + w.formId, null);
      toast(incomplete ? `已提交（缺 ${missing} 项，可回访补录）` : '问卷已提交 ✓');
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
          const { blob } = await Media.compressImage(f, 1600, 0.85, Media.stampLines(state.profile.village || ''));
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

  /* —— 语音 ——
   *
   * v2.3.1 修复（野外实测反馈：点了保存但记录里没有）：
   *
   * 旧实现的致命问题 —— saveAudio() 里 `await Geo.snapshot(80, 4000)` 最长阻塞 4 秒，
   * 而这 4 秒里音频只存在于内存的 `$('#audio-result')._res`，页面无任何"保存中"反馈；
   * 若期间用户离开页面、或 Promise 因故 reject，函数直接中断且异常被完全吞掉
   * （绑定处没有 .catch），最终 DB 里一个字都没写，录音随内存回收永久消失。
   *
   * 新实现三条原则：
   *   1. 音频先落盘，GPS 后补 —— 拿到 blob 立即写 DB，绝不先等定位；
   *   2. 停止即保存 —— 点「停止」就自动入库，不再依赖第二次手动确认；
   *   3. 录制中增量落盘 —— 每 1 秒分片回调 + 5 秒批量写 KV，
   *      App 被杀/断电后可恢复大部分录音（与轨迹的持久化策略一致）。
   */
  let recorder = null;

  const AUDIO_KV = 'active_recording';
  const AUDIO_FLUSH_MS = 5000;
  let _audioDraft = null;      // { id, blob, mime, ext, duration, startedAt, savedAt }
  let _audioFlushTimer = null;

  /** 把麦克风失败翻译成现场人员能照做的提示 */
  function micErrorText(e) {
    const name = (e && e.name) || '';
    const msg = (e && e.message) || '';
    if (name === 'NotAllowedError' || /denied|permission/i.test(msg)) {
      return '未获得麦克风权限：请到手机「设置 → 应用 → 西南科考采集 → 权限」里允许录音，然后重试';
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
    if (!recorder) {
      $('#audio-result').style.display = 'none';
      $('#audio-rec-hint').style.display = 'none';
      $('#audio-record-btn').textContent = '🎙️ 开始录音';
    }
    $('#audio-record-btn').disabled = !Media.Recorder.available();
    $('#audio-tip').textContent = Media.Recorder.available() ? '' : '此设备/浏览器不支持录音，请使用手机Chrome或Safari';
  }

  /** 录制中增量落盘：把当前已录内容写进 KV，中断后可恢复 */
  async function flushAudioDraft(force) {
    if (!recorder || !recorder.recorder) return false;
    if (_audioFlushTimer && !force) return false;
    if (force && _audioFlushTimer) { clearTimeout(_audioFlushTimer); _audioFlushTimer = null; }
    try {
      const blob = recorder.snapshotBlob();
      if (!blob.size) return false;
      _audioDraft = {
        blob,
        mime: recorder.mime ? recorder.mime.split(';')[0] : 'audio/webm',
        duration: recorder.elapsed,
        startedAt: recorder.startTime,
        savedAt: Date.now(),
      };
      // KV 存 base64（结构化克隆能直接存 Blob，但为了跨版本稳妥用 base64）
      const b64 = await Media.blobToDataURL(blob);
      await DB.kv.set(AUDIO_KV, {
        b64, mime: _audioDraft.mime, duration: _audioDraft.duration,
        startedAt: _audioDraft.startedAt, savedAt: _audioDraft.savedAt,
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  function scheduleAudioFlush() {
    if (_audioFlushTimer) return;
    _audioFlushTimer = setTimeout(() => {
      _audioFlushTimer = null;
      flushAudioDraft();
    }, AUDIO_FLUSH_MS);
  }

  async function clearAudioKV() {
    try { await DB.kv.set(AUDIO_KV, null); } catch (e) { /* 忽略 */ }
  }

  /** 冷启动检查：有没有中断未保存的录音 */
  async function recoverAudioIfAny() {
    if (recorder) return false;   // 正在录，KV 里那份就是当前的，不能当残留清掉
    let saved = null;
    try { saved = await DB.kv.get(AUDIO_KV, null); } catch (e) { saved = null; }
    if (recorder) return false;   // 读 KV 是异步的，期间用户可能刚好点了录音
    if (!saved || !saved.b64) return false;
    const secs = Math.round(saved.duration || 0);
    if (secs < 2) { await clearAudioKV(); return false; }
    const keep = confirm(
      `发现一段中断的录音（约 ${Media.fmtDuration(secs)}，${fmtTime(saved.startedAt || saved.savedAt)}）\n\n` +
      '点「确定」保存为一条语音记录；点「取消」丢弃。'
    );
    if (keep) {
      try {
        const blob = Media.dataURLtoBlob(saved.b64);
        await persistAudioRecord({ blob, mime: saved.mime, duration: secs });
        toast('中断的录音已恢复 ✓', 3200);
      } catch (e) {
        toast('恢复失败：' + (e.message || e), 4000);
        return false;
      }
    }
    await clearAudioKV();
    if (keep) renderRoute();
    return keep;
  }

  /** 把音频写进数据库。只做落盘，不碰 UI —— 自动保存、手动保存、崩溃恢复共用。
   *  返回记录 id。GPS 单独补写，失败不影响音频已保存这一事实。 */
  async function persistAudioRecord(res, caption) {
    const id = uid();
    await DB.records.put({
      id, type: 'audio', title: (caption || '').trim() || '语音记录',
      village: state.profile.village || '',
      data: { caption: (caption || '').trim(), duration: res.duration, gpsPending: true },
      gps: null,
      createdAt: Date.now(), updatedAt: Date.now(), synced: false,
    });
    const ext = res.ext || (res.mime && res.mime.includes('mp4') ? 'm4a'
      : res.mime && res.mime.includes('ogg') ? 'ogg' : 'webm');
    await DB.media.put({
      id: id + ':audio', recordId: id, kind: 'audio',
      name: `audio_${Exporter.timestamp()}.${ext}`, mime: res.mime,
      blob: res.blob, size: res.blob.size, createdAt: Date.now(),
    });
    return id;
  }

  /** 补 GPS：音频已安全落盘后才执行，失败只提示不报错 */
  async function backfillAudioGps(id) {
    try {
      const pos = await Geo.snapshot(80, 6000);
      if (!pos) return false;
      const rec = await DB.records.get(id);
      if (!rec) return false;
      rec.gps = { lat: pos.lat, lng: pos.lng, acc: pos.acc, alt: pos.alt, ts: pos.ts };
      if (rec.data) delete rec.data.gpsPending;
      rec.updatedAt = Date.now();
      await DB.records.put(rec);
      return true;
    } catch (e) {
      return false;
    }
  }

  async function toggleRecord() {
    const btn = $('#audio-record-btn');
    if (!recorder || !recorder.recorder) {
      recorder = new Media.Recorder();
      try {
        await recorder.start(() => { scheduleAudioFlush(); });
      } catch (e) {
        recorder = null;
        toast(micErrorText(e));
        return;
      }
      // 立刻落盘一次，避免刚开始就中断时一个字都没有
      flushAudioDraft(true);
      btn.textContent = `⏹ 停止（${Media.fmtDuration(0)}）`;
      $('#audio-rec-hint').style.display = '';
      $('#audio-result').style.display = 'none';
      recorder._ui = setInterval(() => { btn.textContent = `⏹ 停止（${Media.fmtDuration(recorder.elapsed)}）`; }, 500);
    } else {
      clearInterval(recorder._ui);
      let res = null;
      try {
        res = await recorder.stop();
      } catch (e) {
        toast('停止录音失败：' + (e.message || e), 4000);
        recorder = null;
        return;
      }
      recorder = null;
      $('#audio-rec-hint').style.display = 'none';
      btn.textContent = '🎙️ 重新录音';

      // 关键：立即落盘，不再等用户点第二次按钮
      try {
        _audioDraft = null;
        if (!res.blob || !res.blob.size) {
          toast('没有录到声音，请检查麦克风后重试', 4000);
          await clearAudioKV();
          return;
        }
        const id = await persistAudioRecord(res);
        await clearAudioKV();
        state.lastAudioId = id;

        // UI：显示已保存
        $('#audio-result').style.display = '';
        $('#audio-saved-badge').style.display = '';
        const url = URL.createObjectURL(res.blob);
        const player = $('#audio-player');
        player.src = url;
        $('#audio-result')._res = res;
        $('#audio-result')._id = id;
        $('#audio-duration').textContent = `时长 ${Media.fmtDuration(res.duration)} · ${Media.humanSize(res.blob.size)}`;
        toast('录音已保存 ✓ 可安全离开', 3200);

        // GPS 后台补写（不阻塞、失败也不影响录音已保存）
        backfillAudioGps(id).then((got) => {
          if (got && state.currentRecord && state.currentRecord.id === id) state.currentRecord.gps = true;
        });
      } catch (e) {
        toast('保存录音失败：' + (e.message || e) + '，请重试或截图反馈', 6000);
      }
    }
  }

  /** 「保存说明并返回」：补充说明文字（音频此时已在库里） */
  async function saveAudio() {
    const id = $('#audio-result')._id;
    const caption = $('#audio-caption').value.trim();
    if (!id) { navigate('#/records'); return; }
    try {
      if (caption) {
        const rec = await DB.records.get(id);
        if (rec) {
          rec.title = caption;
          rec.data = rec.data || {};
          rec.data.caption = caption;
          rec.updatedAt = Date.now();
          await DB.records.put(rec);
        }
      }
      $('#audio-caption').value = '';
      $('#audio-result').style.display = 'none';
      $('#audio-result')._res = null;
      $('#audio-result')._id = null;
      $('#audio-saved-badge').style.display = 'none';
      $('#audio-record-btn').textContent = '🎙️ 开始录音';
      toast('已保存 ✓');
      navigate('#/records');
    } catch (e) {
      toast('保存说明失败：' + (e.message || e), 4000);
    }
  }

  /** 丢弃刚录的这段（音频此前已入库，所以要连记录一起删） */
  async function discardAudio() {
    const id = $('#audio-result')._id;
    if (!id) return;
    if (!confirm('确定丢弃这段录音？删除后不可恢复。')) return;
    try {
      const meds = await DB.media.byRecord(id);
      for (const m of meds) await DB.media.del(m.id);
      await DB.records.del(id);
    } catch (e) { /* 忽略 */ }
    $('#audio-caption').value = '';
    $('#audio-result').style.display = 'none';
    $('#audio-result')._res = null;
    $('#audio-result')._id = null;
    $('#audio-saved-badge').style.display = 'none';
    $('#audio-record-btn').textContent = '🎙️ 开始录音';
    toast('已丢弃');
  }

  /* —— 样点 —— */
  /* 现场照片：保存前暂存在内存，点「保存样点」时才落库；
     `qid` 统一用 'waypoint'，「记录详情」与地图缩略图都按它取图。 */
  let wpPhotos = [];

  function renderWpPhotos() {
    const box = $('#wp-photo-preview');
    if (!box) return;
    box.innerHTML = '';
    if (!wpPhotos.length) {
      const empty = document.createElement('div');
      empty.className = 'wp-photo-empty';
      empty.textContent = '尚未添加照片';
      box.appendChild(empty);
      return;
    }
    wpPhotos.forEach((p, i) => {
      const cell = document.createElement('div');
      cell.className = 'wp-photo-cell';
      const img = document.createElement('img');
      img.src = p.url;
      img.alt = '';
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'wp-photo-del';
      del.textContent = '✕';
      del.title = '移除这张';
      del.addEventListener('click', () => {
        try { URL.revokeObjectURL(p.url); } catch (e) { /* ignore */ }
        wpPhotos.splice(i, 1);
        renderWpPhotos();
      });
      cell.appendChild(img);
      cell.appendChild(del);
      box.appendChild(cell);
    });
  }

  /** 压缩后追加到待保存列表（与「照片采集」用同一套压缩参数） */
  async function addWpPhotos(files) {
    if (!files || !files.length) return;
    let n = 0;
    for (const f of files) {
      if (!/^image\//.test(f.type || '')) continue;
      try {
        const { blob } = await Media.compressImage(f, 1600, 0.85, Media.stampLines(state.profile.village || ''));
        wpPhotos.push({ blob, url: URL.createObjectURL(blob) });
        n++;
      } catch (e) { /* 单张失败跳过，不影响其它 */ }
    }
    renderWpPhotos();
    if (n) toast(`已添加 ${n} 张照片`);
    else toast('没有可用的图片文件');
  }

  function prepWaypoint() {
    wpPhotos.forEach((p) => { try { URL.revokeObjectURL(p.url); } catch (e) { /* ignore */ } });
    wpPhotos = [];
    renderWpPhotos();
    refreshWaypointGps();
  }
  function refreshWaypointGps() {
    updateMiniGps($('#wp-gps-text'));
  }

  /** 给某个样点直接追加照片（详情页补拍用），并刷新其缩略图缓存 */
  async function appendWaypointPhotos(record, files) {
    if (!record || !files || !files.length) return;
    const existing = await DB.media.byRecord(record.id);
    let idx = (existing || []).length;
    let n = 0;
    for (const f of files) {
      if (!/^image\//.test(f.type || '')) continue;
      try {
        const { blob } = await Media.compressImage(f, 1600, 0.85, Media.stampLines((record && record.village) || state.profile.village || ''));
        await DB.media.put({
          id: `${record.id}:photo${idx++}`,
          recordId: record.id, qid: 'waypoint', kind: 'photo',
          name: `wp_${Exporter.timestamp()}_${idx}.jpg`, mime: blob.type || 'image/jpeg',
          blob, size: blob.size, createdAt: Date.now(),
        });
        n++;
      } catch (e) { /* 跳过坏图 */ }
    }
    if (!n) { toast('没有可用的图片文件'); return; }
    const rec = await DB.records.get(record.id);
    if (rec) { rec.updatedAt = Date.now(); await DB.records.put(rec); }
    state.thumbsSig = '';   // 让地图缩略图缓存失效，下次进地图重建
    toast(`已添加 ${n} 张照片`);
    renderRecordDetail(record.id);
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
      data: { wname: name, wtype, note, photoCount: wpPhotos.length },
      gps: { lat, lng, acc: Geo.last ? Geo.last.acc : null, alt: Geo.last ? Geo.last.alt : null, ts: Date.now() },
      createdAt: Date.now(), updatedAt: Date.now(), synced: false,
    });
    // 现场照片：随样点一起入库（地图标记会直接用这些照片）
    let i = 0;
    for (const p of wpPhotos) {
      await DB.media.put({
        id: `${id}:photo${i}`, recordId: id, qid: 'waypoint', kind: 'photo',
        name: `wp_${Exporter.timestamp()}_${i + 1}.jpg`, mime: p.blob.type || 'image/jpeg',
        blob: p.blob, size: p.blob.size, createdAt: Date.now(),
      });
      i++;
    }
    const shot = wpPhotos.length;
    wpPhotos.forEach((p) => { try { URL.revokeObjectURL(p.url); } catch (e) { /* ignore */ } });
    wpPhotos = [];
    renderWpPhotos();
    $('#wp-name').value = ''; $('#wp-note').value = '';
    state.thumbsSig = '';
    toast(shot ? `样点与 ${shot} 张照片已保存 ✓` : '样点已保存 ✓');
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
        if (r.save && !r.save.ok) { toast('备份生成成功但保存失败：' + r.save.message, 5000); return; }
        const where = r.save && r.save.where === 'android' ? '' : '（已下载）';
        toast(`备份完成：${r.records} 条记录 / ${r.media} 个媒体文件${where}` + (r.save ? ' · ' + r.save.message : ''));
      } else if (kind === 'csv') {
        const recs = (await DB.records.all()).filter((r) => r.type === 'questionnaire');
        if (!recs.length) { toast('暂无问卷记录'); return; }
        // v2.3：多套问卷分开出表。每套表结构不同，混在一张 CSV 里列会对不齐。
        const groups = new Map();
        for (const r of recs) {
          const fid = r.formId || ACTIVE_FORM_ID;
          if (!FORMS[fid]) continue;
          if (!groups.has(fid)) groups.set(fid, []);
          groups.get(fid).push(r);
        }
        if (!groups.size) { toast('没有可导出的问卷（表单定义缺失）'); return; }
        const saved = [];
        const failed = [];
        for (const [fid, list] of groups) {
          const form = FORMS[fid];
          const csv = Exporter.buildQuestionnaireCSV(list, form);
          const res = await Exporter.downloadFile(
            `${formShortName(fid)}_${Exporter.timestamp()}.csv`,
            new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })
          );
          if (res.ok) saved.push(`${formShortName(fid)} ${list.length}份`);
          else failed.push(formShortName(fid) + '：' + res.message);
        }
        if (failed.length) toast(`部分保存失败 —— ${failed.join('；')}`, 6000);
        else toast(`已导出 ${saved.join('、')}`, 4500);
      } else if (kind === 'codebook') {
        // v2.3：每套问卷一份编码簿
        const saved = [];
        const failed = [];
        for (const f of listForms()) {
          const csv = Exporter.buildCodebookCSV(FORMS[f.id]);
          const res = await Exporter.downloadFile(
            `${formShortName(f.id)}_编码簿_${Exporter.timestamp()}.csv`,
            new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })
          );
          if (res.ok) saved.push(formShortName(f.id));
          else failed.push(formShortName(f.id) + '：' + res.message);
        }
        if (failed.length) toast(`部分保存失败 —— ${failed.join('；')}`, 6000);
        else toast(`已导出 ${saved.length} 份编码簿 · 保存在「下载」目录`, 4500);
      } else if (kind === 'index') {
        const csv = await Exporter.buildRecordsIndexCSV();
        const res = await Exporter.downloadFile(
          `记录清单_${Exporter.timestamp()}.csv`,
          new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })
        );
        if (!res.ok) { toast('保存失败：' + res.message, 5000); return; }
        toast('记录清单已导出 · ' + res.message, 4000);
      }
    } catch (e) {
      toast('导出失败：' + e.message, 5000);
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
    $$('.quick-btn').forEach((b) => {
      if (b.id === 'quick-survey') { b.addEventListener('click', () => openFormPicker()); return; }
      if (b.dataset.go) b.addEventListener('click', () => navigate(b.dataset.go));
    });
    // 访谈登记：新建访谈（弹出对象选择器）/ 同一户再录一位
    $('#iv-new').addEventListener('click', () => navigate('#/note'));
    $('#pick-close').addEventListener('click', closeFormPicker);
    $('#pick-form').addEventListener('click', (e) => {
      if (e.target && e.target.id === 'pick-form') closeFormPicker();
    });
    $('#iv-again').addEventListener('click', async () => {
      const id = $('#iv-again').dataset.src;
      const rec = id ? await DB.records.get(id) : null;
      if (!rec) { toast('还没有问卷记录，先通过「问卷」入口完成一份'); return; }
      navigate(`#/form/${rec.formId || ACTIVE_FORM_ID}/clone/${rec.id}`);
    });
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
    $('#records-new-iv').addEventListener('click', () => openFormPicker());
    $('#records-same-house').addEventListener('click', async () => {
      const recs = (await DB.records.all()).filter((r) => r.type === 'questionnaire');
      const last = recs.sort((a, b) => b.createdAt - a.createdAt)[0];
      if (!last) { toast('还没有访谈记录，先点「＋ 新建访谈」'); return; }
      navigate(`#/form/${last.formId || ACTIVE_FORM_ID}/clone/${last.id}`);
    });
    $$('#records-filters .chip').forEach((c) => c.addEventListener('click', () => { recordFilter = c.dataset.f; renderRecordsList(); }));
    $('#records-search').addEventListener('input', (e) => { recordSearch = e.target.value.trim(); renderRecordsList(); });

    // 记录详情
    $('#record-del').addEventListener('click', deleteCurrentRecord);
    // 详情页里的动态按钮（内容由 innerHTML 生成，用委托绑定）
    $('#record-body').addEventListener('click', (e) => {
      const hit = (sel) => e.target && e.target.closest && e.target.closest(sel);
      if (hit('#detail-add-resp')) {
        const r = state.currentRecord;
        if (r) navigate(`#/form/${r.formId || ACTIVE_FORM_ID}/clone/${r.id}`);
        return;
      }
      if (hit('#detail-add-photo')) {
        const inp = $('#detail-photo-input');
        if (inp) inp.click();
      }
    });
    $('#record-body').addEventListener('change', async (e) => {
      if (e.target && e.target.id === 'detail-photo-input') {
        await appendWaypointPhotos(state.currentRecord, e.target.files);
        e.target.value = '';
      }
    });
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
    // v2.3.1：统一包一层 catch —— 旧代码裸绑定 saveAudio，Promise 一旦 reject
    // 就是完全静默的失败（无 toast、无日志），野外丢数据却毫无感知。
    const guarded = (fn) => () => { try { const p = fn(); if (p && p.catch) p.catch((e) => toast('操作失败：' + ((e && e.message) || e), 6000)); } catch (e) { toast('操作失败：' + ((e && e.message) || e), 6000); } };
    $('#note-save').addEventListener('click', guarded(saveNote));
    $('#photo-save').addEventListener('click', guarded(savePhoto));
    $('#audio-record-btn').addEventListener('click', guarded(toggleRecord));
    $('#audio-save').addEventListener('click', guarded(saveAudio));
    $('#audio-discard').addEventListener('click', guarded(discardAudio));
    $('#wp-gps-refresh').addEventListener('click', retryGps);
    $('#wp-save').addEventListener('click', saveWaypoint);
    // 样点现场照片
    $('#wp-photo-btn').addEventListener('click', () => $('#wp-photo-input').click());
    $('#wp-photo-add').addEventListener('click', () => $('#wp-photo-file').click());
    $('#wp-photo-input').addEventListener('change', async (e) => { await addWpPhotos(e.target.files); e.target.value = ''; });
    $('#wp-photo-file').addEventListener('change', async (e) => { await addWpPhotos(e.target.files); e.target.value = ''; });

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
  let booted = false;
  async function boot() {
    // 幂等：DOMContentLoaded 在某些 WebView / 自动化环境里可能触发多次，
    // 重复执行会重复绑定事件（表现为「一次操作加两张照片」这类诡异问题）。
    if (booted) return;
    booted = true;
    await loadProfile();
    bindEvents();
    /* v2.4.8：iPhone/网页端的「添加到主屏幕」引导只对网页端有意义，
       APK 里装着就是全屏应用，显示这张卡只会误导。 */
    const iosTip = $('#ios-tip-card');
    if (iosTip && window.Saver && window.Saver.isNative()) iosTip.style.display = 'none';
    window.addEventListener('hashchange', renderRoute);
    renderRoute();
    // v2.3：App 被系统杀掉 / 手机没电前先把轨迹落盘。
    // visibilitychange 是移动端最可靠的「要进后台了」信号，
    // pagehide 覆盖 iOS 上切后台不发 visibilitychange 的情况。
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') { scheduleTrackFlush(true); flushAudioDraft(true); }
    });
    window.addEventListener('pagehide', () => { scheduleTrackFlush(true); flushAudioDraft(true); });
    window.addEventListener('beforeunload', () => { scheduleTrackFlush(true); flushAudioDraft(true); });
    // 恢复上次未结束的轨迹（必须在 renderRoute 之后，UI 已就绪）
    setTimeout(() => { recoverTrackIfAny().then((recovered) => { if (recovered) renderRoute(); }); }, 400);
    // v2.3.1：恢复中断的录音（独立于轨迹恢复，避免互相干扰）
    setTimeout(() => { recoverAudioIfAny(); }, 900);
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
  return {
    state, __renderWizardSection: renderWizardSection, __toast: toast,
    __flushTrackForTest: flushTrackNow,
    __recoverTrackForTest: recoverTrackIfAny,
    __clearTrackKVForTest: clearTrackKV,
    // v2.3.1 录音可靠性
    __persistAudioForTest: persistAudioRecord,
    __flushAudioForTest: flushAudioDraft,
    __recoverAudioForTest: recoverAudioIfAny,
    __clearAudioKVForTest: clearAudioKV,
    __backfillAudioGpsForTest: backfillAudioGps,
    // 测试专用：模拟「App 被杀」——丢掉内存里的 recorder 引用而不调用 stop()，
    // 以便验证「KV 里的草稿能被恢复」这条路径。
    __killRecorderForTest: () => {
      if (recorder && recorder._ui) clearInterval(recorder._ui);
      recorder = null;
      return true;
    },
  };
})();
