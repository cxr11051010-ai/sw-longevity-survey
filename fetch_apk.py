"""轮询 GitHub Actions 构建，成功后把 APK 取回本地；失败则抓取日志尾部。

凭据从环境变量 GH_TOKEN 读取。

用法：
  python fetch_apk.py              # 只认与本地 HEAD 同一个提交的构建
  python fetch_apk.py --sha <sha>  # 指定要等的提交（短 sha 也行）
  python fetch_apk.py --any        # 关闭校验，认最近一次运行（旧行为）

为什么要校验提交：
  脚本原先直接取「最近一次运行」，一旦推送没触发工作流，
  它会拿到上一次的旧运行并**把旧 APK 当新包下载回来**，
  表面成功、实际交付了错版本的包。现在默认要求
  head_sha == 本地 HEAD（含短 sha 前缀匹配），不匹配就继续等。

产物：apk/app-debug.apk（解压后）、build_report.txt（过程报告）
"""
import base64
import io
import json
import os
import re
import shutil
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zipfile

REPO = "cxr11051010-ai/sw-longevity-survey"
WORK = r"C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32"
OUTDIR = os.path.join(WORK, "apk")
REPORT = os.path.join(WORK, "build_report.txt")
# api.github.com 的链路候选：环境里的 58457 已失效，直连 + 7890 实测都通（2026-10-15）
PROXY_API = None
PROXY_SYS = "http://127.0.0.1:7890"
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

LINES = []


def local_head():
    """本地 HEAD 的 sha；取不到则返回空串（此时退化为 --any 行为）。"""
    try:
        env = os.environ.copy()
        env["GIT_EXEC_PATH"] = os.path.join(PG, "mingw64", "bin")
        p = subprocess.run([GIT, "-C", WORK, "rev-parse", "HEAD"], env=env,
                           stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30)
        return p.stdout.decode().strip()
    except Exception:
        return ""


def say(s=""):
    LINES.append(str(s))
    flush()


def flush():
    with open(REPORT, "w", encoding="utf-8") as f:
        f.write("\n".join(LINES))


def opener(proxy):
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    h = [urllib.request.HTTPSHandler(context=ctx)]
    h.insert(0, urllib.request.ProxyHandler({"http": proxy, "https": proxy}) if proxy
             else urllib.request.ProxyHandler({}))
    return urllib.request.build_opener(*h)


OPENERS = [opener(None), opener(PROXY_SYS)]


def api(path, token, raw=False):
    """带 token 的 API 请求，自动在多个代理间重试。"""
    url = path if path.startswith("http") else "https://api.github.com" + path
    last = None
    for op in OPENERS:
        req = urllib.request.Request(url)
        req.add_header("User-Agent", "sw-longevity")
        req.add_header("Accept", "application/vnd.github+json")
        req.add_header("Authorization", "Bearer " + token)
        try:
            with op.open(req, timeout=45) as r:
                data = r.read()
                return r.status, (data if raw else json.loads(data.decode() or "{}"))
        except urllib.error.HTTPError as e:
            body = e.read().decode()[:300]
            if e.code in (401, 403, 404):
                return e.code, body
            last = "HTTP %s %s" % (e.code, body)
        except Exception as e:
            last = str(e)
    return 0, "所有代理均失败: %s" % last


def download_artifact(url, token, dest):
    """下载 artifact：先带 token 拿 302，再用签名 URL 裸下载（不能带 Authorization）。"""
    for op in OPENERS:
        try:
            req = urllib.request.Request(url)
            req.add_header("User-Agent", "sw-longevity")
            req.add_header("Authorization", "Bearer " + token)

            class NoRedirect(urllib.request.HTTPRedirectHandler):
                def redirect_request(self, *a, **kw):
                    return None

            ctx = ssl.create_default_context()
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
            h = [NoRedirect(), urllib.request.HTTPSHandler(context=ctx)]
            h.insert(0, op.handlers[0])
            bare = urllib.request.build_opener(*h)
            try:
                r = bare.open(req, timeout=60)
                loc = r.geturl()
            except urllib.error.HTTPError as e:
                if e.code not in (301, 302, 303, 307, 308):
                    raise
                loc = e.headers.get("Location")
            if not loc:
                raise RuntimeError("未拿到重定向地址")
            r2 = op.open(urllib.request.Request(loc, headers={"User-Agent": "sw-longevity"}), timeout=180)
            data = r2.read()
            with open(dest, "wb") as f:
                f.write(data)
            return len(data)
        except Exception as e:
            last = e
    raise RuntimeError("下载失败: %s" % last)


def main():
    token = (os.environ.get("GH_TOKEN") or "").strip()
    if not token:
        say("缺少 GH_TOKEN")
        return 2

    # 目标提交：--sha 指定 > 本地 HEAD；--any 关闭校验
    want = ""
    if "--any" not in sys.argv:
        if "--sha" in sys.argv:
            i = sys.argv.index("--sha")
            if i + 1 < len(sys.argv):
                want = sys.argv[i + 1].strip()
        else:
            want = local_head()

    say("=== 等待构建完成 ===")
    if want:
        say("  目标提交: %s（只接受这个提交的构建，避免下载到旧包）" % want[:10])
    else:
        say("  [警告] 未确定目标提交，将接受最近一次运行（可能不是本次改动）")

    run = None
    seen = []
    deadline = time.time() + 30 * 60
    while time.time() < deadline:
        st, d = api("/repos/%s/actions/runs?per_page=10" % REPO, token)
        if st != 200:
            say("  查询失败 HTTP %s : %s" % (st, d))
            return 3
        runs = d.get("workflow_runs", [])
        if not runs:
            say("  尚无运行记录，等待中…")
        else:
            for r in runs:
                line = "  #%s %s sha=%s status=%s conclusion=%s" % (
                    r["run_number"], r["name"], r["head_sha"][:10],
                    r["status"], r["conclusion"])
                if line not in seen:
                    seen.append(line)
                    say(line)
                if r["status"] == "completed" and r["conclusion"] != "success":
                    # 失败也值得记一笔，但不作为目标
                    pass
            cand = None
            for r in runs:
                if want and not r["head_sha"].startswith(want):
                    continue
                cand = r
                break
            if cand is None:
                say("  尚未出现目标提交的构建，等待中…（已出现的：%s）"
                    % ", ".join(sorted({r["head_sha"][:7] for r in runs})))
            elif cand["status"] == "completed":
                run = cand
                break
            else:
                say("  目标构建 #%s 进行中…" % cand["run_number"])
        time.sleep(20)

    if not run:
        say("超时（30 分钟）仍未完成")
        return 4

    say("")
    say("  运行地址: %s" % run["html_url"])
    say("  结论: %s" % run["conclusion"])
    say("  提交: %s" % run["head_sha"][:10])

    if run["conclusion"] != "success":
        say("")
        say("=== 构建失败，抓取日志 ===")
        st, jobs = api("/repos/%s/actions/runs/%s/jobs" % (REPO, run["id"]), token)
        if st == 200:
            for j in jobs.get("jobs", []):
                say("  作业: %s  conclusion=%s" % (j["name"], j["conclusion"]))
                for s in j.get("steps", []):
                    flag = "OK " if s.get("conclusion") == "success" else "!! "
                    say("    %s%s → %s" % (flag, s["name"], s.get("conclusion")))
            # 失败作业的日志
            for j in jobs.get("jobs", []):
                if j.get("conclusion") != "success":
                    st2, log = api("/repos/%s/actions/jobs/%s/logs" % (REPO, j["id"]), token, raw=True)
                    if st2 == 200 and isinstance(log, bytes):
                        text = log.decode("utf-8", "replace")
                        tail = text[-4000:]
                        say("")
                        say("=== 失败作业日志尾部（%s）===" % j["name"])
                        say(tail)
                    else:
                        say("  日志获取失败 HTTP %s" % st2)
        else:
            say("  作业查询失败 HTTP %s : %s" % (st, jobs))
        return 5

    say("")
    say("=== 下载 APK 产物 ===")
    st, arts = api("/repos/%s/actions/runs/%s/artifacts" % (REPO, run["id"]), token)
    if st != 200:
        say("  产物查询失败 HTTP %s : %s" % (st, arts))
        return 6
    items = arts.get("artifacts", [])
    if not items:
        say("  没有产物")
        return 7

    os.makedirs(OUTDIR, exist_ok=True)
    got = []
    for a in items:
        say("  产物: %s  (%.2f MB)" % (a["name"], a["size_in_bytes"] / 1048576))
        zp = os.path.join(OUTDIR, a["name"] + ".zip")
        try:
            n = download_artifact(a["archive_download_url"], token, zp)
            say("    已下载 %s (%.2f MB)" % (os.path.basename(zp), n / 1048576))
        except Exception as e:
            say("    下载失败: %s" % e)
            continue
        with zipfile.ZipFile(zp) as z:
            names = z.namelist()
            say("    压缩包内含: %s" % ", ".join(names))
            for nm in names:
                if nm.lower().endswith(".apk"):
                    target = os.path.join(OUTDIR, os.path.basename(nm))
                    with open(target, "wb") as f:
                        f.write(z.read(nm))
                    size = os.path.getsize(target)
                    say("    ✓ 已解出 APK: %s  (%.2f MB)" % (target, size / 1048576))
                    got.append(target)
                    # 交付副本：按惯例命名「西南科考采集v<版本>.apk」
                    try:
                        with zipfile.ZipFile(target) as za:
                            sw = za.read("assets/public/sw.js").decode("utf-8", "ignore")
                        m = re.search(r"CACHE_NAME = 'cskc-v([\d.]+)'", sw)
                        vname = m.group(1) if m else "snapshot"
                        named = os.path.join(OUTDIR, "西南科考采集v%s.apk" % vname)
                        shutil.copyfile(target, named)
                        say("    ✓ 交付副本: %s" % named)
                        got.append(named)
                    except Exception as e:
                        say("    （交付副本重命名跳过: %s）" % e)

    say("")
    say("=== 完成 ===")
    for g in got:
        say("APK: %s" % g)
    return 0


if __name__ == "__main__":
    try:
        code = main()
    except Exception as e:
        LINES.append("异常: %r" % e)
        code = 9
    flush()
    print("\n".join(LINES))
    sys.exit(code)
