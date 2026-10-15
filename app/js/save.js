/* ============================================================
 * save.js — 导出落盘（Web 与 Android WebView 双通道）
 *
 * 为什么需要这个模块？
 *   网页版里 `downloadFile()` 用 <a download> + blob URL 就能弹出保存框，
 *   但在 **Android WebView 里这条路是死的**：
 *     · Capacitor 的 WebView 没有注册 DownloadListener，
 *       `<a download>` 触发的下载没有任何接管者，点了就是没反应；
 *     · blob: URL 无法长按「链接另存为」，也没有可分享的实体文件。
 *   结果：APK 里四个导出按钮（完整备份 / 问卷 CSV / 编码簿 / 记录清单）
 *   全部失效 —— 而这恰恰是野外数据唯一的出口。
 *
 * 两条通道：
 *   1. 原生桥（Android）：window.AndroidBridge.saveBase64(name, mime, b64)
 *      由 patch-android.js 注入的 MainActivity 实现，
 *      写入 MediaStore 的 Download 目录（Android 10+ 无需存储权限）。
 *   2. 网页兜底：<a download>，保持原有行为。
 *
 * 对外只暴露一个 saveBlob(filename, blob)，导出方无需关心平台差异。
 * ============================================================ */
'use strict';

const Saver = (() => {
  /* 平台判定：MainActivity 注入的桥存在即视为原生环境。
     不用 Capacitor.isNativePlatform() —— 该模块在本项目的加载顺序里
     不保证已就绪，直接探桥更可靠。 */
  function nativeBridge() {
    const b = (typeof window !== 'undefined') ? window.AndroidBridge : null;
    return b && typeof b.saveBase64 === 'function' ? b : null;
  }

  function isNative() {
    return !!nativeBridge();
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        const s = String(fr.result || '');
        const comma = s.indexOf(',');
        resolve(comma > -1 ? s.slice(comma + 1) : s);
      };
      fr.onerror = () => reject(new Error('读取文件内容失败'));
      fr.readAsDataURL(blob);
    });
  }

  /* 网页通道：保持原有实现（<a download>） */
  function webDownload(filename, blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }

  /* 统一的保存入口。
     返回 { ok, where, message } —— 导出方据此给用户准确提示，
     而不是笼统的「导出成功」（旧代码在原生环境下就是谎报）。 */
  async function saveBlob(filename, blob) {
    const bridge = nativeBridge();
    if (!bridge) {
      webDownload(filename, blob);
      return { ok: true, where: 'browser', message: '已下载到浏览器下载目录' };
    }
    try {
      const b64 = await blobToBase64(blob);
      const res = bridge.saveBase64(filename, blob.type || 'application/octet-stream', b64);
      let parsed = null;
      try { parsed = JSON.parse(String(res)); } catch (e) { parsed = null; }
      if (parsed && parsed.ok) {
        return { ok: true, where: 'android', message: parsed.path || '已保存到「下载」目录' };
      }
      const why = (parsed && parsed.error) || String(res || '原生保存返回异常');
      return { ok: false, where: 'android', message: why };
    } catch (e) {
      return { ok: false, where: 'android', message: e.message || String(e) };
    }
  }

  return { saveBlob, isNative, blobToBase64, webDownload };
})();

if (typeof window !== 'undefined') window.Saver = Saver;
