"""判断多个 APK 是否用同一把签名密钥（决定能否覆盖安装、不用卸载丢数据）。

CERT.RSA / CERT.SF 的哈希不同**不能**说明换了密钥：
  · CERT.SF 含各文件摘要，代码一变就变；
  · CERT.RSA 是对 CERT.SF 的签名，内容一变签名值也变。
真正要看的是 **证书里的公钥**。这里不引第三方库，
直接在 PKCS#7 里定位 rsaEncryption 的 OID
(1.2.840.113549.1.1.1)，取其后的公钥字节做指纹。
同一把密钥 → 字节完全一致。
"""
import hashlib
import os
import re
import zipfile

RSA_OID = bytes.fromhex("06092a864886f70d010101")

APKS = [
    ("v1.0", "app-debug-v1.0-old.apk"),
    ("v2.0(无录音权限)", "app-debug-v2.0-preAudioFix.apk"),
    ("v2.0(最终)", "app-debug.apk"),
]
BASE = r"C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32\apk"


def keyprints(path):
    """返回该 APK 所用签名公钥的指纹集合（v1 的 CERT.RSA）。

    rsaEncryption 的 OID 只在证书的 SubjectPublicKeyInfo 里出现；
    紧跟其后的是 NULL + BIT STRING + RSAPublicKey(模数,指数)。
    同一把密钥 → 这段字节完全一致，直接哈希即可。
    """
    out = []
    with zipfile.ZipFile(path) as z:
        for n in z.namelist():
            if re.match(r"META-INF/.*\.(RSA|DSA|EC)$", n, re.I):
                blob = z.read(n)
                fps = []
                start = 0
                while True:
                    i = blob.find(RSA_OID, start)
                    if i < 0:
                        break
                    body = blob[i + len(RSA_OID): i + len(RSA_OID) + 200]
                    fps.append(hashlib.sha256(body).hexdigest()[:24])
                    start = i + 1
                for f in dict.fromkeys(fps):
                    out.append((n, f))
    return out


def main():
    print("APK 签名公钥指纹对比")
    print("=" * 60)
    seen = {}
    for label, fn in APKS:
        p = os.path.join(BASE, fn)
        if not os.path.exists(p):
            print("%-20s (缺失 %s)" % (label, fn))
            continue
        fps = keyprints(p)
        uniq = sorted({f for _n, f in fps})
        seen[label] = uniq
        print("%-20s %s" % (label, ", ".join(uniq) if uniq else "(未找到 v1 签名块)"))
    print("=" * 60)
    vals = [tuple(v) for v in seen.values() if v]
    if not vals:
        print("没有可比对的公钥")
    elif len(set(vals)) == 1:
        print("结论：三份包共用同一把签名密钥 → 可以直接覆盖安装，数据保留")
    else:
        print("结论：**签名密钥不同** → 覆盖安装会报「应用未安装」，"
              "必须先卸载旧版（会清空应用内数据，务必先导出备份）")


if __name__ == "__main__":
    main()
