/* ============================================================
 * media.js — 照片压缩与语音录制
 * ============================================================ */
'use strict';

const Media = (() => {
  /** 水印行构造：第1行 = 村名 · 拍摄时间；第2行 = 经纬度（±精度）
   *  village 缺省时不加前缀；GPS 未定位时只输出时间行。 */
  function stampLines(village) {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const t = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const lines = [(village ? village + ' · ' : '') + t];
    try {
      const s = (typeof Geo !== 'undefined') && Geo.status();
      if (s && s.last) lines.push(Geo.fmtPos(s.last));
    } catch (e) { /* 无 Geo 环境时只打时间 */ }
    return lines;
  }

  /** 照片文件压缩：最长边 maxEdge，JPEG quality。
   *  wmLines 非空时在右下角烙水印（右对齐、无底条）：
   *  采样水印区背景亮度自适应字色（暗背景白字 / 亮背景黑字），加对比描边保证清晰。 */
  function compressImage(file, maxEdge = 1600, quality = 0.85, wmLines = null) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        try {
          let { width: w, height: h } = img;
          const scale = Math.min(1, maxEdge / Math.max(w, h));
          w = Math.round(w * scale);
          h = Math.round(h * scale);
          const canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          if (wmLines && wmLines.length) {
            const fs = Math.max(14, Math.round(w * 0.028));
            const lh = Math.round(fs * 1.4);
            const padX = Math.round(fs * 0.7);
            const padY = Math.round(fs * 0.55);
            const barH = padY * 2 + lh * wmLines.length;
            /* 采样水印区背景平均亮度 → 暗背景用白字，亮背景用黑字 */
            let lum = 128;
            try {
              const rw = Math.min(w, Math.round(w * 0.6));
              const rh = Math.min(h, barH + Math.round(fs));
              const d = ctx.getImageData(w - rw, h - rh, rw, rh).data;
              let sum = 0, n = 0;
              for (let i = 0; i + 2 < d.length; i += 16) {
                sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                n++;
              }
              if (n) lum = sum / n;
            } catch (e) { /* getImageData 不可用时按中间灰处理 */ }
            const onDark = lum < 128;
            ctx.textBaseline = 'top';
            ctx.textAlign = 'right';
            ctx.font = `${fs}px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif`;
            ctx.lineWidth = Math.max(2, Math.round(fs * 0.14));
            ctx.strokeStyle = onDark ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.9)';
            ctx.fillStyle = onDark ? '#FFFFFF' : '#1A1A1A';
            wmLines.forEach((t, i) => {
              const y = h - barH + padY + i * lh;
              ctx.strokeText(t, w - padX, y);
              ctx.fillText(t, w - padX, y);
            });
          }
          canvas.toBlob(
            (blob) => {
              URL.revokeObjectURL(url);
              if (blob) resolve({ blob, w, h });
              else reject(new Error('压缩失败'));
            },
            'image/jpeg',
            quality
          );
        } catch (e) { URL.revokeObjectURL(url); reject(e); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片读取失败')); };
      img.src = url;
    });
  }

  /** 语音录制器：自动挑选可用编码（安卓 webm/opus，iOS mp4/aac）
   *
   * v2.3.1 起支持**录制中增量落盘**：构造时传 onChunk，每次拿到新音频分片
   * 都会回调一次，调用方据此把片段写进 IndexedDB。
   * 这样 App 被系统杀掉 / 手机没电时，已录的部分不会全丢。
   */
  class Recorder {
    constructor(opts) {
      this.stream = null;
      this.recorder = null;
      this.chunks = [];
      this.startTime = 0;
      this.timerId = null;
      this.mime = null;
      this.onChunk = (opts && opts.onChunk) || null;
      this.savedChunks = 0;   // 已通过 onChunk 上交的分片数
    }
    static supportedMimes() {
      const list = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/aac',
        'audio/ogg;codecs=opus',
      ];
      return list.filter((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m));
    }
    static available() {
      return !!(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    }
    /** 把已录分片打包成 Blob（不停止录音，用于中途落盘/恢复） */
    snapshotBlob() {
      const type = this.mime ? this.mime.split(';')[0] : 'audio/webm';
      return new Blob(this.chunks, { type });
    }
    async start(onChunk) {
      if (!Recorder.available()) throw new Error('此设备不支持语音录制');
      if (onChunk) this.onChunk = onChunk;
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimes = Recorder.supportedMimes();
      this.mime = mimes[0] || '';
      this.recorder = new MediaRecorder(this.stream, this.mime ? { mimeType: this.mime } : undefined);
      this.chunks = [];
      this.savedChunks = 0;
      this.recorder.ondataavailable = (e) => {
        if (!e.data || !e.data.size) return;
        this.chunks.push(e.data);
        // 交给调用方落盘。回调抛错不能影响录音本身，所以吞掉异常。
        if (this.onChunk) {
          try { this.onChunk(this.snapshotBlob(), this.chunks.length); } catch (err) { /* 忽略 */ }
          this.savedChunks = this.chunks.length;
        }
      };
      this.recorder.start(1000);
      this.startTime = Date.now();
    }
    get elapsed() { return Math.round((Date.now() - this.startTime) / 1000); }
    stop() {
      return new Promise((resolve, reject) => {
        if (!this.recorder) return reject(new Error('未在录音'));
        const elapsed = this.elapsed;
        this.recorder.onstop = () => {
          try {
            this.stream.getTracks().forEach((t) => t.stop());
            const type = this.mime ? this.mime.split(';')[0] : 'audio/webm';
            const blob = new Blob(this.chunks, { type });
            const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : type.includes('webm') ? 'webm' : 'audio';
            resolve({ blob, mime: type, ext, duration: elapsed });
          } catch (e) { reject(e); }
        };
        this.recorder.stop();
      });
    }
    /** 放弃录音：停掉麦克风且不产出结果 */
    abort() {
      try {
        if (this.recorder && this.recorder.state !== 'inactive') {
          this.recorder.onstop = null;
          this.recorder.ondataavailable = null;
          this.recorder.stop();
        }
        if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
      } catch (e) { /* 忽略 */ }
      this.chunks = [];
    }
  }

  function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = reject;
      fr.readAsDataURL(blob);
    });
  }

  function dataURLtoBlob(dataURL) {
    const [head, b64] = dataURL.split(',');
    const mime = (head.match(/:(.*?);/) || [, 'application/octet-stream'])[1];
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  function humanSize(bytes) {
    if (!bytes && bytes !== 0) return '-';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + ' MB';
    return (bytes / 1073741824).toFixed(2) + ' GB';
  }

  function fmtDuration(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  return { compressImage, stampLines, Recorder, blobToDataURL, dataURLtoBlob, humanSize, fmtDuration };
})();
