"""抓取 GitHub Actions 作业日志（正确处理签名重定向），打印失败步骤附近的片段。

用法：python get_logs.py [run_id]
"""
import json
import os
import re
import ssl
import sys
import urllib.error
import urllib.request

REPO = "cxr11051010-ai/sw-longevity-survey"
WORK = r"C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32"
OUT = os.path.join(WORK, "job_log.txt")
PROXIES = ["http://127.0.0.1:58457", "http://127.0.0.1:7890", None]


def build(proxy, no_redirect=False):
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    handlers = []
    handlers.append(urllib.request.ProxyHandler({"http": proxy, "https": proxy}) if proxy
                    else urllib.request.ProxyHandler({}))
    if no_redirect:
        class NR(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *a, **kw):
                return None
        handlers.append(NR())
    handlers.append(urllib.request.HTTPSHandler(context=ctx))
    return urllib.request.build_opener(*handlers)


def call(url, token, method="GET", data=None, want_json=True):
    body = json.dumps(data).encode() if data is not None else None
    last = None
    for p in PROXIES:
        req = urllib.request.Request(url, data=body, method=method)
        req.add_header("User-Agent", "sw-longevity")
        req.add_header("Accept", "application/vnd.github+json")
        if token:
            req.add_header("Authorization", "Bearer " + token)
        if body:
            req.add_header("Content-Type", "application/json")
        try:
            with build(p).open(req, timeout=60) as r:
                raw = r.read()
                return r.status, (json.loads(raw.decode() or "{}") if want_json else raw)
        except urllib.error.HTTPError as e:
            txt = e.read().decode()[:300]
            if e.code in (401, 403, 404):
                return e.code, txt
            last = "HTTP %s %s" % (e.code, txt)
        except Exception as e:
            last = str(e)
    return 0, "全部代理失败: %s" % last


def fetch_via_redirect(url, token):
    """先带 token 拿 302 Location，再用签名 URL 裸下载。"""
    for p in PROXIES:
        try:
            req = urllib.request.Request(url)
            req.add_header("User-Agent", "sw-longevity")
            req.add_header("Authorization", "Bearer " + token)
            try:
                r = build(p, no_redirect=True).open(req, timeout=60)
                loc = r.geturl()
            except urllib.error.HTTPError as e:
                if e.code not in (301, 302, 303, 307, 308):
                    raise
                loc = e.headers.get("Location")
            if not loc:
                raise RuntimeError("无 Location")
            r2 = build(p).open(urllib.request.Request(loc, headers={"User-Agent": "sw-longevity"}), timeout=180)
            return r2.read()
        except Exception as e:
            last = e
    raise RuntimeError("下载失败: %s" % last)


def main():
    token = (os.environ.get("GH_TOKEN") or "").strip()
    if not token:
        print("缺少 GH_TOKEN")
        return 2

    run_id = sys.argv[1] if len(sys.argv) > 1 else None
    if not run_id:
        st, d = call("https://api.github.com/repos/%s/actions/runs?per_page=1" % REPO, token)
        run_id = d["workflow_runs"][0]["id"]
    print("run_id =", run_id)

    st, jobs = call("https://api.github.com/repos/%s/actions/runs/%s/jobs" % (REPO, run_id), token)
    lines = []
    if st == 200:
        for j in jobs.get("jobs", []):
            lines.append("作业 %s (id=%s) conclusion=%s" % (j["name"], j["id"], j["conclusion"]))
            for s in j.get("steps", []):
                lines.append("   %-9s %s" % (s.get("conclusion"), s["name"]))
            if j.get("conclusion") != "success":
                try:
                    raw = fetch_via_redirect(
                        "https://api.github.com/repos/%s/actions/jobs/%s/logs" % (REPO, j["id"]), token)
                    text = raw.decode("utf-8", "replace")
                    lines.append("")
                    lines.append("=== 完整日志长度: %d 字符 ===" % len(text))
                    # 定位失败步骤
                    m = re.search(r"Setup Android SDK", text)
                    if m:
                        seg = text[m.start(): m.start() + 6000]
                        lines.append("=== Setup Android SDK 段落 ===")
                        lines.append(seg)
                    lines.append("")
                    lines.append("=== 日志中所有 error/Error 行 ===")
                    for ln in text.splitlines():
                        if re.search(r"\b(error|Error|ERROR|failed|Failed|FAILED)\b", ln):
                            lines.append("   " + ln[:400])
                except Exception as e:
                    lines.append("日志下载失败: %r" % e)
    else:
        lines.append("作业查询失败 HTTP %s %s" % (st, jobs))

    txt = "\n".join(lines)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(txt)
    print(txt[:3000])
    return 0


if __name__ == "__main__":
    sys.exit(main())
