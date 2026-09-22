/* ============================================================
 * gen-tdt-key.js — 生成 tdt-key.js（构建时注入天地图 Key）
 *
 * 读取环境变量 TDT_KEY，写出 app/tdt-key.js。
 * 环境变量缺失时写出空串，应用会回落到 maps.js 的源码默认值。
 *
 * 用法：
 *   TDT_KEY=你的key node gen-tdt-key.js
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const key = (process.env.TDT_KEY || '').trim();
const target = path.join(__dirname, 'tdt-key.js');

const content = `/* 本文件由 gen-tdt-key.js 自动生成，请勿手动编辑，也不要提交到仓库。 */
window.__TDT_KEY__ = ${JSON.stringify(key)};
`;

fs.writeFileSync(target, content, 'utf8');

if (key) {
  console.log(`tdt-key.js 已生成（Key 长度 ${key.length}）`);
} else {
  console.log('未提供 TDT_KEY，已写出空 Key（应用将回落到源码默认值）');
}
