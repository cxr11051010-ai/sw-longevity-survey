/* ============================================================
 * patch-android.js — 给 Capacitor 生成的 Android 工程打补丁
 *
 * 为什么需要这个脚本？
 *   app/android/ 不进仓库（见 .gitignore），CI 每次用
 *   `npx cap add android` 从模板重新生成。Capacitor 模板默认
 *   只声明 INTERNET 权限，而 HTML5 navigator.geolocation 在
 *   WebView 里必须由 App 声明 ACCESS_FINE/COARSE_LOCATION，
 *   Capacitor 的 BridgeWebChromeClient 才会去申请运行时权限、
 *   才会弹出「允许获取此设备的位置信息」系统弹窗。
 *   少了这两条权限 → 定位静默失败、且永远不会弹授权框。
 *
 * 除了权限，顺带把版本号写进 build.gradle（模板固定 1 / "1.0"）。
 *
 * 用法：
 *   node patch-android.js          # 补丁（幂等，可重复执行）
 *   node patch-android.js --check  # 只检查不改动，缺失则退出码 1（供 CI 卡口）
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const ANDROID = path.join(__dirname, 'android');
const MANIFEST = path.join(ANDROID, 'app/src/main/AndroidManifest.xml');
const GRADLE = path.join(ANDROID, 'app/build.gradle');
const STRINGS = path.join(ANDROID, 'app/src/main/res/values/strings.xml');

const APP_NAME = '西南科考采集v2.0';
const VERSION_NAME = '2.0.0';
const VERSION_CODE = 200;

const LOCATION_PERMISSIONS = [
  'ACCESS_COARSE_LOCATION',
  'ACCESS_FINE_LOCATION',
];

let fail = 0;
const log = (ok, msg) => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${msg}`);
  if (!ok) fail++;
};

function main() {
  const checkOnly = process.argv.includes('--check');

  if (!fs.existsSync(ANDROID)) {
    console.error('未找到 android/ 目录，请先执行 npx cap add android');
    process.exit(2);
  }

  /* ---------- 1. AndroidManifest.xml：定位权限 ---------- */
  console.log('=== 1. AndroidManifest.xml 定位权限 ===');
  if (!fs.existsSync(MANIFEST)) {
    log(false, 'AndroidManifest.xml 不存在: ' + MANIFEST);
  } else {
    let xml = fs.readFileSync(MANIFEST, 'utf8');
    const missing = LOCATION_PERMISSIONS.filter(
      (p) => !xml.includes(`android.permission.${p}`)
    );
    // ACCESS_FINE_LOCATION 隐含 COARSE，但显式声明两条更稳妥（Android 12+ 用户可只给粗略位置）
    if (!xml.includes('android.hardware.location.gps')) {
      missing.push('uses-feature:gps');
    }

    if (!missing.length) {
      log(true, '定位权限已存在（幂等，无需修改）');
    } else if (checkOnly) {
      missing.forEach((m) => log(false, '缺少 ' + m));
    } else {
      const block = [
        '',
        '    <!-- 定位权限：WebView 的 navigator.geolocation 依赖这两条，',
        '         缺少时既不弹授权框也拿不到位置（西南科考采集 v2.0 修复项） -->',
        '    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />',
        '    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
        '    <!-- 定位为选填能力：设备无 GPS 也允许安装（可手动输入坐标） -->',
        '    <uses-feature android:name="android.hardware.location.gps" android:required="false" />',
        '',
      ].join('\n');

      // 插在第一个 <uses-permission> 所在行的行首之前；没有则插到 </manifest> 之前
      const firstPerm = xml.indexOf('<uses-permission');
      if (firstPerm > -1) {
        const lineStart = xml.lastIndexOf('\n', firstPerm) + 1;
        xml = xml.slice(0, lineStart) + block.trimStart() + xml.slice(lineStart);
      } else {
        xml = xml.replace(/<\/manifest>/, block + '</manifest>');
      }
      fs.writeFileSync(MANIFEST, xml, 'utf8');
      LOCATION_PERMISSIONS.forEach((p) => log(true, '已加入 android.permission.' + p));
      log(true, '已加入 android.hardware.location.gps（required=false）');
    }
  }

  /* ---------- 2. build.gradle：版本号 ---------- */
  console.log('\n=== 2. build.gradle 版本号 ===');
  if (!fs.existsSync(GRADLE)) {
    log(false, 'build.gradle 不存在: ' + GRADLE);
  } else {
    let g = fs.readFileSync(GRADLE, 'utf8');
    const changed = [];
    const setVersion = (key, value) => {
      const re = new RegExp(`(^\\s*${key}\\s+)(\\S+)`, 'm');
      if (!re.test(g)) { log(false, `未找到 ${key}`); return; }
      const cur = g.match(re)[2];
      if (cur === value) return;
      if (checkOnly) { log(false, `${key} 应为 ${value}，当前 ${cur}`); return; }
      g = g.replace(re, `$1${value}`);
      changed.push(`${key}: ${cur} → ${value}`);
    };
    setVersion('versionCode', String(VERSION_CODE));
    setVersion('versionName', `"${VERSION_NAME}"`);
    if (changed.length) {
      fs.writeFileSync(GRADLE, g, 'utf8');
      changed.forEach((c) => log(true, c));
    } else if (!fail) {
      log(true, `versionCode=${VERSION_CODE} / versionName="${VERSION_NAME}" 已是目标值`);
    }
  }

  /* ---------- 3. strings.xml：应用名 ---------- */
  console.log('\n=== 3. strings.xml 应用名 ===');
  if (!fs.existsSync(STRINGS)) {
    log(false, 'strings.xml 不存在: ' + STRINGS);
  } else {
    let s = fs.readFileSync(STRINGS, 'utf8');
    const need = /<string name="(app_name|title_activity_main)">[^<]*<\/string>/g;
    const found = s.match(need) || [];
    const wrong = found.filter((m) => !m.includes(`>${APP_NAME}<`));
    if (!wrong.length && found.length >= 2) {
      log(true, `app_name / title_activity_main 均为「${APP_NAME}」`);
    } else if (checkOnly) {
      wrong.forEach((m) => log(false, '应用名不符: ' + m));
    } else {
      s = s.replace(/<string name="app_name">[^<]*<\/string>/, `<string name="app_name">${APP_NAME}</string>`);
      s = s.replace(/<string name="title_activity_main">[^<]*<\/string>/, `<string name="title_activity_main">${APP_NAME}</string>`);
      fs.writeFileSync(STRINGS, s, 'utf8');
      log(true, `已写入应用名「${APP_NAME}」`);
    }
  }

  console.log('\n' + (fail ? `补丁未完整生效（${fail} 项问题）` : 'Android 补丁完成'));
  process.exit(fail ? 1 : 0);
}

main();
