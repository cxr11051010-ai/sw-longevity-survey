/* ============================================================
 * maps.js — 地图模块（Leaflet + 天地图 + 离线瓦片缓存）
 *
 * 合规说明：
 *  - 底图数据源为天地图（国家地理信息公共服务平台，合规白名单源），
 *    使用 CGCS2000 坐标（≈WGS-84），与 GPS 原始坐标一致。
 *  - 底图类型：矢量政区图(vec+cva) / 地形晕渲图(ter+cta) / 影像图(img+cia)
 *  - 离线策略：所有瓦片先查本地 IndexedDB 缓存，未命中且在线时下载并缓存；
 *    提供“离线地图管理”批量下载指定区域与层级。
 * ============================================================ */
'use strict';

/* ------------------------------------------------------------
 * 天地图 Key 配置
 *
 * 取值优先级（高 → 低）：
 *   1) 本机「我的 → 天地图 Key」里填的自定义 Key（只存本机，不上传）
 *   2) 构建时注入：window.__TDT_KEY__（由 gen-tdt-key.js 生成的 tdt-key.js 提供）
 *
 * ⚠️ 源码内不留任何真实 Key：
 *   下面这个常量**故意留空**。真实的课题组 Key 由 `node gen-tdt-key.js`
 *   （读 TDT_KEY 环境变量）生成 tdt-key.js 注入；tdt-key.js 已在 .gitignore，
 *   不会进入版本库。CI 从 GitHub Secrets 取 Key，本地从本机环境取。
 *
 * 如需更换 Key：
 *   - 普通成员：在「我的 → 天地图 Key」里填入自己的 Key 即可覆盖
 *   - 项目管理员：更新 GitHub Secret `TDT_KEY`（或本机 TDT_KEY 环境变量）后重新构建
 *
 * 注意：本 Key 绑定申请账号，调用量计入该账号配额。
 * 若需在大范围、多设备高频批量下载离线瓦片，请先确认配额余量。
 * ------------------------------------------------------------ */
const DEFAULT_TDT_KEY = '';

/** 构建时注入的 Key（见 index.html 引入的 tdt-key.js）。优先级高于源码默认值。 */
function injectedTdtKey() {
  try {
    return (typeof window !== 'undefined' && window.__TDT_KEY__) || '';
  } catch (e) {
    return '';
  }
}

const Maps = (() => {
  const LAYERS = {
    vec: { name: '政区图', base: 'vec_w', label: 'cva_w' },
    ter: { name: '地形图', base: 'ter_w', label: 'cta_w' },
    img: { name: '影像图', base: 'img_w', label: 'cia_w' },
  };
  const SUBS = ['0', '1', '2', '3', '4', '5', '6', '7'];

  let map = null;
  let currentBase = null;     // 当前底图主层
  let currentLabel = null;    // 注记层
  let currentKind = 'vec';
  let gpsMarker = null;
  let gpsCircle = null;
  let trackLine = null;
  let markersLayer = null;
  let graticule = null;
  let _key = '';
  let downloading = false;
  let downloadCancel = false;

  /** 组装天地图瓦片URL。layerType 形如 vec_w / cva_w / ter_w / img_w */
  function tileUrl(layerType, coords, key) {
    const s = SUBS[(coords.x + coords.y + coords.z) % SUBS.length];
    return `https://t${s}.tianditu.gov.cn/DataServer?T=${layerType}&x=${coords.x}&y=${coords.y}&l=${coords.z}&tk=${key}`;
  }

  /* ---------- 带缓存的瓦片层 ----------
   * 关键：必须遵守 Leaflet 的 tile 契约
   *   1) createTile 一旦声明第 2 个参数 done，Leaflet 就【不会】自动赋 src
   *      （源码依据：_addTile 里 `this.createTile.length < 2 && ...` 才自动 _tileReady）
   *      所以本层必须在返回前自己设置 src，或保证任何路径都调用 done。
   *   2) 绝不能返回一个「尚未设置 src」的 img。无 src 的 img 既不触发 load 也不触发
   *      error，done 永不回调 → 瓦片永远停在 loading，地图一片空白。
   *   3) 因此这里把 src 设为 tileUrl(...)：浏览器立即开始原生加载，load/error 一定触发。
   *      同时并行查本地缓存，若命中则替换为 blob URL（离线可用）。
   *      Leaflet 原生只监听一次 load；替换 src 会再次触发 load，_tileReady 对同一
   *      coords 是幂等的，重复调用无害。
   * ------------------------------------------------------------ */
  const CachedLayer = L.TileLayer.extend({
    createTile(coords, done) {
      const tile = document.createElement('img');
      tile.alt = '';
      let finished = false;
      const finish = (err) => {
        if (finished) return;
        finished = true;
        done(err, tile);
      };
      tile.onload = () => finish(null);
      tile.onerror = () => finish(new Error('tile load failed'));

      // ① 先用在线 URL 起跳，保证一定有 src（离线时 onerror 会兜底）
      if (this._getKey()) {
        tile.src = tileUrl(this._tdtLayer, coords, this._getKey());
      }

      // ② 并行查本地缓存；命中则换成 blob URL（离线也能看到已下载区域）
      this._loadFromCache(tile, coords, finish);

      return tile;
    },

    async _loadFromCache(img, coords, finish) {
      const key = `${this._tdtLayer}/${coords.z}/${coords.x}/${coords.y}`;
      let hit;
      try {
        hit = await DB.tiles.get(key);
      } catch (e) {
        return;                       // 缓存异常不影响在线加载
      }
      if (!hit || !hit.blob) return;  // 未命中：保持在线图片

      const url = URL.createObjectURL(hit.blob);
      img.onload = () => { URL.revokeObjectURL(url); finish(null); };
      img.onerror = () => { URL.revokeObjectURL(url); finish(new Error('cached tile decode failed')); };
      img.src = url;                  // 用缓存的瓦片覆盖在线图
    },
  });

  function makeCached(kind, layerType, opts) {
    const layer = new CachedLayer('', Object.assign({
      tileSize: 256,
      maxZoom: 18,
      minZoom: 3,
      className: 'tdt-tiles',
    }, opts || {}));
    layer._tdtLayer = layerType;
    layer._kind = kind;
    layer._getKey = () => _key;
    return layer;
  }

  /* ---------- 无Key时的经纬网格 ---------- */
  const Graticule = L.GridLayer.extend({
    createTile(coords) {
      const tile = document.createElement('canvas');
      const size = this.getTileSize();
      tile.width = size.x; tile.height = size.y;
      const ctx = tile.getContext('2d');
      ctx.strokeStyle = 'rgba(46,125,50,0.25)';
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, 0.5, size.x - 1, size.y - 1);
      const n = 2 ** coords.z;
      const lngL = (coords.x / n) * 360 - 180;
      const lngR = ((coords.x + 1) / n) * 360 - 180;
      const latT = L.Util.formatNum(Math.atan(Math.sinh(Math.PI * (1 - 2 * coords.y / n))) * 180 / Math.PI, 4);
      const latB = L.Util.formatNum(Math.atan(Math.sinh(Math.PI * (1 - 2 * (coords.y + 1) / n))) * 180 / Math.PI, 4);
      ctx.fillStyle = 'rgba(46,125,50,0.75)';
      ctx.font = '11px sans-serif';
      ctx.fillText(`${lngL.toFixed(2)}E`, 4, 13);
      ctx.fillText(`${latT.toFixed(2)}N`, 4, size.y - 5);
      ctx.textAlign = 'right';
      ctx.fillText(`${lngR.toFixed(2)}E`, size.x - 4, 13);
      ctx.fillText(`${latB.toFixed(2)}N`, size.x - 4, size.y - 5);
      return tile;
    },
  });

  /* ---------- 初始化 ---------- */
  /** 默认 Key：构建时注入的优先，否则用源码内置值 */
  function defaultKey() {
    return injectedTdtKey() || DEFAULT_TDT_KEY;
  }

  async function init(el, opts) {
    opts = opts || {};
    // 本机配置优先；未配置则回落到构建注入值 / 源码内置的课题组 Key
    _key = (await DB.kv.get('tdt_key', '')) || defaultKey();
    map = L.map(el, {
      center: [24.3, 108.8],   // 广西中部
      zoom: 7,
      zoomControl: false,
      attributionControl: true,
    });
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
    map.attributionControl.setPrefix(false);
    markersLayer = L.layerGroup().addTo(map);
    setBasemap(opts.basemap || 'vec', true);
    return map;
  }

  function hasKey() { return !!_key; }

  /** 当前生效的 Key（本机自定义优先，否则为课题组默认） */
  function getKey() { return _key; }

  /** 当前生效的 Key 是否来自内置/注入的默认值（而非本机自定义配置） */
  function usingDefaultKey() { return !!defaultKey() && _key === defaultKey(); }

  /** 保存本机自定义 Key；传空字符串表示「恢复使用默认 Key」 */
  async function setKey(key) {
    _key = (key || '').trim() || defaultKey();
    await DB.kv.set('tdt_key', _key === defaultKey() ? '' : _key);
    setBasemap(currentKind, true);
  }

  async function setBasemap(kind, force) {
    if (!map) return;
    if (!force && kind === currentKind) return;
    currentKind = kind;
    if (currentBase) { map.removeLayer(currentBase); currentBase = null; }
    if (currentLabel) { map.removeLayer(currentLabel); currentLabel = null; }
    if (graticule) { map.removeLayer(graticule); graticule = null; }
    if (!_key) {
      graticule = new Graticule({ maxZoom: 12 }).addTo(map);
      return;
    }
    const conf = LAYERS[kind];
    currentBase = makeCached(kind, conf.base, { zIndex: 1 }).addTo(map);
    currentLabel = makeCached(kind, conf.label, { zIndex: 2 }).addTo(map);
  }

  /* ---------- GPS 显示 ---------- */
  function updateGps(pos, follow) {
    if (!map || !pos) return;
    const ll = [pos.lat, pos.lng];
    if (!gpsMarker) {
      const icon = L.divIcon({
        className: 'gps-dot-wrap',
        html: '<div class="gps-dot"><div class="gps-pulse"></div></div>',
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      gpsMarker = L.marker(ll, { icon, zIndexOffset: 1000 }).addTo(map);
      gpsCircle = L.circle(ll, { radius: pos.acc || 20, color: '#1E88E5', weight: 1, fillColor: '#1E88E5', fillOpacity: 0.12 }).addTo(map);
    } else {
      gpsMarker.setLatLng(ll);
      gpsCircle.setLatLng(ll);
      gpsCircle.setRadius(pos.acc || 20);
    }
    if (follow) map.setView(ll, Math.max(map.getZoom(), 16));
  }

  function flyToGps() {
    if (Geo.last) {
      map.setView([Geo.last.lat, Geo.last.lng], Math.max(map.getZoom(), 16));
      return true;
    }
    return false;
  }

  /* ---------- 记录标记 ---------- */
  const TYPE_STYLE = {
    questionnaire: { color: '#2E7D32', label: '问' },
    note: { color: '#039BE5', label: '记' },
    photo: { color: '#E65100', label: '照' },
    audio: { color: '#6A1B9A', label: '音' },
    waypoint: { color: '#C62828', label: '点' },
    track: { color: '#455A64', label: '迹' },
  };

  let _thumbRef = null;   // 上一次传入的 thumbs 对象引用
  let _thumbUrls = [];    // 由本模块负责释放的 blob URL

  function releaseThumbUrls() {
    _thumbUrls.forEach((u) => { try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ } });
    _thumbUrls = [];
  }

  /**
   * refreshMarkers(records, onOpen, opts)
   *   opts.thumbs —— { recordId: 图片URL }：带现场照片的样点用缩略图作标记，
   *                 点击弹出图片卡片（卡片里可进入详情页）。
   * 关键：thumbs 若与上次是【同一对象引用】，说明还是同一批 URL，
   *      绝不能 revoke —— 否则正在显示的图片会当场失效。
   */
  function refreshMarkers(records, onOpen, opts) {
    if (!map || !markersLayer) return;
    opts = opts || {};
    const thumbs = opts.thumbs || {};
    if (opts.thumbs !== _thumbRef) {
      releaseThumbUrls();
      _thumbRef = opts.thumbs || null;
      _thumbUrls = Object.keys(thumbs)
        .map((k) => thumbs[k])
        .filter((u) => typeof u === 'string' && u.indexOf('blob:') === 0);
    }
    markersLayer.clearLayers();
    (records || []).forEach((r) => {
      if (!r.gps || !r.gps.lat) return;
      const st = TYPE_STYLE[r.type] || TYPE_STYLE.note;
      const thumb = thumbs[r.id];
      const icon = thumb
        ? L.divIcon({
          className: '',
          html: `<div class="rec-pin-wrap" style="--c:${st.color}"><div class="rec-pin-photo" style="--c:${st.color}">`
            + `<img src="${esc2(thumb)}" alt=""><span class="rpp-tag">${st.label}</span></div></div>`,
          iconSize: [44, 52],
          iconAnchor: [22, 52],
        })
        : L.divIcon({
          className: '',
          html: `<div class="rec-pin" style="--c:${st.color}">${st.label}</div>`,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        });
      const m = L.marker([r.gps.lat, r.gps.lng], { icon });
      const title = esc2(r.title);
      const when = new Date(r.createdAt).toLocaleString('zh-CN');
      if (thumb && typeof m.bindPopup === 'function') {
        /* 有照片：点开看到图，再决定是否进详情 */
        m.bindPopup(
          `<div class="rec-pop"><img src="${esc2(thumb)}" alt="">`
          + `<div class="rec-pop-title">${title}</div>`
          + `<div class="rec-pop-sub">${esc2(r.village || '')}<br>${when}</div>`
          + `<button class="rec-pop-open" type="button">查看 / 编辑</button></div>`,
          { maxWidth: 210, minWidth: 150 }
        );
        if (typeof m.on === 'function') {
          m.on('popupopen', (e) => {
            const node = e && e.popup && typeof e.popup.getElement === 'function' ? e.popup.getElement() : null;
            const btn = node && typeof node.querySelector === 'function' ? node.querySelector('.rec-pop-open') : null;
            if (btn && onOpen) btn.onclick = () => onOpen(r);
          });
        }
      } else {
        m.bindTooltip(`<b>${title}</b><br>${r.village || ''}<br>${when}`, { direction: 'top' });
        if (onOpen && typeof m.on === 'function') m.on('click', () => onOpen(r));
      }
      markersLayer.addLayer(m);
    });
  }

  function esc2(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  }

  function refreshTrack(points) {
    if (!map) return;
    if (trackLine) { map.removeLayer(trackLine); trackLine = null; }
    if (points && points.length >= 2) {
      trackLine = L.polyline(points.map((p) => [p.lat, p.lng]), { color: '#C62828', weight: 4, opacity: 0.8, dashArray: '6 4' }).addTo(map);
    }
  }

  /* ---------- 瓦片下载（离线包） ---------- */
  function bboxTiles(bbox, zmin, zmax) {
    const list = [];
    for (let z = zmin; z <= zmax; z++) {
      const n = 2 ** z;
      const x0 = Math.floor((bbox.west + 180) / 360 * n);
      const x1 = Math.floor((bbox.east + 180) / 360 * n);
      const latRad = (lat) => Math.min(Math.max(lat, -85.05112878), 85.05112878) * Math.PI / 180;
      const y0 = Math.floor((1 - Math.log(Math.tan(latRad(bbox.north)) + 1 / Math.cos(latRad(bbox.north))) / Math.PI) / 2 * n);
      const y1 = Math.floor((1 - Math.log(Math.tan(latRad(bbox.south)) + 1 / Math.cos(latRad(bbox.south))) / Math.PI) / 2 * n);
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          list.push({ z, x, y: Math.min(Math.max(y, 0), n - 1) });
        }
      }
    }
    return list;
  }

  function estimateTiles(bbox, zmin, zmax, layerCount) {
    return bboxTiles(bbox, zmin, zmax).length * (layerCount || 2);
  }

  async function downloadArea(bbox, zmin, zmax, kinds, onProgress) {
    if (downloading) throw new Error('已有下载任务在进行');
    if (!_key) throw new Error('请先在设置中配置天地图 Key');
    downloading = true;
    downloadCancel = false;
    try {
      const tasks = [];   // {key, layerType, kind, coords}
      for (const kind of kinds) {
        const conf = LAYERS[kind];
        const tiles = bboxTiles(bbox, zmin, zmax);
        for (const t of tiles) {
          tasks.push({ key: `${conf.base}/${t.z}/${t.x}/${t.y}`, layerType: conf.base, kind, coords: t });
          tasks.push({ key: `${conf.label}/${t.z}/${t.x}/${t.y}`, layerType: conf.label, kind, coords: t });
        }
      }
      let done = 0, fail = 0;
      const total = tasks.length;
      const CONCURRENCY = 3;
      let idx = 0;
      async function worker() {
        while (idx < tasks.length && !downloadCancel) {
          const task = tasks[idx++];
          try {
            const hit = await DB.tiles.get(task.key);
            if (!hit) {
              const url = tileUrl(task.layerType, task.coords, _key);
              const resp = await fetch(url);
              if (resp.ok) {
                const blob = await resp.blob();
                await DB.tiles.put(task.key, blob);
              } else fail++;
            }
          } catch (e) { fail++; }
          done++;
          if (onProgress && done % 5 === 0) onProgress({ done, total, fail, finished: false });
        }
      }
      const workers = [];
      for (let i = 0; i < CONCURRENCY; i++) workers.push(worker());
      await Promise.all(workers);
      if (onProgress) onProgress({ done, total, fail, finished: true, cancelled: downloadCancel });
      return { done, total, fail, cancelled: downloadCancel };
    } finally {
      downloading = false;
      downloadCancel = false;
    }
  }

  function cancelDownload() { downloadCancel = true; }

  /* ---------- 绘制矩形选区（离线下载自定义区域） ---------- */
  let drawRect = null;
  let rectHandler = null;
  function enableDrawRect(onDone) {
    disableDrawRect();
    map.dragging.disable();
    rectHandler = L.drawLocal; // noop 保留
    let startLL = null;
    function onClick(e) {
      if (!startLL) {
        startLL = e.latlng;
        drawRect = L.rectangle([e.latlng, e.latlng], { color: '#C62828', dashArray: '4 4' }).addTo(map);
        map.on('mousemove', onMove);
      } else {
        finish(e.latlng);
      }
    }
    function onMove(e) {
      if (drawRect && startLL) drawRect.setBounds(L.latLngBounds(startLL, e.latlng));
    }
    function finish(endLL) {
      cleanup();
      const bounds = L.latLngBounds(startLL, endLL);
      onDone({ west: bounds.getWest(), east: bounds.getEast(), south: bounds.getSouth(), north: bounds.getNorth() });
    }
    function cleanup() {
      map.off('click', onClick);
      map.off('mousemove', onMove);
      map.dragging.enable();
      rectHandler = null;
    }
    map.on('click', onClick);
    rectHandler = { cleanup };
    return '请点击地图两点框选范围（第一次点击定左上，第二次定右下）';
  }
  function disableDrawRect() {
    if (rectHandler) { rectHandler.cleanup(); rectHandler = null; }
    if (drawRect) { map.removeLayer(drawRect); drawRect = null; }
  }

  function getMap() { return map; }
  function getCurrentKind() { return currentKind; }
  function getBBox() {
    if (!map) return null;
    const b = map.getBounds();
    return { west: b.getWest(), east: b.getEast(), south: b.getSouth(), north: b.getNorth() };
  }

  return {
    init, setKey, setBasemap, hasKey, getKey, usingDefaultKey, LAYERS,
    updateGps, flyToGps, refreshMarkers, refreshTrack,
    estimateTiles, downloadArea, cancelDownload,
    enableDrawRect, disableDrawRect,
    getMap, getCurrentKind, getBBox, TYPE_STYLE,
    DEFAULT_TDT_KEY,
    // v2.3：给详情页迷你地图用 —— 同样带 IndexedDB 离线瓦片缓存，
    // 不再依赖 navigator.onLine，野外离线也能看到轨迹底图。
    makeCached, tileUrl,
  };
})();
