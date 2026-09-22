# -*- coding: utf-8 -*-
"""批量拉取问卷所有表格完整内容 + 补全被截断的段落尾部"""
import json
import subprocess
import sys

EDSDK = r'C:\Users\taozh\AppData\Local\Programs\WorkBuddy\resources\app.asar.unpacked\resources\plugins\workbuddy-builtin\skills\tencent-local-office-edit\edsdk.py'
PY = r'C:\Users\taozh\.workbuddy\binaries\python\versions\3.13.12\python.exe'
FILE_ID = 'C:/Users/taozh/Documents/xwechat_files/wxid_2850tgks8hno22_d19a/msg/file/2026-09/长寿人群调查问卷-202607.docx'

# 从结构JSON中提取全部table_id（按table_index排序）
with open(r'C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32\wenjuan_structure.txt', encoding='utf-8') as f:
    data = json.load(f)
tables = sorted([n for n in data['nodes'] if n.get('type') == 'Table'],
                key=lambda n: n['table_index'])
table_ids = [(n['table_index'], n['table_id']) for n in tables]
print('tables to fetch:', len(table_ids))

out_lines = []
for tidx, tid in table_ids:
    r = subprocess.run([PY, EDSDK, 'call', 'doc_get_table_info',
                        'file_id=' + FILE_ID, 'table_id=' + tid],
                       capture_output=True, text=True, encoding='utf-8', timeout=60)
    try:
        res = json.loads(r.stdout)
    except Exception as e:
        out_lines.append('### TABLE#%s id=%s FETCH_ERROR: %s | raw=%s' % (tidx, tid, e, r.stdout[:200]))
        continue
    block = res.get('block') or {}
    tbl = block.get('table') or {}
    cells = tbl.get('cells') or []
    nrows = tbl.get('row_count')
    ncols = tbl.get('col_count')
    out_lines.append('### TABLE#%s id=%s rows=%s cols=%s' % (tidx, tid, nrows, ncols))
    # 按 row 分组输出
    rows = {}
    for c in cells:
        rows.setdefault(c['row'], []).append(c)
    for rnum in sorted(rows):
        texts = []
        for c in sorted(rows[rnum], key=lambda x: x['col']):
            t = (c.get('text') or '').replace('\n', ' ')
            if c.get('is_merge_continue'):
                t = '(merged)'
            texts.append('[%s]' % t)
        out_lines.append('  R%s: %s' % (rnum, ' | '.join(texts)))

with open(r'C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32\wenjuan_tables_full.txt', 'w', encoding='utf-8') as f:
    f.write('\n'.join(out_lines))
print('tables done, lines:', len(out_lines))

# 补全被截断段落：doc_find 定位关键短语取后文
FINDS = [
    '传统养生文化与长寿经',
    '主要生活在城市',
    '随父母',
    '如果重复三次仍',
    '体积大约相当于',
]
find_lines = []
for kw in FINDS:
    r = subprocess.run([PY, EDSDK, 'call', 'doc_find', 'file_id=' + FILE_ID,
                        '--json', json.dumps({'text': kw}, ensure_ascii=False)],
                       capture_output=True, text=True, encoding='utf-8', timeout=60)
    find_lines.append('=== FIND: %s ===' % kw)
    find_lines.append(r.stdout.strip())
    find_lines.append('')

with open(r'C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32\wenjuan_finds.txt', 'w', encoding='utf-8') as f:
    f.write('\n'.join(find_lines))
print('finds done')
