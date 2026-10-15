/* 为 CI 构建注入固定签名配置（幂等）。
 *
 * 为什么需要：
 *   `cap add android` 现生成的工程用 debug 默认签名，而 AGP 的 debug keystore
 *   在每次全新 CI 环境里都是重新生成的 —— 签名不同，手机就无法覆盖安装，
 *   必须卸载旧版，而卸载会清空 App 内所有数据（IndexedDB 里的问卷/照片/样点）。
 *   固定一份 release keystore 后，新包可直接覆盖安装，数据保留。
 *
 * 凭据来源（都从环境变量读，绝不落盘进仓库）：
 *   KEYSTORE_B64  —— keystore 文件的 base64
 *   KS_PASS       —— storePassword / keyPassword（同一个）
 *   KS_ALIAS      —— keyAlias，默认 swlongevity
 *
 * 未提供凭据时本脚本静默跳过，CI 仍产出 debug 包（旧行为），不会阻断构建。
 */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const ANDROID_DIR = path.join(ROOT, 'android');
const APP_GRADLE = path.join(ANDROID_DIR, 'app', 'build.gradle');
const KS_OUT = path.join(ANDROID_DIR, 'release.keystore');
const GRADLE_PROPS = path.join(ANDROID_DIR, 'keystore.properties');
const MARK_BEGIN = '// >>> fixed-signing (patch-signing.js) >>>';
const MARK_END = '// <<< fixed-signing (patch-signing.js) <<<';

const b64 = (process.env.KEYSTORE_B64 || '').trim();
const pass = (process.env.KS_PASS || '').trim();
const alias = (process.env.KS_ALIAS || 'swlongevity').trim();
// PKCS#12 与 JKS 都能被 AGP 读，但必须显式告知 storeType，否则会按扩展名猜错。
const storeType = (process.env.KS_TYPE || 'PKCS12').trim();

if (!b64 || !pass) {
  console.log('[signing] 未提供 KEYSTORE_B64 / KS_PASS —— 跳过固定签名，本次产出未签名 debug 包');
  process.exit(0);
}

if (!fs.existsSync(APP_GRADLE)) {
  console.error('[signing] 找不到 ' + APP_GRADLE + '（需先 npx cap add android）');
  process.exit(1);
}

// 1. 落盘 keystore
fs.writeFileSync(KS_OUT, Buffer.from(b64, 'base64'));

// 2. Gradle 读的属性文件（只存在于 CI 工作区，仓库已 gitignore）
fs.writeFileSync(
  GRADLE_PROPS,
  [
    'storeFile=release.keystore',
    'storePassword=' + pass,
    'keyAlias=' + alias,
    'keyPassword=' + pass,
    'storeType=' + storeType,
    '',
  ].join('\n')
);

// 3. 把 signingConfigs 注入 app/build.gradle
//    AGP 允许出现多个 android{} 块（会合并），用独立块注入最不容易踩到原文件的格式差异。
let g = fs.readFileSync(APP_GRADLE, 'utf8');
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const re = new RegExp('\\n?' + esc(MARK_BEGIN) + '[\\s\\S]*?' + esc(MARK_END) + '\\n?', 'g');
g = g.replace(re, '\n');

const block = [
  '',
  MARK_BEGIN,
  'def ksProps = new Properties()',
  "def ksFile = rootProject.file('keystore.properties')",
  'if (ksFile.exists()) { ksFile.withInputStream { ksProps.load(it) } }',
  "if (ksProps.getProperty('storeFile')) {",
  '    android {',
  '        signingConfigs {',
  '            fixed {',
  "                storeFile rootProject.file(ksProps.getProperty('storeFile'))",
  "                storePassword ksProps.getProperty('storePassword')",
  "                keyAlias ksProps.getProperty('keyAlias')",
  "                keyPassword ksProps.getProperty('keyPassword')",
  "                storeType ksProps.getProperty('storeType') ?: 'PKCS12'",
  '            }',
  '        }',
  '        buildTypes {',
  '            debug { signingConfig signingConfigs.fixed }',
  '            release { signingConfig signingConfigs.fixed }',
  '        }',
  '    }',
  '}',
  MARK_END,
  '',
].join('\n');

g = g.replace(/\s*$/, '') + '\n' + block;
fs.writeFileSync(APP_GRADLE, g);

// 4. 确保 keystore / 属性文件不会被提交（仓库根 .gitignore 兜底，这里再补一道）
const gi = path.join(ANDROID_DIR, '.gitignore');
const giLines = ['release.keystore', 'keystore.properties', '*.jks', '*.keystore'];
let giText = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : '';
const add = giLines.filter((l) => !giText.split(/\r?\n/).includes(l));
if (add.length) {
  fs.writeFileSync(gi, giText.replace(/\s*$/, '') + '\n' + add.join('\n') + '\n');
}

console.log('[signing] ✓ 固定签名已启用：alias=' + alias + '，keystore=' + KS_OUT);
console.log('[signing]   keystore 大小 ' + fs.statSync(KS_OUT).size + ' 字节');
console.log('[signing]   指纹（SHA-256）需在 CI 用 apksigner 独立核验');

