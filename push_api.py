#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""通过 GitHub REST API 推送本地改动（绕开 git 传输层）。

为什么需要：
    本机 git 的 HTTP 传输在推送稍大的包时必失败 ——
    直连报 `schannel: server closed abruptly`，
    走 7890 代理报 `curl 52/56 Empty reply / unexpected disconnect`。
    换 HTTP/1.1、调大 postBuffer 都无效。
    但 GitHub **REST API 直连是通的**（实测 200）。
    所以改用 Git Data API 逐文件建 blob → 组 tree → 建 commit → 移动 ref，
    完全不走 git 的 pack 传输。

用法：
    python push_api.py                     # 推送工作区所有改动
    python push_api.py --message "..."     # 自定义提交信息
    python push_api.py --dry-run           # 只列出会改哪些文件

凭据：环境变量 GH_TOKEN。
"""
import base64
import json
import os
import subprocess
import sys
import time

import requests

OWNER_REPO = 'cxr11051010-ai/sw-longevity-survey'
BRANCH = 'main'
API = 'https://api.github.com'
GIT = r'C:\Users\taozh\.workbuddy\binaries\PortableGit\versions\1.3.0\mingw64\bin\git.exe'
REPO_DIR = os.path.dirname(os.path.abspath(__file__))

TOK = (os.environ.get('GH_TOKEN') or '').strip()
if not TOK:
    print('缺少 GH_TOKEN 环境变量')
    sys.exit(2)
H = {'Authorization': 'token ' + TOK, 'Accept': 'application/vnd.github+json'}

# 代理轮询顺序：先直连（实测可靠），失败再走本地代理
PROXIES = [None, {'http': 'http://127.0.0.1:7890', 'https': 'http://127.0.0.1:7890'}]


def api(method, path, tries=10, **kw):
    """带代理轮询 + 指数退避重试的 API 调用。

    本机到 api.github.com 的连接在持续负载下会偶发 SSL EOF，
    单次失败不代表整体失败 —— 必须重试，否则推一半就断。
    """
    last = None
    for attempt in range(tries):
        for p in PROXIES:
            try:
                r = requests.request(method, API + path, headers=H, proxies=p, timeout=60, **kw)
                if r.status_code >= 500:
                    last = f'{r.status_code} {r.text[:120]}'
                    continue
                return r
            except Exception as e:
                last = f'{type(e).__name__}: {str(e)[:100]}'
                continue
        if attempt < tries - 1:
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f'API 调用失败 {method} {path}（重试 {tries} 次）→ {last}')


# 本地临时/抓取产物，不进仓库
SKIP_PREFIXES = ('_peek/', 'shots_', '媒体还原/', 'apk/', '.workbuddy/')


def git(*args):
    """调用本地 git（只用于读状态，不推送）。"""
    env = dict(os.environ)
    env['GIT_EXEC_PATH'] = os.path.dirname(GIT)
    # quotepath=false：否则中文路径会被转义成 \344\272... 形式，无法定位真实文件
    out = subprocess.run([GIT, '-c', 'core.quotepath=false'] + list(args),
                         cwd=REPO_DIR, env=env,
                         capture_output=True, text=True, encoding='utf-8', errors='replace')
    return out.stdout


def changed_files():
    """返回工作区相对仓库根的所有变更文件（已跟踪的修改 + 未跟踪的新文件）。"""
    out = git('status', '--porcelain')
    files = []
    for line in out.splitlines():
        if len(line) < 4:
            continue
        status, path = line[:2], line[3:].strip()
        # 未跟踪目录以 "dir/" 形式返回，展开成目录内实际文件
        if path.endswith('/'):
            for root, _dirs, names in os.walk(os.path.join(REPO_DIR, path)):
                for n in names:
                    rel = os.path.relpath(os.path.join(root, n), REPO_DIR).replace('\\', '/')
                    files.append(rel)
            continue
        if path.startswith('"') and path.endswith('"'):
            path = path[1:-1]
        # 跳过已删除（本脚本只做新增/更新，删除走手动）
        if 'D' in status:
            print(f'  跳过（删除操作需手动处理）: {path}')
            continue
        files.append(path)
    # 过滤临时产物 + 去重 + 归一化分隔符
    seen, kept = set(), []
    for f in files:
        f = f.replace('\\', '/')
        if f.startswith(SKIP_PREFIXES) or f in seen:
            continue
        seen.add(f)
        kept.append(f)
    return kept


def blob_sha_for(content_bytes):
    """本地算 git blob sha1，用于判断文件是否真的变了。"""
    import hashlib
    h = hashlib.sha1()
    h.update(b'blob %d\0' % len(content_bytes))
    h.update(content_bytes)
    return h.hexdigest()


def tracked_files():
    """本地 HEAD 里跟踪的所有文件（相对仓库根），含未推送提交的内容。"""
    out = git('ls-tree', '-r', '--name-only', 'HEAD')
    return [p.replace('\\', '/') for p in out.splitlines() if p.strip()]


def main():
    args = sys.argv[1:]
    dry = '--dry-run' in args
    full = '--full' in args
    msg = 'chore: 同步本地改动'
    if '--message' in args:
        msg = args[args.index('--message') + 1]

    print('=== 1. 读取远端状态 ===')
    r = api('GET', f'/repos/{OWNER_REPO}/git/ref/heads/{BRANCH}')
    remote_sha = r.json()['object']['sha']
    print(f'  远端 {BRANCH} HEAD: {remote_sha[:10]}')

    local_head = git('rev-parse', 'HEAD').strip()
    print(f'  本地 HEAD: {local_head[:10]}')

    # 本地 HEAD 是否已在远端？不在 → 必须整树推送，否则未推送的 commit 会丢。
    probe = api('GET', f'/repos/{OWNER_REPO}/git/commits/{local_head}')
    if probe.status_code == 404:
        print('  ⚠ 本地 HEAD 远端不存在 → 自动切换为【整树推送】模式')
        full = True

    if full:
        # 整树模式：以远端 HEAD 的 tree 为 base（保留远端可能有的、本地没有的文件），
        # 再把本地 HEAD 跟踪的全部文件覆盖上去。
        r = api('GET', f'/repos/{OWNER_REPO}/git/commits/{remote_sha}')
        base_tree = r.json()['tree']['sha']
        print(f'  基线 tree（远端）: {base_tree[:10]}')
        files = tracked_files()
        r = api('GET', f'/repos/{OWNER_REPO}/git/trees/{base_tree}?recursive=1')
        remote_paths = {x['path'] for x in r.json().get('tree', []) if x['type'] == 'blob'}
        files = [f for f in files if not f.startswith(SKIP_PREFIXES)]
        print(f'\n  整树推送 {len(files)} 个已跟踪文件')
    else:
        # 增量模式：本地 HEAD == 远端，只推工作区改动
        r = api('GET', f'/repos/{OWNER_REPO}/git/commits/{local_head}')
        base_tree = r.json()['tree']['sha']
        print(f'  基线 tree（本地 HEAD）: {base_tree[:10]}')
        r = api('GET', f'/repos/{OWNER_REPO}/git/trees/{base_tree}?recursive=1')
        remote_paths = {x['path'] for x in r.json().get('tree', []) if x['type'] == 'blob'}
        print('\n=== 2. 收集本地改动 ===')
        files = changed_files()
        if not files:
            print('  工作区干净，无需推送')
            return 0
        print(f'  待推送 {len(files)} 个文件')
        for f in files:
            tag = '更新' if f in remote_paths else '新增'
            print(f'    [{tag}] {f}')

    if dry:
        print('\n（--dry-run：未做任何修改）')
        return 0

    print('\n=== 3. 上传 blob ===')
    # 断点续传：把每个文件「内容哈希 → blob sha」记到磁盘。
    # 链路差时一次推 80+ 个 blob 极易中断，没缓存就得从头再来；
    # 有缓存则重跑时**已上传的直接跳过**，一个请求都不用发。
    cache_path = os.path.join(REPO_DIR, '.push_blob_cache.json')
    cache = {}
    if os.path.exists(cache_path):
        try:
            with open(cache_path, 'r', encoding='utf-8') as fh:
                cache = json.load(fh)
        except Exception:
            cache = {}

    entries = []
    skipped = 0
    for i, rel in enumerate(files, 1):
        full = os.path.join(REPO_DIR, rel)
        if not os.path.isfile(full):
            print(f'  [{i}/{len(files)}] 跳过（非文件）: {rel}')
            continue
        with open(full, 'rb') as fh:
            raw = fh.read()
        key = blob_sha_for(raw)          # 内容寻址：内容没变就不用重传
        if key in cache:
            entries.append({'path': rel, 'mode': '100644', 'type': 'blob', 'sha': cache[key]})
            skipped += 1
            continue
        b64 = base64.b64encode(raw).decode('ascii')
        r = api('POST', f'/repos/{OWNER_REPO}/git/blobs',
                json={'content': b64, 'encoding': 'base64'})
        if r.status_code not in (200, 201):
            print(f'  ✗ {rel} → {r.status_code} {r.text[:150]}')
            return 1
        sha = r.json()['sha']
        cache[key] = sha
        with open(cache_path, 'w', encoding='utf-8') as fh:
            json.dump(cache, fh)         # 每个都落盘：中断后重跑不丢进度
        mode = '100755' if rel.endswith(('.sh',)) else '100644'
        entries.append({'path': rel, 'mode': mode, 'type': 'blob', 'sha': sha})
        print(f'  [{i}/{len(files)}] {rel}  ({len(raw):,} B)', flush=True)
        time.sleep(0.15)  # 轻节流，避免触发连接层限速

    if skipped:
        print(f'  （其中 {skipped} 个命中缓存，未重传）')

    print('\n=== 4. 建 tree ===')
    # base_tree + 覆盖 entries：GitHub 会在这棵树上覆盖同路径文件
    r = api('POST', f'/repos/{OWNER_REPO}/git/trees',
            json={'base_tree': base_tree, 'tree': entries})
    if r.status_code not in (200, 201):
        print(f'  ✗ 建 tree 失败：{r.status_code} {r.text[:200]}')
        return 1
    new_tree = r.json()['sha']
    print(f'  新 tree: {new_tree[:10]}')

    print('\n=== 5. 建 commit ===')
    body = {
        'message': msg,
        'tree': new_tree,
        # 整树模式下 parent 用远端 HEAD（本地那些 commit 的内容已随整树带上去）
        'parents': [remote_sha if full else local_head],
    }
    r = api('POST', f'/repos/{OWNER_REPO}/git/commits', json=body)
    if r.status_code not in (200, 201):
        print(f'  ✗ 建 commit 失败：{r.status_code} {r.text[:200]}')
        return 1
    new_commit = r.json()['sha']
    print(f'  新 commit: {new_commit[:10]}')

    print('\n=== 6. 移动分支 ref ===')
    # 确认远端 HEAD 是本地 HEAD 的祖先（快进），否则要显式 force
    anc = subprocess.run([GIT, 'merge-base', '--is-ancestor', remote_sha, local_head],
                         cwd=REPO_DIR, capture_output=True).returncode == 0
    print(f'  远端是本地祖先（可快进）: {anc}')
    r = api('PATCH', f'/repos/{OWNER_REPO}/git/refs/heads/{BRANCH}',
            json={'sha': new_commit, 'force': not anc})
    if r.status_code not in (200, 201):
        print(f'  ✗ 更新 ref 失败：{r.status_code} {r.text[:200]}')
        return 1
    print(f'  ✓ {BRANCH} 已指向 {new_commit[:10]}')

    print('\n=== 完成 ===')
    print(f'  提交: {msg}')
    print(f'  https://github.com/{OWNER_REPO}/commit/{new_commit}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
