/* 回归测试：geo.js 的定位权限状态机与失败重试。
 * 防住的 bug：Android WebView 未声明定位权限 → 既不弹授权框也拿不到位置；
 *            定位失败后单次 watch 死掉 → GPS 卡片永远停在「正在搜索卫星…」。
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('C:/Users/taozh/.workbuddy/binaries/node/workspace/node_modules/jsdom');

const APP = 'C:/Users/taozh/WorkBuddy/2026-09-21-22-34-32/app';
let pass = 0, fail = 0;
const failures = [];
function t(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (extra ? ' → ' + extra : '')); console.log('  ✗ ' + name + (extra ? ' → ' + extra : '')); }
}

const src = fs.readFileSync(path.join(APP, 'js/geo.js'), 'utf8');

/** 造一个可控的 JSDOM 环境 + geolocation 桩 */
function makeEnv({ url = 'https://localhost/', hasGeo = true, permState = 'prompt', ua = 'Mozilla/5.0 (Linux; Android 14)', hasPermApi = true } = {}) {
  const dom = new JSDOM('<!DOCTYPE html><body></body>', { url, pretendToBeVisual: true, runScripts: 'outside-only' });
  const w = dom.window;

  const calls = { watch: 0, clear: 0, current: 0, opts: [] };
  let watchCb = null, errCb = null;

  if (hasGeo) {
    w.navigator.geolocation = {
      watchPosition(onPos, onErr, opts) {
        calls.watch++; calls.opts.push(opts);
        watchCb = onPos; errCb = onErr;
        return 1000 + calls.watch;
      },
      clearWatch() { calls.clear++; },
      getCurrentPosition(onPos, onErr, opts) {
        calls.current++; calls.opts.push(opts);
        errCb = onErr;
        if (permState === 'granted') onPos({ coords: { latitude: 24.1, longitude: 108.2, accuracy: 12, altitude: 300, heading: null, speed: null }, timestamp: Date.now() });
        else if (permState === 'denied') onErr({ code: 1 });
        // prompt 状态：什么都不回调，模拟等待用户点弹窗
      },
    };
  }
  if (hasPermApi) {
    w.navigator.permissions = { query: async () => ({ state: permState, onchange: null }) };
  }
  Object.defineProperty(w.navigator, 'userAgent', { value: ua, configurable: true });

  const ctx = { w, calls, pos: (lat = 24.2, acc = 10) => watchCb && watchCb({ coords: { latitude: lat, longitude: 108.3, accuracy: acc, altitude: 200, heading: 0, speed: 0 }, timestamp: Date.now() }), err: (code) => errCb && errCb({ code }) };
  w.eval(src + '\nwindow.Geo = Geo;');
  ctx.Geo = w.Geo;
  return ctx;
}

(async () => {
  console.log('=== 1. 环境与权限判定 ===');

  // 1.1 无 geolocation API
  {
    const { Geo } = makeEnv({ hasGeo: false });
    const s = await Geo.start();
    t('无定位API → perm=unsupported', s.perm === 'unsupported', s.perm);
    t('无定位API → 提示改浏览器', /浏览器不支持定位/.test(s.hint), s.hint);
    t('无定位API → needAction=false（不必再申请）', s.needAction === false);
  }

  // 1.2 非安全上下文（http + 局域网IP）
  {
    const { Geo, calls } = makeEnv({ url: 'http://192.168.1.9:8099/', permState: 'prompt' });
    const s = await Geo.start();
    t('非HTTPS → perm=insecure', s.perm === 'insecure', s.perm);
    t('非HTTPS → 提示 https', /HTTPS/.test(s.hint), s.hint);
    t('非HTTPS → 不启动 watch（浏览器必然拒绝）', calls.watch === 0, 'watch=' + calls.watch);
    t('非HTTPS → secure 标志为 false', s.secure === false);
  }

  // 1.3 未询问（prompt）
  {
    const { Geo, calls } = makeEnv({ permState: 'prompt' });
    const s = await Geo.start();
    t('prompt → perm=prompt', s.perm === 'prompt', s.perm);
    t('prompt → needAction=true（UI 显示「开启定位」）', s.needAction === true);
    t('prompt → 提示要选「允许」', /允许/.test(s.hint), s.hint);
    t('prompt → start() 不擅自弹窗（等用户点击）', calls.current === 0, 'current=' + calls.current);
  }

  // 1.4 已授权 → 直接持续定位
  {
    const { Geo, calls, pos } = makeEnv({ permState: 'granted' });
    const s = await Geo.start();
    t('granted → 启动 watchPosition', calls.watch === 1, 'watch=' + calls.watch);
    t('granted → 使用高精度', calls.opts[0].enableHighAccuracy === true);
    pos(24.5, 8);
    t('拿到位置 → last 有值', !!Geo.last && Geo.last.lat === 24.5);
    t('拿到位置 → error 清空', Geo.lastError === null);
    t('拿到位置 → hint 清空', Geo.hint === '', JSON.stringify(Geo.hint));
  }

  // 1.5 已拒绝
  {
    const { Geo, calls } = makeEnv({ permState: 'denied' });
    const s = await Geo.start();
    t('denied → perm=denied', s.perm === 'denied', s.perm);
    t('denied → 不启动 watch', calls.watch === 0, 'watch=' + calls.watch);
    t('denied → 提示去哪开权限', /权限/.test(s.hint), s.hint);
    t('denied → needAction=true', s.needAction === true);
  }

  console.log('\n=== 2. request()：用户手势内申请权限 ===');
  {
    const { Geo, calls } = makeEnv({ permState: 'granted' });
    const s = await Geo.request(3000);
    t('request() 调用了 getCurrentPosition（才会弹授权框）', calls.current === 1, 'current=' + calls.current);
    t('request() 期间同时挂了 watch', calls.watch === 1, 'watch=' + calls.watch);
    t('request() 成功返回位置', !!s.last && s.last.acc === 12);
    t('request() 后 perm=granted', s.perm === 'granted', s.perm);
  }
  {
    const { Geo } = makeEnv({ permState: 'denied' });
    const s = await Geo.request(1500);
    t('request() 被拒 → perm=denied', s.perm === 'denied', s.perm);
    t('request() 被拒 → error=denied', s.error === 'denied', s.error);
    t('request() 被拒 → 停止 watch（避免反复报错）', s.watching === false);
  }

  console.log('\n=== 3. 失败自动降级重试（否则永远卡在「搜索卫星」） ===');
  {
    const { Geo, calls, err } = makeEnv({ permState: 'granted' });
    await Geo.start();
    const before = calls.watch;
    err(2);                       // POSITION_UNAVAILABLE
    const s1 = Geo.status();
    t('错误码2 → error=unavailable', s1.error === 'unavailable', s1.error);
    t('错误码2 → 提示重试中', /重试/.test(s1.hint), s1.hint);
    await new Promise((r) => setTimeout(r, 3400));   // 等第一次重试（3s）
    t('3s 后自动重新 watchPosition', calls.watch === before + 1, `${before} → ${calls.watch}`);
    // 第二次失败 → 触发精度降级（retryCount>=2）
    err(3);
    await new Promise((r) => setTimeout(r, 8300));   // 等第二次重试（8s）
    t('第二次失败后再次重试', calls.watch === before + 2, `${before} → ${calls.watch}`);
    const last = calls.opts[calls.opts.length - 1];
    t('连续失败后降级为网络定位（enableHighAccuracy=false）', last.enableHighAccuracy === false);
    t('降级后放宽超时并允许旧缓存', last.timeout >= 40000 && last.maximumAge >= 60000);
  }

  console.log('\n=== 4. snapshot()：保存记录前抓位置，且不泄漏监听 ===');
  {
    const { Geo, pos } = makeEnv({ permState: 'granted' });
    await Geo.start();
    let count = 0;
    const off = Geo.onChange(() => { count++; });
    off();
    const c0 = count;
    pos(24.9, 5);
    t('取消订阅后不再回调（旧实现会永久泄漏）', count === c0, `${c0} → ${count}`);
  }
  {
    const { Geo, pos } = makeEnv({ permState: 'granted' });
    await Geo.start();
    const p = await Geo.snapshot(30, 1500);
    t('无位置时 snapshot 超时返回 null', p === null, String(p));
    setTimeout(() => pos(24.7, 4), 100);
    const p2 = await Geo.snapshot(30, 2000);
    t('精度达标时 snapshot 返回该位置', !!p2 && p2.acc === 4, JSON.stringify(p2));
  }

  console.log('\n=== 5. 微信内置浏览器提示 ===');
  {
    const { Geo } = makeEnv({ permState: 'prompt', ua: 'Mozilla/5.0 MicroMessenger/8.0.49' });
    const s = await Geo.start();
    t('识别出微信内置浏览器', s.wechat === true);
    t('提示改用系统浏览器打开', /在浏览器中打开/.test(s.hint), s.hint);
  }

  console.log('\n=== 6. 原生(Capacitor)提示文案区分 ===');
  {
    const { Geo, w } = makeEnv({ permState: 'denied', url: 'https://localhost/' });
    w.Capacitor = { isNativePlatform: () => true };
    const s = await Geo.start();
    t('原生环境识别', s.native === true);
    t('原生 → 提示去「手机设置→应用→权限」', /手机设置/.test(s.hint), s.hint);
    t('原生环境视为安全上下文', s.secure === true);
  }

  console.log('\n=========================');
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  fs.writeFileSync(path.join(__dirname, 'test_geo_result.json'),
    JSON.stringify({ pass, fail, failed: failures }, null, 2), 'utf8');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('\n测试异常:', e);
  fs.writeFileSync(path.join(__dirname, 'test_geo_result.json'),
    JSON.stringify({ pass, fail, failed: failures, error: String((e && e.stack) || e) }, null, 2), 'utf8');
  process.exit(2);
});
