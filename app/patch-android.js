/* ============================================================
 * patch-android.js — 给 Capacitor 生成的 Android 工程打补丁
 *
 * 为什么需要这个脚本？
 *   app/android/ 不进仓库（见 .gitignore），CI 每次用
 *   `npx cap add android` 从模板重新生成。Capacitor 模板默认
 *   只声明 INTERNET 权限，而 WebView 里这些能力都必须由 App
 *   显式声明权限，Capacitor 的 BridgeWebChromeClient 才会去申请
 *   运行时权限、才会弹系统弹窗：
 *     · navigator.geolocation      → ACCESS_FINE/COARSE_LOCATION
 *     · getUserMedia({audio:true}) → MODIFY_AUDIO_SETTINGS / RECORD_AUDIO
 *   少声明 → 静默失败：既不弹授权框，也拿不到位置/录不到音。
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
const VERSION_NAME = '2.1.0';
const VERSION_CODE = 210;

const LOCATION_PERMISSIONS = [
  'ACCESS_COARSE_LOCATION',
  'ACCESS_FINE_LOCATION',
];

/* WebView 里的 getUserMedia / MediaRecorder 需要这些声明：
   Capacitor 的 BridgeWebChromeClient.onPermissionRequest() 收到
   android.webkit.resource.AUDIO_CAPTURE 时会去申请
   MODIFY_AUDIO_SETTINGS + RECORD_AUDIO；若清单里没声明，
   registerForActivityResult 会立刻回调 false → request.deny()
   → getUserMedia 抛 NotAllowedError：不弹框、也录不到音。
   与定位权限是同一类坑（见 media.js 的 Recorder）。 */
const AUDIO_PERMISSIONS = [
  'MODIFY_AUDIO_SETTINGS', // normal 权限，安装即授予
  'RECORD_AUDIO',          // dangerous 权限，首次录音时弹框
];

// 权限探测顺序（影响插入到清单里的先后，仅此而已）
const PERMISSIONS = LOCATION_PERMISSIONS.concat(AUDIO_PERMISSIONS);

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

  /* ---------- 1. AndroidManifest.xml：运行时权限 ---------- */
  console.log('=== 1. AndroidManifest.xml 运行时权限 ===');
  if (!fs.existsSync(MANIFEST)) {
    log(false, 'AndroidManifest.xml 不存在: ' + MANIFEST);
  } else {
    let xml = fs.readFileSync(MANIFEST, 'utf8');
    const missing = PERMISSIONS.filter(
      (p) => !xml.includes(`android.permission.${p}`)
    );
    const missingFeature = !xml.includes('android.hardware.location.gps');

    if (!missing.length && !missingFeature) {
      log(true, '定位 + 录音权限均已存在（幂等，无需修改）');
    } else if (checkOnly) {
      missing.forEach((m) => log(false, '缺少 android.permission.' + m));
      if (missingFeature) log(false, '缺少 uses-feature:gps');
    } else {
      const lines = [];
      const loc = missing.filter((p) => LOCATION_PERMISSIONS.includes(p));
      const aud = missing.filter((p) => AUDIO_PERMISSIONS.includes(p));
      if (loc.length) {
        lines.push('    <!-- 定位权限：WebView 的 navigator.geolocation 依赖这些，');
        lines.push('         缺少时既不弹授权框也拿不到位置（v2.0 修复项） -->');
      }
      loc.forEach((p) => lines.push(`    <uses-permission android:name="android.permission.${p}" />`));
      if (aud.length) {
        lines.push('    <!-- 录音权限：语音采集走 getUserMedia({audio:true}) + MediaRecorder，');
        lines.push('         缺少时录音直接失败且不弹授权框（v2.0 修复项） -->');
      }
      aud.forEach((p) => lines.push(`    <uses-permission android:name="android.permission.${p}" />`));
      if (missingFeature) {
        lines.push('    <!-- 定位为选填能力：设备无 GPS 也允许安装（可手动输入坐标） -->');
        lines.push('    <uses-feature android:name="android.hardware.location.gps" android:required="false" />');
      }
      lines.push('');
      const block = lines.join('\n');

      // 插在第一个 <uses-permission> 所在行的行首之前；没有则插到 </manifest> 之前。
      // 注意：这里**不能** trimStart —— 它会把首行注释的缩进一起吃掉。
      const firstPerm = xml.indexOf('<uses-permission');
      if (firstPerm > -1) {
        const lineStart = xml.lastIndexOf('\n', firstPerm) + 1;
        xml = xml.slice(0, lineStart) + block + xml.slice(lineStart);
      } else {
        xml = xml.replace(/<\/manifest>/, block + '</manifest>');
      }
      fs.writeFileSync(MANIFEST, xml, 'utf8');
      missing.forEach((p) => log(true, '已加入 android.permission.' + p));
      if (missingFeature) log(true, '已加入 android.hardware.location.gps（required=false）');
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
