# Paseo Pulse 0.21.3-pulse.20

Paseo Pulse `0.21.3-pulse.20` is an independently maintained Android build based on Paseo `0.21.3`. This release improves mobile reconnection and synchronization, adds Pulse update downloads, and replaces the remaining shared in-app Paseo mark with the Pulse brand.

## Version and compatibility

- Android application ID: `dev.worlt.paseopulse`
- Android version code: `20`
- ABI: `arm64-v8a`
- Minimum Android version: Android 10 (API 29)
- Target Android API: 36
- APK: `paseo-pulse-0.21.3-pulse.20-branding-release.apk`
- SHA-256: `9B7E57C17EC006F69D8104B676A08364BE9D8330F059764CE1CBC4C384075F56`

## Changes

- Check upstream Paseo and Pulse releases independently. Pulse checks on app open when enabled and supports manual refresh.
- Download an available Pulse APK from Settings and continue through Android's user-confirmed installer.
- Use the Pulse logo on shared in-app logo surfaces while preserving the official Paseo mark in upstream builds.
- Improve Android session activity, synchronization recovery, and background connection handling.

## Install and upgrade

Download the APK from this GitHub Release and follow Android's installation prompt. An in-place upgrade requires the same application ID and signing certificate with a higher version code. Pulse is installed separately from the official Paseo app and does not share its private app data.

Paseo Pulse is independently maintained and is not an official Paseo release. Background synchronization and notifications remain subject to Android permissions, network access, power management, and host availability.

## 简体中文

Paseo Pulse `0.21.3-pulse.20` 是基于 Paseo `0.21.3` 独立维护的 Android 版本。本版改进移动端重连与同步，加入 Pulse 更新下载，并将应用内遗漏的共享标志替换为 Pulse 品牌图案。

### 版本信息

- Android 应用包名：`dev.worlt.paseopulse`
- Android version code：`20`
- ABI：`arm64-v8a`
- 最低 Android 版本：Android 10（API 29）
- 目标 Android API：36
- APK：`paseo-pulse-0.21.3-pulse.20-branding-release.apk`
- SHA-256：`9B7E57C17EC006F69D8104B676A08364BE9D8330F059764CE1CBC4C384075F56`

### 更新内容

- Paseo 官方更新与 Pulse 更新分开检查。启用后在打开应用时检查 Pulse，也支持手动刷新。
- 在设置中下载可用的 Pulse APK，并由 Android 安装器请求用户确认。
- Pulse 构建的共享应用内标志使用 Pulse 图案，官方 Paseo 构建保留上游标志。
- 改进 Android 会话活动、同步恢复和后台连接处理。

### 安装与升级

从本 GitHub Release 下载 APK，并按 Android 安装提示继续。覆盖升级需要保持应用包名和签名证书相同，同时提高 version code。Pulse 与官方 Paseo 应用分别安装，不共享各自的私有应用数据。

Paseo Pulse 由社区独立维护，并非 Paseo 官方发布版本。后台同步与通知受 Android 权限、网络、省电策略及主机状态影响。