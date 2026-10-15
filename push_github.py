"""把本地仓库推送到 GitHub，并（可选）自动写入 Actions 密钥 TDT_KEY。

凭据通过环境变量传入，绝不写入磁盘：
  GH_TOKEN  —— GitHub Personal Access Token（需 repo 权限）
  TDT_KEY   —— 天地图 Key（可选；给了就顺手写进 Actions Secrets）

用法：
  python push_github.py           # 仅推送
  python push_github.py --secret  # 推送 + 写密钥
"""
import base64
import json
import os
import re
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.request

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
GIT_EXEC = os.path.join(PG, "mingw64", "bin")
# git 走系统代理（环境变量里的 58457 对 github.com 返回 CONNECT 502）
GIT_PROXY = "http://127.0.0.1:7890"
# GitHub API 的代理候选：直连偶发 SSL UNEXPECTED_EOF，按顺序轮询第一个通的
API_PROXIES = [None, "http://127.0.0.1:7890"]
REPO = "cxr11051010-ai/sw-longevity-survey"
WORK = r"C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32"
REPORT = os.path.join(WORK, "push_report.txt")

LINES = []


def say(s=""):
    LINES.append(str(s))


def _opener(proxy):
    handlers = []
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    handlers.append(urllib.request.HTTPSHandler(context=ctx))
    if proxy:
        handlers.append(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
    else:
        handlers.append(urllib.request.ProxyHandler({}))  # 显式禁用环境变量代理
    return urllib.request.build_opener(*handlers)


def http(url, token, method="GET", data=None):
    """带 token 的 GitHub API 调用。直连与代理各试一轮，扛住偶发 SSL 断连。"""
    body = json.dumps(data).encode() if data is not None else None
    last = None
    for proxy in API_PROXIES:
        req = urllib.request.Request(url, data=body, method=method)
        req.add_header("User-Agent", "sw-longevity-deploy")
        req.add_header("Accept", "application/vnd.github+json")
        req.add_header("Authorization", "Bearer " + token)
        if body:
            req.add_header("Content-Type", "application/json")
        try:
            op = _opener(proxy)
            with op.open(req, timeout=40) as r:
                return r.status, json.loads(r.read().decode() or "{}")
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode()[:400]
        except Exception as e:
            last = e
            say("  [重试] %s 失败（%s），换下一条链路" % (url.split("/")[-1], type(e).__name__))
    return 0, "网络错误: %s" % last


def main():
    token = (os.environ.get("GH_TOKEN") or "").strip()
    tdt_key = (os.environ.get("TDT_KEY") or "").strip()
    want_secret = "--secret" in sys.argv

    if not token:
        say("缺少 GH_TOKEN 环境变量")
        return 2

    say("=== 1. 校验 token 与仓库权限 ===")
    st, me = http("https://api.github.com/user", token)
    if st != 200:
        say("  token 校验失败 HTTP %s : %s" % (st, me))
        return 3
    say("  登录身份: %s" % me.get("login"))
    scopes = ""
    st, repo = http("https://api.github.com/repos/" + REPO, token)
    if st != 200:
        say("  访问仓库失败 HTTP %s : %s" % (st, repo))
        say("  → 请确认 token 勾选了该仓库的访问权限（fine-grained）或 repo 范围（classic）")
        return 4
    say("  仓库: %s  私有: %s  默认分支: %s" % (repo.get("full_name"), repo.get("private"), repo.get("default_branch")))
    say("  仓库大小: %s KB  已有提交: %s" % (repo.get("size"), "是" if repo.get("size") else "否（空仓库）"))

    # 读取 token 的 scopes（classic token 会返回此响应头，需单独请求）
    try:
        for proxy in API_PROXIES:
            try:
                req = urllib.request.Request("https://api.github.com/user", method="GET")
                req.add_header("User-Agent", "sw-longevity-deploy")
                req.add_header("Authorization", "Bearer " + token)
                with _opener(proxy).open(req, timeout=30) as r:
                    scopes = r.headers.get("X-OAuth-Scopes") or "(fine-grained，无 scopes 头)"
                break
            except Exception as e:
                scopes = "(读取失败 %s)" % type(e).__name__
    except Exception as e:
        scopes = "(读取失败 %s)" % e
    say("  token 类型/范围: %s" % scopes)

    say("")
    say("=== 2. 推送 main 分支 ===")
    auth = base64.b64encode(("x-access-token:" + token).encode()).decode()
    env = os.environ.copy()
    env["GIT_EXEC_PATH"] = GIT_EXEC
    env["GIT_TERMINAL_PROMPT"] = "0"
    env["GIT_CONFIG_COUNT"] = "1"
    env["GIT_CONFIG_KEY_0"] = "http.extraheader"
    env["GIT_CONFIG_VALUE_0"] = "Authorization: Basic " + auth
    # 强制 git 走能连通 github.com 的代理，覆盖环境变量里的默认代理
    for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
        env[k] = GIT_PROXY
    env["NO_PROXY"] = ""
    env["no_proxy"] = ""
    env.pop("GH_TOKEN", None)
    say("  （git 代理: %s）" % GIT_PROXY)

    RETRYABLE = ("CONNECT", "502", "504", "timed out", "Could not resolve", "Connection reset", "early EOF")

    def run(args, label):
        last = 0
        for attempt in range(1, 4):
            p = subprocess.run([GIT] + args, cwd=WORK, env=env,
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=600)
            out = p.stdout.decode("utf-8", "replace").strip()
            # 万一 git 回显了带凭据的 URL，做一次脱敏
            out = re.sub(r"https://[^@\s]*@github\.com", "https://github.com", out)
            last = p.returncode
            say("  $ git %s  → exit=%d%s" % (" ".join(args), p.returncode,
                                            "" if attempt == 1 else "  (第 %d 次尝试)" % attempt))
            if out:
                say("    " + out.replace("\n", "\n    "))
            if p.returncode == 0:
                return 0
            if not any(t in out for t in RETRYABLE):
                return p.returncode
            if attempt < 3:
                say("    → 网络类错误，2 秒后重试")
                time.sleep(2)
        return last

    rc = run(["push", "--set-upstream", "origin", "main"], "push")
    if rc != 0:
        say("  → 推送未成功，请把上面的报错发我，我按情况处理（常见：仓库非空导致冲突）")
        return 5

    say("")
    say("=== 3. 远端确认 ===")
    st, ref = http("https://api.github.com/repos/%s/commits/main" % REPO, token)
    if st == 200:
        say("  main 最新提交: %s" % ref["sha"][:10])
        say("  提交信息: %s" % ref["commit"]["message"].split("\n")[0])
    else:
        say("  查询失败 HTTP %s : %s" % (st, ref))

    if want_secret:
        say("")
        say("=== 4. 写入 Actions 密钥 TDT_KEY ===")
        if not tdt_key:
            say("  跳过：未提供 TDT_KEY")
        else:
            try:
                from nacl import public as nacl_public
            except ImportError:
                say("  跳过：缺少 pynacl（无法做 sealed-box 加密）")
            else:
                st, pk = http("https://api.github.com/repos/%s/actions/secrets/public-key" % REPO, token)
                if st != 200:
                    say("  取公钥失败 HTTP %s : %s" % (st, pk))
                else:
                    sealed = nacl_public.SealedBox(
                        nacl_public.PublicKey(base64.b64decode(pk["key"]))
                    ).encrypt(tdt_key.encode())
                    st2, res = http(
                        "https://api.github.com/repos/%s/actions/secrets/TDT_KEY" % REPO,
                        token, method="PUT",
                        data={"encrypted_value": base64.b64encode(sealed).decode(),
                              "key_id": pk["key_id"]},
                    )
                    if st2 in (201, 204):
                        say("  ✓ TDT_KEY 已写入仓库 Actions Secrets")
                    else:
                        say("  写入失败 HTTP %s : %s" % (st2, res))
                        say("  → 可手动在 Settings → Secrets and variables → Actions 里添加")

    say("")
    say("=== 完成 ===")
    return 0


if __name__ == "__main__":
    try:
        code = main()
    except Exception as e:
        LINES.append("异常: %s" % e)
        code = 9
    text = "\n".join(LINES)
    with open(REPORT, "w", encoding="utf-8") as f:
        f.write(text)
    print(text)
    sys.exit(code)
