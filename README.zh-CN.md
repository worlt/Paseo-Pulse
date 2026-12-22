<div align="center">
  <img src="assets/pulse-icon.png" alt="Paseo Pulse 图标" width="128" height="128" />
  <h1>Paseo Pulse</h1>
  <p><strong>基于 Paseo 独立维护的 Android 版本，专注于移动端会话、同步与通知体验。</strong></p>
  <p>
    <img alt="Android 10 及以上" src="https://img.shields.io/badge/Android-API%2029%2B-3DDC84?logo=android&logoColor=white" />
    <img alt="Android ARM64" src="https://img.shields.io/badge/ABI-arm64--v8a-007396" />
    <img alt="Paseo 核心版本 0.21.3" src="https://img.shields.io/badge/Paseo-core%200.21.3-4158D0" />
    <img alt="Paseo Pulse AGPL-3.0-only" src="https://img.shields.io/badge/Pulse-AGPL--3.0--only-blue" />
    <img alt="Paseo 上游 Apache-2.0" src="https://img.shields.io/badge/Upstream-Apache--2.0-4A90E2?logo=apache" />
    <img alt="最新发布版本" src="https://img.shields.io/github/v/release/worlt/Paseo-Pulse?label=release" />
  </p>
  <p><a href="README.zh-CN.md">简体中文</a> · <a href="README.md">English</a></p>
  <p>
    <a href="https://github.com/worlt/Paseo-Pulse/releases/latest">下载 Android APK</a> ·
    <a href="https://github.com/getpaseo/paseo">Paseo 上游项目</a>
  </p>
</div>

<hr />

## 项目介绍

Paseo Pulse 是基于 [Paseo](https://github.com/getpaseo/paseo) 源码开发和独立维护的 Android 版本，针对 Android 手机上的会话切换、时间线同步和通知处理进行了改进。Pulse 使用独立的 Android 应用包名 `dev.worlt.paseopulse`。

Paseo 的工作区和 Agent 由运行在电脑或服务器上的 Paseo daemon 管理。Pulse 是连接该主机的手机客户端。Pulse 本身不包含云端 daemon，也不提供离线推送。

## 当前版本的改进

- 优化 Android 上的会话切换和消息订阅。
- 时间线监听遇到可恢复错误时采用退避重试，改善后台恢复后的同步连续性。
- 调整通知处理，减少重复提醒，同时保留相关任务通知。
- 使用独立应用包名，因此可以与 Paseo 官方 Android 应用分别安装。两个应用不会自动共享私有应用数据。
- 分别检查 Paseo 官方版本与 Pulse 更新。启用后会在打开应用时检查 Pulse，也可在设置中手动刷新。
- 有 Pulse 新版时可在应用内下载 APK，之后由 Android 安装器请求用户确认。
- 应用内共享标志入口已使用 Pulse 专属品牌图案。

## 运行要求

- 64 位 ARM Android 设备，架构为 `arm64-v8a`。当前发布 APK 不适用于 x86 或 32 位 ARM 设备。
- Android 10（API 29）或更高版本。当前版本面向 Android API 36。
- 一台正在运行 Paseo daemon 的电脑或服务器，并通过中继或网络连接可达。
- 手机可以访问主机所需的网络。后台同步和提醒也受 Android 权限与省电策略影响。

当前版本为 `0.21.3-pulse.20`，Android version code 为 `20`，应用包名为 `dev.worlt.paseopulse`。APK 和 SHA-256 校验值见[本次 Release](https://github.com/worlt/Paseo-Pulse/releases/tag/v0.21.3-pulse.20)。

## 安装与连接

1. 打开[最新 Releases 页面](https://github.com/worlt/Paseo-Pulse/releases/latest)，下载最新版本 APK。
2. 在 Android 手机上打开 APK。如果系统询问，请允许当前来源安装应用，并按提示检查和授予所需权限。
3. 在电脑或服务器上启动 Paseo，并确认 daemon 正在运行。
4. 将手机与主机配对。在 Paseo Desktop 中打开 **Settings → 主机 → Devices → Relay**，启用 relay 后用 Pulse 扫描配对二维码。如果主机提供配对链接，也可以在 Pulse 中选择 **Paste pairing link**。
5. 如果使用直连，在 Pulse 添加主机并填写 daemon 地址和端口。使用 Tailscale 时，两台设备都需安装并登录 Tailscale，然后填写主机的 Tailscale IP 和 daemon 端口。
6. 在 Pulse 中打开已连接的主机，再进入所需工作区或会话。

Paseo relay 是可选功能，需要在主机上启用。relay 配对和 Tailscale 直连的详细说明见 Paseo 的[连接指南](https://github.com/getpaseo/paseo/blob/main/public-docs/connectivity.md)。

## 更新检查

Pulse 分别检查 Paseo 官方版本和 Pulse 自身版本。启用 Pulse 打开时检查后，会在打开应用时查询；也可以在设置中手动刷新。发现 Pulse 新版后可在应用内下载 APK，随后由 Android 安装器请求用户确认。更新检查需要网络连接，不会按日定时运行，也不承诺在后台送达。

## 通知与后台运行

Pulse 可以显示受支持的 Paseo 和插件事件通知。Android 请求通知权限时，请根据需要允许。不同 Android 版本和手机厂商使用的后台限制各不相同。省电策略、撤销的权限、强制停止应用、网络中断或 daemon 停止运行，都可能造成同步延迟或通知无法到达。

如需改善后台运行表现，可允许 Pulse 发送通知，并按设备情况调整电池优化限制。具体设置名称和效果因手机而异，这些设置也无法保证设备离线或 Android 已停止应用时仍能收到通知。

可选的 `paseo-notify` Paseo 插件可以提供受支持的 Agent 完成通知。如需此类事件，请按该插件自身说明在 Paseo 主机上安装和配置。普通主机连接与 Pulse 的基本使用不依赖此插件。

## 网络与安全说明

- 配对会建立手机与 Paseo 主机之间的信任关系。只扫描自己控制的主机所显示的二维码，或打开来自该主机的配对链接。
- 局域网直连可能使用未加密的 `ws://`。直连应限于可信网络。流量需要经过不可信网络时，请使用 Paseo relay 等受保护的连接方式，或正确配置加密连接。
- relay 流量遵循 Paseo 的中继安全模型。选择连接方式前，可阅读上游的[安全说明](https://github.com/getpaseo/paseo/blob/main/SECURITY.md)。
- 不要公开分享配对链接、登录凭据或包含主机地址的诊断文件。

## 升级与故障排查

将较新版本的 Pulse APK 安装到现有 Pulse 应用上即可升级并保留该应用的数据。Pulse 使用独立包名，不会升级或替换 Paseo 官方应用，两个应用也不会自动共享私有数据。进行重大变更前，请备份重要的主机和工作区信息。

如果主机无法连接，请确认 Paseo daemon 正在运行、手机网络可以访问主机，并检查已保存的地址、端口和密码。使用 relay 时，确认主机已启用 relay；配对邀请过期时重新配对。使用直连时，确认两台设备可以互相访问，并检查 daemon 正在配置的地址和端口监听。

如果 Pulse 进入后台后同步停止，请打开应用检查主机连接、Android 通知权限和设备电池设置。主机未产生对应事件，或手机无法连接主机及 relay 时，都不会收到相应通知。

## 从源码构建

本仓库在 `paseo/` 源码工作区中将 Pulse 作为 Android 变体维护。发布 APK 面向 ARM64。安装 Node.js/npm、上游工作区要求的 Android SDK 和 Java 版本后，可以在 PowerShell 中生成并构建 Pulse 变体：

```powershell
cd paseo
npm ci
npm run build:app-deps
cd packages/app
$env:APP_VARIANT = "pulse"
npx expo prebuild --platform android --no-install
cd android
.\gradlew assembleRelease --no-daemon --max-workers=2 -PreactNativeArchitectures=arm64-v8a
```

APK 输出在 `paseo/packages/app/android/app/build/outputs/apk/release/` 下。该源码构建用于本地测试，不包含正式发布 APK 使用的私有签名密钥，因此 Android 可能拒绝将它覆盖安装到公开发布版上。兼容覆盖升级必须使用相同应用包名和签名证书，并提高 version code。上游的 `npm run build:apk:arm64` 命令构建的是 Paseo `production` 变体（包名 `sh.paseo`），不是 Pulse。构建前请阅读 [Paseo Android 构建文档](https://github.com/getpaseo/paseo/blob/main/docs/android.md)，并核对当前 `pulse/` 配置。

## 许可证

Paseo Pulse 发行版及 Pulse 专属贡献采用 **GNU Affero General Public License v3.0 only（AGPL-3.0-only）**。许可全文见 [`LICENSE`](LICENSE)，许可范围及版权说明见[许可证说明](LICENSES/README.md)。本仓库包含 Paseo 上游代码，其原有 Apache-2.0 许可及版权声明保存在 [`LICENSES/PASEO-APACHE-2.0.txt`](LICENSES/PASEO-APACHE-2.0.txt)。第三方组件继续遵循各自许可证。

Paseo Pulse 由社区独立维护，不是 Paseo 官方发布版本。
