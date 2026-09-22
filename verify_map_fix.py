"""验证修复后的瓦片 URL 组装与真实加载（模拟 createTile 的 src 赋值）。

Key 来源：环境变量 TDT_KEY，或 app/tdt-key.js（该文件已 gitignore）。源码内不留真实 Key。
"""
import urllib.request, math, sys, os, re

def load_key():
    k = (os.environ.get("TDT_KEY") or "").strip()
    if k:
        return k
    here = os.path.dirname(os.path.abspath(__file__))
    p = os.path.join(here, "app", "tdt-key.js")
    if os.path.exists(p):
        m = re.search(r'__TDT_KEY__\s*=\s*["\']([0-9a-fA-F]{32})["\']', open(p, encoding="utf-8").read())
        if m:
            return m.group(1)
    return ""

KEY = load_key()
REPORT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "verify_map_fix.txt")
lines = []
def say(s=""):
    print(s); lines.append(str(s))

SUBS = ['0','1','2','3','4','5','6','7']
LAYERS = {'vec': ('vec_w','cva_w'), 'ter': ('ter_w','cta_w'), 'img': ('img_w','cia_w')}

def tile_url(layer_type, x, y, z, key=KEY):
    """与 maps.js 的 tileUrl 完全一致的算法"""
    s = SUBS[(x + y + z) % len(SUBS)]
    return f"https://t{s}.tianditu.gov.cn/DataServer?T={layer_type}&x={x}&y={y}&l={z}&tk={key}"

def deg2tile(lon, lat, z):
    n = 2 ** z
    x = int((lon + 180.0) / 360.0 * n)
    y = int((1.0 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2.0 * n)
    return x, y

say("=" * 74)
say("验证：修复后 CachedLayer 会在返回前赋 src → 浏览器必能发出请求")
say("=" * 74)

# 模拟地图初始视野：广西中部 z=7，3x3 瓦片
cx, cy = deg2tile(108.8, 24.3, 7)
say(f"\n初始视野中心 24.3N,108.8E @ z7 → 瓦片 ({cx},{cy})")
say("模拟 createTile 对该视野 3x3 范围组装 src 并实际发起请求：\n")

ok = bad = 0
for kind, (base, label) in LAYERS.items():
    say(f"【{kind} 底图】")
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            x, y = cx + dx, cy + dy
            if not (0 <= x < 2 ** 7 and 0 <= y < 2 ** 7):
                continue
            # 复刻修复后的行为：createTile 立即给 src 赋值
            url = tile_url(base, x, y, 7)
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=25) as r:
                    body = r.read()
                    is_img = body[:2] in (b"\x89P", b"\xff\xd8") and len(body) > 100
                    if r.status == 200 and is_img:
                        ok += 1
                        say(f"   ✓ ({x},{y})  {len(body):>6} bytes")
                    else:
                        bad += 1
                        say(f"   ✗ ({x},{y})  非图片 status={r.status}")
            except Exception as e:
                bad += 1
                say(f"   ✗ ({x},{y})  {e}")
    say("")

say("-" * 74)
say(f"结论：成功 {ok} 个瓦片，失败 {bad} 个")
if bad == 0:
    say("修复后每个 createTile 返回的 <img> 都带有效 src，")
    say("浏览器会立即加载并触发 load 事件 → done() 正常回调 → 瓦片渲染到地图上。")
else:
    say("仍有失败，需进一步排查。")

with open(REPORT, "w", encoding="utf-8") as f:
    f.write("\n".join(lines))
sys.exit(1 if bad else 0)
