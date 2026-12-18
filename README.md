<div align="center">
  <img src="assets/pulse-icon.png" alt="Paseo Pulse icon" width="128" />
  <h1>Paseo Pulse</h1>
  <p><strong>为 Paseo 增强 Android 移动体验<br />An Android companion enhancement for Paseo</strong></p>
  <p>
    <img alt="Android ARM64" src="https://img.shields.io/badge/Android-ARM64-3DDC84?logo=android&logoColor=white" />
    <img alt="Unofficial project" src="https://img.shields.io/badge/status-unofficial-orange" />
    <img alt="Android APK" src="https://img.shields.io/badge/Android-APK-blue" />
  </p>
  <p><a href="#中文">简体中文</a> · <a href="#english">English</a></p>
  <p>
    <a href="https://github.com/worlt/Paseo-Pulse/releases/latest">下载 APK · Download APK</a> ·
    <a href="https://github.com/worlt/Paseo-Pulse/tree/v0.21.3-pulse.16/packages/app">源码 · Source</a> ·
    <a href="https://github.com/getpaseo/paseo">Paseo 官方项目 · Official Paseo project</a> ·
    <a href="https://github.com/worlt/paseo-notify">Paseo Notify</a>
  </p>
</div>

## 中文

Paseo Pulse 是基于 Paseo 官方客户端的个人 Android 增强版，为手机使用补充后台行为、通知和独立品牌界面。它与 Paseo 官方团队无隶属关系，也不替代电脑端 Paseo。

本项目与 [Paseo Notify](https://github.com/worlt/paseo-notify) 分别维护。Pulse 提供 Android 端增强，Notify 提供 Agent 任务提醒与通知记录，两者需分别安装和配置。

### 使用前请了解

- 正式 APK 与版本说明发布在 [GitHub Releases](https://github.com/worlt/Paseo-Pulse/releases/latest)。安装和更新需要手动操作，应用不提供自动更新。
- Android 后台运行、厂商省电策略和通知投递效果取决于设备及系统配置，需在目标设备上验证。
- 局域网直连可能使用未加密的 `ws://`。可用时请优先配置可信的 `wss://`，避免在不可信网络中传输敏感内容。
- Paseo 官方源码位于独立的 `paseo/` 仓库，不会自动包含在本仓库中。
- 安装前请确认版本兼容性并备份重要资料。请勿公开签名密钥、设备配对信息、私密日志或本地数据。

## English

Paseo Pulse is a personal Android enhancement built on the official Paseo client. It adds mobile-oriented background behavior, notifications, and its own product branding. It is independent of the Paseo team and does not replace the desktop app.

[Paseo Notify](https://github.com/worlt/paseo-notify) is maintained separately. Pulse provides Android-side enhancements, while Notify adds Agent task notifications and notification history. Install and configure them separately.

### Before you use it

- The signed APK and release notes are published on [GitHub Releases](https://github.com/worlt/Paseo-Pulse/releases/latest). Installation and updates are manual. The app does not provide automatic updates.
- Android background execution, vendor power management, and notification delivery depend on the device and system configuration and require testing on the target device.
- Direct LAN connections may use unencrypted `ws://`. Prefer trusted `wss://` when available, and avoid sending sensitive data over untrusted networks.
- The official Paseo source is kept in the separate `paseo/` repository and is not included here.
- Check version compatibility and back up important data before installing. Do not publish signing keys, device pairing details, private logs, or local data.
