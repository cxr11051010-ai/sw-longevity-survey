"""端到端验证：从线上站点下载真实 App 代码，确认 Key 会被正确使用，
并用该 Key 实际拉取工作区瓦片（模拟 App 的瓦片请求路径）。"""
import re, urllib.request, math, sys, os

BASE = "https://sw-longevity-field-survey.app.workbuddy.host"
REPORT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "verify_live_e2e.txt")
_lines = []
def say(s=""):
    print(s)
    _lines.append(str(s))
def flush_report():
    with open(REPORT, "w", encoding="utf-8") as f:
        f.write("\n".join(_lines))

def fetch(url, binary=False, timeout=30):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read() if binary else r.read().decode("utf-8", "replace")

say("=" * 70)
say("第 1 步：确认线上 maps.js 的 Key 配置与取值逻辑")
say("=" * 70)
code = fetch(f"{BASE}/js/maps.js")
m = re.search(r"const DEFAULT_TDT_KEY\s*=\s*'([0-9a-f]{32})'", code)
if not m:
    say("✗ 未能在线上代码中找到 DEFAULT_TDT_KEY"); flush_report(); sys.exit(1)
key = m.group(1)
say(f"✓ DEFAULT_TDT_KEY = {key[:8]}…{key[-4:]}  （长度 {len(key)}）")

checks = [
    # 注意：部署后的文件是 CRLF 行尾，逐个 token 匹配而非整串匹配
    ("init 时回落默认Key", "DB.kv.get('tdt_key', '')" in code and "DEFAULT_TDT_KEY" in code
        and "|| DEFAULT_TDT_KEY" in code),
    ("setKey 空值回落默认", "(key || '').trim() || DEFAULT_TDT_KEY" in code),
    ("导出 getKey", "getKey" in code),
    ("导出 usingDefaultKey", "usingDefaultKey" in code),
    ("默认Key不写回本机KV", "_key === DEFAULT_TDT_KEY ? '' : _key" in code),
]
for name, ok in checks:
    say(("✓ " if ok else "✗ ") + name)
if not all(ok for _, ok in checks):
    flush_report(); sys.exit(1)

say()
say("=" * 70)
say("第 2 步：用线上 Key 实际拉取科考区瓦片（模拟 App 请求）")
say("=" * 70)

def deg2tile(lon, lat, z):
    n = 2 ** z
    x = int((lon + 180.0) / 360.0 * n)
    y = int((1.0 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2.0 * n)
    return x, y

# App 的 tileUrl 逻辑：8 个子域轮询
SUBS = ['0','1','2','3','4','5','6','7']
def tile_url(layer, x, y, z):
    s = SUBS[(x + y + z) % len(SUBS)]
    return f"https://t{s}.tianditu.gov.cn/DataServer?T={layer}&x={x}&y={y}&l={z}&tk={key}"

ok = bad = 0
for name, lon, lat, z in [
    ("桂林（漓江流域）",   110.29, 25.27, 10),
    ("都安（红水河流域）", 108.10, 23.93, 10),
    ("百色（右江流域）",   106.62, 23.90, 10),
    ("钦州（环北部湾）",   108.62, 21.95, 10),
]:
    x, y = deg2tile(lon, lat, z)
    for layer, lname in (("vec_w", "政区"), ("ter_w", "地形")):
        try:
            body = fetch(tile_url(layer, x, y, z), binary=True)
            is_img = body[:2] in (b"\x89P", b"\xff\xd8")
            if is_img:
                ok += 1; say(f"  ✓ {name:<20} z{z} {lname}  {len(body):>6} bytes")
            else:
                bad += 1; say(f"  ✗ {name:<20} z{z} {lname}  非图片: {body[:50]!r}")
        except Exception as e:
            bad += 1; say(f"  ✗ {name:<20} z{z} {lname}  {e}")

say("-" * 70)
say(f"瓦片成功 {ok}，失败 {bad}")
flush_report()
sys.exit(1 if bad else 0)
