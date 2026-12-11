/* ============================================================
 * export.js — 数据导出 / 导入 / 服务器同步
 *  1. 完整备份 JSON（含媒体 base64，可跨设备恢复）
 *  2. 问卷数据 CSV（一行一份问卷，选择题存代码，网格/矩阵存 JSON）
 *  3. 编码簿 CSV（题号-代码-选项对照，供分析使用）
 *  4. 记录清单 CSV（全部采集记录索引）
 *  5. 导入备份（按记录ID去重合并）
 *  6. 服务器同步（可选，POST JSON 到配置的接收端）
 * ============================================================ */
'use strict';

const Exporter = (() => {

  /* 保存文件。
     必须走 Saver：APK（Android WebView）里 <a download> + blob URL 是死的，
     Capacitor 没注册 DownloadListener，点了完全没反应 —— 这是野外数据唯一的出口，
     不能靠猜。Saver.saveBlob 在有原生桥时写进系统「下载」目录。
     返回 Promise<{ok, where, message}>，调用方可据此给准确提示。 */
  function downloadFile(filename, blob) {
    if (typeof window !== 'undefined' && window.Saver && window.Saver.saveBlob) {
      return window.Saver.saveBlob(filename, blob);
    }
    // 极端兜底：save.js 未加载时退回旧行为
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    return Promise.resolve({ ok: true, where: 'browser', message: '已下载' });
  }

  function timestamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
  }

  /* ---------- CSV 工具 ---------- */
  function csvCell(v) {
    if (v === undefined || v === null) return '';
    let s;
    if (typeof v === 'object') s = JSON.stringify(v);
    else s = String(v);
    if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function toCSV(rows) {
    return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
  }

  /* ---------- 问卷数据 CSV ---------- */
  function allQuestions(form) {
    return [...(form.meta || []), ...form.sections.flatMap((s) => s.questions)];
  }

  function buildQuestionnaireCSV(records, form) {
    const qs = allQuestions(form);
    const header = ['记录ID', '采集地点', '提交时间', '更新时间', '经度', '纬度', '精度m', '海拔m', '同步状态', '完整性'];
    const otherCols = new Set();
    records.forEach((r) => {
      Object.keys(r.data || {}).forEach((k) => { if (k.endsWith('_other')) otherCols.add(k); });
    });
    const otherList = qs.flatMap((q) => {
      const id = q.id + '_other';
      return otherCols.has(id) ? [id] : [];
    });
    header.push(...qs.map((q) => q.id), ...otherList);
    const rows = [header];
    records
      .slice()
      .sort((a, b) => a.createdAt - b.createdAt)
      .forEach((r) => {
        const d = r.data || {};
        const row = [
          r.id,
          r.village || '',
          new Date(r.createdAt).toISOString(),
          new Date(r.updatedAt || r.createdAt).toISOString(),
          r.gps ? r.gps.lng : '',
          r.gps ? r.gps.lat : '',
          r.gps ? Math.round(r.gps.acc || 0) : '',
          r.gps && r.gps.alt != null ? Math.round(r.gps.alt) : '',
          r.synced ? '已同步' : '未同步',
          r.incomplete ? `不完整（缺${r.missingCount || '?'}项）` : '完整',
        ];
        qs.forEach((q) => {
          let v = d[q.id];
          if (q.type === 'grid' && Array.isArray(v)) {
            /* 网格：把行标签并入（固定行），便于阅读 */
            v = v.map((row, i) => (q.rowsFixed ? Object.assign({ _row: q.rowsFixed[i] }, row) : row));
          }
          row.push(v);
        });
        otherList.forEach((k) => row.push(d[k] || ''));
        rows.push(row);
      });
    return toCSV(rows);
  }

  /* ---------- 编码簿 CSV ---------- */
  function buildCodebookCSV(form) {
    const rows = [['表单ID', '题号', '题干', '题型', '代码/字段', '含义']];
    const metaFields = form.meta || [];
    metaFields.forEach((m) => rows.push([form.id, 'META', m.label, m.type, m.id, '调查信息字段']));
    form.sections.forEach((sec) => {
      sec.questions.forEach((q) => {
        const label = `Q${q.no} ${q.label}`;
        if (q.type === 'radio' || q.type === 'multi' || q.type === 'select') {
          (q.options || []).forEach((o, i) => rows.push([form.id, `Q${q.no}`, q.label, q.type, i + 1, o]));
          if ((q.options || []).some(Forms.optionNeedsText)) rows.push([form.id, `Q${q.no}`, q.label, q.type, q.id + '_other', '“其他”选项的注明文本']);
        } else if (q.type === 'rating') {
          for (let v = 1; v <= 5; v++) rows.push([form.id, `Q${q.no}`, q.label, 'rating', v, v === 1 ? `1（${q.left}）` : v === 5 ? `5（${q.right}）` : String(v)]);
        } else if (q.type === 'grid') {
          (q.columns || []).forEach((c) => {
            if (c.type === 'select') (c.options || []).forEach((o, i) => rows.push([form.id, `Q${q.no}`, q.label, 'grid', `${c.id}=${i + 1}`, o]));
            else rows.push([form.id, `Q${q.no}`, q.label, 'grid', c.id, `${c.label}（${c.type === 'month' ? 'YYYYMM文本' : c.type}）`]);
          });
          rows.push([form.id, `Q${q.no}`, q.label, 'grid', 'JSON数组', '每行为一个对象，列字段见上']);
        } else if (q.type === 'matrix') {
          (q.options || []).forEach((o, i) => rows.push([form.id, `Q${q.no}`, q.label, 'matrix', i + 1, o]));
          rows.push([form.id, `Q${q.no}`, q.label, 'matrix', 'JSON对象', '{"行下标(0起)": 选项代码}']);
        } else if (q.type === 'matrixGrouped') {
          (q.columnGroups || []).forEach((g, gi) => {
            (g.options || []).forEach((o, i) => rows.push([form.id, `Q${q.no}`, `${q.label}·${g.label}`, 'matrixGrouped', `组${gi + 1}代码${i + 1}`, o]));
          });
          rows.push([form.id, `Q${q.no}`, q.label, 'matrixGrouped', 'JSON对象', '{"行下标(0起)": [组1代码,组2代码,组3代码,组4代码]}']);
        } else if (q.type === 'barows') {
          (q.rows || []).forEach((row, ri) => {
            const r = typeof row === 'string' ? { label: row, options: [] } : row;
            (r.options || []).forEach((o, i) => rows.push([form.id, `Q${q.no}`, q.label, 'barows', `行${ri + 1}代码${i + 1}`, `${r.label}：${o}`]));
          });
          rows.push([form.id, `Q${q.no}`, q.label, 'barows', 'JSON对象', '{"行下标(0起)": 选项代码}']);
        } else if (q.type === 'textgroup') {
          (q.fields || []).forEach((f) => rows.push([form.id, `Q${q.no}`, q.label, 'textgroup', f.id, f.label]));
        } else {
          rows.push([form.id, `Q${q.no}`, q.label, q.type, q.id, q.unit ? `数值（${q.unit}）` : '文本']);
        }
      });
    });
    return toCSV(rows);
  }

  /* ---------- 记录清单 CSV ---------- */
  async function buildRecordsIndexCSV() {
    const recs = await DB.records.all();
    // v2.3：多套问卷后，清单里必须能看出每条问卷属于哪个访谈对象
    const rows = [['记录ID', '类型', '访谈对象/表单', '标题', '村/位置', '经度', '纬度', '缺失题数', '采集时间', '同步状态']];
    recs.sort((a, b) => a.createdAt - b.createdAt).forEach((r) => {
      const formLabel = r.type === 'questionnaire'
        ? (typeof FORMS !== 'undefined' && FORMS[r.formId] ? FORMS[r.formId].title : (r.formId || ''))
        : '';
      rows.push([r.id, r.type, formLabel, r.title, r.village || '',
        r.gps ? r.gps.lng : '', r.gps ? r.gps.lat : '',
        r.type === 'questionnaire' ? (r.missingCount || 0) : '',
        new Date(r.createdAt).toISOString(), r.synced ? '已同步' : '未同步']);
    });
    return toCSV(rows);
  }

  /* ---------- 完整备份 ---------- */
  async function buildBackup() {
    const records = await DB.records.all();
    const mediaAll = await DB.media.all();
    const media = [];
    for (const m of mediaAll) {
      const b64 = await Media.blobToDataURL(m.blob);
      media.push({ id: m.id, recordId: m.recordId, name: m.name, mime: m.mime, kind: m.kind, createdAt: m.createdAt, b64 });
    }
    return {
      app: '西南科考采集v2.0',
      schema: 1,
      exportedAt: new Date().toISOString(),
      records,
      media,
    };
  }

  async function exportBackup() {
    const data = await buildBackup();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const res = await downloadFile(`西南科考采集备份_${timestamp()}.json`, blob);
    return { records: data.records.length, media: data.media.length, save: res };
  }

  /* ---------- 导入 ---------- */
  async function importBackup(json) {
    if (!json || !Array.isArray(json.records)) throw new Error('备份文件格式不正确');
    let added = 0, skipped = 0, mediaAdded = 0;
    const existing = new Set((await DB.records.all()).map((r) => r.id));
    for (const r of json.records) {
      if (existing.has(r.id)) { skipped++; continue; }
      await DB.records.put(r);
      existing.add(r.id);
      added++;
    }
    for (const m of (json.media || [])) {
      const exist = await DB.media.get(m.id);
      if (exist) continue;
      const blob = Media.dataURLtoBlob(m.b64);
      await DB.media.put({ id: m.id, recordId: m.recordId, name: m.name, mime: m.mime, kind: m.kind, createdAt: m.createdAt, blob, size: blob.size });
      mediaAdded++;
    }
    return { added, skipped, mediaAdded };
  }

  /* ---------- 服务器同步（可选） ---------- */
  async function syncUpload(serverUrl, onProgress) {
    const unsynced = await DB.records.unsynced();
    let ok = 0, fail = 0;
    for (const r of unsynced) {
      try {
        const mediaList = await DB.media.byRecord(r.id);
        const media = [];
        for (const m of mediaList) {
          media.push({ id: m.id, name: m.name, mime: m.mime, kind: m.kind, b64: await Media.blobToDataURL(m.blob) });
        }
        const resp = await fetch(serverUrl.replace(/\/+$/, '') + '/api/records', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ record: r, media }),
        });
        if (resp.ok) {
          r.synced = true;
          await DB.records.put(r);
          ok++;
        } else fail++;
      } catch (e) { fail++; }
      if (onProgress) onProgress({ ok, fail, total: unsynced.length });
    }
    return { ok, fail, total: unsynced.length };
  }

  /* ---------- 危险操作：清空全部业务数据 ---------- */
  async function wipeAll() {
    const recs = await DB.records.all();
    for (const r of recs) await DB.records.del(r.id);
    const meds = await DB.media.all();
    for (const m of meds) await DB.media.del(m.id);
  }

  return {
    exportBackup, importBackup, buildBackup,
    buildQuestionnaireCSV, buildCodebookCSV, buildRecordsIndexCSV,
    downloadFile, timestamp, syncUpload, wipeAll,
  };
})();
