/* ============================================================
 * server.js — 极简静态文件服务器（仅用 Node 内置模块）
 *
 * 用途：
 *   1) 本地预览：node server.js
 *   2) 线上发布：部署平台会以 PORT 环境变量注入端口，
 *      本服务监听 0.0.0.0:$PORT 提供服务。
 *
 * 注意：本文件仅用于「托管静态资源」，不参与 Android 打包
 *      （Capacitor 只取 capacitor.config.json 里 webDir 指定的目录）。
 * ============================================================ */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const ROOT = __dirname;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

/** 阻止路径穿越：把请求路径安全地解析到 ROOT 之内 */
function resolveSafe(urlPath) {
  let rel;
  try {
    rel = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);
  } catch (e) {
    return null;
  }
  const normalized = path.normalize(rel).replace(/^(\.\.[\\/])+/, '');
  const abs = path.join(ROOT, normalized);
  if (!abs.startsWith(ROOT)) return null;
  return abs;
}

function send(res, status, body, headers) {
  res.writeHead(status, Object.assign({
    'Cache-Control': 'no-cache',
    'Access-Control-Allow-Origin': '*',
  }, headers || {}));
  res.end(body);
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, 'Method Not Allowed');
    return;
  }

  const target = resolveSafe(req.url === '/' ? '/index.html' : req.url);
  if (!target) {
    send(res, 400, 'Bad Request');
    return;
  }

  fs.stat(target, (err, st) => {
    // 目录 → 尝试 index.html；不存在 → 回落到 index.html（SPA 兜底）
    if (!err && st.isDirectory()) {
      const idx = path.join(target, 'index.html');
      if (fs.existsSync(idx)) {
        serveFile(idx, res, req);
      } else {
        serveFile(path.join(ROOT, 'index.html'), res, req);
      }
      return;
    }
    if (err || !st.isFile()) {
      const fallback = path.join(ROOT, 'index.html');
      if (fs.existsSync(fallback)) {
        serveFile(fallback, res, req, 200);
      } else {
        send(res, 404, 'Not Found');
      }
      return;
    }
    serveFile(target, res, req);
  });
});

function serveFile(file, res, req, statusOverride) {
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  fs.readFile(file, (err, buf) => {
    if (err) {
      send(res, 404, 'Not Found');
      return;
    }
    const headers = {
      'Content-Type': type,
      'Content-Length': buf.length,
    };
    // Service Worker 必须允许更新
    if (ext === '.js' && path.basename(file) === 'sw.js') {
      headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
    }
    if (req.method === 'HEAD') {
      res.writeHead(statusOverride || 200, headers);
      res.end();
      return;
    }
    res.writeHead(statusOverride || 200, headers);
    res.end(buf);
  });
}

server.listen(PORT, HOST, () => {
  console.log(`Static server running at http://${HOST}:${PORT}/  (root: ${ROOT})`);
});

// 优雅退出，避免部署平台重启时端口占用
process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
