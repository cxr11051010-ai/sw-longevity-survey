/* ============================================================
 * verify_v23_render.js — v2.3 新 UI 的真实浏览器验收
 *
 * 用无头 Chrome + 裸 CDP（Node 22 自带全局 WebSocket，无需 puppeteer）。
 * 验收目标（对应三条用户需求）：
 *   1) 首页「新建访谈」能弹出对象选择器，列出 3 类访谈对象
 *   2) 问卷页没有任何红色必填星号
 *   3) 地图页轨迹按钮可用
 * 顺带抓 JS 控制台错误（0 才算通过）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const URL_BASE = process.env.APP_URL || 'http://127.0.0.1:3000/';
const OUTDIR = path.join(__dirname, 'shots_v23');
const PORT = 9333;

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

if (!fs.existsSync(OUTDIR)) fs.mkdirSync(OUTDIR, { recursive: true });

/* ---------- 极简 CDP 客户端 ---------- */
class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }
  send(method, params) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('timeout ' + method)); }
      }, 30000);
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', {
      expression: expr, returnByValue: true, awaitPromise: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' :: ' + (r.exceptionDetails.exception || {}).description);
    return r.result && r.result.value;
  }
}

(async () => {
  const userDir = path.join(process.env.TEMP || '/tmp', 'cdp_v23_' + Date.now());
  const chrome = spawn(CHROME, [
    '--headless=new',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + userDir,
    '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--hide-scrollbars',
    '--window-size=430,932',
    'about:blank',
  ], { stdio: 'ignore' });

  const cleanup = () => { try { chrome.kill(); } catch (e) { /* ignore */ } };
  process.on('exit', cleanup);

  // 等 devtools 端口
  let target = null;
  for (let i = 0; i < 40; i++) {
    await delay(300);
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
      if (target && target.webSocketDebuggerUrl) break;
    } catch (e) { /* 还没起来 */ }
  }
  if (!target) { console.error('无法连接无头 Chrome'); process.exit(1); }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', rej);
    setTimeout(() => rej(new Error('ws open timeout')), 10000);
  });
  const cdp = new CDP(ws);

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 430, height: 932, deviceScaleFactor: 2, mobile: true,
  });

  const results = [];
  const R = (name, ok, extra) => {
    results.push({ name, ok: !!ok, extra: extra === undefined ? '' : String(extra) });
    console.log((ok ? '  ✓ ' : '  ✗ ') + name + (extra !== undefined ? ' → ' + extra : ''));
  };

  // 注入一个假的天地图 key（本地服务不含 tdt-key.js）
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.__TDT_KEY__="0123456789abcdef0123456789abcdef";',
  });

  const errors = [];
  const drainLogs = () => {
    while (cdp.events.length) {
      const e = cdp.events.shift();
      if (e.method === 'Runtime.exceptionThrown') {
        errors.push('EXC: ' + (e.params.exceptionDetails.text || '') + ' ' +
          ((e.params.exceptionDetails.exception || {}).description || ''));
      }
      if (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') {
        errors.push('ERR: ' + (e.params.args || []).map((a) => a.value || a.description || '').join(' '));
      }
      if (e.method === 'Log.entryAdded' && e.params.entry.level === 'error') {
        errors.push('LOG: ' + e.params.entry.text);
      }
    }
  };

  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const p = path.join(OUTDIR, name + '.png');
    fs.writeFileSync(p, Buffer.from(r.data, 'base64'));
    return p;
  };

  const goto = async (hash) => {
    await cdp.eval(`location.hash=${JSON.stringify(hash)};`);
    await delay(700);
  };

  console.log('\n=== v2.3 新 UI 无头 Chrome 验收 ===\n');

  /* ---------- 1. 首页 ---------- */
  await cdp.send('Page.navigate', { url: URL_BASE });
  await delay(2500);
  drainLogs();
  await shot('01-home');

  R('首页加载', await cdp.eval('!!document.querySelector("#home-interview")'));
  const ivHint = await cdp.eval('document.querySelector("#iv-hint").textContent');
  R('访谈登记提示已改成"可选访谈对象"', /家属|村干部/.test(ivHint), ivHint.slice(0, 40));

  /* ---------- 2. 对象选择器 ---------- */
  await cdp.eval('document.querySelector("#iv-new").click();');
  await delay(500);
  drainLogs();
  await shot('02-form-picker');

  const pickVisible = await cdp.eval(
    'getComputedStyle(document.querySelector("#pick-form")).display !== "none"');
  R('点「新建访谈」弹出选择器', pickVisible);

  const items = await cdp.eval(
    '[...document.querySelectorAll("#pick-list .pick-item")].map(e => e.textContent.trim())');
  R('选择器列出 3 类访谈对象', items && items.length === 3, items && items.length + ' 项');
  R('含「长寿老人」', (items || []).some((x) => /长寿/.test(x)));
  R('含「家属 / 照护者」', (items || []).some((x) => /家属|照护/.test(x)));
  R('含「村干部」', (items || []).some((x) => /村干部/.test(x)));
  R('每项显示题量与时长', (items || []).every((x) => /约\s*\d|\d+\s*题|部分/.test(x)),
    (items || []).map((x) => x.slice(0, 26)).join(' | '));

  /* ---------- 3. 干部问卷：无红星 ---------- */
  await cdp.eval(`
    [...document.querySelectorAll('#pick-list .pick-item')]
      .find(e => /村干部/.test(e.textContent)).click();
  `);
  await delay(900);
  drainLogs();
  await shot('03-cadre-form-meta');

  R('已进入村干部问卷', await cdp.eval('(location.hash||"").includes("village_cadre_2026")'),
    await cdp.eval('location.hash'));
  R('第1屏无任何红星', await cdp.eval('document.querySelectorAll("#form-body .q-req").length === 0'));
  const prog = await cdp.eval('document.querySelector("#form-progress").textContent.trim()');
  R('章节进度显示正常', /^\d+\s*\/\s*\d+$/.test(prog), prog);

  // 直接点"下一步"若干次，验证不拦人
  const totalStr = await cdp.eval('document.querySelector("#form-progress").textContent');
  const total = Number(String(totalStr).split('/')[1].trim());
  for (let i = 0; i < total - 1; i++) {
    await cdp.eval('document.querySelector("#form-next").click();');
    await delay(260);
  }
  drainLogs();
  await shot('04-cadre-form-last');
  const lastProg = await cdp.eval('document.querySelector("#form-progress").textContent.trim()');
  R('空表可一路点到最后一屏（零拦截）', lastProg === `${total} / ${total}`, lastProg);
  const nextTxt = await cdp.eval('document.querySelector("#form-next").textContent');
  R('末屏按钮为「提交问卷」', /提交问卷/.test(nextTxt), nextTxt);
  R('最后一屏仍无红星', await cdp.eval('document.querySelectorAll("#form-body .q-req").length === 0'));

  /* ---------- 4. 老人问卷也确认无红星 ---------- */
  await goto('#/form/changshou_202607');
  await delay(600);
  drainLogs();
  await shot('05-changshou-form');
  R('老人问卷同样无红星', await cdp.eval('document.querySelectorAll("#form-body .q-req").length === 0'));
  R('老人问卷有章节导航条', await cdp.eval('document.querySelectorAll("#form-nav .nav-chip").length >= 9'),
    await cdp.eval('document.querySelectorAll("#form-nav .nav-chip").length'));

  /* ---------- 5. 地图与轨迹 ---------- */
  await goto('#/map');
  await delay(1600);
  drainLogs();
  await shot('06-map');
  R('地图页轨迹按钮在', await cdp.eval('!!document.querySelector("#track-btn")'));
  const trackTxt = await cdp.eval('document.querySelector("#track-btn").textContent');
  R('轨迹按钮文案正常', /记录轨迹/.test(trackTxt), trackTxt);

  /* ---------- 6. 我的页导出按钮 ---------- */
  await goto('#/me');
  await delay(800);
  drainLogs();
  await shot('07-me');
  const kinds = await cdp.eval(
    '[...document.querySelectorAll(".export-btn")].map(b => b.dataset.kind)');
  R('导出四个入口齐全', (kinds || []).length === 4, (kinds || []).join(','));

  /* ---------- 6b. v2.3.1 录音页结构（野外丢录音的修复） ---------- */
  await goto('#/audio');
  await delay(800);
  drainLogs();
  await shot('08-audio');
  R('录音页有开始录音按钮', await cdp.eval('!!document.querySelector("#audio-record-btn")'));
  R('录音页有录制中提示条', await cdp.eval('!!document.querySelector("#audio-rec-hint")'));
  R('录音页有「已自动保存」徽标容器', await cdp.eval('!!document.querySelector("#audio-saved-badge")'));
  R('录音页有丢弃按钮', await cdp.eval('!!document.querySelector("#audio-discard")'));
  R('保存按钮文案已改为「保存说明并返回」',
    /保存说明/.test(await cdp.eval('document.querySelector("#audio-save").textContent')),
    await cdp.eval('document.querySelector("#audio-save").textContent'));
  R('说明输入框标注可稍后补充',
    await cdp.eval(`(function(){
      var l = document.querySelector('label[for], #audio-caption');
      var box = document.querySelector('#audio-result');
      return box ? /可稍后在记录详情里补充/.test(box.textContent) : false;
    })()`));
  R('录音结果区默认隐藏（未录音时不显示）',
    await cdp.eval('getComputedStyle(document.querySelector("#audio-result")).display === "none"'));

  /* ---------- 7. 控制台错误 ---------- */
  drainLogs();
  const realErrors = errors.filter((e) => !/favicon|tdt-key|ERR_FILE_NOT_FOUND|net::ERR|404/i.test(e));
  R('无 JS 运行时错误', realErrors.length === 0, realErrors.slice(0, 3).join(' ;; '));

  console.log('\n' + '='.repeat(52));
  const okCount = results.filter((r) => r.ok).length;
  console.log(`通过 ${okCount} 项，失败 ${results.length - okCount} 项`);
  console.log(`截图目录：${OUTDIR}`);
  if (realErrors.length) { console.log('控制台错误：'); realErrors.slice(0, 8).forEach((e) => console.log('  - ' + e)); }

  fs.writeFileSync(path.join(__dirname, 'verify_v23_render_result.json'),
    JSON.stringify({ pass: okCount, fail: results.length - okCount, results, errors: realErrors,
      shots: fs.readdirSync(OUTDIR) }, null, 2));

  try { await cdp.send('Browser.close'); } catch (e) { /* ignore */ }
  cleanup();
  process.exit(results.length - okCount ? 1 : 0);
})().catch((e) => { console.error('验收脚本异常：', e.message); process.exit(1); });
