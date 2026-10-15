"""生成 Android 用的固定签名密钥（PKCS#12），无需 JDK/keytool。

为什么用 PKCS#12 而不是 JKS：
  - JKS 是 Java 私有容器格式，需要 keytool 才能生成，本机没装 JDK。
  - PKCS#12 (.p12/.keystore) 是标准格式，Android Gradle Plugin 原生支持，
    Python 的 cryptography 库能直接产出，两边都不依赖 JDK。

产出：
  deploy/keystore/swlongevity.p12        —— 密钥本体（不进仓库）
  Actions Secret: KEYSTORE_B64 / KS_PASS / KS_ALIAS

用法：
  set GH_TOKEN=ghp_xxx
  python make_keystore.py --p12 --password <你定的密码>
  python make_keystore.py --check
"""
import argparse
import base64
import json
import os
import ssl
import sys
import urllib.error
import urllib.request

REPO = "cxr11051010-ai/sw-longevity-survey"
WORK = r"C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32"
KS_DIR = os.path.join(WORK, "deploy", "keystore")
KS_FILE = os.path.join(KS_DIR, "swlongevity.p12")
REPORT = os.path.join(WORK, "keystore_report.txt")
ALIAS = "swlongevity"
API_PROXIES = [None, "http://127.0.0.1:7890"]

LINES = []


def say(s=""):
    LINES.append(str(s))


def _opener(proxy):
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    handlers = [urllib.request.HTTPSHandler(context=ctx)]
    handlers.append(urllib.request.ProxyHandler({"http": proxy, "https": proxy}) if proxy
                    else urllib.request.ProxyHandler({}))
    return urllib.request.build_opener(*handlers)


def http(url, token, method="GET", data=None):
    body = json.dumps(data).encode() if data is not None else None
    last = None
    for proxy in API_PROXIES:
        req = urllib.request.Request(url, data=body, method=method)
        req.add_header("User-Agent", "sw-longevity-keystore")
        req.add_header("Accept", "application/vnd.github+json")
        req.add_header("Authorization", "Bearer " + token)
        if body:
            req.add_header("Content-Type", "application/json")
        try:
            with _opener(proxy).open(req, timeout=45) as r:
                return r.status, json.loads(r.read().decode() or "{}")
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode()[:400]
        except Exception as e:
            last = e
    return 0, "网络错误: %s" % last


def gen_p12(password):
    try:
        from cryptography.hazmat.primitives.asymmetric import rsa
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.serialization import pkcs12
        from cryptography import x509
        from cryptography.x509.oid import NameOID
    except ImportError as e:
        say("✗ 缺少 cryptography: %s" % e)
        say("  pip install cryptography")
        return None

    import datetime

    say("  生成 RSA 2048 密钥对…")
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    subject = issuer = x509.Name([
        x509.NameAttribute(NameOID.COUNTRY_NAME, "CN"),
        x509.NameAttribute(NameOID.STATE_OR_PROVINCE_NAME, "Beijing"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "BNU"),
        x509.NameAttribute(NameOID.ORGANIZATIONAL_UNIT_NAME, "Field Survey"),
        x509.NameAttribute(NameOID.COMMON_NAME, "SW Longevity Survey"),
    ])
    # 30 年有效期：覆盖到 2056 年，避免过期导致升级失败
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(days=1))
        .not_valid_after(now + datetime.timedelta(days=10950))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .sign(key, hashes.SHA256())
    )

    p12_bytes = pkcs12.serialize_key_and_certificates(
        name=ALIAS.encode(),
        key=key,
        cert=cert,
        cas=None,
        encryption_algorithm=serialization.BestAvailableEncryption(password.encode()),
    )

    os.makedirs(KS_DIR, exist_ok=True)
    if os.path.exists(KS_FILE):
        import shutil
        shutil.copy2(KS_FILE, KS_FILE + ".bak")
        say("  已存在，旧文件备份为 .bak")
    with open(KS_FILE, "wb") as f:
        f.write(p12_bytes)

    fp = cert.fingerprint(hashes.SHA256()).hex().upper()
    say("  ✓ 已生成: %s (%d 字节)" % (KS_FILE, len(p12_bytes)))
    say("  证书 SHA-256 指纹: %s" % fp)
    say("  有效期至: %s" % (now + datetime.timedelta(days=10950)).strftime("%Y-%m-%d"))
    return KS_FILE


def write_secret(token, name, value):
    st, pk = http("https://api.github.com/repos/%s/actions/secrets/public-key" % REPO, token)
    if st != 200:
        return False, "取公钥失败 HTTP %s : %s" % (st, pk)
    try:
        from nacl import public as nacl_public
    except ImportError:
        return False, "缺少 pynacl"
    sealed = nacl_public.SealedBox(
        nacl_public.PublicKey(base64.b64decode(pk["key"]))
    ).encrypt(value.encode())
    st2, res = http(
        "https://api.github.com/repos/%s/actions/secrets/%s" % (REPO, name),
        token, method="PUT",
        data={"encrypted_value": base64.b64encode(sealed).decode(), "key_id": pk["key_id"]},
    )
    if st2 in (201, 204):
        return True, "✓ %s 已写入" % name
    return False, "写入失败 HTTP %s : %s" % (st2, res)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--p12", action="store_true", help="生成 PKCS#12 并写 Secret")
    ap.add_argument("--write", action="store_true", help="用已有文件只写 Secret")
    ap.add_argument("--check", action="store_true", help="检查 Secrets 就位情况")
    ap.add_argument("--password", default="", help="storePassword（与 keyPassword 同一个）")
    ap.add_argument("--ks", default=KS_FILE)
    args = ap.parse_args()

    token = (os.environ.get("GH_TOKEN") or "").strip()
    if args.check:
        if not token:
            say("缺少 GH_TOKEN")
            return 2
        say("=== Secrets 就位检查 ===")
        st, res = http("https://api.github.com/repos/%s/actions/secrets" % REPO, token)
        if st != 200:
            say("  查询失败 HTTP %s : %s" % (st, res))
            return 3
        have = {s["name"] for s in res.get("secrets", [])}
        for n in ("KEYSTORE_B64", "KS_PASS", "KS_ALIAS", "TDT_KEY"):
            say("  %s %s" % ("OK  " if n in have else "缺失", n))
        return 0

    if not token:
        say("缺少 GH_TOKEN 环境变量")
        return 2
    if not args.password:
        say("必须提供 --password")
        return 2

    ks_path = args.ks
    if args.p12:
        say("=== 1. 生成固定签名密钥（PKCS#12）===")
        got = gen_p12(args.password)
        if not got:
            return 4
        ks_path = got
    elif args.write:
        if not os.path.exists(ks_path):
            say("文件不存在: %s" % ks_path)
            return 4
        say("=== 1. 使用已有密钥: %s ===" % ks_path)
    else:
        say("请指定 --p12 / --write / --check")
        return 2

    say("")
    say("=== 2. 写入 Actions Secrets ===")
    with open(ks_path, "rb") as f:
        b64 = base64.b64encode(f.read()).decode()
    say("  base64 长度: %d 字符" % len(b64))
    for name, val in (("KEYSTORE_B64", b64), ("KS_PASS", args.password), ("KS_ALIAS", ALIAS)):
        ok, msg = write_secret(token, name, val)
        say("  " + msg)
        if not ok:
            return 5

    say("")
    say("=== 3. 务必留好这些 ===")
    say("  文件     : %s" % ks_path)
    say("  keyAlias : %s" % ALIAS)
    say("  密码     : 你设定的那个（本脚本不保存）")
    say("  ⚠ 密钥丢失 = 再也无法给同一应用签升级包，只能让用户卸载重装（数据清空）。")
    say("")
    say("=== 4. 生效方式 ===")
    say("  提交工作流改动并 push，即可重新构建出一个「可直接覆盖安装」的包。")
    return 0


if __name__ == "__main__":
    try:
        code = main()
    except Exception as e:
        LINES.append("异常: %r" % e)
        code = 9
    text = "\n".join(LINES)
    with open(REPORT, "w", encoding="utf-8") as f:
        f.write(text)
    print(text)
    sys.exit(code)
