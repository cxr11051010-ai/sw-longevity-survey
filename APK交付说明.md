# APK 交付说明

## 安装包

| 项 | 值 |
|---|---|
| 文件 | `apk/app-debug.apk` |
| 大小 | 3.73 MB（3,908,611 字节） |
| SHA-256 | `e69e2bd892c6838fb5db62746b0d2b070e0579bbac5ba5a1502b4b3f7b2bce03` |
| 包名 | `cn.workbuddy.swlongevity.survey` |
| 应用名 | 西南长寿科考采集 |
| 最低系统 | Android 5.1（minSdk 22） |
| 目标系统 | Android 14（targetSdk 34） |
| 签名 | debug 签名（可安装，不适合上架应用商店） |

构建来源：GitHub Actions 运行 #2，提交 `c5da93e2da`
<https://github.com/cxr11051010-ai/sw-longevity-survey/actions/runs/35684938683>

## 怎么装到手机

1. 把 `apk/app-debug.apk` 传到手机（微信文件传输助手 / 数据线 / 网盘都行）；
2. 手机上点开这个文件；
3. 首次会提示「不允许安装未知来源应用」→ 点**设置** → 允许该来源（通常是「文件管理」或「浏览器」）→ 返回继续安装；
4. 装好后桌面上会出现「西南长寿科考采集」。

> 如果之前装过同名应用，需要先卸载旧版（debug 签名不同会提示"应用未安装"）。

## 装好后要做的第一件事

**在「我的」页面填写：采集人、县 / 乡 / 村**。这三个字段会写进每条记录，导出 CSV 时是必填列。

天地图 Key 已内置在 APK 里（构建时从 GitHub Secrets 注入），**不需要手动配置**，打开「地图」页就能看到政区图、地形图、影像图。

## 重新构建（代码改动后）

推送到 GitHub 的 `main` 分支即自动构建：

```powershell
cd "C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32"
git add .
git commit -m "改动说明"
git push
```

约 3 分钟出包。也可在仓库 **Actions → Build APK → Run workflow** 手动触发。
构建完成后在运行记录底部的 **Artifacts** 下载 `apk-debug`。

想把 APK 直接取到本地，跑：

```powershell
cd "C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32"
$env:GH_TOKEN="<你的 GitHub Token>"
python fetch_apk.py
```

## 已知事项

| 事项 | 说明 |
|---|---|
| **桌面图标是框架默认图标** | 目前用的是 Capacitor 模板自带图标（蓝色圆点），不是本项目 logo。网页版用的是 `app/icons/` 里的自绘图标。需要的话我可以把 APK 图标也换成项目 logo。 |
| **启动图是纯色** | Capacitor 默认白色/浅色启动图，未定制。 |
| **APK 与网页版数据不互通** | 两者是各自独立的本地数据库。需要合并时用「我的 → 数据管理 → 完整备份(JSON)」导出后到另一端导入。 |
| **debug 签名** | 适合课题组内部发放。若要长期维护正式版本，建议生成正式签名证书（keystore）并改用 release 构建。 |
| **卸载会清空数据** | 所有采集数据存在应用私有目录，卸载即删除。**外出前和收队后都要导出备份。** |

## 构建环境备注（排障用）

- 工作流**不用** `android-actions/setup-android`：该 Action 会安装 Google 已下架的
  legacy `tools` 包，报 `Failed to find package 'tools'`。现改为自行下载
  `commandlinetools-linux-11076708` 并用 `sdkmanager` 安装
  `platform-tools` / `platforms;android-34` / `build-tools;34.0.0`。
- 天地图 Key 通过 GitHub Secret `TDT_KEY` 注入，仓库内**不含**任何明文 Key。
- 首次推送创建分支时 GitHub 不会触发 `push` 工作流，需手动 Run workflow 或再推一次。
