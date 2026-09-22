"""验证天地图 Key 在科考四个研究区的瓦片可用性。"""
import urllib.request, math, sys

KEY = "4ff7617f629ad9f0e1c3e176dd027bbe"

# 四个研究区的代表点（WGS-84 / CGCS2000）
REGIONS = {
    "漓江-桂江-贺江流域": (110.29, 25.27),   # 桂林
    "都阳山脉-红水河-黔江-浔江-西江": (108.06, 23.47),  # 南宁北/红水河
    "左江-右江流域": (107.36, 23.90),        # 百色-崇左
    "环北部湾区": (108.62, 21.95),           # 钦州/北部湾
}

def deg2tile(lon, lat, z):
    n = 2 ** z
    x = int((lon + 180.0) / 360.0 * n)
    lat_r = math.radians(lat)
    y = int((1.0 - math.asinh(math.tan(lat_r)) / math.pi) / 2.0 * n)
    return x, y

print(f"{'研究区':<34} {'层级':<5} {'底图':<8} 结果")
print("-" * 78)
ok = bad = 0
for name, (lon, lat) in REGIONS.items():
    for z in (7, 10, 13):
        x, y = deg2tile(lon, lat, z)
        for layer in ("vec_w", "ter_w"):
            url = f"https://t0.tianditu.gov.cn/DataServer?T={layer}&x={x}&y={y}&l={z}&tk={KEY}"
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=25) as r:
                    body = r.read()
                    # 天地图 Key 失效时返回 JSON/文本而非图片
                    is_img = body[:2] in (b"\x89P", b"\xff\xd8")
                    if r.status == 200 and is_img:
                        ok += 1
                        print(f"{name:<34} z{z:<4} {layer:<8} OK  {len(body)} bytes")
                    else:
                        bad += 1
                        print(f"{name:<34} z{z:<4} {layer:<8} BAD status={r.status} head={body[:60]!r}")
            except Exception as e:
                bad += 1
                print(f"{name:<34} z{z:<4} {layer:<8} ERR {e}")

print("-" * 78)
print(f"成功 {ok} 个瓦片，失败 {bad} 个")
sys.exit(1 if bad else 0)
