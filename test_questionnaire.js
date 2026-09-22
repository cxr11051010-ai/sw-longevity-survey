/* 问卷数据与逻辑单元测试（Node环境，不依赖DOM） */
const fs = require('fs');
const path = require('path');

const APP = 'C:/Users/taozh/WorkBuddy/2026-09-21-22-34-32/app';
const src = fs.readFileSync(path.join(APP, 'js/data/questionnaire.js'), 'utf8');

// 在沙箱里求值 questionnaire.js
const sandbox = {};
const fn = new Function(src + '\n; return {FORMS, ACTIVE_FORM, ACTIVE_FORM_ID, isQuestionVisible, questionHasValue};');
const { FORMS, ACTIVE_FORM, isQuestionVisible, questionHasValue } = fn();

let pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' → ' + extra : '')); }
}

console.log('\n=== 1. 问卷结构 ===');
const form = FORMS.changshou_202607;
t('表单存在', !!form);
t('版本号 202607', form.version === '202607', form.version);
t('8个部分', form.sections.length === 8, 'got ' + form.sections.length);
t('meta 8项调查信息', form.meta.length === 8, 'got ' + form.meta.length);

const allQ = form.sections.flatMap(s => s.questions);
console.log('  题目总数: ' + allQ.length);

// 题号连续 1..75
const nos = allQ.map(q => q.no).filter(n => n).sort((a, b) => a - b);
const missing = [];
for (let i = 1; i <= 75; i++) if (!nos.includes(i)) missing.push(i);
t('题号覆盖 1-75 无缺号', missing.length === 0, '缺: ' + missing);
const dup = nos.filter((n, i) => nos.indexOf(n) !== i);
t('题号无重复', dup.length === 0, '重复: ' + dup);

// 每个部分题目数
console.log('  各部分题目数: ' + form.sections.map(s => s.questions.length).join(' / '));
const totalFromSections = form.sections.reduce((a, s) => a + s.questions.length, 0);
t('各部分题目数之和 = 75', totalFromSections === 75, 'got ' + totalFromSections);

console.log('\n=== 2. 必填/题型 ===');
const noOptions = allQ.filter(q => (q.type === 'radio' || q.type === 'multi' || q.type === 'select') && (!q.options || !q.options.length));
t('所有选择/多选题都有选项', noOptions.length === 0, JSON.stringify(noOptions.map(q => q.id)));
const ratings = allQ.filter(q => q.type === 'rating');
t('评分题3道(Q20/Q21/Q67)', ratings.length === 3 && ratings.map(q => q.no).join(',') === '20,21,67', ratings.map(q => q.no).join(','));
const grids = allQ.filter(q => q.type === 'grid');
t('网格题5道(Q9/Q14/Q15/Q16/Q19)', grids.length === 5, 'got ' + grids.length + ' → ' + grids.map(q => q.id).join(','));
const matrixes = allQ.filter(q => q.type === 'matrix');
t('矩阵题9道(Q38/39/42/43/44/56/59/63/68)', matrixes.length === 9, 'got ' + matrixes.length + ' → ' + matrixes.map(q => q.id).join(','));
t('矩阵题号完整', matrixes.map(q => q.no).sort((a, b) => a - b).join(',') === '38,39,42,43,44,56,59,63,68', matrixes.map(q => q.no).join(','));
const mg = allQ.filter(q => q.type === 'matrixGrouped');
t('分组矩阵1道(Q22)', mg.length === 1 && mg[0].no === 22);
t('Q22 有25行疾病', mg[0].rows.length === 25, 'got ' + mg[0].rows.length);
t('Q22 有4个选择组', mg[0].columnGroups.length === 4, 'got ' + mg[0].columnGroups.length);
const tg = allQ.filter(q => q.type === 'textgroup');
t('多文本框1道(Q23)', tg.length === 1 && tg[0].no === 23);
const attach = allQ.filter(q => q.attach);
t('附件拍照题1道(Q43画钟)', attach.length === 1 && attach[0].no === 43);

console.log('\n=== 3. 跳转逻辑 ===');
t('Q26 依赖 Q25=1(有)', allQ.find(q => q.id === 'Q26').showIf.qid === 'Q25');
t('Q46 依赖 Q45=3(不抽烟)', allQ.find(q => q.id === 'Q46').showIf.value === 3);
t('Q48 依赖 Q47=1(不喝酒)', allQ.find(q => q.id === 'Q48').showIf.value === 1);
t('Q71 依赖 Q70 多选', allQ.find(q => q.id === 'Q71').showIf.op === 'includesAny');
t('Q72 依赖 Q70 选10项', allQ.find(q => q.id === 'Q72').showIf.values.join() === '10');

const q26 = allQ.find(q => q.id === 'Q26');
t('Q25=1 时 Q26 显示', isQuestionVisible(q26, { Q25: 1 }) === true);
t('Q25=2 时 Q26 隐藏', isQuestionVisible(q26, { Q25: 2 }) === false);
t('Q25未答 时 Q26 隐藏', isQuestionVisible(q26, {}) === false);
const q71 = allQ.find(q => q.id === 'Q71');
t('Q70=[1] 时 Q71 隐藏(自己照顾自己)', isQuestionVisible(q71, { Q70: [1] }) === false);
t('Q70=[2] 时 Q71 显示', isQuestionVisible(q71, { Q70: [2] }) === true);
t('Q70=[10] 时 Q72 显示', isQuestionVisible(allQ.find(q => q.id === 'Q72'), { Q70: [10] }) === true);
t('Q70=[1,2] 时 Q72 隐藏', isQuestionVisible(allQ.find(q => q.id === 'Q72'), { Q70: [1, 2] }) === false);

console.log('\n=== 4. 取值判定 questionHasValue ===');
t('单选序号有效', questionHasValue({ id: 'q', type: 'radio' }, { q: 1 }) === true);
t('空值无效', questionHasValue({ id: 'q', type: 'radio' }, { q: '' }) === false);
t('多选空数组无效', questionHasValue({ id: 'q', type: 'multi' }, { q: [] }) === false);
t('多选有值有效', questionHasValue({ id: 'q', type: 'multi' }, { q: [1, 2] }) === true);
t('矩阵空对象无效', questionHasValue({ id: 'q', type: 'matrix' }, { q: {} }) === false);
t('矩阵有值有效', questionHasValue({ id: 'q', type: 'matrix' }, { q: { 0: 3 } }) === true);
t('文本组全空无效', questionHasValue({ id: 'q', type: 'textgroup' }, { q: { a: '', b: '' } }) === false);
t('文本组有值有效', questionHasValue({ id: 'q', type: 'textgroup' }, { q: { a: 'x', b: '' } }) === true);
t('分组矩阵有值有效', questionHasValue({ id: 'q', type: 'matrixGrouped' }, { q: { 0: [1, 1, 2, 3] } }) === true);
t('网格有值有效', questionHasValue({ id: 'q', type: 'grid' }, { q: [{ a: 1 }] }) === true);
t('网格空数组无效', questionHasValue({ id: 'q', type: 'grid' }, { q: [] }) === false);

console.log('\n=== 5. 编码表完整性（关键选项文本） ===');
const q9 = allQ.find(q => q.id === 'Q9');
t('Q9 工作类别9项', q9.columns.find(c => c.id === 'job').options.length === 9);
const q19 = allQ.find(q => q.id === 'Q19');
t('Q19 城乡类型5项', q19.columns.find(c => c.id === 'urban').options.length === 5);
t('Q19 迁出原因10项', q19.columns.find(c => c.id === 'reason').options.length === 10, 'got ' + q19.columns.find(c => c.id === 'reason').options.length);
t('Q19 迁出原因含"整村搬迁/拆迁"', q19.columns.find(c => c.id === 'reason').options.includes('整村搬迁/拆迁'));
const q38 = allQ.find(q => q.id === 'Q38');
t('Q38 IADL 8项', q38.rows.length === 8, 'got ' + q38.rows.length);
const q39 = allQ.find(q => q.id === 'Q39');
t('Q39 抑郁量表9项', q39.rows.length === 9, 'got ' + q39.rows.length);
t('Q39 6个选项(含无法回答)', q39.options.length === 6);
const q56 = allQ.find(q => q.id === 'Q56');
t('Q56 食物频率13项', q56.rows.length === 13, 'got ' + q56.rows.length);
t('Q56 5个频率选项', q56.options.length === 5);
const q59 = allQ.find(q => q.id === 'Q59');
t('Q59 活动8项', q59.rows.length === 8, 'got ' + q59.rows.length);
const q68 = allQ.find(q => q.id === 'Q68');
t('Q68 设施6项', q68.rows.length === 6, 'got ' + q68.rows.length);
t('Q68 7个满意度选项', q68.options.length === 7, 'got ' + q68.options.length);
const q42 = allQ.find(q => q.id === 'Q42');
t('Q42 Mini-Cog 3词(河流/国家/手指)', q42.rows.join() === '河流,国家,手指');
t('Q42 题干含"如果重复三次仍"', q42.label.includes('如果重复三次仍'));

console.log('\n=== 6. 其他选项识别 ===');
const q49 = allQ.find(q => q.id === 'Q49');
t('Q49 含"其他（请注明）"', q49.options.some(o => o.includes('请注明')));
const q50 = allQ.find(q => q.id === 'Q50');
t('Q50 主食含"其它（请注明）"', q50.options.some(o => o.includes('请注明')));

console.log('\n=== 7. 问卷导言全文 ===');
t('导言含"匿名填写，信息将严格保密"', form.intro.includes('匿名填写，信息将严格保密'));
t('导言含"全程约30分钟"', form.intro.includes('全程约30分钟'));

console.log('\n=========================');
console.log(`通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
