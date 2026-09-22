# -*- coding: utf-8 -*-
"""纯Python生成PWA图标（无PIL依赖）：绿色山峦+太阳=科考/长寿主题"""
import zlib
import struct
import os

OUT = r'C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32\app\icons'
os.makedirs(OUT, exist_ok=True)


def lerp(a, b, t):
    return a + (b - a) * t


def in_rounded_rect(x, y, cx, cy, half, r):
    if x < cx - half or x > cx + half or y < cy - half or y > cy + half:
        return False
    dx = abs(x - cx)
    dy = abs(y - cy)
    if dx <= half - r or dy <= half - r:
        return True
    qx = dx - (half - r)
    qy = dy - (half - r)
    return qx * qx + qy * qy <= r * r


def in_triangle(px, py, ax, ay, bx, by, cx, cy):
    def sign(x1, y1, x2, y2, x3, y3):
        return (x1 - x3) * (y2 - y3) - (x2 - x3) * (y1 - y3)
    d1 = sign(px, py, ax, ay, bx, by)
    d2 = sign(px, py, bx, by, cx, cy)
    d3 = sign(px, py, cx, cy, ax, ay)
    has_neg = (d1 < 0) or (d2 < 0) or (d3 < 0)
    has_pos = (d1 > 0) or (d2 > 0) or (d3 > 0)
    return not (has_neg and has_pos)


def in_circle(px, py, cx, cy, r):
    return (px - cx) ** 2 + (py - cy) ** 2 <= r * r


def make_pixel_fn(size, maskable=False):
    """返回 get_pixel(x, y) -> (r,g,b,a)。坐标基于512基准再缩放。"""
    s = size / 512.0
    # 内容缩放（maskable 需要内容收进中心安全区）
    cs = s * (0.72 if maskable else 1.0)
    off = (size - 512 * cs) / 2.0

    def px(x, y):
        # 1) 背景：绿色竖直渐变
        t = y / max(size - 1, 1)
        r = lerp(46, 18, t)
        g = lerp(125, 82, t)
        b = lerp(50, 40, t)
        alpha = 255
        if not maskable:
            if not in_rounded_rect(x, y, size / 2, size / 2, size / 2 - 1, size * 0.195):
                return (0, 0, 0, 0)
        # 2) 太阳（琥珀色圆）
        sun_cx = off + 356 * cs
        sun_cy = off + 150 * cs
        sun_r = 62 * cs
        if in_circle(x, y, sun_cx, sun_cy, sun_r):
            # 内亮外暗，做出一点立体感
            d = ((x - sun_cx) ** 2 + (y - sun_cy) ** 2) ** 0.5 / max(sun_r, 1)
            return (int(lerp(255, 240, d)), int(lerp(203, 170, d)), int(lerp(79, 40, d)), 255)
        # 3) 后山（浅绿白）
        ax, ay = off + 200 * cs, off + 250 * cs
        bx, by = off + 60 * cs, off + 420 * cs
        cx2, cy2 = off + 340 * cs, off + 420 * cs
        if in_triangle(x, y, ax, ay, bx, by, cx2, cy2):
            return (214, 236, 214, 255)
        # 4) 前山（白）
        ax, ay = off + 320 * cs, off + 210 * cs
        bx, by = off + 170 * cs, off + 420 * cs
        cx2, cy2 = off + 470 * cs, off + 420 * cs
        if in_triangle(x, y, ax, ay, bx, by, cx2, cy2):
            return (255, 255, 255, 255)
        return (int(r), int(g), int(b), alpha)

    return px


def write_png(path, w, h, fn):
    rows = []
    for y in range(h):
        row = bytearray([0])
        for x in range(w):
            row.extend(fn(x, y))
        rows.append(bytes(row))
    raw = b''.join(rows)

    def chunk(typ, data):
        c = struct.pack('>I', len(data)) + typ + data
        c += struct.pack('>I', zlib.crc32(typ + data) & 0xffffffff)
        return c

    ihdr = struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)
    png = (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) +
           chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))
    with open(path, 'wb') as f:
        f.write(png)
    print('wrote', os.path.basename(path), len(png), 'bytes')


specs = [
    ('icon-512.png', 512, False),
    ('icon-192.png', 192, False),
    ('icon-maskable-512.png', 512, True),
    ('icon-maskable-192.png', 192, True),
    ('apple-touch-icon.png', 180, True),
]
for name, size, maskable in specs:
    write_png(os.path.join(OUT, name), size, size, make_pixel_fn(size, maskable))
print('all icons done')
