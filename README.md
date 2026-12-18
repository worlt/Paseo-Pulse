<div align="center">
  <img src="assets/pulse-icon.png" alt="Paseo Pulse icon" width="128" />
  <h1>Paseo Pulse</h1>
  <p><strong>为 Android 增强 Paseo 移动体验 · An Android companion enhancement for Paseo</strong></p>
  <p>
    <img alt="Android ARM64" src="https://img.shields.io/badge/Android-ARM64-3DDC84?logo=android&logoColor=white" />
    <img alt="Unofficial" src="https://img.shields.io/badge/status-unofficial-orange" />
  </p>
</div>

**中文** | [English](#english)

## 中文

Paseo Pulse 是基于 Paseo 官方客户端的个人 Android 增强版，面向 Android 手机。它保留 Paseo 的连接与会话体验，并针对移动使用补充后台行为、通知和品牌界面。它不是 Paseo 官方产品，也不替代电脑端 Paseo。

与 [Paseo Notify](https://github.com/worlt/paseo-notify) 搭配使用体验更完整。Pulse 提供 Android 端增强，Notify 提供 Paseo Agent 任务提醒与通知记录。两者由独立项目维护，需分别安装和配置。

### 项目状态与使用

本仓库说明项目与源码。它不提供 APK 下载或自动更新服务。请先阅读 [当前进度与限制](HANDOFF.md)、[开发约定](AGENTS.md) 和 [更新说明](docs/updates.md)。本项目适合有经验的 Paseo 用户测试，安装前请确认版本兼容性并备份重要资料。

### 重要限制

- 这是非官方个人项目，与 Paseo 官方团队无隶属关系。
- Android 后台、厂商省电策略和推送投递效果受设备及系统配置影响，需在目标设备上验证。
- Paseo 官方源码位于独立的 `paseo/` 仓库，本仓库不会自动包含它。
- 请勿公开签名密钥、设备配对信息、私密日志或本地数据。

## English

Paseo Pulse is a personal Android enhancement built on the official Paseo client. It keeps Paseo's connection and session experience while adding mobile-oriented background behavior, notifications, and product branding. It is unofficial and does not replace the desktop Paseo app.

For a more complete setup, pair it with [Paseo Notify](https://github.com/worlt/paseo-notify). Pulse provides Android-side enhancements, while Notify adds Paseo Agent task notifications and notification history. They are maintained as separate projects and must be installed and configured separately.

### Status and use

This page describes the project and its limitations. The public repository currently contains only this bilingual overview and the project icon. It does not include application source, APKs, or development records. This project is intended for experienced Paseo users to evaluate. Check compatibility and back up important data before installing a build.

### Important limitations

- This is an unofficial personal project and is not affiliated with the Paseo team.
- Android background execution, vendor power management, and push delivery depend on the device and system configuration and require device testing.
- The official Paseo source is kept in a separate `paseo/` repository and is not automatically included here.
- Do not publish signing keys, device pairing information, private logs, or local data.
