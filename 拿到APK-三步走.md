# 三步拿到 APK（GitHub Actions 云构建）

本地仓库**已经初始化并提交完毕**（commit `79c9db6`，56 个文件），你只需完成下面三步。
全程编译在 GitHub 服务器上进行，**不占用你本地任何磁盘空间**。

---

## 第 1 步：在 GitHub 建一个空仓库

1. 打开 <https://github.com/new>
2. 填写：
   - **Repository name**：`sw-longevity-survey`（或任意名字）
   - **Description**：西南长寿科考野外采集终端（可留空）
   - **Visibility**：强烈建议选 **Private**（私有）—— 内含问卷内容与课题组资料
   - ⚠️ **不要**勾选 "Add a README file"、"Add .gitignore"、"Choose a license"
     （必须建**完全空的**仓库，否则推送会冲突）
3. 点 **Create repository**
4. 建好后页面会显示仓库地址，形如：
   `https://github.com/你的用户名/sw-longevity-survey.git`

---

## 第 2 步：把仓库地址给我

你只需要把上面那个地址发给我，我来执行推送。

（如果你更想自己动手，见本文末尾的「附录：手动推送」。）

---

## 第 3 步：配置天地图 Key（重要，否则地图不显示）

因为代码里的 Key 已被移出仓库（安全考虑），需要你在 GitHub 上配一次：

1. 进入仓库 → **Settings**（顶部菜单）
2. 左侧栏 → **Secrets and variables** → **Actions**
3. 点 **New repository secret**
4. 填写：
   - **Name**：`TDT_KEY`
   - **Secret**：课题组统一申请的天地图 Key（16 进制字符串）
     · 出于安全考虑，这个值**没有写进仓库**，本机保存在 `app/tdt-key.js` 第 2 行，
       打开该文件复制即可；或直接向课题组管理员索取。
5. 点 **Add secret**

配完之后，每次构建都会自动把 Key 注入到 APK 里，成员装上即可直接看地图。

> 如果跳过这一步，APK 也能正常构建和安装，只是地图底图需要成员在
> 「我的 → 天地图 Key」里各自填一次 Key 才能显示。

---

## 第 4 步：触发构建并下载 APK

推送代码后构建会**自动开始**。若想手动触发：

1. 进入仓库 → **Actions** 标签
2. 左侧选 **Build APK**
3. 右侧点 **Run workflow** → 选 `main` 分支 → 点绿色 **Run workflow**

约 **3~6 分钟**后：

1. 在 Actions 页面点开最近一次**绿色的 ✓** 记录
2. 拉到页面底部 **Artifacts** 区域
3. 点 **apk-debug** 下载（得到一个 zip）
4. 解压出 **`app-debug.apk`** —— 这就是可以直接装的产物

把这个 APK 发到手机上，点击安装即可。

> 安装时若提示「禁止安装未知来源应用」，在系统设置里允许对应来源（浏览器/文件管理器）安装即可。这是所有非商店 APK 的正常提示。

---

## 应用信息

| 项目 | 值 |
|---|---|
| 应用名称 | 西南长寿科考采集 |
| 包名 | `cn.workbuddy.swlongevity.survey` |
| 版本 | 1.0 (versionCode 1) |
| 最低系统 | Android 5.1（API 22） |
| 目标系统 | Android 14（API 34） |
| 签名 | Debug 密钥（可直接安装，适合内部发放） |

---

## 关于签名与正式发布

上面产出的是 **debug APK**，用 Android 默认调试密钥签名，**可直接安装使用**，适合课题组内部发放，不需要额外配置。

若将来要发布到应用商店，才需要自建 release 签名：

```bash
keytool -genkey -v -keystore longevity.keystore -alias longevity \
  -keyalg RSA -keysize 2048 -validity 10000
```

然后把 keystore 以 base64 形式存进 GitHub Secrets，并在
`app/android/app/build.gradle` 中配置 `signingConfigs.release`。
**切勿把 keystore 文件本身和密码提交进仓库。**

---

## 常见问题

**Q：构建失败了怎么办？**
A：进 Actions 点开标红的那次运行，展开红色步骤看日志。最常见两类：
- `npm install` 失败 → 网络抖动，点 **Re-run jobs** 重跑即可；
- Gradle 下载超时 → 同样重跑一次。

**Q：装好后地图是空白的？**
A：按顺序排查：
1. 手机是否联网（首次加载底图需要网络）；
2. 是否已配置 `TDT_KEY`（见第 3 步）；未配置就去「我的 → 天地图 Key」手动填一次；
3. 是否授予了定位权限。

**Q：APK 版和网页版数据互通吗？**
A：**不互通**，两者各自独立的本地数据库。迁移请在
「我的 → 数据管理 → 完整备份（JSON）」导出，再到另一端导入。

**Q：想改代码后重新出包？**
A：改完 `app/` 下的文件，`git add . && git commit -m "..." && git push`，
Actions 会自动重新构建。

**Q：想换应用图标？**
A：替换 `app/icons/` 下的 PNG 后重新构建即可。

---

## 附录：手动推送（不想让我代劳时）

在项目根目录 `C:\Users\taozh\WorkBuddy\2026-09-21-22-34-32` 打开 PowerShell，执行：

```powershell
# 用 WorkBuddy 自带的 git（本机未单独安装 git）
$git = "C:\Users\taozh\.workbuddy\binaries\PortableGit\versions\1.2.0\cmd\git.exe"

# 关联远程仓库（换成你自己的地址）
& $git remote add origin https://github.com/你的用户名/sw-longevity-survey.git

# 推送
& $git push -u origin main
```

推送时会弹出 GitHub 登录窗口，按提示授权即可。
