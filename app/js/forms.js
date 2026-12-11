/* ============================================================
 * forms.js — 通用表单引擎（由 schema 驱动渲染）
 * 支持题型：radio / multi / text / textarea / number / month /
 *           date / select / rating / grid / matrix / matrixGrouped / barows / textgroup
 * 特色：跳转逻辑(showIf)、"其他请注明"自动文本框、必填校验、
 *       题目附件拍照(attach，如画钟测验)、查看模式
 * ============================================================ */
'use strict';

const Forms = (() => {

  const OTHER_RE = /（请注明）|\(请注明\)|（填机构名）|（填机构名称）/;
  function optionNeedsText(opt) {
    return OTHER_RE.test(opt) || opt === '其他' || opt === '其它';
  }

  function el(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    return e;
  }

  /* ---------------- 校验（v2.3：软校验，永不拦截） ---------------- */
  /**
   * 返回 {ok, errors:[{qid, msg}]}
   *
   * v2.3 起语义变化：**所有题目都可跳过**。
   * - 不再读 q.required 做拦截（schema 里的 required 仅作为历史数据保留）。
   * - errors 的用途从「拦人」变成「提交后汇总提示」，前端不再据此阻塞流程。
   * - meta 字段通过 opts.includeMeta 控制是否计入（默认计入，用于备份完整性提示）。
   *
   * 现场采访中老人拒答、中途离场、家属不掌握情况都很常见，
   * 强制填写只会让调查员瞎编，反而污染数据。
   */
  function validate(form, values, opts) {
    const o = opts || {};
    const errors = [];
    const allQs = o.onlyQuestions
      ? [...form.sections.flatMap((s) => s.questions)]
      : [...(form.meta || []), ...form.sections.flatMap((s) => s.questions)];
    for (const q of allQs) {
      if (!isQuestionVisible(q, values)) continue;
      if (!questionHasValue(q, values)) {
        errors.push({ qid: q.id, msg: `「${stripNo(q.label)}」未填` });
      }
    }
    return { ok: errors.length === 0, errors };
  }

  function stripNo(label) {
    return String(label).replace(/^【[^】]*】/, '').slice(0, 18) + (String(label).length > 18 ? '…' : '');
  }

  /* ---------------- 取值显示（查看模式） ---------------- */
  function displayValue(q, values, v) {
    if (v === undefined || v === null || v === '') return '';
    switch (q.type) {
      case 'radio': case 'select':
        return q.options[v - 1] || String(v);
      case 'multi':
        return (v || []).map((i) => q.options[i - 1]).filter(Boolean).join('；');
      case 'rating':
        return `${v} 分`;
      case 'grid': {
        if (!Array.isArray(v) || !v.length) return '';
        const rowsShow = q.rowsFixed ? q.rowsFixed.length : v.length;
        const out = [];
        for (let i = 0; i < rowsShow; i++) {
          const row = v[i] || {};
          const parts = q.columns.map((c) => {
            const cv = row[c.id];
            if (cv === undefined || cv === null || cv === '') return null;
            const shown = c.type === 'select' ? (c.options[cv - 1] || cv) : cv;
            const short = (c.short || c.label).replace(/（.*?）/g, '');
            return `${short}:${shown}`;
          }).filter(Boolean);
          if (!parts.length) continue;
          const name = q.rowsFixed ? q.rowsFixed[i] : `#${i + 1}`;
          out.push(`${name}：${parts.join('，')}`);
        }
        return out.join('\n');
      }
      case 'matrix': {
        const out = [];
        (q.rows || []).forEach((rn, i) => {
          const val = v && v[i];
          if (val) out.push(`${rn}：${q.options[val - 1]}`);
        });
        return out.join('\n') || '（未作答）';
      }
      case 'matrixGrouped': {
        const out = [];
        (q.rows || []).forEach((rn, i) => {
          const arr = v && v[i];
          if (arr && arr.some((x) => x)) {
            const parts = q.columnGroups.map((g, gi) => arr[gi] ? `${g.label}:${g.options[arr[gi] - 1]}` : null).filter(Boolean);
            out.push(`${rn}：${parts.join('，')}`);
          }
        });
        return out.join('\n') || '（未作答）';
      }
      /* 逐行独立选项（如 D09 日常生活活动：每行判级标准不同） */
      case 'barows': {
        const out = [];
        (q.rows || []).forEach((row, i) => {
          const r = barRow(row);
          const pick = v && v[i];
          if (pick) out.push(`${r.label}：${r.options[pick - 1] || pick}`);
        });
        return out.join('\n') || '（未作答）';
      }
      case 'textgroup': {
        return (q.fields || []).map((f) => {
          const val = v && v[f.id];
          return val ? `${f.label}：${val}` : null;
        }).filter(Boolean).join('\n') || '（未填）';
      }
      default:
        /* 旧记录可能残留与新题型不符的结构值（如表单改版后 grid→textarea），
         * 统一降级为空串，避免把 [object Object] 显示给用户。 */
        if (v && typeof v === 'object') return '';
        return String(v) + (q.unit ? ` ${q.unit}` : '');
    }
  }

  /* ---------------- 渲染 ---------------- */
  /**
   * renderSection(container, form, questions, values, opts)
   * opts: { mode:'edit'|'view', onChange(qid, value), onAttach(qid, file) }
   */
  function renderSection(container, form, questions, values, opts) {
    container.innerHTML = '';
    const mode = opts.mode || 'edit';
    questions.forEach((q) => {
      if (mode === 'edit' && !isQuestionVisible(q, values)) return;
      const box = el('div', 'q-card');
      box.dataset.qid = q.id;

      /* —— 题干 —— */
      // v2.3：不再渲染红色星号。所有题目均为可跳过，未填只在提交时汇总提示。
      // v2.4.3：题号徽章直接用 no 原值（联合问卷为 A01/B01…，A/B卷为 1/2/…），
      //         不再额外拼 "Q" 前缀——纸质卷编号本身就是 A01 这种模块号。
      const head = el('div', 'q-head');
      const noBadge = (q.no !== undefined && q.no !== null && q.no !== '')
        ? `<span class="q-no">${esc(String(q.no))}</span>` : '';
      head.appendChild(el('div', 'q-label', `${noBadge}<span>${esc(q.label)}</span>`));
      if (q.unit) head.appendChild(el('span', 'q-unit', `单位：${q.unit}`));
      box.appendChild(head);
      if (q.hint) box.appendChild(el('div', 'q-hint', esc(q.hint)));
      if (mode === 'view' && !questionHasValue(q, values) && !q.attach) {
        box.appendChild(el('div', 'q-skipped', '（未填写/不适用）'));
        container.appendChild(box);
        return;
      }

      switch (q.type) {
        case 'radio': renderRadio(box, q, values, opts, mode); break;
        case 'multi': renderMulti(box, q, values, opts, mode); break;
        case 'rating': renderRating(box, q, values, opts, mode); break;
        case 'select': renderSelect(box, q, values, opts, mode); break;
        case 'text': case 'number': case 'month': case 'date': case 'textarea':
          renderInput(box, q, values, opts, mode); break;
        case 'textgroup': renderTextGroup(box, q, values, opts, mode); break;
        case 'grid': renderGrid(box, q, values, opts, mode); break;
        case 'matrix': renderMatrix(box, q, values, opts, mode); break;
        case 'matrixGrouped': renderMatrixGrouped(box, q, values, opts, mode); break;
        case 'barows': renderBarRows(box, q, values, opts, mode); break;
      }

      /* —— 附件（如画钟照片） —— */
      if (q.attach) renderAttach(box, q, values, opts, mode);

      /* —— “其他”文本框 —— */
      if (mode === 'edit' && (q.type === 'radio' || q.type === 'multi' || q.type === 'select')) {
        const otherOptIdx = (q.options || []).findIndex(optionNeedsText);
        if (otherOptIdx >= 0) {
          const wrap = el('div', 'other-wrap');
          const key = q.id + '_other';
          const inp = el('input', 'other-input');
          inp.type = 'text';
          inp.placeholder = q.otherLabel || '请注明：';
          inp.value = values[key] || '';
          inp.addEventListener('input', () => { values[key] = inp.value; opts.onChange(key, inp.value); });
          wrap.appendChild(inp);
          box.appendChild(wrap);
          box._otherInput = inp;
          syncOtherVisibility(box, q, values);
        }
      }

      container.appendChild(box);
    });
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function syncOtherVisibility(box, q, values) {
    const inp = box._otherInput;
    if (!inp) return;
    const v = values[q.id];
    const otherIdx = (q.options || []).findIndex(optionNeedsText) + 1;
    const active = q.type === 'multi' ? (Array.isArray(v) && v.includes(otherIdx)) : (v === otherIdx);
    inp.style.display = active ? '' : 'none';
    if (!active && values[q.id + '_other']) {
      /* 保留已填文本但隐藏 */
    }
  }

  /* —— 单选 —— */
  function renderRadio(box, q, values, opts, mode) {
    const list = el('div', 'opt-list');
    q.options.forEach((opt, i) => {
      const val = i + 1;
      const row = el('label', 'opt-row' + (values[q.id] === val ? ' sel' : ''));
      row.innerHTML = `<span class="opt-dot${values[q.id] === val ? ' on' : ''}"></span><span class="opt-text">${esc(opt)}</span>`;
      if (mode === 'edit') {
        row.addEventListener('click', (e) => {
          e.preventDefault();
          values[q.id] = val;
          opts.onChange(q.id, val);
          list.querySelectorAll('.opt-row').forEach((r, j) => {
            r.classList.toggle('sel', j + 1 === val);
            r.querySelector('.opt-dot').classList.toggle('on', j + 1 === val);
          });
          syncOtherVisibility(box, q, values);
        });
      }
      list.appendChild(row);
    });
    box.appendChild(list);
  }

  /* —— 多选 —— */
  function renderMulti(box, q, values, opts, mode) {
    if (!Array.isArray(values[q.id])) values[q.id] = values[q.id] || [];
    const list = el('div', 'opt-list');
    const cur = values[q.id];
    q.options.forEach((opt, i) => {
      const val = i + 1;
      const on = cur.includes(val);
      const row = el('label', 'opt-row' + (on ? ' sel' : ''));
      row.innerHTML = `<span class="opt-box${on ? ' on' : ''}"></span><span class="opt-text">${esc(opt)}</span>`;
      if (mode === 'edit') {
        row.addEventListener('click', (e) => {
          e.preventDefault();
          const idx = cur.indexOf(val);
          if (idx >= 0) cur.splice(idx, 1); else cur.push(val);
          opts.onChange(q.id, cur);
          row.classList.toggle('sel', cur.includes(val));
          row.querySelector('.opt-box').classList.toggle('on', cur.includes(val));
          syncOtherVisibility(box, q, values);
        });
      }
      list.appendChild(row);
    });
    box.appendChild(list);
  }

  /* —— 1-5 评分 —— */
  function renderRating(box, q, values, opts, mode) {
    const wrap = el('div', 'rating-wrap');
    wrap.appendChild(el('span', 'rating-anchor', esc(q.left)));
    const row = el('div', 'rating-row');
    for (let v = 1; v <= 5; v++) {
      const c = el('div', 'rating-cell' + (values[q.id] === v ? ' sel' : ''), String(v));
      if (mode === 'edit') {
        c.addEventListener('click', () => {
          values[q.id] = v;
          opts.onChange(q.id, v);
          row.querySelectorAll('.rating-cell').forEach((x, j) => x.classList.toggle('sel', j + 1 === v));
        });
      }
      row.appendChild(c);
    }
    wrap.appendChild(row);
    wrap.appendChild(el('span', 'rating-anchor', esc(q.right)));
    box.appendChild(wrap);
  }

  /* —— 下拉 —— */
  function renderSelect(box, q, values, opts, mode) {
    const sel = el('select', 'in-select');
    sel.appendChild(new Option('— 请选择 —', ''));
    q.options.forEach((opt, i) => sel.appendChild(new Option(opt, String(i + 1))));
    sel.value = values[q.id] ? String(values[q.id]) : '';
    if (mode === 'edit') {
      sel.addEventListener('change', () => {
        values[q.id] = sel.value ? Number(sel.value) : undefined;
        opts.onChange(q.id, values[q.id]);
        syncOtherVisibility(box, q, values);
      });
    } else sel.disabled = true;
    box.appendChild(sel);
  }

  /* —— 输入框 —— */
  function renderInput(box, q, values, opts, mode) {
    let inp;
    if (q.type === 'textarea') {
      inp = el('textarea', 'in-text');
      inp.rows = 4;
    } else {
      inp = el('input', 'in-text');
      if (q.type === 'number') { inp.type = 'number'; inp.inputMode = 'decimal'; inp.step = 'any'; }
      else if (q.type === 'month') { inp.type = 'text'; inp.inputMode = 'numeric'; inp.placeholder = 'YYYYMM，如199003'; inp.maxLength = 6; }
      else if (q.type === 'date') inp.type = 'date';
      else inp.type = 'text';
    }
    if (q.placeholder) inp.placeholder = q.placeholder;
    /* 表单改版后旧记录可能在此题存着 grid/matrix 结构值，直接塞进 input 会得到
     * "[object Object]"，并在输入时把旧结构覆盖成垃圾字符串 —— 非标量一律忽略。 */
    const raw = values[q.id];
    inp.value = (raw == null || typeof raw === 'object') ? '' : raw;
    if (mode === 'edit') {
      inp.addEventListener('input', () => {
        values[q.id] = inp.value;
        opts.onChange(q.id, inp.value);
      });
    } else inp.disabled = true;
    box.appendChild(inp);
  }

  /* —— 多文本框 —— */
  function renderTextGroup(box, q, values, opts, mode) {
    if (!values[q.id] || typeof values[q.id] !== 'object') values[q.id] = {};
    const wrap = el('div', 'tg-wrap');
    q.fields.forEach((f) => {
      const line = el('div', 'tg-line');
      line.appendChild(el('div', 'tg-label', esc(f.label)));
      const inp = el('input', 'in-text');
      inp.type = 'text';
      inp.value = (values[q.id] && values[q.id][f.id]) || '';
      if (mode === 'edit') {
        inp.addEventListener('input', () => {
          values[q.id][f.id] = inp.value;
          opts.onChange(q.id, values[q.id]);
        });
      } else inp.disabled = true;
      line.appendChild(inp);
      wrap.appendChild(line);
    });
    box.appendChild(wrap);
  }

  /* —— 网格（动态行/固定行） —— */
  function renderGrid(box, q, values, opts, mode) {
    if (!Array.isArray(values[q.id])) values[q.id] = [];
    const rows = values[q.id];
    const wrap = el('div', 'grid-wrap');

    function renderRows() {
      wrap.innerHTML = '';
      const labels = q.rowsFixed || rows.map((_, i) => `第 ${i + 1} 项`);
      labels.forEach((label, ri) => {
        if (!q.rowsFixed && !rows[ri]) return;
        const card = el('div', 'grid-row');
        const top = el('div', 'grid-row-top');
        top.appendChild(el('div', 'grid-row-name', esc(label)));
        if (mode === 'edit' && !q.rowsFixed) {
          const del = el('button', 'grid-del', '删除');
          del.type = 'button';
          del.addEventListener('click', () => {
            rows.splice(ri, 1);
            opts.onChange(q.id, rows);
            renderRows();
          });
          top.appendChild(del);
        }
        card.appendChild(top);
        const cols = el('div', 'grid-cols');
        q.columns.forEach((c) => {
          const cell = el('div', 'grid-cell');
          cell.appendChild(el('div', 'grid-cell-label', esc(c.label)));
          let inp;
          if (c.type === 'select') {
            inp = el('select', 'in-select');
            inp.appendChild(new Option('—', ''));
            c.options.forEach((o, oi) => inp.appendChild(new Option(o, String(oi + 1))));
            const cv = rows[ri] && rows[ri][c.id];
            inp.value = cv ? String(cv) : '';
            if (mode === 'edit') {
              inp.addEventListener('change', () => {
                rows[ri][c.id] = inp.value ? Number(inp.value) : undefined;
                opts.onChange(q.id, rows);
              });
            } else inp.disabled = true;
          } else {
            inp = el('input', 'in-text');
            if (c.type === 'number') { inp.type = 'number'; inp.inputMode = 'decimal'; }
            else if (c.type === 'month') { inp.type = 'text'; inp.inputMode = 'numeric'; inp.placeholder = c.placeholder || 'YYYYMM'; inp.maxLength = 6; }
            else inp.type = 'text';
            if (c.placeholder) inp.placeholder = c.placeholder;
            inp.value = (rows[ri] && rows[ri][c.id]) != null ? rows[ri][c.id] : '';
            if (mode === 'edit') {
              inp.addEventListener('input', () => {
                rows[ri][c.id] = inp.value;
                opts.onChange(q.id, rows);
              });
            } else inp.disabled = true;
          }
          cell.appendChild(inp);
          cols.appendChild(cell);
        });
        card.appendChild(cols);
        wrap.appendChild(card);
      });
      if (!q.rowsFixed && rows.length < (q.maxRows || 99)) {
        const add = el('button', 'grid-add', esc(q.addLabel || '＋ 添加一行'));
        add.type = 'button';
        add.addEventListener('click', () => {
          const row = {};
          q.columns.forEach((c) => { row[c.id] = undefined; });
          rows.push(row);
          opts.onChange(q.id, rows);
          renderRows();
          wrap.lastElementChild.previousElementSibling.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
        wrap.appendChild(add);
      }
    }
    /* 保证动态行至少 minRows 行 */
    if (mode === 'edit' && !q.rowsFixed) {
      const min = q.minRows || 0;
      while (rows.length < min) {
        const row = {};
        q.columns.forEach((c) => { row[c.id] = undefined; });
        rows.push(row);
      }
    }
    renderRows();
    box.appendChild(wrap);
  }

  /* —— 矩阵量表（行 × 选项，单选） —— */
  function renderMatrix(box, q, values, opts, mode) {
    if (!values[q.id] || typeof values[q.id] !== 'object') values[q.id] = {};
    const val = values[q.id];
    const scroller = el('div', 'mx-scroll');
    const table = el('table', 'mx-table');
    const thead = el('thead');
    const hr = el('tr');
    hr.appendChild(el('th', 'mx-corner', ''));
    q.options.forEach((o, oi) => hr.appendChild(el('th', '', `${oi + 1}<div class="mx-oh">${esc(o)}</div>`)));
    thead.appendChild(hr);
    table.appendChild(thead);
    const tbody = el('tbody');
    q.rows.forEach((rn, ri) => {
      const tr = el('tr');
      tr.appendChild(el('td', 'mx-rh', esc(rn)));
      q.options.forEach((_, oi) => {
        const td = el('td', 'mx-cell' + (val[ri] === oi + 1 ? ' sel' : ''), val[ri] === oi + 1 ? '●' : '○');
        if (mode === 'edit') {
          td.addEventListener('click', () => {
            val[ri] = oi + 1;
            opts.onChange(q.id, val);
            tbody.querySelectorAll('tr').forEach((row, r2) => {
              row.querySelectorAll('.mx-cell').forEach((c, c2) => {
                c.classList.toggle('sel', val[r2] === c2 + 1);
                c.textContent = val[r2] === c2 + 1 ? '●' : '○';
              });
            });
          });
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    scroller.appendChild(table);
    box.appendChild(scroller);
    box.appendChild(el('div', 'mx-legend', q.options.map((o, i) => `${i + 1}=${o}`).join('　')));
  }

  /* —— 逐行独立选项（v2.4.8） —— */
  /**
   * 用于「同一题内每行判级标准不同」的量表，典型是 D09 日常生活活动能力
   * （洗澡/穿衣/上厕所每行 1-2-3 的含义都不一样），矩阵表头放同一套选项必然失真。
   * rows: [{ label:'洗澡', options:['不需要帮助','某一部位需帮助','两个部位以上需帮助'] }]
   * 取值：{ 行下标(0起): 选项代码(1起) }
   */
  function barRow(row) {
    return typeof row === 'string' ? { label: row, options: [] } : row;
  }

  function renderBarRows(box, q, values, opts, mode) {
    if (!values[q.id] || typeof values[q.id] !== 'object' || Array.isArray(values[q.id])) values[q.id] = {};
    const val = values[q.id];
    const wrap = el('div', 'bar-wrap');
    (q.rows || []).forEach((row, ri) => {
      const r = barRow(row);
      const card = el('div', 'bar-row');
      card.appendChild(el('div', 'bar-name', `${String(ri + 1).padStart(2, '0')} ${esc(r.label)}`));
      const optsBox = el('div', 'bar-opts');
      (r.options || []).forEach((o, oi) => {
        const btn = el('button', 'bar-opt' + (val[ri] === oi + 1 ? ' sel' : ''), `<b>${oi + 1}</b>${esc(o)}`);
        btn.type = 'button';
        if (mode === 'edit') {
          btn.addEventListener('click', () => {
            /* 再点一次已选项 = 取消（现场改主意无需额外按钮） */
            const next = val[ri] === oi + 1 ? null : oi + 1;
            if (next) val[ri] = next; else delete val[ri];
            opts.onChange(q.id, val);
            optsBox.querySelectorAll('.bar-opt').forEach((b, bi) => b.classList.toggle('sel', val[ri] === bi + 1));
          });
        } else btn.disabled = true;
        optsBox.appendChild(btn);
      });
      card.appendChild(optsBox);
      wrap.appendChild(card);
    });
    box.appendChild(wrap);
  }

  /* —— 分组矩阵（如慢性病：每行4组选择） —— */
  function renderMatrixGrouped(box, q, values, opts, mode) {
    if (!values[q.id] || typeof values[q.id] !== 'object') values[q.id] = {};
    const val = values[q.id];
    const wrap = el('div', 'mg-wrap');
    q.rows.forEach((rn, ri) => {
      if (!Array.isArray(val[ri])) val[ri] = [];
      const card = el('div', 'mg-row');
      card.appendChild(el('div', 'mg-name', `${ri + 1}. ${esc(rn)}`));
      const grid = el('div', 'mg-grid');
      q.columnGroups.forEach((g, gi) => {
        const cell = el('div', 'mg-cell');
        cell.appendChild(el('div', 'mg-glabel', esc(g.label)));
        const sel = el('select', 'in-select mg-sel');
        sel.appendChild(new Option('—', ''));
        g.options.forEach((o, oi) => sel.appendChild(new Option(o, String(oi + 1))));
        sel.value = val[ri][gi] ? String(val[ri][gi]) : '';
        const en = g.enableWhen;
        if (en && mode === 'edit') {
          const check = () => {
            const gate = val[ri][en.group];
            const dis = gate !== en.value;
            sel.disabled = dis;
            if (dis && val[ri][gi]) { val[ri][gi] = undefined; sel.value = ''; }
          };
          check();
          cell._check = check;
        } else if (mode !== 'edit') sel.disabled = true;
        if (mode === 'edit') {
          sel.addEventListener('change', () => {
            val[ri][gi] = sel.value ? Number(sel.value) : undefined;
            opts.onChange(q.id, val);
            grid.querySelectorAll('.mg-cell').forEach((c) => { if (c._check) c._check(); });
          });
        }
        cell.appendChild(sel);
        grid.appendChild(cell);
      });
      card.appendChild(grid);
      wrap.appendChild(card);
    });
    box.appendChild(wrap);
  }

  /* —— 附件拍照 —— */
  function renderAttach(box, q, values, opts, mode) {
    const wrap = el('div', 'attach-wrap');
    wrap.appendChild(el('div', 'grid-cell-label', esc(q.attachLabel || '附件照片')));
    const key = q.id + '_photo';
    const preview = el('div', 'attach-preview');
    const renderPreview = (dataURL) => {
      preview.innerHTML = '';
      if (dataURL) {
        const img = el('img', 'attach-img');
        img.src = dataURL;
        preview.appendChild(img);
      }
    };
    renderPreview(values[key]);
    if (mode === 'edit') {
      const fileInput = el('input');
      fileInput.type = 'file';
      fileInput.accept = 'image/*';
      fileInput.capture = 'environment';
      fileInput.style.display = 'none';
      const btn = el('button', 'btn btn-outline attach-btn', values[key] ? '📷 重拍' : '📷 拍照');
      btn.type = 'button';
      btn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const f = fileInput.files[0];
        if (!f) return;
        try {
          const { blob } = await Media.compressImage(f, 1280, 0.8, (Media.stampLines && Media.stampLines()) || null);
          const dataURL = await Media.blobToDataURL(blob);
          values[key] = dataURL;
          renderPreview(dataURL);
          btn.textContent = '📷 重拍';
          opts.onChange(key, dataURL);
        } catch (e) { alert('照片处理失败：' + e.message); }
      });
      wrap.appendChild(btn);
      wrap.appendChild(fileInput);
    }
    wrap.appendChild(preview);
    box.appendChild(wrap);
  }

  return {
    renderSection, validate, displayValue, optionNeedsText,
    /* 供「章节导航 / 完成度统计 / 软校验」使用：需要知道单题是否可见、是否有值 */
    isQuestionVisible, questionHasValue,
  };
})();
