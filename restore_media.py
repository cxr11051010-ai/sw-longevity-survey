#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从「西南科考采集」备份 JSON 中还原照片与录音。

用法：
    python restore_media.py <备份.json> [输出目录]
    python restore_media.py <备份.json> --info     # 只看清单，不落盘

背景：
    App 的「完整备份（JSON）」把照片/录音以 base64（data URL）内嵌在
    media 数组里，字段为：
        { id, recordId, name, mime, kind, createdAt, b64 }
    本脚本把它们逐条解码还原成原始文件，文件名带上记录标题，
    便于人工归档；同时生成 _清单.csv 记录每条媒体的出处。

不依赖第三方库，Python 3.8+ 即可运行。
"""
import base64
import csv
import datetime
import json
import os
import sys

# MIME -> 扩展名。录音格式跟系统走：安卓 webm/opus，iOS m4a/aac。
EXT_MAP = {
    'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png',
    'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic',
    'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a',
    'audio/aac': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav',
    'video/mp4': 'mp4',
}

# 文件名里不允许出现的字符
SAFE = {c: '_' for c in '\\/:*?"<>|\r\n\t'}


def safe_name(s, fallback='record'):
    s = str(s or '').strip() or fallback
    for k, v in SAFE.items():
        s = s.replace(k, v)
    s = s.strip('. ')
    return s[:60] or fallback


def fmt_time(ms):
    try:
        return datetime.datetime.fromtimestamp(ms / 1000).strftime('%Y-%m-%d %H:%M:%S')
    except Exception:
        return ''


def decode_b64(b64):
    """兼容裸 base64 与 data URL 两种写法。"""
    s = str(b64 or '')
    if s.startswith('data:'):
        s = s.split(',', 1)[1] if ',' in s else ''
    s = ''.join(s.split())  # 去掉换行与空白
    # 补齐 base64 padding
    pad = (-len(s)) % 4
    if pad:
        s += '=' * pad
    return base64.b64decode(s)


def pick_ext(mime, name):
    mime = (mime or '').split(';')[0].strip().lower()
    if mime in EXT_MAP:
        return EXT_MAP[mime]
    if name and '.' in name:
        return name.rsplit('.', 1)[1].lower()
    return 'bin'


def main():
    args = [a for a in sys.argv[1:]]
    info_only = False
    if '--info' in args:
        info_only = True
        args.remove('--info')

    if not args:
        print(__doc__)
        return 2

    src = args[0]
    if not os.path.isfile(src):
        print('找不到文件：' + src)
        return 2

    with open(src, encoding='utf-8') as f:
        data = json.load(f)

    records = {r.get('id'): r for r in (data.get('records') or [])}
    media = data.get('media') or []

    print('备份文件: %s' % os.path.basename(src))
    print('  导出时间: %s' % data.get('exportedAt', '?'))
    print('  记录 %d 条 / 媒体 %d 个' % (len(records), len(media)))

    if not media:
        print('\n该备份不含任何照片或录音。')
        return 0

    kinds = {}
    for m in media:
        k = m.get('kind') or 'other'
        kinds[k] = kinds.get(k, 0) + 1
    print('  媒体构成: ' + '、'.join('%s %d' % (k, v) for k, v in kinds.items()))

    if info_only:
        print('\n--- 媒体清单 ---')
        for i, m in enumerate(media, 1):
            rec = records.get(m.get('recordId')) or {}
            n = len(str(m.get('b64') or ''))
            print('  %2d. [%s] %s' % (i, m.get('kind'), m.get('name')))
            print('      记录: %s / %s' % (rec.get('type', '?'), rec.get('title', '?')))
            print('      类型: %s   base64 长度: %s 字符（约 %d KB 原始文件）'
                  % (m.get('mime'), format(n, ','), n * 3 // 4 // 1024))
            print('      时间: %s' % fmt_time(m.get('createdAt')))
        print('\n（--info 模式：未写入任何文件）')
        return 0

    out_dir = args[1] if len(args) > 1 else os.path.join(
        os.path.dirname(os.path.abspath(src)), '还原媒体')
    os.makedirs(out_dir, exist_ok=True)

    used = set()
    manifest = []
    ok = fail = 0

    for m in media:
        rec = records.get(m.get('recordId')) or {}
        title = safe_name(rec.get('title'), rec.get('type') or 'record')
        mid = safe_name(str(m.get('id') or '').split(':')[-1], 'media')
        ext = pick_ext(m.get('mime'), m.get('name'))
        fn = '%s_%s_%s.%s' % (title, safe_name(m.get('recordId'), 'rec'), mid, ext)
        # 防重名
        base, dot, e = fn.rpartition('.')
        k = 1
        while fn in used:
            fn = '%s(%d).%s' % (base, k, e)
            k += 1
        used.add(fn)

        try:
            raw = decode_b64(m.get('b64'))
            with open(os.path.join(out_dir, fn), 'wb') as f:
                f.write(raw)
            ok += 1
            print('  ✓ %-55s %9s 字节' % (fn, format(len(raw), ',')))
            manifest.append({
                '文件名': fn, '媒体ID': m.get('id'), '类型': m.get('kind'),
                'MIME': m.get('mime'), '原始文件名': m.get('name'),
                '字节数': len(raw), '所属记录ID': m.get('recordId'),
                '记录类型': rec.get('type', ''), '记录标题': rec.get('title', ''),
                '拍摄时间': fmt_time(m.get('createdAt')),
            })
        except Exception as e:
            fail += 1
            print('  ✗ %s 还原失败：%s' % (fn, e))

    # 清单：方便核对与归档
    if manifest:
        csv_path = os.path.join(out_dir, '_媒体清单.csv')
        with open(csv_path, 'w', newline='', encoding='utf-8-sig') as f:
            w = csv.DictWriter(f, fieldnames=list(manifest[0].keys()))
            w.writeheader()
            w.writerows(manifest)
        print('\n清单已写入: %s' % csv_path)

    print('\n完成：成功 %d 个' % ok + ('，失败 %d 个' % fail if fail else ''))
    print('输出目录: %s' % out_dir)
    return 0 if fail == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
