# APK 在线构建说明

本项目提供两条获取 APK 的路径：**A. GitHub Actions 全自动云构建（推荐）**、**B. 本地 Android Studio 构建**。

线上网页版链接（已可直接安装为 PWA）：<https://sw-longevity-field-survey.app.workbuddy.host/>

---

## A. GitHub Actions 云构建（推荐，无需本机装 Android 环境）

### 已就绪的文件

```
你的仓库根目录/
├── .github/workflows/build-apk.yml    ← GitHub Actions 工作流
└── app/
    ├── package.json                   ← Capacitor 依赖与脚本
    ├── capacitor.config.json          ← Capacitor 配置（应用名在这里）
    ├── stage.js                       ← 把静态资源整理进 dist/
    ├── patch-android.js               ← 【关键】给生成的 Android 工程打补丁
    ├── server.js                      ← 本地/线上静态服务器
    ├── index.html                     ← 应用入口
    ├── css/  js/  lib/  icons/        ← 应用资源
    └── sw.js  manifest.webmanifest    ← 离线与安装支持
```

> ⚠️ **`patch-android.js` 不能省。** `app/android/` 不入库，每次都由
> `npx cap add android` 现场生成，而 Capacitor 模板**不含定位权限**。
> WebView 的 `navigator.geolocation` 缺 `ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION`
> 时，App **既不弹授权框也拿不到位置**（v1.0 APK 的定位问题就出在这）。
> 该脚本负责补上定位权限、应用名「西南科考采集v2.0」和 versionCode 200 / versionName 2.0.0，
> 幂等可重复执行，也可用 `node patch-android.js --check` 只校验。

工作流会自动完成：装 Node 20 → 装 JDK 17 → 装 Android SDK →
`npm install` → `npm run stage` → `npx cap add android` → `npx cap sync` →
`node patch-android.js` → `./gradlew assembleDebug` → 把 APK 作为产物上传。

### 第 1 步：把代码推到 GitHub

如果还没有仓库，先在 GitHub 网页上新建一个仓库（**建议设为 Private**，因为问卷内容和课题组 Key 属于内部资料）。

然后在项目根目录 `C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32` 下打开 Git Bash 或终端，依次执行：

```bash
git init
git add .
git commit -m "feat: 长寿科考采集App + APK云构建"
git branch -M main
git remote add origin <你的仓库地址>
git push -u origin main
```

> `<你的仓库地址>` 形如 `https://github.com/你的用户名/仓库名.git`，从 GitHub 仓库页面复制。

### 第 2 步：触发构建

两种方式任选：

- **自动**：推送后立即触发（工作流监听了 `app/**` 路径的 push）；
- **手动**：进入仓库 → **Actions** 标签页 → 左侧选 **Build APK** → 右侧 **Run workflow** → 选择 `main` 分支 → 点绿色 **Run workflow** 按钮。

### 第 3 步：下载 APK

构建约 3~6 分钟。完成后：

1. 进入 **Actions** → 点开最近一次绿色的构建记录；
2. 页面底部 **Artifacts** 区域，下载 **apk-debug**（或 **apk-release**）；
3. 解压得到 `app-debug.apk`，传到手机点击安装即可。

> Android 安装时若提示「未知来源应用」，在系统设置里允许对应来源安装即可（这是所有侧载 APK 的正常提示）。

---

## B. 本地构建（需已装 Android Studio）

若本机已配置 Android SDK 与 JDK 17：

```bash
cd app
npm install
npx cap add android       # 首次执行
npm run cap:build:debug   # = stage + cap sync + patch-android + assembleDebug
# 产出 app/android/app/build/outputs/apk/debug/app-debug.apk
```

用 Android Studio 可视化操作：

```bash
npx cap open android
```

---

## 关于签名

上面产出的是 **debug APK**，用 Android 默认调试密钥签名，**可以直接安装使用**，适合课题组内部发放。

若需要正式发布到应用商店，需自建 release 签名：

```bash
keytool -genkey -v -keystore longevity.keystore -alias longevity \
  -keyalg RSA -keysize 2048 -validity 10000
```

然后在 `app/android/app/build.gradle` 里配置 `signingConfigs.release`，
并把密钥以 GitHub Secrets 的形式注入工作流（**切勿把 keystore 和密码提交进仓库**）。

---

## 常见问题

**Q：工作流失败了，看哪一行？**
A：Actions 页面点进失败的那次运行，展开标红的步骤查看日志。最常见的两类：
- `npm install` 失败 → 检查网络或 `package.json` 语法；
- Gradle 下载超时 → 重跑一次通常即可。

**Q：APK 装好后地图空白？**
A：先确认手机有网络（首次加载底图需要联网），再检查系统是否给了定位权限。
底图用的是天地图，Key 已内置在应用里，无需手动配置。

**Q：APK 装好后定位不工作、也没弹授权框？**
A：说明这个 APK 是在**缺少 `patch-android.js` 步骤**的情况下构建的（v1.0 的老包就是这样）。
检查工作流日志里有没有 `Patch Android project` 这一步，以及构建前 `node patch-android.js --check` 是否通过。
用 v2.0 的包首次进入 App 会直接弹「是否允许获取此设备的位置信息」；
若之前点过拒绝，去「设置 → 应用 → 西南科考采集v2.0 → 权限 → 位置」改成**使用期间允许**即可。

**Q：APK 和网页版的数据互通吗？**
A：**不互通**。两者是各自独立的本地数据库（IndexedDB）。迁移数据请用
「设置与数据 → 完整备份（JSON）」导出，再在另一端导入。

**Q：如何更新 APK 内容？**
A：改完 `app/` 下的源码后 `git push`，工作流会自动重新构建并给出新的产物。

**Q：想换应用图标？**
A：替换 `app/icons/` 下的 PNG，并在 `app/android/app/src/main/res/mipmap-*/`
中替换对应尺寸的 `ic_launcher.png` 即可。
