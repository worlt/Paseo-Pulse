# Paseo Pulse 0.21.3-pulse.22

Paseo Pulse `0.21.3-pulse.22` is an independently maintained Android build based on Paseo `0.21.3`.

## Version and compatibility

- Android application ID: `dev.worlt.paseopulse`
- Android version code: `22`
- ABI: `arm64-v8a`
- Minimum Android version: Android 10 (API 29)
- Target Android API: 36
- APK: `paseo-pulse-0.21.3-pulse.22-live-release.apk`
- SHA-256: `C4000314E0253F635E139DF9A64FECA643F1C869E246125BDBD8248C8F06F725`

## Changes

- Improves foreground recovery by reusing a continuously subscribed chat when the connection and cursor remain valid.
- Applies queued timeline rows before deciding whether a new read is needed after returning from the background.
- Avoids duplicate freshness checks during quick returns while still rechecking stale or disconnected sessions.
- Keeps the existing Pulse background and notification behavior unchanged.

A real ARM64 device with an existing Pulse installation was used for verification. The app retained its data, pairing, resident mode, and system power settings. Lock-screen completion notification delivery and notification tap navigation were verified. No additional paid task was created for this release.

## Install and upgrade

Download the APK from this GitHub Release and follow Android's installation prompt. An in-place upgrade requires the same application ID and signing certificate with a higher version code. Pulse is installed separately from the official Paseo app and does not share its private app data.

Background synchronization and notifications remain subject to Android permissions, network access, power management, vendor behavior, and host availability. Offline delivery, deep sleep behavior, and long-term battery impact were not established by this release verification.

## 简体中文

Paseo Pulse `0.21.3-pulse.22` 是基于 Paseo `0.21.3` 独立维护的 Android 版本。

### 版本信息

- Android 应用包名：`dev.worlt.paseopulse`
- Android version code：`22`
- 架构：`arm64-v8a`
- 最低 Android 版本：Android 10（API 29）
- 目标 Android API：36
- APK：`paseo-pulse-0.21.3-pulse.22-live-release.apk`
- SHA-256：`C4000314E0253F635E139DF9A64FECA643F1C869E246125BDBD8248C8F06F725`

### 本版改进

- 连接和游标仍有效时，回到应用会复用持续订阅的聊天，减少重复恢复请求。
- 从后台回来时先应用已经排队的时间线消息，再决定是否需要新读取。
- 短时间快速切回时避免重复 freshness 检查，失效或断开的会话仍会重新核对。
- 保持现有 Pulse 后台和通知行为不变。

已在一台 ARM64 真机上验证。应用数据、配对、常驻模式和系统省电设置均保留。已验证锁屏期间完成通知到达以及点击通知后跳转到正确会话。本次发布没有创建额外付费任务。

### 安装与升级

从本次 GitHub Release 下载 APK，并按 Android 安装器提示操作。覆盖升级需要相同的应用包名和签名证书，并使用更高的 version code。Pulse 与官方 Paseo 应用独立安装，不共享私有应用数据。

后台同步和通知仍受 Android 权限、网络、省电策略、厂商行为及主机可用性影响。本次发布没有确立离线送达、深度休眠行为或长期耗电表现。
