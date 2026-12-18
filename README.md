<div align="center">
  <img src="assets/pulse-icon.png" alt="Paseo Pulse icon" width="128" />
  <h1>Paseo Pulse</h1>
  <p><strong>为 Paseo 带来更适合 Android 的移动体验<br />An Android-focused mobile experience for Paseo</strong></p>
  <p>
    <img alt="Android" src="https://img.shields.io/badge/Android-ARM64-3DDC84?logo=android&logoColor=white" />
    <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white" />
    <img alt="Kotlin" src="https://img.shields.io/badge/Kotlin-7F52FF?logo=kotlin&logoColor=white" />
    <img alt="Latest release" src="https://img.shields.io/github/v/release/worlt/Paseo-Pulse?label=release" />
  </p>
  <p><a href="#中文">中文</a> · <a href="#english">English</a></p>
  <p>
    <a href="https://github.com/worlt/Paseo-Pulse/releases/latest">下载 Android APK · Download APK</a> ·
    <a href="https://github.com/worlt/Paseo-Pulse/tree/main">源码 · Source code</a> ·
    <a href="https://github.com/getpaseo/paseo">Paseo 上游项目 · Paseo upstream</a>
  </p>
</div>

<a id="中文"></a>
## 中文

Paseo Pulse 是基于 Paseo 开发、独立维护的 Android 增强版本，重点改善移动端会话切换、后台时间线恢复和通知处理。它使用独立的 Android 应用标识与 Paseo Pulse 品牌。

### 主要改进

- 优化 Android 上的会话切换与消息订阅。
- 时间线观察遇到可恢复错误时自动重试，改善后台恢复后的同步表现。
- 调整内置提醒与插件通知的处理，减少重复通知并保留相关任务提醒。
- 使用独立应用标识 `dev.worlt.paseopulse`，可与 Paseo 官方应用区分。

### 下载与使用

从 [Releases](https://github.com/worlt/Paseo-Pulse/releases/latest) 下载 APK。当前发布包面向 ARM64 Android 设备。安装或升级前请核对版本兼容性，并备份重要数据。

Paseo Pulse 与 Paseo 官方团队相互独立。Android 后台策略受系统版本、设备厂商、省电设置和网络状态影响。应用进程被系统暂停、网络中断或缺少所需权限时，后台同步和通知送达可能延迟或无法完成。本项目不承诺离线推送。

局域网直连可能使用未加密的 `ws://`。请优先使用可信网络和 `wss://`，避免在不可信网络上传输敏感信息。

<a id="english"></a>
## English

Paseo Pulse is an independently maintained Android enhancement based on Paseo. It focuses on mobile session switching, background timeline recovery, and notification handling. It uses a dedicated Android application ID and Paseo Pulse branding.

### Highlights

- Improves session switching and message subscriptions on Android.
- Retries recoverable timeline observation failures to improve synchronization after background recovery.
- Refines handling of built-in reminders and plugin notifications to reduce duplicates while keeping relevant task alerts.
- Uses the dedicated application ID `dev.worlt.paseopulse`, separate from the official Paseo app.

### Download and use

Download the APK from [Releases](https://github.com/worlt/Paseo-Pulse/releases/latest). The current package targets ARM64 Android devices. Check version compatibility and back up important data before installing or upgrading.

Paseo Pulse is independent of the official Paseo team. Android background behavior depends on the OS version, device vendor, power settings, and network conditions. Background synchronization and notification delivery may be delayed or unavailable when Android suspends the app, the network is interrupted, or required permissions are missing. Offline push delivery is not provided.

Direct LAN connections may use unencrypted `ws://`. Prefer trusted networks and `wss://`, and avoid sending sensitive information over untrusted networks.