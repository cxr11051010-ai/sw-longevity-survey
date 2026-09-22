/* ============================================================
 * questionnaire.js — 问卷数据源（数字化自《长寿人群调查问卷-202607.docx》）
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

const FORMS = {

  /* ================================================================
   * 长寿人群调查问卷（2026-07版）
   * ================================================================ */
  changshou_202607: {
    id: 'changshou_202607',
    title: '长寿人群调查问卷',
    version: '202607',
    icon: '📋',
    color: '#2E7D32',
    intro: '您好！我们正在开展一项关于长寿人群的社会调研，内容涵盖个体社会经济属性、健康行为、家庭疾病史、生活方式、传统养生文化与长寿经验、居住环境、养老保障等。问卷不涉及商业用途，仅用于学术与公共服务研究；匿名填写，信息将严格保密。全程约30分钟，无对错之分。非常感谢您的支持与宝贵意见，这将有助于更好地了解长寿老人的真实需求，完善居住环境与养老服务保障。',

    /* ---- 调查信息（题头元数据，随记录保存并自动附带GPS） ---- */
    meta: [
      { id: 'county', type: 'text', label: '县（市、区）', required: true, defaultFrom: 'county' },
      { id: 'township', type: 'text', label: '乡镇（街道）', required: true, defaultFrom: 'township' },
      { id: 'village', type: 'text', label: '村（居委会）', required: true, defaultFrom: 'village' },
      { id: 'hamlet', type: 'text', label: '屯/组', hint: '选填' },
      { id: 'hhid', type: 'text', label: '户编号', required: true, hint: '建议格式：村名拼音缩写-2026-序号，如 GXB-2026-001' },
      { id: 'resp_name', type: 'text', label: '受访者姓名/编号', required: true, hint: '匿名调查可填编号' },
      { id: 'interviewer', type: 'text', label: '调查员', required: true, defaultFrom: 'interviewer' },
      { id: 'survey_date', type: 'date', label: '调查日期', required: true, defaultFrom: 'today' },
    ],

    sections: [
      /* ============ 第一部分 ============ */
      {
        id: 'S1', title: '个人基本情况', short: '基本情况',
        questions: [
          { id: 'Q1', no: 1, type: 'radio', label: '您的性别', required: true, options: ['男', '女'] },
          { id: 'Q2', no: 2, type: 'month', label: '您的出生年月', required: true, hint: '格式：YYYY-MM；若为农历，请在下一题注明' },
          { id: 'Q3', no: 3, type: 'radio', label: '上述日期为公历或农历？', required: true, options: ['公历', '农历'] },
          {
            id: 'Q4', no: 4, type: 'select', label: '您的民族', required: true,
            options: ['汉族', '壮族', '瑶族', '苗族', '侗族', '仫佬族', '毛南族', '回族', '京族', '彝族', '水族', '仡佬族', '其他（请注明）']
          },
          { id: 'Q5', no: 5, type: 'radio', label: '您的受教育程度', required: true, options: ['未上过学', '小学未毕业', '小学', '初中', '高中', '大专及以上'] },
          { id: 'Q6', no: 6, type: 'radio', label: '您现在的户口类别', required: true, options: ['城镇户口', '农村户口'] },
          {
            id: 'Q7', no: 7, type: 'radio', label: '您现在的婚姻状况', required: true,
            options: ['已婚，并与老伴住在一起', '已婚，但不与老伴住在一起', '离婚', '丧偶', '从未结过婚']
          },
        ],
      },

      /* ============ 第二部分 ============ */
      {
        id: 'S2', title: '社会经济与家庭结构', short: '经济家庭',
        questions: [
          { id: 'Q8', no: 8, type: 'number', label: '您们全家去年全年总收入是多少？', required: true, unit: '万元', hint: '填写数字，如 3.5' },
          {
            id: 'Q9', no: 9, type: 'grid', label: '您退休前主要从事了哪些工作（按时间顺序说明）', required: true,
            hint: '时间格式 YYYYMM（如199003）。工作类别：1专业技术人员/医生/教师 2行政管理 3一般职员/服务人员/工人 4自由职业者 5农民 6家务劳动 7军人 8无业人员 9其他',
            minRows: 1, maxRows: 12, addLabel: '＋ 添加一段工作经历',
            columns: [
              { id: 'start', label: '开始时间', type: 'month', placeholder: '如199003' },
              { id: 'end', label: '结束时间', type: 'month', placeholder: '如200510' },
              {
                id: 'job', label: '工作类别', type: 'select',
                options: ['专业技术人员/医生/教师', '行政管理', '一般职员/服务人员/工人', '自由职业者', '农民', '家务劳动', '军人', '无业人员', '其他']
              },
              { id: 'note', label: '备注（类别为“其他”时请注明）', type: 'text' },
            ],
          },
          {
            id: 'Q10', no: 10, type: 'multi', label: '您的医疗费用主要由谁支付？', required: true,
            options: ['城镇职工/居民医疗保险', '新型农村合作医疗保险', '商业医疗保险', '自己', '配偶', '子女/孙子女', '没钱付医药费', '其他']
          },
          {
            id: 'Q11', no: 11, type: 'multi', label: '您目前有哪些社会保障和商业保险？', required: true,
            options: ['没有', '退休金', '养老金', '商业养老保险', '公费医疗', '城镇职工/居民医疗保险', '新型农村合作医疗保险', '商业医疗保险', '其他（请注明）']
          },
          {
            id: 'Q12', no: 12, type: 'multi', label: '您现在主要的生活来源是什么？', required: true,
            options: ['退休金', '养老金', '配偶', '子女', '孙子女', '其他亲属', '当地政府或社团', '自己劳动或工作', '其它（请注明）']
          },
          {
            id: 'Q13', no: 13, type: 'multi', label: '您现在与谁住在一起？', required: true,
            options: ['独居', '配偶（仅两人同住）', '成年儿子（及其配偶/子女）', '成年女儿（及其配偶/子女）', '父母或岳父母', '兄弟姐妹', '孙子女或外孙子女（隔代抚养）', '其他亲属（请注明）', '其他非亲属（请注明）', '养老院或其他集体居住机构'],
            otherLabel: '请注明（亲属/非亲属/其他）'
          },
          {
            id: 'Q14', no: 14, type: 'grid', label: '您所有兄弟姐妹的性别和年龄（不含本人，从老大开始）',
            hint: '健在=填目前年龄；过世=填去世时的年龄',
            minRows: 0, maxRows: 12, addLabel: '＋ 添加兄弟姐妹',
            columns: [
              { id: 'sex', label: '性别', type: 'select', options: ['女', '男'] },
              { id: 'alive', label: '是否健在', type: 'select', options: ['是', '否'] },
              { id: 'age', label: '年龄', type: 'number', placeholder: '数字' },
            ],
          },
          {
            id: 'Q15', no: 15, type: 'grid', label: '您父母的年龄', rowsFixed: ['父亲', '母亲'],
            hint: '健在=填目前年龄；过世=填去世时的年龄',
            columns: [
              { id: 'alive', label: '是否健在', type: 'select', options: ['是', '否'] },
              { id: 'age', label: '年龄', type: 'number', placeholder: '数字' },
            ],
          },
          {
            id: 'Q16', no: 16, type: 'grid', label: '您孩子的性别和出生年月（从老大开始）',
            minRows: 0, maxRows: 12, addLabel: '＋ 添加子女',
            columns: [
              { id: 'sex', label: '性别', type: 'select', options: ['女', '男'] },
              { id: 'birth', label: '出生年月', type: 'month', placeholder: '如199003' },
            ],
          },
        ],
      },

      /* ============ 第三部分 ============ */
      {
        id: 'S3', title: '迁徙史与居住经历', short: '迁徙史',
        questions: [
          { id: 'Q17', no: 17, type: 'text', label: '您的出生地是？', required: true, hint: '精确到区县，如：广西都安瑶族自治县' },
          { id: 'Q18', no: 18, type: 'radio', label: '当时您的出生地点是农村还是城镇？', required: true, options: ['城镇', '农村'] },
          {
            id: 'Q19', no: 19, type: 'grid', label: '请按时间顺序，列出您一生中所有连续居住6个月及以上的居住地信息', required: true,
            hint: '迁出年月：记不清月份则MM填00；至今仍住填999999。城乡类型：1一直生活在农村 2一直生活在城市 3主要生活在农村 4主要生活在城市 5农村和城市时间大致相同。迁出原因：1上学/毕业/退学 2结婚/离婚/分居 3异地工作（不含参军）4异地照顾家人 5逃荒/逃难 6返乡 7参军/退伍 8随父母/配偶/子女搬迁 9整村搬迁/拆迁 10下放/下放返城',
            minRows: 1, maxRows: 12, addLabel: '＋ 添加一段居住地',
            columns: [
              { id: 'place', label: '居住地（精确到区县）', short: '居住地', type: 'text' },
              { id: 'in', label: '迁入年月', type: 'month', placeholder: '如199003' },
              {
                id: 'urban', label: '城乡类型', type: 'select',
                options: ['一直生活在农村', '一直生活在城市', '主要生活在农村', '主要生活在城市', '农村和城市时间大致相同']
              },
              { id: 'out', label: '迁出年月', type: 'month', placeholder: '999999=至今' },
              {
                id: 'reason', label: '迁出原因', type: 'select',
                options: ['上学/毕业/退学', '结婚/离婚/分居', '异地工作（不包括参军）', '异地照顾家人', '逃荒/逃难', '返乡', '参军/退伍', '随父母/配偶/子女搬迁', '整村搬迁/拆迁', '下放/下放返城']
              },
            ],
          },
        ],
      },

      /* ============ 第四部分 ============ */
      {
        id: 'S4', title: '健康状况与疾病史', short: '健康状况',
        questions: [
          { id: 'Q20', no: 20, type: 'rating', label: '总体来看，您对自己的生活是否感到满意？', required: true, left: '很不满意', right: '很满意' },
          { id: 'Q21', no: 21, type: 'rating', label: '您觉得现在您自己的健康状况怎么样？', required: true, left: '很不好', right: '非常好' },
          {
            id: 'Q22', no: 22, type: 'matrixGrouped', label: '您现在是否患有下列慢性疾病？', required: true,
            hint: '每行依次选择：①是否有病（自报）→ ②是否经医院诊断 → ③是否服药 → ④是否影响日常生活。选择“没有”或“不知道”后，后三项可留空。',
            rows: ['高血压', '糖尿病', '心脏病', '中风及脑血管疾病', '支气管炎、肺气肿、哮喘病或肺炎', '肺结核', '白内障', '青光眼', '癌症（名称见补充信息）', '前列腺疾病', '胃肠溃疡', '帕金森氏病', '褥疮', '关节炎', '痴呆', '癫痫', '胆囊炎或胆石症', '血脂异常', '风湿或类风湿', '慢性肾炎', '乳腺增生', '子宫肌瘤', '前列腺增生', '肝炎', '其他（说明见补充信息）'],
            columnGroups: [
              { label: '是否有病', options: ['有', '没有', '不知道'] },
              { label: '医院诊断', options: ['是', '否'], enableWhen: { group: 0, value: 1 } },
              { label: '是否服药', options: ['是', '否'], enableWhen: { group: 0, value: 1 } },
              { label: '影响日常生活', options: ['相当大', '一点', '没有'], enableWhen: { group: 0, value: 1 } },
            ],
          },
          {
            id: 'Q23', no: 23, type: 'textgroup', label: '【补充信息】慢性疾病补充说明',
            hint: '若上题患有癌症或其他疾病，请在此注明名称',
            fields: [
              { id: 'cancer', label: '癌症，及其名称' },
              { id: 'other', label: '其他，请说明' },
            ],
          },
          {
            id: 'Q24', no: 24, type: 'radio', label: '您有无家族病史？', required: true,
            options: ['有（如心血管疾病、恶性肿瘤、老年痴呆、骨质疏松、老年性便秘、泌尿系统疾病、前列腺疾病、更年期综合症）', '无']
          },
          { id: 'Q25', no: 25, type: 'radio', label: '过去的1年中，您到医院看过病吗？', required: true, options: ['有', '无'] },
          { id: 'Q26', no: 26, type: 'number', label: '过去的1年中，您到医院看过几次病？', required: true, showIf: { qid: 'Q25', op: 'eq', value: 1 } },
          {
            id: 'Q27', no: 27, type: 'radio', label: '平时您主要在哪里看病？', required: true,
            options: ['社区（村）卫生服务中心', '乡镇街道卫生院', '县市医院', '其他医疗机构', '没有看过病，不清楚', '不清楚医院类型（填机构名）']
          },
          { id: 'Q28', no: 28, type: 'number', label: '过去的1年中，您住院几次？', required: true },
          { id: 'Q29', no: 29, type: 'month', label: '您最近一次健康体检是在什么时候？', required: true, hint: '格式 YYYY-MM；若没有体检请填 9999-99' },
          { id: 'Q30', no: 30, type: 'number', label: '您的身高是？', required: true, unit: '厘米' },
          { id: 'Q31', no: 31, type: 'number', label: '您的体重是？', required: true, unit: '公斤' },
          {
            id: 'Q32', no: 32, type: 'radio', label: '【日常生活能力量表】您洗澡时是否需要他人帮助（包括擦洗上身或下身）？', required: true,
            options: ['不需要任何帮助', '某一部位需要帮助', '两个部位以上需要帮助']
          },
          {
            id: 'Q33', no: 33, type: 'radio', label: '您穿衣时是否需要他人帮助（包括找衣和穿衣）？', required: true,
            options: ['自己能找到并穿上衣服，无需任何帮助', '能找到并穿上衣服，但自己不能穿鞋', '需要他人帮助找衣或穿衣']
          },
          {
            id: 'Q34', no: 34, type: 'radio', label: '您上厕所大小便时是否需要他人帮助（包括便后洗手、解衣穿衣，包括在房间中用马桶大小便）？', required: true,
            options: ['完全能独立，无需帮助', '能自己料理，但需要他人帮助', '卧床不起，只能在床上由他人帮助使用便盆等']
          },
          {
            id: 'Q35', no: 35, type: 'radio', label: '在室内活动时您是否需要他人帮助（室内活动指上下床、坐在椅子或凳子上或从椅子或凳子上站起来）？', required: true,
            options: ['无需帮助，可用辅助设施', '需要帮助', '卧床不起']
          },
          {
            id: 'Q36', no: 36, type: 'radio', label: '您是否能控制大小便？', required: true,
            options: ['能控制大小便', '偶尔/有时失禁', '使用导管等协助控制或不能控制']
          },
          {
            id: 'Q37', no: 37, type: 'radio', label: '您吃饭时是否需要他人帮助？（吃饭无需帮助是指吃饭时不需他人帮助，自己能独立进餐）', required: true,
            options: ['吃饭无需帮助', '能自己吃饭，但需要一些帮助', '完全由他人喂食']
          },
          {
            id: 'Q38', no: 38, type: 'matrix', label: '【工具性日常生活能力量表】以下活动您能否独立完成？', required: true,
            rows: ['您能否独自到邻居家串门？', '您能否独自外出买东西？', '如果需要您是否能独自做饭？', '如果需要您是否能独自洗衣服？', '您能否连续走2里路？', '您能否提起大约10斤（5公斤）重的东西？', '您能否连续蹲下站起三次？', '您能否独自乘坐公共交通工具出行？'],
            options: ['能', '有一定困难', '不能'],
          },
          {
            id: 'Q39', no: 39, type: 'matrix', label: '【抑郁量表】最近一周您的感受（每行选择一项）', required: true,
            rows: ['您会因一些小事而烦恼吗？', '您现在做事时是不是很难集中精力？', '您是不是感到难过或压抑？', '您是不是觉得越老越不中用，做什么事都很费劲？', '您是不是对未来的生活充满希望？', '您是不是感到紧张、害怕？', '您是不是觉得与年轻时一样快活？（回答“比年轻时还快活”的，选“总是”）', '您是不是觉得孤独？', '您是不是感到无法继续自己的生活？'],
            options: ['总是', '经常', '有时', '很少', '从不', '无法回答'],
          },
          { id: 'Q40', no: 40, type: 'radio', label: '您现在睡眠质量如何？', required: true, options: ['很好', '好', '一般', '不好', '很不好', '无法回答'] },
          { id: 'Q41', no: 41, type: 'number', label: '您现在一般每天睡几小时？', required: true, unit: '小时' },
          {
            id: 'Q42', no: 42, type: 'matrix', label: '【Mini-Cog 词语复述】请仔细聆听，下面我将说出三个词语，请您复述这三个词语并记住它们。这些词语是：河流、国家、手指。下面请复述一下这三个词语。（如果重复三次仍不能记住词语，直接进入下一题）', required: true,
            rows: ['河流', '国家', '手指'], options: ['对', '错', '无法回答'],
          },
          {
            id: 'Q43', no: 43, type: 'matrix', label: '【Mini-Cog 画钟测验】请在纸上画一个钟，首先在圆圈内按照钟表填上数字，然后请画出11:10的指针。', required: true, attach: true, attachLabel: '拍摄画钟照片（选填）',
            rows: ['绘制情况'], options: ['对', '错', '无法回答'],
          },
          {
            id: 'Q44', no: 44, type: 'matrix', label: '【Mini-Cog 词语回忆】下面请说出前面让您记住的三个词语。', required: true,
            rows: ['河流', '国家', '手指'], options: ['对', '错', '无法回答'],
          },
        ],
      },

      /* ============ 第五部分 ============ */
      {
        id: 'S5', title: '健康行为与生活方式', short: '生活方式',
        questions: [
          { id: 'Q45', no: 45, type: 'radio', label: '您抽烟吗？', required: true, options: ['经常', '偶尔', '不抽烟'] },
          { id: 'Q46', no: 46, type: 'radio', label: '您过去吸烟吗？', showIf: { qid: 'Q45', op: 'eq', value: 3 }, options: ['是', '否'] },
          { id: 'Q47', no: 47, type: 'radio', label: '您有喝酒的习惯吗？', required: true, options: ['不喝酒', '偶尔', '经常', '经常醉酒'] },
          { id: 'Q48', no: 48, type: 'radio', label: '您过去喝酒吗？', showIf: { qid: 'Q47', op: 'eq', value: 1 }, options: ['是', '否'] },
          {
            id: 'Q49', no: 49, type: 'multi', label: '您平时看病，会选择的医学体系是？', required: true, hint: '如中医、西医、壮医等民族医学',
            options: ['中医', '民族医学（如壮医）', '西医', '中西医结合（含民族医学）', '其他（请注明）']
          },
          { id: 'Q50', no: 50, type: 'radio', label: '您现在的主食是什么？', required: true, options: ['大米', '杂粮', '面粉', '大米、面粉各半', '其它（请注明）'] },
          {
            id: 'Q51', no: 51, type: 'number', label: '您每天平均吃多少主食？', required: true, unit: '两',
            hint: '“1两主食”指50克主食的生重（如50克生米、生面粉），不是煮熟后的重量。米饭：2两大米煮熟后约为一拳大小；馒头：2两面粉蒸成的馒头约相当于成年人一拳大小；面条：1两挂面煮熟后约为3两湿面条，约一盒牛奶大小；红薯：2两生红薯蒸熟后约为半个掌心大小。'
          },
          { id: 'Q52', no: 52, type: 'radio', label: '您是否经常吃新鲜水果？', required: true, options: ['每天/几乎每天吃', '经常吃', '有时吃', '很少或从不吃'] },
          { id: 'Q53', no: 53, type: 'radio', label: '您是否经常吃新鲜蔬菜？', required: true, options: ['每天/几乎每天吃', '经常吃', '有时吃', '很少或从不吃'] },
          { id: 'Q54', no: 54, type: 'radio', label: '您家平时做菜最常用的油是', required: true, options: ['花生油', '芝麻油', '猪油', '其他'] },
          { id: 'Q55', no: 55, type: 'radio', label: '您的口味主要是什么？', required: true, options: ['清淡', '偏咸', '偏甜', '喜食辣椒', '喜食生冷', '没有以上口味习惯'] },
          {
            id: 'Q56', no: 56, type: 'matrix', label: '您是否经常食用以下食物？（每行选择一项）', required: true,
            rows: ['肉类', '鱼等水产品', '蛋类', '豆制品', '腌咸菜或泡菜', '白糖或糖果', '大蒜（蒜苗/蒜黄/蒜苔/青蒜等）', '奶制品类（牛奶/奶粉/酸奶/冰淇淋等）', '坚果（花生/核桃/栗子/瓜子等）', '菌藻类（蘑菇/木耳/银耳/海带/紫菜等）', '维生素（A/C/E/钙片等）或保健品', '药用植物（人参/黄芪/枸杞子/当归等）', '茶'],
            options: ['几乎每天吃', '不是每天，但每周至少吃一次', '不是每周，但每月至少吃一次', '不是每月，但有时吃', '很少吃或从不吃'],
          },
          { id: 'Q57', no: 57, type: 'radio', label: '平时您习惯喝什么样的水？', required: true, options: ['烧开过的水', '生水'] },
          { id: 'Q58', no: 58, type: 'radio', label: '您的饮用水来源是什么？', required: true, options: ['井水', '河水或湖水', '泉水', '塘水', '自来水（含纯净水等）'] },
          {
            id: 'Q59', no: 59, type: 'matrix', label: '您现在从事/参加以下活动吗？（每行选择一项）', required: true,
            rows: ['农业生产（种地、饲养家禽家畜等）', '家务劳动（做饭、洗衣服、打扫卫生）', '照顾家人（带小孩等）', '种花养草、养鸟养鱼', '个人锻炼（跳舞、健身、练气功等）', '打麻将、下棋、打牌等娱乐活动', '集体活动（老年大学、社区聚会等）', '宗教佛事活动'],
            options: ['几乎每天', '不是每天，但每周至少一次', '不是每周，但每月至少一次', '不是每月，但有时', '不参加'],
          },
          {
            id: 'Q60', no: 60, type: 'multi', label: '您外出办事通常选择的交通方式是？', required: true,
            options: ['步行', '自行车', '电动两轮车', '电动三轮车、四轮车', '摩托车', '公共汽车', '出租车', '电动轮椅', '其他']
          },
        ],
      },

      /* ============ 第六部分 ============ */
      {
        id: 'S6', title: '传统养生文化与长寿经验', short: '养生文化',
        questions: [
          {
            id: 'Q61', no: 61, type: 'radio', label: '您家庭中是否代代传承与长寿有关的传统习俗或观念？', required: true,
            options: ['有，家族中有明确的长寿习惯（如饮食、作息等）', '有，但不系统或不常提及', '没有']
          },
          {
            id: 'Q62', no: 62, type: 'radio', label: '在您的日常生活中，长寿文化的影响程度如何？', required: true,
            options: ['深受影响，每天都有体现', '有一定影响，但不规律', '很少或没有']
          },
          {
            id: 'Q63', no: 63, type: 'matrix', label: '您是否参加过以下与长寿相关的文化活动？（每行选择一项）', required: true,
            rows: ['祭祖祈福仪式', '广西特色节日（如三月三歌节）', '社区健康讲座或传统医学分享', '家庭健康讨论（如饮食或运动习惯交流）'],
            options: ['每月至少一次', '不是每月，但每季度至少一次', '不是每季度，每年至少一次', '不是每年，但有时', '从不'],
          },
        ],
      },

      /* ============ 第七部分 ============ */
      {
        id: 'S7', title: '居住环境与社区宜居性', short: '居住环境',
        questions: [
          {
            id: 'Q64', no: 64, type: 'radio', label: '【访员观察后填写】老人现在居住的房屋属于哪种类型？', required: true,
            options: ['低层（1-3层）', '多层（4-9层）', '高层（10层及以上）', '其他类型（请注明）']
          },
          { id: 'Q65', no: 65, type: 'number', label: '您现在居住房子的建筑面积共有多少？', required: true, unit: '平方米' },
          { id: 'Q66', no: 66, type: 'radio', label: '这个房子是什么年代建的？', required: true, options: ['解放前', '50-60年代', '70-80年代', '90年代', '2000年-2010年', '2010年以后'] },
          { id: 'Q67', no: 67, type: 'rating', label: '您对现在的住房满意吗？', required: true, left: '很不满意', right: '很满意' },
          {
            id: 'Q68', no: 68, type: 'matrix', label: '本社区（村）的下列设施，您是否满意？（每行选择一项）', required: true,
            hint: '注：原问卷标注为矩阵多选，因各选项互斥，App按每行单选采集；如需保留多选请反馈课题组。',
            rows: ['指示牌、标识', '道路照明', '生活设施（文体、卫生、商业、养老等）', '无障碍设施（轮椅坡道、盲道、无障碍厕所等）', '公共卫生间', '健身活动场所'],
            options: ['非常不满意', '比较不满意', '一般', '比较满意', '非常满意', '没有使用/不了解', '没有该设施'],
          },
          {
            id: 'Q69', no: 69, type: 'multi', label: '您对自己所居住社区（村）的感受是否达到以下指标？', required: true,
            options: ['居住舒适', '环境优美', '设施齐全', '交通便利', '服务完善', '活动便捷', '队伍健全', '和谐安康', '都未达到', '说不好']
          },
        ],
      },

      /* ============ 第八部分 ============ */
      {
        id: 'S8', title: '养老照护与福利保障', short: '养老保障',
        questions: [
          {
            id: 'Q70', no: 70, type: 'multi', label: '过去6个月，谁主要为您料理家务或照顾您的饮食起居？', required: true,
            options: ['自己照顾自己', '配偶（仅两人同住）', '成年儿子（及其配偶/子女）', '成年女儿（及其配偶/子女）', '父母或岳父母', '兄弟姐妹', '孙子女或外孙子女（隔代抚养）', '其他亲属（请注明）', '其他非亲属（请注明）', '养老院或其他集体居住机构工作人员'],
            otherLabel: '请注明（亲属/非亲属/其他）'
          },
          {
            id: 'Q71', no: 71, type: 'radio', label: '过去6个月，上述人士有多经常为您料理家务或照顾您的饮食起居？', required: true,
            showIf: { qid: 'Q70', op: 'includesAny', values: [2, 3, 4, 5, 6, 7, 8, 9, 10] },
            options: ['几乎每天', '一周3-4天', '一周1-2天', '一月2-3天', '一月一天', '几个月一天']
          },
          {
            id: 'Q72', no: 72, type: 'radio', label: '您住敬老院、老年公寓和福利院等养老机构的主要原因是什么？',
            showIf: { qid: 'Q70', op: 'includesAny', values: [10] },
            options: ['身体健康需要专业照料或康复服务', '不想给子女或家人增加负担', '子女不在身边或无法提供照料', '家庭居住条件有限（如没有自己的房子，但想与子女分开住）', '家庭关系紧张或矛盾，希望独立居住', '希望与其他老人交流，减少孤独感', '主动选择机构养老，享受更专业、安全的生活环境', '其它（请注明）']
          },
          { id: 'Q73', no: 73, type: 'radio', label: '您是否办了老年人优待证（卡）？', required: true, options: ['是', '否', '不记得', '没听过'] },
          {
            id: 'Q74', no: 74, type: 'multi', label: '您享受过以下老年人优待吗？', required: true,
            options: ['普通门诊挂号减免', '公共交通票价减免', '公园门票减免', '旅游景点门票减免', '博物馆、公共图书馆等公共文化场所门票减免', '其他情况（请注明）', '都没有享受过']
          },
          {
            id: 'Q75', no: 75, type: 'multi', label: '您认为老年人福利的重点应该放在哪些方面？', required: true,
            options: ['医疗保健', '养老金及社会保险', '居住和生活便利设施', '社交和娱乐活动', '其它（请注明）']
          },
        ],
      },
    ],
  },
};

/* 便于其他模块使用的快捷方式 */
const ACTIVE_FORM_ID = 'changshou_202607';
const ACTIVE_FORM = FORMS[ACTIVE_FORM_ID];

/** 判断题目当前是否应显示（跳转逻辑） */
function isQuestionVisible(q, values) {
  if (!q.showIf) return true;
  const v = values[q.showIf.qid];
  if (q.showIf.op === 'eq') return v === q.showIf.value;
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
  if (q.type === 'matrix' || q.type === 'matrixGrouped') return v && Object.keys(v).length > 0;
  if (q.type === 'textgroup') return v && Object.values(v).some((x) => x !== '' && x != null);
  return true;
}
