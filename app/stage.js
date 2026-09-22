/* ============================================================
 * stage.js — 将静态 PWA 资源整理到 dist/，供 Capacitor 打包
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const root = __dirname;
const dist = path.join(root, 'dist');

// 需要复制到 dist/ 的文件和目录（相对于 app/ 根）
const entries = [
  'index.html',
  'manifest.webmanifest',
  'sw.js',
  'tdt-key.js',
  'css',
  'js',
  'js/data',
  'lib',
  'icons',
];

function rmrf(p) {
  if (!fs.existsSync(p)) return;
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    for (const name of fs.readdirSync(p)) rmrf(path.join(p, name));
    fs.rmdirSync(p);
  } else {
    fs.unlinkSync(p);
  }
}

function copy(src, dst) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const name of fs.readdirSync(src)) {
      copy(path.join(src, name), path.join(dst, name));
    }
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

console.log('Cleaning dist/...');
rmrf(dist);
fs.mkdirSync(dist, { recursive: true });

for (const entry of entries) {
  const src = path.join(root, entry);
  if (!fs.existsSync(src)) {
    console.warn('Skip missing:', entry);
    continue;
  }
  const dst = path.join(dist, entry);
  console.log('Copying', entry, '...');
  copy(src, dst);
}

console.log('Stage complete:', dist);
