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
const VERSION_NAME = '2.3.1';
const VERSION_CODE = 231;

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

/* 包名与 java 源码路径：从 capacitor.config.json 推导，不写死。
   appId = cn.workbuddy.swlongevity.survey
     → 目录 src/main/java/cn/workbuddy/swlongevity/survey/
     → 文件 MainActivity.java */
function packageInfo() {
  let appId = 'cn.workbuddy.swlongevity.survey';
  const cfgPath = path.join(__dirname, 'capacitor.config.json');
  if (fs.existsSync(cfgPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (cfg.appId) appId = String(cfg.appId);
    } catch (e) { /* 用默认值 */ }
  }
  const dir = path.join(ANDROID, 'app/src/main/java', ...appId.split('.'));
  return { appId, dir, file: path.join(dir, 'MainActivity.java') };
}

/* MainActivity 源码：注册 AndroidBridge 供 save.js 调用。
   写入位置优先级：
     MediaStore.Downloads（API 29+，免权限、出现在「下载」App 里）
     → 应用外部私有目录 getExternalFilesDir(DIRECTORY_DOWNLOADS)（无需权限）
     → 内部私有目录 filesDir（最终兜底，通过 FileProvider 才能被其他 App 取用，
        但至少数据不丢；提示里会说明路径） */
const MAIN_ACTIVITY_JAVA = (pkg) => `package ${pkg};

import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * 本文件由 app/patch-android.js 生成，请勿手工修改 —— 会被下次构建覆盖。
 *
 * 存在意义：Capacitor 的 WebView 没注册 DownloadListener，
 * 网页里的 <a download> + blob URL 在 APK 内点了没有任何反应。
 * 这里给 H5 暴露一个同步的 saveBase64()，把导出文件真正写进「下载」目录。
 */
public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // 注册原生保存桥：window.AndroidBridge.saveBase64(name, mime, base64)
        runOnUiThread(() -> {
            WebView wv = getBridge() != null ? getBridge().getWebView() : null;
            if (wv != null) {
                wv.addJavascriptInterface(new SaveBridge(), "AndroidBridge");
            }
        });
    }

    /** 供 H5 调用的保存实现。返回 JSON 字符串，便于前端判断成败。 */
    public class SaveBridge {

        @JavascriptInterface
        public String saveBase64(String filename, String mime, String base64) {
            if (filename == null || filename.trim().isEmpty()) {
                return err("文件名为空");
            }
            if (base64 == null || base64.isEmpty()) {
                return err("文件内容为空");
            }
            byte[] bytes;
            try {
                bytes = Base64.decode(base64, Base64.DEFAULT);
            } catch (Throwable t) {
                return err("内容解码失败: " + t.getMessage());
            }
            if (mime == null || mime.isEmpty()) {
                mime = "application/octet-stream";
            }

            // ① Android 10+：走 MediaStore，落到公共「下载」目录，不需要任何权限
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                try {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.Downloads.DISPLAY_NAME, filename);
                    cv.put(MediaStore.Downloads.MIME_TYPE, mime);
                    cv.put(MediaStore.Downloads.IS_PENDING, 1);
                    Uri uri = getContentResolver()
                            .insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (uri != null) {
                        OutputStream os = getContentResolver().openOutputStream(uri);
                        if (os != null) {
                            os.write(bytes);
                            os.flush();
                            os.close();
                            cv.clear();
                            cv.put(MediaStore.Downloads.IS_PENDING, 0);
                            getContentResolver().update(uri, cv, null, null);
                            return ok("已保存到「下载」目录：" + filename);
                        }
                    }
                } catch (Throwable t) {
                    // 落到下面的 ② / ③ 继续尝试
                }
            }

            // ② 应用外部私有目录（无需权限，文件管理器里能看到 Android/data/... 下）
            File dir = null;
            try {
                dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            } catch (Throwable ignored) { }
            if (dir == null) {
                dir = new File(getFilesDir(), "exports");   // ③ 内部私有目录兜底
            }
            if (!dir.exists() && !dir.mkdirs()) {
                return err("无法创建保存目录");
            }
            File out = new File(dir, filename);
            try {
                FileOutputStream fos = new FileOutputStream(out);
                fos.write(bytes);
                fos.flush();
                fos.close();
                return ok("已保存：" + out.getAbsolutePath());
            } catch (Throwable t) {
                return err("写入失败: " + t.getMessage());
            }
        }

        @JavascriptInterface
        public String platform() {
            return "android";
        }

        private String ok(String p) {
            return "{\\"ok\\":true,\\"path\\":" + quote(p) + "}";
        }

        private String err(String m) {
            return "{\\"ok\\":false,\\"error\\":" + quote(m) + "}";
        }

        private String quote(String s) {
            StringBuilder sb = new StringBuilder("\\"");
            for (int i = 0; i < s.length(); i++) {
                char c = s.charAt(i);
                if (c == '"' || c == '\\\\') sb.append('\\\\').append(c);
                else if (c == '\\n') sb.append("\\\\n");
                else if (c == '\\r') sb.append("\\\\r");
                else sb.append(c);
            }
            return sb.append('"').toString();
        }
    }
}
`;

/* 由 patch-android.js 生成，勿手改 */
function mainActivityPatch(checkOnly) {
  const info = packageInfo();
  const expected = MAIN_ACTIVITY_JAVA(info.appId);
  const marker = 'AndroidBridge';

  if (!fs.existsSync(info.dir)) {
    log(false, 'Java 源码目录不存在: ' + info.dir);
    return;
  }
  const cur = fs.existsSync(info.file) ? fs.readFileSync(info.file, 'utf8') : '';
  if (cur.includes(marker) && cur.includes('saveBase64')) {
    log(true, 'MainActivity 已含原生保存桥（幂等，无需修改）');
    return;
  }
  if (checkOnly) {
    log(false, 'MainActivity 缺少原生保存桥 —— 导出按钮在 APK 里会失效');
    return;
  }
  fs.writeFileSync(info.file, expected, 'utf8');
  log(true, '已写入 MainActivity.java（含 saveBase64 原生桥）');
}

/* Android 9 及以下的回退路径需要写外部存储权限；
   Android 10+ 走 MediaStore 不需要。用 maxSdkVersion 限定，避免新系统上多要权限。 */
function legacyStoragePatch(checkOnly) {
  const line = '    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />';
  if (!fs.existsSync(MANIFEST)) {
    log(false, 'AndroidManifest.xml 不存在');
    return;
  }
  let xml = fs.readFileSync(MANIFEST, 'utf8');
  if (xml.includes('WRITE_EXTERNAL_STORAGE')) {
    log(true, 'WRITE_EXTERNAL_STORAGE（maxSdkVersion=28）已存在');
    return;
  }
  if (checkOnly) {
    log(false, '缺少 WRITE_EXTERNAL_STORAGE（旧系统导出会失败）');
    return;
  }
  const note = '    <!-- 导出落盘：Android 9 及以下写公共下载目录需要此权限；\n'
    + '         10+ 走 MediaStore 免权限，故用 maxSdkVersion 限定 -->';
  const anchor = xml.indexOf('<uses-permission');
  if (anchor > -1) {
    const lineStart = xml.lastIndexOf('\n', anchor) + 1;
    xml = xml.slice(0, lineStart) + note + '\n' + line + '\n' + xml.slice(lineStart);
  } else {
    xml = xml.replace(/<\/manifest>/, note + '\n' + line + '\n</manifest>');
  }
  fs.writeFileSync(MANIFEST, xml, 'utf8');
  log(true, '已加入 WRITE_EXTERNAL_STORAGE（maxSdkVersion=28）');
}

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

  /* ---------- 4. MainActivity：注入原生文件保存桥 ---------- */
  console.log('\n=== 4. MainActivity 导出落盘桥 ===');
  mainActivityPatch(checkOnly);

  /* ---------- 5. AndroidManifest：旧系统的存储权限 ---------- */
  console.log('\n=== 5. 旧系统存储权限（Android 9 及以下回退用）===');
  legacyStoragePatch(checkOnly);

  console.log('\n' + (fail ? `补丁未完整生效（${fail} 项问题）` : 'Android 补丁完成'));
  process.exit(fail ? 1 : 0);
}

main();
