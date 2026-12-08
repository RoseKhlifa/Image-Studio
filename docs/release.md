# 发版流程、签名与 R2 镜像

本文档面向维护者，说明正式 release 的发布步骤，以及 Android 永久签名、Cloudflare R2 镜像需要的一次性配置。源码构建见 [build.md](./build.md)。

## 每次发版

1. 推送 `vX.Y.Z` tag，`Release` workflow 会构建全部平台。
2. 构建完成后，workflow 会创建一个**草稿** release，附带全部安装包和自动生成的 `SHA256SUMS.txt`。草稿对用户不可见，旧版客户端的更新检查也看不到它。
3. 在 GitHub 上编辑草稿，填写更新说明。更新说明使用 Markdown，后续版本会直接显示在应用内的更新弹窗里。
   应用内的更新弹窗会把双语说明拆成中文、英文两份，用户可以切换，所以请按下面的格式写：
   - 二级标题写成「中文 / English」，例如 `## 新功能 / What's new`，斜杠两边留空格。
   - 同一节里先写中文的段落或列表，空一行再写英文的。含汉字的段落和列表项算中文，只有英文字母的算英文；只写了一种语言的节，两份里都会显示。
   - 子项用两个空格缩进，弹窗里显示成二级列表。
   - `## 下载 / Downloads` 和 `## 源码与验证 / Source and validation` 两节只在发布页显示，应用内弹窗会跳过。
4. 点击 **Publish release**。发布后会自动触发 `Mirror release to R2`，把安装包同步到 `https://update.imagestudio.ink/image-studio/releases/<tag>/`。同步结果和每个文件的公开地址会写在该 workflow 的 Summary 里。

补充说明：

- 已发布的 release 如果重跑 `Release` workflow，会保持已发布状态，不会被撤回成草稿。
- 如果同一个版本的安装包在同步到 R2 之后被替换，需要在 Actions 里手动运行一次 `Mirror release to R2`（填写 tag），然后在 Cloudflare 后台 **Caching → Purge Cache → Custom Purge** 清除对应 URL 的缓存，否则边缘节点最多会继续提供旧文件 24 小时。

## Android 永久签名（一次性配置）

Android 只允许**同一证书**签名的 APK 覆盖安装。没有配置永久签名时，CI 每次都会临时生成新的 debug key，签名每次都不同，用户只能先卸载旧版、再安装新版，应用里的配置和数据会随卸载一起被清空。

配置永久签名后，以后的版本都可以直接覆盖安装，数据会保留。**只有切换到永久签名后的第一个版本**，还需要用户最后卸载一次旧版，请在那一版的更新说明里写清楚。

> 当前 keystore 已于 2026-12-03 生成并配置好，证书 SHA-256 为 `D8:9C:C1:57:89:2F:21:D2:71:09:64:F9:4A:F7:3F:64:45:2D:B8:1B:DB:76:24:94:9E:EF:3E:BD:B8:70:6A:F7`。**不要重新生成**：换 keystore 会让所有 Android 用户再卸载重装一次。下面的步骤只在 keystore 确实丢失、需要重建时参考。

### 1. 生成 keystore

在**仓库目录之外**生成，例如 `D:\keys\`。`keytool` 随 JDK 提供，装了 Android Studio 的话在 `C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe`。

```powershell
keytool -genkeypair -v -storetype PKCS12 -keystore image-studio-release.p12 -alias image-studio -keyalg RSA -keysize 4096 -validity 36500 -dname "CN=Image Studio"
```

按提示设置密码。PKCS12 格式的 key 密码和 keystore 密码是同一个。

查看证书指纹（记下 `SHA256:` 那一行）：

```powershell
keytool -list -v -keystore image-studio-release.p12 -alias image-studio
```

### 2. 配置 GitHub

仓库 **Settings → Secrets and variables → Actions**：

| 类型 | 名称 | 内容 |
|---|---|---|
| Secret | `IMAGE_STUDIO_ANDROID_KEYSTORE_BASE64` | keystore 文件的 Base64 |
| Secret | `IMAGE_STUDIO_KEYSTORE_PASSWORD` | keystore 密码 |
| Secret（可选） | `IMAGE_STUDIO_KEY_PASSWORD` | key 密码，默认与 keystore 密码相同 |
| Secret / Variable（可选） | `IMAGE_STUDIO_KEY_ALIAS` | key 别名，默认 `image-studio` |
| Variable | `IMAGE_STUDIO_ANDROID_CERT_SHA256` | 上一步的 SHA-256 指纹，冒号和大小写均可 |

Base64 可以直接用 gh CLI 写入，不经过剪贴板：

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("D:\keys\image-studio-release.p12")) | gh secret set IMAGE_STUDIO_ANDROID_KEYSTORE_BASE64 --repo RoseKhlifa/Image-Studio
```

`IMAGE_STUDIO_ANDROID_CERT_SHA256` 设置后，CI 会强制校验：keystore 缺失或 APK 签名证书与指纹不一致时，构建直接失败，不会发出用临时 key 签名的 APK。每次构建的签名证书指纹都会写在 `Build android apk` job 的 Summary 里。

### 3. 备份

- keystore 文件和密码至少离线备份两份，例如密码管理器加一个加密 U 盘。
- **丢失**：以后再也无法发布可覆盖安装的版本，所有 Android 用户都得再卸载重装一次。
- **泄露**：别人可以做出能覆盖安装正版的“更新包”。不要提交到仓库，不要发给任何人（包括 AI 助手），不要明文放在网盘里。

## Cloudflare R2 镜像（一次性配置）

R2 bucket 绑定自定义域名 `update.imagestudio.ink` 后，在 Cloudflare 后台 **R2 → Manage R2 API Tokens → Create API token**：

- 权限选 **Object Read & Write**，范围只勾选这一个 bucket。
- 创建后记下 **Access Key ID**、**Secret Access Key**；R2 概览页右侧有 **Account ID**。

仓库 **Settings → Secrets and variables → Actions**：

| 类型 | 名称 | 内容 |
|---|---|---|
| Secret | `R2_ACCOUNT_ID` | Cloudflare Account ID |
| Secret | `R2_ACCESS_KEY_ID` | R2 API token 的 Access Key ID |
| Secret | `R2_SECRET_ACCESS_KEY` | R2 API token 的 Secret Access Key |
| Variable（可选） | `R2_BUCKET` | bucket 名，默认 `image-studio`。bucket 名不是机密，请放在 Variables 而不是 Secrets |
| Variable（可选） | `R2_PUBLIC_BASE_URL` | 公开访问域名，默认 `https://update.imagestudio.ink` |
| Variable（可选） | `R2_KEEP_RELEASES` | R2 中保留最近几个版本，默认 `5`；设为 `0` 表示不自动清理 |

Secrets 未配置时，`Mirror release to R2` 只会给出提示，不会让发版失败。

配置完成后可以先拿已有版本试一次：Actions → **Mirror release to R2** → **Run workflow**，tag 填 `v1.3.6`。完成后访问 `https://update.imagestudio.ink/image-studio/releases/v1.3.6/SHA256SUMS.txt` 应能看到校验文件。

R2 免费额度包含 10 GB 存储，出站流量不收费。每个版本的全部安装包约 210 MB，保留 5 个版本约 1 GB。

## 更新清单签名密钥

应用内在线更新会下载一份签名过的更新清单（manifest），客户端用内置公钥验签，防止域名或 CDN 被劫持时下发恶意安装包。需要两把 ECDSA P-256 密钥：主密钥用于日常签名，备用密钥离线保存，主密钥丢失或泄露时使用。

当前密钥已于 2026-12-03 生成并配置好。只有需要轮换密钥时，才在 Git Bash 中（Git for Windows 自带 openssl）、仓库目录之外重新生成：

```bash
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out update-signing-main.pem
openssl pkey -in update-signing-main.pem -pubout -out update-signing-main.pub.pem
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out update-signing-backup.pem
openssl pkey -in update-signing-backup.pem -pubout -out update-signing-backup.pub.pem
```

- `update-signing-main.pem`：主私钥，配置为 Secret `IMAGE_STUDIO_UPDATE_SIGNING_KEY`。
- `update-signing-backup.pem`：备用私钥，只离线保存，不放进 GitHub。
- 两个 `.pub.pem`：公钥，可以公开，会内置进客户端。
- 两个私钥的保管要求与 Android keystore 相同。

## 应用内更新

### 发布时自动完成的事

release 发布后，`Mirror release to R2` 会在同步安装包之后：

1. 根据这个 release 的安装包和更新说明生成 `update-manifest.json`，用 `IMAGE_STUDIO_UPDATE_SIGNING_KEY` 签名，并用客户端内置的公钥验签一遍。
2. 上传到 `https://update.imagestudio.ink/image-studio/stable/manifest.json`（及 `.sig`），同时附加到 GitHub Release 作为兜底源。安装包先上传，清单最后替换。
3. 已发布的清单版本更高时不会被覆盖，所以给旧版本重跑同步是安全的；预发布版（prerelease）不会发布清单。
4. 按全部正式 release 重新生成版本历史 `update-changelog.json`（每个版本的标题、日期和更新说明，新的在前），同样签名并验签，上传到 `https://update.imagestudio.ink/image-studio/stable/changelog.json`（及 `.sig`），并附加到这个 release。它每次都按全部 release 重建，所以不比较新旧，直接覆盖；草稿、预发布版和不是 `X.Y.Z` 的 tag 不收录。

手动运行 `Mirror release to R2` 时，勾选 **publish_manifest** 才会发布清单和版本历史。

release 正文就是应用内“更新内容”的来源，也是「版本历史」里每个版本的说明。改了旧 release 的正文后，下次发版，或者手动运行同步并勾选 **publish_manifest** 时，版本历史会跟着更新。正文支持标题、列表、粗体 / 斜体、行内代码、代码块和链接；HTML 会原样显示为文字，图片只显示为链接。

### 客户端的行为

- 启动 1.5 秒后检查一次，之后每小时检查一次。用户可以在 **设置 → 关于与反馈 → 检查更新**（Android 为 **设置 → 应用更新**）里关闭自动检查，或手动检查。
- 自动检查遵守分批推送和“跳过此版本”；手动检查不受这两项限制。
- 一次跨了几个版本时，更新窗口按版本列出中间每个版本的说明；版本历史读不到时只显示最新版本的说明。设置里的「版本历史」列出全部正式版本。版本历史读一次在本机保留 10 分钟。
- 清单不可用时回退到 GitHub API，只能引导用户去发布页下载。
- 能在应用内安装的方式：Windows 安装版（弹出管理员权限确认后静默安装）、Windows 便携版、macOS `.app`、Linux 压缩包、Android APK。MSIX 等其他方式会引导用户去发布页下载。
- Android 下载并校验安装包后交给系统安装界面，由用户确认安装；第一次更新需要允许 Image Studio 安装应用。安装包签名与正式版不同（例如自行构建的版本）时不能覆盖安装，会提示卸载后从发布页重新安装。
- 桌面端安装后应用自动重启；Android 安装完成后由用户重新打开应用。下次启动时提示更新成功或失败。
- Windows 便携版的 `exe` 如果还是发布时的文件名（`image-studio-<版本>-windows-<架构>.exe`），更新后会改成新版本的文件名，并从新文件名重新启动一次，更新成功的提示里会写出新文件名。用户自己改过的文件名保持不变。

### 分批推送、强制更新与紧急关闭

`update-manifest build` 支持以下参数，workflow 目前都使用默认值（全量推送、不强制、不关闭）：

- `--rollout 20`：只有约 20% 的安装会在自动检查时收到更新。
- `--minimum-version 1.4.0`：低于这个版本的客户端必须更新，弹窗不提供“跳过此版本”。
- `--disable windows-installer`：某种安装方式不再应用内安装，改为引导到发布页；`--disable '*'` 关闭全部应用内安装。

需要调整时，在本地用同一批安装包重新生成清单，用主私钥签名（`sign --key-file`），再上传覆盖 R2 上的 `stable/manifest.json` 和 `.sig`。

### 本地测试

客户端只信任内置公钥，所以测试清单也要用主私钥签名；私钥不要放进仓库目录。下面以 Windows 便携版为例：

1. 用比测试版本低的版本号构建客户端，例如在 `image-studio/` 下运行 `wails build -ldflags "-X github.com/yuanhua/image-gptcodex/pkg/client.Version=1.3.9"`。
2. 再用 `1.4.0` 构建一份，作为“新版本”放进一个空目录，按 release 资产命名，例如 `image-studio-1.4.0-windows-amd64.exe`。
3. 在 `shared/updater-go/` 下生成并签名清单，然后在该目录启动本地服务：

   ```bash
   go run ./cmd/update-manifest build --assets <目录> --version 1.4.0 \
     --pub-date 2026-12-01T00:00:00Z --release-page https://github.com/RoseKhlifa/Image-Studio/releases \
     --notes-file notes.md --mirror http://127.0.0.1:8000/ --out <目录>/manifest.json
   go run ./cmd/update-manifest sign --in <目录>/manifest.json --out <目录>/manifest.json.sig --key-file <主私钥>
   python -m http.server 8000 --directory <目录>
   ```

4. 设置环境变量 `IMAGE_STUDIO_UPDATE_MANIFEST_URL=http://127.0.0.1:8000/manifest.json` 后启动第 1 步的客户端（签名文件会从同一地址加 `.sig` 读取）。清单里的下载地址和发布页只允许 https，本机地址除外，所以 `--mirror` 可以用 `http://127.0.0.1`。
5. 版本历史同理：先把 GitHub 上的 release 列表存成一个 JSON 数组，再生成并签名，然后设置 `IMAGE_STUDIO_UPDATE_CHANGELOG_URL=http://127.0.0.1:8000/changelog.json` 启动客户端：

   ```bash
   gh api --paginate "repos/RoseKhlifa/Image-Studio/releases?per_page=100" --jq '.[]' | jq -s '.' > releases.json
   go run ./cmd/update-manifest changelog --releases releases.json --out <目录>/changelog.json
   go run ./cmd/update-manifest sign --kind changelog --in <目录>/changelog.json --out <目录>/changelog.json.sig --key-file <主私钥>
   ```
