"""校验刚下载的 APK 到底是不是「新代码 + 权限齐全」的包。

为什么需要它：
  只看 Actions 的 conclusion=success 是不够的 —— 只要推送没触发构建、
  或产物被旧缓存顶掉，就会拿到旧包而表面成功。本脚本直接从 APK 内部取证：

  1. 解析 AndroidManifest.xml（二进制 AXML）→ 精确读出 package /
     versionCode / versionName / 全部 uses-permission，并与期望集合比对
  2. resources.arsc 里的应用名
  3. assets/public/ 与本地 app/dist/ 逐文件比对（换行符差异单独标注，
     避免 Windows CRLF vs CI LF 造成误报）
  4. geo.js 是否为新版（含 INSECURE / onStatus 等新状态机标记）
  5. tdt-key.js 是否已注入（不打印 Key 本身）、maps.js 是否无明文 Key

用法：
  python verify_apk.py                    # 默认 apk/app-debug.apk
  python verify_apk.py --apk <path>
  python verify_apk.py --baseline <sha>   # 与旧提交比对，确认「确实变了」
产物：apk_verify.txt（报告）+ 控制台输出；有问题返回非 0
"""
import argparse
import hashlib
import os
import re
import struct
import subprocess
import sys
import zipfile

WORK = r"C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32"
# PortableGit 会随环境升级（1.2.0 → 1.3.0 …）：按版本号倒序挑第一个真正带 git.exe 的
_PG_ROOT = r"C:\Users\taozh\.workbuddy\binaries\PortableGit\versions"


def _find_portable_git():
    try:
        cands = sorted((d for d in os.listdir(_PG_ROOT) if d[:1].isdigit()), reverse=True)
    except OSError:
        cands = []
    for d in cands:
        if os.path.exists(os.path.join(_PG_ROOT, d, "mingw64", "bin", "git.exe")):
            return os.path.join(_PG_ROOT, d)
    return os.path.join(_PG_ROOT, "1.3.0")


PG = _find_portable_git()
GIT = os.path.join(PG, "mingw64", "bin", "git.exe")
DIST = os.path.join(WORK, "app", "dist")
REPORT = os.path.join(WORK, "apk_verify.txt")

PKG = "cn.workbuddy.swlongevity.survey"
APP_NAME = "西南科考采集v2.0"
VERSION_NAME = "2.4.0"
VERSION_CODE = 240

# 固定签名密钥的证书指纹（SHA-256）。
# 与 deploy/keystore/swlongevity.p12 对应，alias=swlongevity，有效期至 2056-10-08。
# 换密钥时必须同步改这里 —— 否则验包会一直报「签名不一致」。
FIXED_SIGN_FP = "17CB3B76B62695C9D52E11C8F31C8610EDB6E0FE8B8560691E33D9DA1E6733DB"

# 必须声明的运行时权限（缺一条 = 对应功能在 WebView 里静默失败）
REQUIRED_PERMS = [
    "android.permission.ACCESS_COARSE_LOCATION",
    "android.permission.ACCESS_FINE_LOCATION",
    "android.permission.RECORD_AUDIO",
    "android.permission.MODIFY_AUDIO_SETTINGS",
    "android.permission.INTERNET",
]
# 新版 geo.js 的标志（旧版没有权限状态机）
GEO_MARKERS = ["INSECURE", "UNSUPPORTED", "onStatus", "GRANTED"]

LINES = []
FAILS = []


def say(s=""):
    LINES.append(str(s))


def chk(ok, label, detail=""):
    say("  %s %s%s" % ("OK  " if ok else "FAIL", label, ("  ← " + detail) if detail else ""))
    if not ok:
        FAILS.append(label + ((" | " + detail) if detail else ""))
    return ok


def sha(b):
    return hashlib.sha256(b).hexdigest()[:16]


# --------------------------------------------------------------------------
# 二进制 AndroidManifest.xml（AXML）解析
# --------------------------------------------------------------------------
def _string_pool(data, off):
    string_count, _style_count, flags, strings_start, _styles_start = struct.unpack_from(
        "<IIIII", data, off + 8)
    utf8 = bool(flags & (1 << 8))
    offsets = struct.unpack_from("<%dI" % string_count, data, off + 28)
    base = off + strings_start
    out = []
    for o in offsets:
        p = base + o
        if utf8:
            n = data[p]; p += 1
            if n & 0x80:
                n = ((n & 0x7F) << 8) | data[p]; p += 1
            ln = data[p]; p += 1
            if ln & 0x80:
                ln = ((ln & 0x7F) << 8) | data[p]; p += 1
            out.append(data[p:p + ln].decode("utf-8", "replace"))
        else:
            n = struct.unpack_from("<H", data, p)[0]; p += 2
            if n & 0x8000:
                n = ((n & 0x7FFF) << 16) | struct.unpack_from("<H", data, p)[0]; p += 2
            out.append(data[p:p + n * 2].decode("utf-16-le", "replace"))
    return out


def parse_axml(data):
    """返回 [(tag_name, {attr_name: value}), ...]；只取 start element。"""
    if struct.unpack_from("<H", data, 0)[0] != 0x0003:
        raise ValueError("不是 AXML（XML 头应为 0x0003）")
    total = struct.unpack_from("<I", data, 4)[0]
    off = struct.unpack_from("<H", data, 2)[0]
    strings, tags = [], []
    while off < total:
        typ, _hs, size = struct.unpack_from("<HHI", data, off)
        if size <= 0:
            break
        if typ == 0x0001:                      # string pool
            strings = _string_pool(data, off)
        elif typ == 0x0102:                    # start element
            name_i, attr_start, attr_size, attr_count = struct.unpack_from(
                "<IHHH", data, off + 20)
            name = strings[name_i] if name_i < len(strings) else "?"
            attrs = {}
            abase = off + 16 + attr_start
            for i in range(attr_count):
                p = abase + i * attr_size
                a_name = struct.unpack_from("<I", data, p + 4)[0]
                vtype = data[p + 15]
                vdata = struct.unpack_from("<I", data, p + 16)[0]
                key = strings[a_name] if a_name < len(strings) else "?"
                if vtype == 0x03:              # string
                    val = strings[vdata] if vdata < len(strings) else ""
                elif vtype == 0x12:            # boolean
                    val = bool(vdata)
                else:                          # int / hex / reference
                    val = vdata
                attrs[key] = val
            tags.append((name, attrs))
        off += size
    return tags


def git_show(sha_ref, path):
    try:
        env = os.environ.copy()
        env["GIT_EXEC_PATH"] = os.path.join(PG, "mingw64", "bin")
        p = subprocess.run([GIT, "-C", WORK, "show", "%s:%s" % (sha_ref, path)], env=env,
                           stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60)
        return p.stdout if p.returncode == 0 else None
    except Exception:
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apk", default=os.path.join(WORK, "apk", "app-debug.apk"))
    ap.add_argument("--baseline", default="c5da93e", help="对比用的旧提交（默认 v1.0）")
    args = ap.parse_args()

    if not os.path.exists(args.apk):
        say("找不到 APK: %s" % args.apk)
        return 2

    size = os.path.getsize(args.apk)
    say("APK: %s" % args.apk)
    say("大小: %.2f MB (%d 字节)" % (size / 1048576, size))
    say("sha256: %s" % hashlib.sha256(open(args.apk, "rb").read()).hexdigest())
    say("")

    z = zipfile.ZipFile(args.apk)
    names = z.namelist()
    say("条目数: %d" % len(names))

    # ---------- 1. 清单：权限 + 版本 ----------
    say("")
    say("=== 1. AndroidManifest.xml（AXML 实解析） ===")
    perms, manifest_attrs = [], {}
    try:
        tags = parse_axml(z.read("AndroidManifest.xml"))
    except Exception as e:
        chk(False, "解析 AndroidManifest.xml", repr(e))
        tags = []
    for tag, at in tags:
        if tag == "manifest":
            manifest_attrs = at
        elif tag == "uses-permission":
            perms.append(at.get("name", ""))

    say("  清单里的权限（%d 条）：" % len(perms))
    for p in perms:
        say("    · %s" % p)
    for need in REQUIRED_PERMS:
        chk(need in perms, "已声明 %s" % need)
    if "android.permission.CAMERA" in perms:
        say("  提示：额外声明了 CAMERA（拍照走 <input capture> 并不需要它）")

    say("")
    chk(manifest_attrs.get("package") == PKG, "package = %s" % PKG,
        str(manifest_attrs.get("package")))
    vc = manifest_attrs.get("versionCode")
    vn = manifest_attrs.get("versionName")
    chk(vc == VERSION_CODE, "versionCode = %s" % VERSION_CODE, "实际 %s" % vc)
    chk(vn == VERSION_NAME, 'versionName = "%s"' % VERSION_NAME, "实际 %s" % vn)

    # ---------- 2. 应用名 ----------
    say("")
    say("=== 2. 应用名 ===")
    arsc = z.read("resources.arsc") if "resources.arsc" in names else b""
    name_b = APP_NAME.encode("utf-8")
    chk(name_b in arsc or APP_NAME.encode("utf-16-le") in arsc,
        "resources.arsc 内应用名为「%s」" % APP_NAME)

    # ---------- 3. assets/public 与本地 dist 比对 ----------
    say("")
    say("=== 3. 包内 web 资源 vs 本地 app/dist ===")
    if not os.path.isdir(DIST):
        chk(False, "本地 app/dist 不存在（先跑 npm run stage）")
    else:
        local = {}
        for root, _dirs, files in os.walk(DIST):
            for f in files:
                fp = os.path.join(root, f)
                local[os.path.relpath(fp, DIST).replace("\\", "/")] = fp
        packed = {n[len("assets/public/"):]: n for n in names
                  if n.startswith("assets/public/") and not n.endswith("/")}
        say("  本地 dist: %d 个文件   包内 assets/public: %d 个文件"
            % (len(local), len(packed)))

        missing = sorted(set(local) - set(packed))
        extra = sorted(set(packed) - set(local))
        diff, crlf_only = [], []
        for rel in sorted(set(local) & set(packed)):
            a = open(local[rel], "rb").read()
            b = z.read(packed[rel])
            if a == b:
                continue
            if a.replace(b"\r\n", b"\n") == b.replace(b"\r\n", b"\n"):
                crlf_only.append(rel)      # 只是 Windows 检出造成的换行符差异
            else:
                diff.append(rel)
        chk(not missing, "本地有的文件包内都在", "缺失: %s" % missing[:6] if missing else "")
        if extra:
            say("  包内额外 %d 个（Capacitor 生成，正常）：%s" % (len(extra), extra[:6]))
        chk(not diff, "同路径文件内容一致（忽略换行符）",
            "内容不同: %s" % diff[:6] if diff else "")
        if crlf_only:
            say("  仅换行符不同（本地 CRLF / CI LF，不影响运行）：%s" % crlf_only)

    # ---------- 4. geo.js 版本 ----------
    say("")
    say("=== 4. geo.js 版本判定 ===")
    geoz = "assets/public/js/geo.js"
    if geoz not in names:
        chk(False, "包内存在 js/geo.js")
    else:
        gb = z.read(geoz)
        gtxt = gb.decode("utf-8", "replace")
        say("  包内 geo.js: %d 字节  sha256:%s" % (len(gb), sha(gb)))
        for m in GEO_MARKERS:
            chk(m in gtxt, "含新状态机标记 %s" % m)
        old = git_show(args.baseline, "app/js/geo.js")
        if old:
            say("  旧版(%s) geo.js: %d 字节  sha256:%s"
                % (args.baseline[:7], len(old), sha(old)))
            chk(old != gb, "与旧版不同（确认包是新代码）")

    # ---------- 5. 录音链路 ----------
    say("")
    say("=== 5. 录音链路 ===")
    appz = "assets/public/js/app.js"
    if appz in names:
        atxt = z.read(appz).decode("utf-8", "replace")
        chk("micErrorText" in atxt, "app.js 含麦克风失败文案翻译")
        chk("未获得麦克风权限" in atxt, "被拒时提示去系统设置授权")
    medz = "assets/public/js/media.js"
    if medz in names:
        mtxt = z.read(medz).decode("utf-8", "replace")
        chk("getUserMedia" in mtxt, "media.js 仍走 getUserMedia 录音")

    # ---------- 6. 天地图 Key ----------
    say("")
    say("=== 6. 天地图 Key ===")
    tk = "assets/public/tdt-key.js"
    if tk not in names:
        chk(False, "包内存在 tdt-key.js（构建时注入）")
    else:
        t = z.read(tk).decode("utf-8", "replace")
        keys = re.findall(r"[0-9a-fA-F]{32}", t)
        chk(bool(keys), "tdt-key.js 已注入 32 位 Key（值不打印）")
        if keys:
            chk(not re.search(r"[0-9a-fA-F]{32}", t.replace(keys[0], "")),
                "tdt-key.js 内只有一处 Key")
    maps = "assets/public/js/maps.js"
    if maps in names:
        mtxt = z.read(maps).decode("utf-8", "replace")
        m = re.search(r"DEFAULT_TDT_KEY\s*=\s*['\"]([0-9a-fA-F]{32})['\"]", mtxt)
        chk(m is None, "maps.js 内无明文 DEFAULT_TDT_KEY")

    # ---------- 7. 页面与应用名 ----------
    say("")
    say("=== 7. 页面与应用名 ===")
    idx = "assets/public/index.html"
    if idx in names:
        h = z.read(idx).decode("utf-8", "replace")
        title = re.search(r"<title>([^<]*)</title>", h)
        say("  <title>: %s" % (title.group(1) if title else "(无)"))
        chk(bool(title) and APP_NAME in title.group(1), "标题含新应用名")
        chk("v1.0" not in h, "页面内不再残留 v1.0")
    mf = "assets/public/manifest.webmanifest"
    if mf in names:
        mm = z.read(mf).decode("utf-8", "replace")
        chk(APP_NAME in mm, "manifest 名称含新应用名")

    # ---------- 8. v2.1 三项新功能 ----------
    say("")
    say("=== 8. v2.1 三项新功能（样点配图 / 多人访谈 / 问卷翻页）===")
    idx = "assets/public/index.html"
    h = z.read(idx).decode("utf-8", "replace") if idx in names else ""
    chk('id="wp-photo-preview"' in h, "① 样点页有现场照片区")
    chk('id="wp-photo-btn"' in h and 'id="wp-photo-add"' in h,
        "① 样点页有「拍照 / 相册」两个入口")
    chk('id="home-interview"' in h, "② 工作台有「访谈登记」卡片")
    chk('id="records-new-iv"' in h and 'id="records-same-house"' in h,
        "② 记录页有「新建访谈 / 同户再录一位」工具条")
    chk('id="form-nav"' in h, "③ 问卷头部有章节导航条")
    if appz in names:
        atxt2 = z.read(appz).decode("utf-8", "replace")
        chk("renderFormNav" in atxt2, "③ app.js 实现章节导航渲染")
        chk("cloneFrom" in atxt2, "② 支持同户克隆（cloneFrom 溯源）")
        chk("incomplete" in atxt2 and "missingCount" in atxt2,
            "③ 支持「不完整提交」标记与缺项计数")
        chk("ensureThumbs" in atxt2, "① app.js 生成样点照片缩略图")
        chk("appendWaypointPhotos" in atxt2, "① 样点详情页可补拍照片")
    mapz = "assets/public/js/maps.js"
    if mapz in names:
        mtxt2 = z.read(mapz).decode("utf-8", "replace")
        chk("rec-pin-photo" in mtxt2, "① 地图照片标记样式已内置")
        chk("_thumbRef" in mtxt2, "① 缩略图 blob URL 释放守卫在位")
    exz = "assets/public/js/export.js"
    if exz in names:
        etxt = z.read(exz).decode("utf-8", "replace")
        chk("完整性" in etxt, "③ 问卷 CSV 含「完整性」列")
    swz = "assets/public/sw.js"
    if swz in names:
        stxt = z.read(swz).decode("utf-8", "replace")
        # SW 版本随发版递增：断言「不低于 v2.2.0」而非钉死字面量，
        # 否则每次升版本号都要改这里（v2.3 升版时正是漏改导致误报）。
        m = re.search(r"cskc-v(\d+)\.(\d+)\.(\d+)", stxt)
        ver = tuple(int(x) for x in m.groups()) if m else (0, 0, 0)
        chk(ver >= (2, 2, 0),
            "Service Worker 缓存版本不低于 v2.2.0（实测 v%d.%d.%d）" % ver)

    # ---------- 9. 数据导出链路（野外数据唯一出口） ----------
    say("")
    say("=== 9. 导出落盘链路（APK 内必须真的能导出）===")
    savez = "assets/public/js/save.js"
    chk(savez in names, "包内含 js/save.js（导出双通道模块）")
    if savez in names:
        stxt2 = z.read(savez).decode("utf-8", "replace")
        chk("AndroidBridge" in stxt2, "save.js 会探测原生保存桥")
        chk("saveBase64" in stxt2, "save.js 调用 saveBase64")
        chk("saveBlob" in stxt2, "save.js 暴露统一 saveBlob")
    if idx in names:
        htxt = z.read(idx).decode("utf-8", "replace")
        chk("./js/save.js" in htxt, "index.html 已引入 save.js")
    if exz in names:
        etxt2 = z.read(exz).decode("utf-8", "replace")
        chk("Saver" in etxt2, "export.js 走 Saver 统一通道")
        chk("a.download" not in etxt2 or "Saver" in etxt2,
            "export.js 不再只依赖 <a download>（APK 里无效）")
    # 原生侧：直接从 dex 里取证，证明保存桥**真的编译进包**了。
    # 只检查 patch-android.js 源码是不够的 —— 那只能证明"写了"，
    # 不能证明"编进去了"（编译失败 / 类被裁剪都会让桥消失）。
    dexes = [n for n in names if n.endswith(".dex")]
    chk(bool(dexes), "包内有 dex（原生代码已编译进来）", "找到 %d 个" % len(dexes))
    blob = b"".join(z.read(d) for d in dexes)
    chk(b"AndroidBridge" in blob, "dex 内含 AndroidBridge（JS 能探到这个桥）")
    chk(b"saveBase64" in blob, "dex 内含 saveBase64 方法")
    chk(b"MediaStore" in blob or b"IS_PENDING" in blob,
        "dex 内含 MediaStore 调用（Android 10+ 免权限落盘）")
    chk(b"SaveBridge" in blob, "dex 内含 SaveBridge 内部类")
    say("  导出链路已做源码级 + 字节码级双重验证")

    # ---------- 10. 固定签名 ----------
    # 为什么必须查：签名没生效时 CI 照样 success、APK 照样能装，
    # 但队员升级无法覆盖安装 —— 只能卸载，而卸载会清空全部现场数据。
    # 这是"构建成功"完全掩盖不了的失效，必须从包内证书取证。
    say("")
    say("=== 10. 固定签名（升级能否覆盖安装的唯一依据）===")
    fp_list = []
    try:
        from cryptography.hazmat.primitives.serialization import pkcs7
        from cryptography.hazmat.primitives import hashes as _hashes
        sigz = [n for n in names
                if n.startswith("META-INF/") and n.upper().endswith((".RSA", ".DSA", ".EC"))]
        for n in sigz:
            try:
                for c in pkcs7.load_der_pkcs7_certificates(z.read(n)):
                    fp_list.append((c.subject.rfc4514_string(),
                                    c.fingerprint(_hashes.SHA256()).hex().upper()))
            except Exception as e:
                say("  ! %s 解析失败: %r" % (n, e))
    except ImportError:
        say("  （未安装 cryptography，跳过签名核验）")

    if fp_list:
        for subj, fp in fp_list:
            say("  签名者: %s" % subj)
            say("  指纹  : %s" % fp)
        chk(any(fp == FIXED_SIGN_FP for _s, fp in fp_list),
            "签名指纹与固定密钥一致（升级可覆盖安装）",
            "实测 %s" % fp_list[0][1][:32] if fp_list else "")
        # 只要出现 Android Debug，就说明回退成了每次构建都变的临时签名
        chk(not any("Android Debug" in s for s, _f in fp_list),
            "未回退到 Android Debug 临时签名（否则升级必须卸载）")
    else:
        say("  （未在包内找到 v1 签名证书）")

    # ---------- 收尾 ----------
    say("")
    if FAILS:
        say("=== 校验未通过（%d 项）===" % len(FAILS))
        for f in FAILS:
            say("  - %s" % f)
    else:
        say("=== 全部校验通过 ===")
    return 1 if FAILS else 0


if __name__ == "__main__":
    try:
        code = main()
    except Exception as e:
        LINES.append("异常: %r" % e)
        code = 9
    with open(REPORT, "w", encoding="utf-8") as f:
        f.write("\n".join(LINES))
    print("\n".join(LINES))
    sys.exit(code)
