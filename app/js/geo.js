/* ============================================================
 * geo.js — GPS 定位与坐标工具
 * 天地图使用 CGCS2000（≈WGS-84），与 GPS 原始坐标一致，无需偏移转换。
 * ============================================================ */
'use strict';

const Geo = (() => {
  let last = null;          // 最近一次定位 {lat,lng,acc,alt,heading,speed,ts}
  let watchId = null;
  const listeners = [];
  let lastError = null;

  function emit(pos) {
    last = pos;
    listeners.forEach((fn) => { try { fn(pos); } catch (e) { console.error(e); } });
  }

  function start() {
    if (watchId !== null || !('geolocation' in navigator)) return;
    watchId = navigator.geolocation.watchPosition(
      (p) => {
        lastError = null;
        emit({
          lat: p.coords.latitude,
          lng: p.coords.longitude,
          acc: p.coords.accuracy,
          alt: p.coords.altitude,
          heading: p.coords.heading,
          speed: p.coords.speed,
          ts: p.timestamp,
        });
      },
      (err) => { lastError = err.message || String(err.code); },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 }
    );
  }

  function onChange(fn) {
    listeners.push(fn);
    if (last) fn(last);
  }

  /** 等待一次精度达到 accMax 的定位（用于保存记录前抓取位置），超时返回当前 last */
  function snapshot(accMax = 30, timeoutMs = 6000) {
    return new Promise((resolve) => {
      if (last && last.acc <= accMax) return resolve(last);
      const timer = setTimeout(() => { resolve(last); }, timeoutMs);
      onChange((p) => {
        if (p.acc <= accMax) { clearTimeout(timer); resolve(p); }
      });
    });
  }

  /* ---------- 格式化 ---------- */
  function fmtDMS(v, isLat) {
    const hemi = isLat ? (v >= 0 ? 'N' : 'S') : (v >= 0 ? 'E' : 'W');
    const abs = Math.abs(v);
    const d = Math.floor(abs);
    const mFloat = (abs - d) * 60;
    const m = Math.floor(mFloat);
    const sec = ((mFloat - m) * 60).toFixed(1);
    return `${hemi} ${d}°${String(m).padStart(2, '0')}′${String(sec).padStart(4, '0')}″`;
  }

  function fmtPos(p) {
    if (!p) return '未获取';
    return `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}（±${Math.round(p.acc)}m）`;
  }

  /** 两点间距离（米），haversine */
  function distance(a, b) {
    const R = 6371000;
    const dLat = (b.lat - a.lat) * Math.PI / 180;
    const dLng = (b.lng - a.lng) * Math.PI / 180;
    const la1 = a.lat * Math.PI / 180;
    const la2 = b.lat * Math.PI / 180;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  return { start, onChange, snapshot, get last() { return last; }, get lastError() { return lastError; }, fmtDMS, fmtPos, distance };
})();
