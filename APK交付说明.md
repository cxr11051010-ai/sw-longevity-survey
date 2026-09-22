# APK 交付说明（v2.0）

## 安装包

| 项 | 值 |
|---|---|
| 文件 | `apk/西南科考采集v2.0-debug.apk`（同目录 `apk/app-debug.apk` 为同一份） |
| 大小 | 3.73 MB（3,916,338 字节） |
| SHA-256 | `9c946b0f3dd424ce442606fdb14f69aa1d1678da830f78f44331fcd23466cb28` |
| 包名 | `cn.workbuddy.swlongevity.survey` |
| 应用名 | 西南科考采集v2.0 |
| 版本 | versionName 2.0.0 / versionCode 200 |
| 最低系统 | Android 5.1（minSdk 22） |
| 目标系统 | Android 14（targetSdk 34） |
| 签名 | debug 签名（可安装，不适合上架应用商店） |

构建来源：GitHub Actions 运行 **#4**，提交 `7b19f748d6`
<https://github.com/cxr11051010-ai/sw-longevity-survey/actions/runs/35686822830>

## 这一版修了什么

| 问题 | 根因 | 修法 |
|---|---|---|
| 拿不到定位、也不弹权限框 | CI 每次用 `cap add android` 现生成工程，Capacitor 模板清单**只有 INTERNET 权限**。WebView 里 `navigator.geolocation` 必须由 App 声明位置权限，Capacitor 才会去申请运行时权限；少了就直接静默失败 | `app/patch-android.js` 在 gradle 打包前补上 `ACCESS_FINE/COARSE_LOCATION`（CI 步骤已在工作流里） |
| 语音录制在 APK 里失败（本次验包时发现，与上条同源） | 录音走 `getUserMedia({audio:true})` + `MediaRecorder`；Capacitor 收到 `AUDIO_CAPTURE` 请求会声明式地申请 `RECORD_AUDIO`/`MODIFY_AUDIO_SETTINGS`，清单里没有就立刻 `deny()` | 同脚本补上这两条；另外录音失败不再只弹 "Permission denied"，改为提示去系统设置授权 |
| 应用名旧 | — | 桌面名、页面标题、PWA 清单、备份文件元信息统一为「西南科考采集v2.0」 |

## 装到手机

1. 把 `apk/西南科考采集v2.0-debug.apk` 传到手机（微信文件传输助手 / 数据线 / 网盘都行）；
2. 手机上点开这个文件；
3. 首次会提示「不允许安装未知来源应用」→ 点**设置** → 允许该来源（通常是「文件管理」或「浏览器」）→ 返回继续安装；
4. 装好后桌面上是「西南科考采集v2.0」。

> ### ⚠️ 必须先在手机上卸载旧版
> 云构建每次都会**新生成一份 debug 证书**，所以每一版的签名都不同，Android 不允许覆盖安装
> （会报「应用未安装」）。
> **卸载会清空应用内数据**（采集记录、照片、语音都存在应用私有目录里）。
> 卸载前请务必确认：「我的 → 数据管理 → 完整备份(JSON)」已导出，并**把文件从手机里拷走**。
>
> 想让以后升级不用卸载、数据不丢，需要换成固定签名证书 —— 见文末「待办」。

## 权限说明

安装后首次使用会依次申请：

| 权限 | 触发时机 | 用途 |
|---|---|---|
| 位置信息 | 打开工作台 / 地图 / 各采集页 | 记录坐标（**选「使用App时允许」，并打开「精确位置」**） |
| 录音 | 首次点「开始录音」 | 语音采集 |

拍照片**不需要**相机权限：走系统相机（`<input capture>`）由系统接管。

> 若之前误点了「拒绝」：到手机「设置 → 应用 → 西南科考采集v2.0 → 权限」里改成允许，
> 回到应用点「重新定位」即可恢复，不用重装。应用内的「我的 → 定位权限与状态」会显示当前状态。

## 装好后要做的第一件事

在「我的」页面填写：**采集人、县 / 乡 / 村**。这三个字段会写进每条记录，导出 CSV 时是必填列。

天地图 Key 已内置在 APK 里（构建时从 GitHub Secrets 注入），**不需要手动配置**，打开「地图」页就能看到政区图、地形图、影像图。

## 重新构建（代码改动后）

推送到 GitHub 的 `main` 分支即自动构建：

```powershell
cd "C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32"
git add .
git commit -m "改动说明"
git push
```

约 2～3 分钟出包。也可在仓库 **Actions → Build APK → Run workflow** 手动触发。

把 APK 取到本地（**必须带提交校验**，否则推送没触发构建时会把旧包当新包下载）：

```powershell
cd "C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32"
$env:GH_TOKEN="<你的 GitHub Token>"
python fetch_apk.py          # 只接受与本地 HEAD 同一提交的构建
```

**下载后务必验包**（只看 CI 的 success 不够）：

```powershell
python verify_apk.py
```

它会解析 APK 里的二进制清单，核对权限清单、`versionCode`/`versionName`、应用名、
`assets/public` 与本地 `dist/` 是否逐文件一致、`geo.js` 是否为新版、Key 是否注入。
报告写在 `apk_verify.txt`。

## 已知事项

| 事项 | 说明 |
|---|---|
| **每次构建签名都变** | 云构建用临时 debug 证书，升级必须卸载（丢数据）。要长期发放给课题组，建议下一步换成固定证书。 |
| **桌面图标是框架默认图标** | 目前用的是 Capacitor 模板自带图标，不是项目 logo。网页版用的是 `app/icons/` 里的自绘图标。给一张图标源图即可换上。 |
| **启动图是纯色** | Capacitor 默认启动图，未定制。 |
| **APK 与网页版数据不互通** | 两者是各自独立的本地数据库。需要合并时用「我的 → 数据管理 → 完整备份(JSON)」导出后到另一端导入。 |
| **卸载会清空数据** | 所有采集数据存在应用私有目录，卸载即删除。**外出前和收队后都要导出备份。** |

## 构建环境备注（排障用）

- 工作流**不用** `android-actions/setup-android`：该 Action 会安装 Google 已下架的
  legacy `tools` 包，报 `Failed to find package 'tools'`。现改为自行下载
  `commandlinetools-linux-11076708` 并用 `sdkmanager` 安装
  `platform-tools` / `platforms;android-34` / `build-tools;34.0.0`。
- `app/android/` 与 `app/dist/` 都不入库，CI 每次重新生成 —— 所以对 Android 工程的修改
  **必须**写成 `app/patch-android.js` 并挂在工作流里，直接改本地文件会在下次构建时被覆盖。
- 天地图 Key 通过 GitHub Secret `TDT_KEY` 注入，仓库内**不含**任何明文 Key。
- 首次推送创建分支时 GitHub 不会触发 `push` 工作流，需手动 Run workflow 或再推一次。
