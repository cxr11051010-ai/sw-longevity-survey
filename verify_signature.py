#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""核验 APK 是否用了我们生成的固定签名证书。

为什么不用 apksigner：
    本机没有 JDK，apksigner 属于 build-tools，跑不了。
    但 APK 的 v1 签名（JAR signing）会在 META-INF/ 下留一个
    CERT.RSA（PKCS#7 DER），里面直接含 X.509 证书 ——
    Python 的 cryptography 能解析，足以算出指纹做比对。

用法：
    python verify_signature.py <apk路径> [--expect <指纹>]
    python verify_signature.py <apk> --expect 17CB3B76...6733DB
"""
import argparse
import hashlib
import sys
import zipfile

EXPECTED = '17CB3B76B62695C9D52E11C8F31C8610EDB6E0FE8B8560691E33D9DA1E6733DB'


def certs_from_apk(path):
    """返回 APK 内所有签名证书（含 v1 JAR 签名）。"""
    from cryptography.hazmat.primitives.serialization import pkcs7
    out = []
    with zipfile.ZipFile(path) as z:
        names = [n for n in z.namelist()
                 if n.startswith('META-INF/')
                 and n.upper().endswith(('.RSA', '.DSA', '.EC'))]
        for n in names:
            data = z.read(n)
            try:
                for c in pkcs7.load_der_pkcs7_certificates(data):
                    out.append((n, c))
            except Exception as e:
                print('  ! %s 解析失败: %s' % (n, e))
    return out


def v2_scheme_present(path):
    """粗查 APK Signing Block（v2/v3）是否存在：'APK Sig Block 42' 魔数。"""
    with open(path, 'rb') as f:
        blob = f.read()
    return blob.find(b'APK Sig Block 42') != -1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('apk')
    ap.add_argument('--expect', default=EXPECTED)
    a = ap.parse_args()

    print('=== APK 签名核验 ===')
    print('  文件: %s' % a.apk)
    with open(a.apk, 'rb') as f:
        raw = f.read()
    print('  大小: %d 字节' % len(raw))
    print('  文件 SHA-256: %s' % hashlib.sha256(raw).hexdigest().upper()[:32] + '...')
    print('')

    from cryptography.hazmat.primitives import hashes

    cs = certs_from_apk(a.apk)
    if not cs:
        print('  ✗ 未找到 v1 签名证书（META-INF/*.RSA）')
        print('    可能是纯 v2/v3 签名，需 apksigner 才能完整核验。')
        print('    v2/v3 Signing Block 存在: %s' % v2_scheme_present(a.apk))
        return 1

    print('  找到 %d 张证书' % len(cs))
    hit = False
    for name, c in cs:
        fp = c.fingerprint(hashes.SHA256()).hex().upper()
        subj = c.subject.rfc4514_string()
        print('  ── %s' % name)
        print('     Subject : %s' % subj)
        print('     有效期至: %s' % c.not_valid_after_utc.strftime('%Y-%m-%d'))
        print('     SHA-256 : %s' % fp)
        if fp == a.expect.upper():
            print('     >>> 与期望指纹一致 ✓')
            hit = True
    print('')
    print('  v2/v3 Signing Block 存在: %s' % v2_scheme_present(a.apk))
    print('')
    if hit:
        print('结论：该 APK 由固定签名密钥签发 —— 可覆盖安装，数据保留。')
        return 0
    print('结论：指纹与期望不符 ✗ —— 固定签名未生效，请勿交付。')
    print('  期望: %s' % a.expect.upper())
    return 2


if __name__ == '__main__':
    sys.exit(main())
