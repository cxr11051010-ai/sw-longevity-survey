/* ============================================================
 * questionnaire.js — 问卷引擎的公共数据骨架
 * （具体表单定义见 questionnaire_202611.js，数字化自 2026-11 版三份问卷 docx）
 *
 * 题型: radio(单选) / multi(多选) / text / textarea / number / month(年月)
 *       rating(1-5评分) / select / grid(动态行网格) / matrix(矩阵量表)
 *       matrixGrouped(分组矩阵) / textgroup(多文本框)
 * 取值约定：
 *   radio/rating/select → 选项序号(1起)；multi → 序号数组；
 *   grid → 行对象数组；matrix → {行号: 选项序号}；
 *   matrixGrouped → {行号: [组1序号, 组2序号, ...]}；
 *   "其他(请注明)" 选项文本存于 <题号>_other 字段。
 * 跳转逻辑：showIf = { qid, op:'eq'|'includesAny', value|values }
 * ============================================================ */
'use strict';

/* 本文件原承载 202607 版三张旧问卷（个人 / 家属 / 村干部）。
 * 2026-12 起旧表单已整体删除，现行问卷全部在 questionnaire_202611.js 中定义并入本对象；
 * 旧表单的历史记录仍可查看（app.js 对缺失 schema 的记录走「已下线」降级展示）。 */
const FORMS = {};

/* 默认问卷：2026-11 版联合调查问卷（定义见 questionnaire_202611.js）。
 * questionnaire_202611.js 在本文件之后加载，会把三张新表单合入 FORMS 并填充 FORM_REGISTRY。 */
const ACTIVE_FORM_ID = 'lianhe_202611';
const ACTIVE_FORM = FORMS[ACTIVE_FORM_ID];

/**
 * 表单注册表：驱动「选择访谈对象」入口。
 * order 决定展示顺序；type 仅用于列表分组标签；
 * countLabel 是列表右侧的规模提示，让调查员出发前知道大概耗时。
 * （内容由 questionnaire_202611.js 填充）
 */
const FORM_REGISTRY = [];

/** 按 order 排序返回可用表单（过滤掉未定义的 id，便于渐进式增删） */
function listForms() {
  return FORM_REGISTRY
    .filter((m) => FORMS[m.id])
    .sort((a, b) => (a.order || 99) - (b.order || 99))
    .map((m) => Object.assign({}, m, {
      title: FORMS[m.id].title,
      icon: FORMS[m.id].icon,
      color: FORMS[m.id].color,
      sectionCount: FORMS[m.id].sections.length,
      questionCount: FORMS[m.id].sections.reduce((n, s) => n + s.questions.length, 0)
        + (FORMS[m.id].meta || []).length,
    }));
}

/** 某表单的简称，用于记录列表角标 */
function formShortName(formId) {
  const f = FORMS[formId];
  if (!f) return '问卷';
  return f.title.replace(/（.*?）|访谈提纲|调查问卷|问卷/g, '').trim() || f.title;
}

/** 判断题目当前是否应显示（跳转逻辑）
 * showIf = { qid, op:'eq'|'in'|'includesAny', value|values }
 *   eq           单选题等于某个选项序号
 *   in           单选题命中 values 中任意一个序号（v2.4.3 新增）
 *   includesAny  多选题命中 values 中任意一个序号 */
function isQuestionVisible(q, values) {
  if (!q.showIf) return true;
  const v = values[q.showIf.qid];
  if (q.showIf.op === 'eq') return v === q.showIf.value;
  if (q.showIf.op === 'in') return Array.isArray(q.showIf.values) && q.showIf.values.includes(v);
  if (q.showIf.op === 'includesAny') {
    if (!Array.isArray(v)) return false;
    return q.showIf.values.some((x) => v.includes(x));
  }
  return true;
}

/** 某题是否已填写有效值 */
function questionHasValue(q, values) {
  const v = values[q.id];
  if (v === undefined || v === null || v === '') return false;
  if (q.type === 'multi') return Array.isArray(v) && v.length > 0;
  if (q.type === 'grid') return Array.isArray(v) && v.length > 0;
  if (q.type === 'matrix' || q.type === 'matrixGrouped' || q.type === 'barows') return v && Object.keys(v).length > 0;
  if (q.type === 'textgroup') return v && Object.values(v).some((x) => x !== '' && x != null);
  return true;
}
