/* ============================================================
 * geo.js — GPS 定位、定位权限管理与坐标工具
 * 天地图使用 CGCS2000（≈WGS-84），与 GPS 原始坐标一致，无需偏移转换。
 *
 * 本模块负责三件事：
 *   1) 权限：查询 / 申请定位权限，区分「未询问 / 已授权 / 已拒绝 / 不支持 / 非安全上下文」；
 *   2) 定位：watchPosition 持续定位，失败自动降级重试（高精度GPS → 网络定位）；
 *   3) 状态：对外广播状态变化，供 UI 说明「为什么要授权、去哪里授权」。
 * ============================================================ */
'use strict';

const Geo = (() => {
  /** 权限状态 */
  const PERM = {
    UNKNOWN: 'unknown',           // 尚未判定（Safari 等不支持权限查询）
    PROMPT: 'prompt',             // 未询问 → 可以直接弹窗申请
    GRANTED: 'granted',           // 已授权
    DENIED: 'denied',             // 已拒绝 → 只能去系统/浏览器设置里改
    UNSUPPORTED: 'unsupported',   // 设备/浏览器无定位能力
    INSECURE: 'insecure',         // 非 HTTPS，浏览器强制禁用定位
  };
  /** 错误码 */
  const ERR = { DENIED: 'denied', UNAVAILABLE: 'unavailable', TIMEOUT: 'timeout', UNKNOWN: 'unknown' };

  /** 失败重试节奏（毫秒） */
  const RETRY_DELAYS = [3000, 8000, 20000, 45000];

  let last = null;                // 最近一次定位 {lat,lng,acc,alt,heading,speed,ts}
  let watchId = null;             // watchPosition 句柄
  let perm = PERM.UNKNOWN;        // 当前权限状态
  let lastError = null;           // 结构化错误码（ERR.*）
  let hintText = '';              // 面向用户的一句提示
  let retryCount = 0;
  let retryTimer = null;
  let noFixTimer = null;          // 长时间无定位的看门狗
  let highAccuracy = true;        // 当前是否使用高精度

  const listeners = new Set();        // 位置变化订阅
  const statusListeners = new Set();  // 状态变化订阅

  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  /* ---------------- 环境识别 ---------------- */
  function isNative() {
    return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function'
      && window.Capacitor.isNativePlatform());
  }
  function ua() { return (navigator && navigator.userAgent) || ''; }
  /** 微信 / QQ / 钉钉等内置浏览器：iOS 上 iOS 版微信 WebView 会直接拒绝定位 */
  function isInAppBrowser() { return /MicroMessenger|QQ\/|DingTalk|Weibo|AlipayClient/i.test(ua()); }
  function isWeChat() { return /MicroMessenger/i.test(ua()); }
  /** 是否为安全上下文（定位只在安全上下文可用） */
  function isSecure() {
    if (isNative()) return true;                 // Capacitor 内为 https://localhost
    if (window.isSecureContext === true) return true;
    const h = (location && location.hostname) || '';
    return location.protocol === 'https:' || h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
  }
  function supported() { return typeof navigator !== 'undefined' && 'geolocation' in navigator; }

  /* ---------------- 状态广播 ---------------- */
  function status() {
    return {
      perm,
      error: lastError,
      hint: hintText,
      last,
      watching: watchId !== null,
      secure: isSecure(),
      native: isNative(),
      inApp: isInAppBrowser(),
      wechat: isWeChat(),
      supported: supported(),
      needAction: perm === PERM.PROMPT || perm === PERM.DENIED,
    };
  }

  function setPerm(next) {
    if (perm === next) return;
    perm = next;
    emitStatus();
  }

  function emitStatus() {
    const s = status();
    statusListeners.forEach((fn) => { try { fn(s); } catch (e) { console.error(e); } });
  }

  function emit(pos) {
    last = pos;
    buildHint();            // 拿到位置后 hint 必须随 last 一起重算
    emitStatus();
    listeners.forEach((fn) => { try { fn(pos); } catch (e) { console.error(e); } });
  }

  /** 依据当前状态生成一句可直接展示给用户的提示 */
  function buildHint() {
    if (!supported()) {
      hintText = '当前浏览器不支持定位，请改用手机 Chrome / Safari 打开本应用。';
      return hintText;
    }
    if (!isSecure()) {
      hintText = '当前页面不是 HTTPS（或非本机地址），浏览器已禁用定位。请用发布后的 https 网址打开。';
      return hintText;
    }
    if (isWeChat() && !isNative()) {
      hintText = '微信内置浏览器会阻止定位。请点右上角「···」→ 在浏览器中打开，再允许定位。';
      return hintText;
    }
    if (perm === PERM.DENIED) {
      hintText = isNative()
        ? '定位权限已被关闭。请到「手机设置 → 应用 → 西南科考采集 → 权限 → 位置」中允许后再点「重新定位」。'
        : '定位权限已被拒绝。请点地址栏的锁形/ⓘ 图标 → 网站设置 → 位置 → 允许，然后刷新页面。';
      return hintText;
    }
    if (perm === PERM.PROMPT) {
      hintText = '尚未授权定位。点右侧「开启定位」，在弹窗中选择「允许」。';
      return hintText;
    }
    if (lastError === ERR.DENIED) {
      hintText = '定位被拒绝，请检查系统/浏览器的位置权限后点「重新定位」。';
      return hintText;
    }
    if (lastError === ERR.UNAVAILABLE) {
      hintText = '暂时搜不到卫星。请确认手机「位置信息」已开启，并到室外开阔处；正在自动重试…';
      return hintText;
    }
    if (lastError === ERR.TIMEOUT) {
      hintText = '定位超时（可能处于室内或信号弱），正在自动重试…';
      return hintText;
    }
    if (perm === PERM.GRANTED) {
      hintText = last ? '' : '已授权，正在搜索卫星，请到开阔处等待几秒…';
      return hintText;
    }
    hintText = '正在检查定位权限…';
    return hintText;
  }

  /* ---------------- 权限查询 ---------------- */
  async function refreshPermission() {
    if (!supported()) { perm = PERM.UNSUPPORTED; buildHint(); emitStatus(); return perm; }
    if (!isSecure()) { perm = PERM.INSECURE; buildHint(); emitStatus(); return perm; }
    if (navigator.permissions && typeof navigator.permissions.query === 'function') {
      try {
        const st = await navigator.permissions.query({ name: 'geolocation' });
        perm = st.state === 'granted' ? PERM.GRANTED : st.state === 'denied' ? PERM.DENIED : PERM.PROMPT;
        // 用户在系统/浏览器设置里改动权限后，自动跟上
        st.onchange = () => {
          const prev = perm;
          perm = st.state === 'granted' ? PERM.GRANTED : st.state === 'denied' ? PERM.DENIED : PERM.PROMPT;
          if (perm === PERM.GRANTED && prev !== PERM.GRANTED) { lastError = null; retryCount = 0; highAccuracy = true; }
          buildHint();
          emitStatus();
          if (perm === PERM.GRANTED) startWatch();
        };
      } catch (e) {
        // Safari / 旧版浏览器不支持 geolocation 权限查询：保持 UNKNOWN，靠实际定位结果推断
        if (perm === PERM.UNKNOWN) perm = PERM.PROMPT;
      }
    } else if (perm === PERM.UNKNOWN) {
      perm = PERM.PROMPT;
    }
    buildHint();
    emitStatus();
    return perm;
  }

  /* ---------------- 定位 ---------------- */
  function onPos(p) {
    retryCount = 0;
    lastError = null;
    highAccuracy = true;
    clearRetry();
    clearNoFixTimer();
    if (perm !== PERM.GRANTED) setPerm(PERM.GRANTED);
    emit({
      lat: p.coords.latitude,
      lng: p.coords.longitude,
      acc: p.coords.accuracy,
      alt: p.coords.altitude,
      heading: p.coords.heading,
      speed: p.coords.speed,
      ts: p.timestamp || Date.now(),
    });
  }

  function onErr(err) {
    const code = err && typeof err === 'object' ? err.code : null;
    if (code === 1) {
      lastError = ERR.DENIED;
      stopWatch();                    // 已被拒绝，继续 watch 只会反复报错
    } else if (code === 2) {
      lastError = ERR.UNAVAILABLE;
    } else if (code === 3) {
      lastError = ERR.TIMEOUT;
    } else {
      lastError = ERR.UNKNOWN;
    }
    if (code === 1) setPerm(PERM.DENIED);
    buildHint();
    emitStatus();
    if (code !== 1) scheduleRetry();
  }

  function scheduleRetry() {
    if (retryTimer !== null) return;
    // 连续失败 2 次仍无解 → 降级为网络定位（室内/城市峡谷通常能拿到粗定位）
    if (retryCount >= 1) highAccuracy = false;
    const delay = RETRY_DELAYS[Math.min(retryCount, RETRY_DELAYS.length - 1)];
    retryCount++;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      restartWatch();
    }, delay);
  }

  function clearRetry() {
    if (retryTimer !== null) { clearTimeout(retryTimer); retryTimer = null; }
  }

  function clearNoFixTimer() {
    if (noFixTimer !== null) { clearTimeout(noFixTimer); noFixTimer = null; }
  }

  /** 授权成功但长时间拿不到位置 → 给一次软提示（不改权限状态） */
  function armNoFixWatchdog() {
    clearNoFixTimer();
    if (last) return;
    noFixTimer = setTimeout(() => {
      noFixTimer = null;
      if (last) return;
      if (!lastError) lastError = ERR.UNAVAILABLE;
      buildHint();
      emitStatus();
    }, 25000);
  }

  function stopWatch() {
    if (watchId !== null && supported()) {
      try { navigator.geolocation.clearWatch(watchId); } catch (e) { /* ignore */ }
    }
    watchId = null;
    clearNoFixTimer();
  }

  function startWatch() {
    if (!supported() || watchId !== null || perm === PERM.UNSUPPORTED || perm === PERM.INSECURE) return;
    try {
      watchId = navigator.geolocation.watchPosition(onPos, onErr, {
        enableHighAccuracy: highAccuracy,
        maximumAge: highAccuracy ? 3000 : 60000,
        timeout: highAccuracy ? 20000 : 40000,
      });
    } catch (e) {
      lastError = ERR.UNKNOWN;
      emitStatus();
      scheduleRetry();
      return;
    }
    armNoFixWatchdog();
    emitStatus();
  }

  function restartWatch() {
    if (perm === PERM.DENIED || perm === PERM.UNSUPPORTED || perm === PERM.INSECURE) return;
    stopWatch();
    startWatch();
  }

  /**
   * 启动定位（幂等）。会先查权限；未授权时不弹窗，等用户点按钮走 request()。
   */
  async function start() {
    await refreshPermission();
    if (perm === PERM.UNSUPPORTED || perm === PERM.INSECURE) return status();
    if (perm === PERM.GRANTED) startWatch();
    else buildHint();
    emitStatus();
    return status();
  }

  /**
   * 申请权限并取一次位置。必须在用户点击（手势）里调用，浏览器/系统才会弹授权框。
   * 返回 Promise<status>；成功时 last 已就绪。
   */
  function request(timeoutMs = 25000) {
    return new Promise((resolve) => {
      if (!supported() || !isSecure()) {
        buildHint();
        emitStatus();
        resolve(status());
        return;
      }
      // 未授权 → 这次调用本身就会触发权限弹窗
      if (watchId === null) startWatch();
      let settled = false;
      const finish = () => { if (settled) return; settled = true; resolve(status()); };
      try {
        navigator.geolocation.getCurrentPosition(
          (p) => { onPos(p); finish(); },
          (err) => { onErr(err); finish(); },
          { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 }
        );
      } catch (e) {
        lastError = ERR.UNKNOWN;
        emitStatus();
        finish();
      }
      setTimeout(finish, timeoutMs + 2000);
    });
  }

  /** 用户点「重新定位」：重置重试与精度策略再来一遍 */
  async function retry() {
    await refreshPermission();
    lastError = null;
    retryCount = 0;
    highAccuracy = true;
    clearRetry();
    buildHint();
    emitStatus();
    if (perm === PERM.DENIED || perm === PERM.UNSUPPORTED || perm === PERM.INSECURE) return status();
    // 仍未授权 → 借这次点击把授权弹窗叫出来
    if (perm === PERM.PROMPT) return request();
    restartWatch();
    return status();
  }

  /**
   * 订阅位置变化；返回取消订阅函数。
   */
  function onChange(fn) {
    listeners.add(fn);
    if (last) { try { fn(last); } catch (e) { console.error(e); } }
    return () => listeners.delete(fn);
  }

  /** 订阅状态（权限/错误/提示）变化；立即回调一次当前状态 */
  function onStatus(fn) {
    statusListeners.add(fn);
    try { fn(status()); } catch (e) { console.error(e); }
    return () => statusListeners.delete(fn);
  }

  /** 等待一次精度达到 accMax 的定位（保存记录前抓取位置），超时返回当前 last */
  function snapshot(accMax = 30, timeoutMs = 6000) {
    return new Promise((resolve) => {
      if (last && last.acc <= accMax) return resolve(last);
      // 还没授权 — 保存动作本身是用户手势，顺手申请一次
      if (perm === PERM.PROMPT && supported() && isSecure()) {
        request(timeoutMs).then(() => {
          if (last && last.acc <= accMax) return resolve(last);
          waitFix(accMax, timeoutMs).then(resolve);
        });
        return;
      }
      waitFix(accMax, timeoutMs).then(resolve);
    });
  }

  function waitFix(accMax, timeoutMs) {
    return new Promise((resolve) => {
      let off = null;
      const timer = setTimeout(() => { if (off) off(); resolve(last); }, timeoutMs);
      off = onChange((p) => {
        if (p.acc <= accMax) { clearTimeout(timer); if (off) off(); resolve(p); }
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

  return {
    PERM, ERR,
    start, request, retry, stop: stopWatch, refreshPermission,
    onChange, onStatus, status, snapshot,
    get last() { return last; },
    get lastError() { return lastError; },
    get permission() { return perm; },
    get hint() { return hintText || buildHint(); },
    fmtDMS, fmtPos, distance,
  };
})();
