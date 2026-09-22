# -*- coding: utf-8 -*-
"""把 doc_resolve_document_structure 的 JSON 输出转成可读的逐行文本"""
import json

SRC = r'C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32\wenjuan_structure.txt'
DST = r'C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32\wenjuan_clean.txt'

with open(SRC, encoding='utf-8') as f:
    data = json.load(f)

out = []
for n in data['nodes']:
    t = n.get('type')
    if t == 'Table':
        out.append("### TABLE#%s id=%s rows=%s cols=%s" % (
            n.get('table_index'), n.get('table_id'), n.get('row_count'), n.get('col_count')))
        for row in n.get('table_rows', []):
            cells = []
            for c in row.get('cells', []):
                txt = (c.get('text_preview') or '').replace('\n', ' ').strip()
                cells.append(txt)
            out.append('  | ' + ' | '.join(cells))
    else:
        lvl = n.get('heading_level')
        prefix = '[H%s] ' % lvl if lvl else ''
        txt = (n.get('text_preview') or '').replace('\n', ' ')
        if txt.strip():
            out.append('%sp%s: %s' % (prefix, n.get('paragraph_index'), txt))

with open(DST, 'w', encoding='utf-8') as f:
    f.write('\n'.join(out))

# 统计被截断（满200字符）的段落，后续需要补读
truncated = [n.get('paragraph_index') for n in data['nodes']
             if n.get('type') != 'Table' and len(n.get('text_preview') or '') >= 200]
print('nodes=%d lines=%d' % (len(data['nodes']), len(out)))
print('truncated_paragraphs(at 200 chars)=%s' % truncated)
