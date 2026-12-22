<div align="center">
  <img src="assets/pulse-icon.png" alt="Paseo Pulse icon" width="128" height="128" />
  <h1>Paseo Pulse</h1>
  <p><strong>An independently maintained Android build of Paseo, focused on mobile sessions, synchronization, and notifications.</strong></p>
  <p>
    <img alt="Android API 29 and later" src="https://img.shields.io/badge/Android-API%2029%2B-3DDC84?logo=android&logoColor=white" />
    <img alt="Android ARM64" src="https://img.shields.io/badge/ABI-arm64--v8a-007396" />
    <img alt="Paseo core 0.21.3" src="https://img.shields.io/badge/Paseo-core%200.21.3-4158D0" />
    <img alt="Paseo Pulse AGPL-3.0-only" src="https://img.shields.io/badge/Pulse-AGPL--3.0--only-blue" />
    <img alt="Paseo upstream Apache-2.0" src="https://img.shields.io/badge/Upstream-Apache--2.0-4A90E2?logo=apache" />
    <img alt="Latest release" src="https://img.shields.io/github/v/release/worlt/Paseo-Pulse?label=release" />
  </p>
  <p><a href="README.zh-CN.md">简体中文</a> · <a href="README.md">English</a></p>
  <p>
    <a href="https://github.com/worlt/Paseo-Pulse/releases/latest">Download Android APK</a> ·
    <a href="https://github.com/getpaseo/paseo">Upstream Paseo project</a>
  </p>
</div>

<hr />

## Overview

Paseo Pulse is a community-maintained Android variant based on the [Paseo](https://github.com/getpaseo/paseo) project. It keeps Paseo's mobile client and adds Android-specific changes for session switching, timeline synchronization, and notification handling. Pulse is distributed as a separate app with its own Android application ID, `dev.worlt.paseopulse`.

Paseo connects to a Paseo daemon running on a computer or server. The daemon hosts your workspaces and agents. Pulse is the mobile client used to view and interact with that host. Pulse does not include a cloud-hosted daemon, and it does not provide offline push delivery.

## What this version includes

- Android session-switching and message-subscription improvements.
- Backoff retries when timeline observation encounters recoverable failures.
- Notification handling that reduces duplicate alerts while preserving relevant task notifications.
- A distinct Pulse package identity, so Pulse can be installed separately from the official Paseo Android app. The apps do not share private app data.
- Separate checks for official Paseo updates and Pulse releases. Pulse checks on app open when enabled and can also be refreshed manually.
- A confirmed in-app download flow for newer Pulse APKs. Android still requires the user to approve installation.
- A Pulse-specific brand mark throughout the app, including shared in-app logo surfaces.

## Requirements

- An Android device with a 64-bit ARM processor (`arm64-v8a`). The published APK is not for x86 or 32-bit ARM devices.
- Android 10 (API 29) or later. The current release targets Android API 36.
- A running Paseo daemon on a computer or server, reachable through the relay or a network connection.
- Network access between the phone and the daemon. Background synchronization and alerts also depend on Android permissions and power-management settings.

The current release is `0.21.3-pulse.20` with Android version code `20`. Its application ID is `dev.worlt.paseopulse`. The ARM64 APK and SHA-256 checksum are listed on the [v20 release page](https://github.com/worlt/Paseo-Pulse/releases/tag/v0.21.3-pulse.20).

## Install and connect

1. Open [Releases](https://github.com/worlt/Paseo-Pulse/releases/latest) and download the APK for the latest version.
2. On Android, allow installation from the source used to open the APK if Android asks, then install it. Review the requested permissions when prompted.
3. Start Paseo on your computer or server and make sure its daemon is running.
4. Pair the phone with that host. In Paseo Desktop, open **Settings → your host → Devices → Relay**, enable the relay, and scan its pairing QR code with Pulse. You can also use **Paste pairing link** in Pulse when the host provides a pairing link.
5. If you use a direct connection instead, add the host in Pulse and enter the daemon address and port. For a Tailscale connection, install and sign in to Tailscale on both devices, then use the host machine's Tailscale IP and the daemon port.
6. Open the host in Pulse and select a workspace or session.

The Paseo relay is optional and must be enabled on the host. Paseo documents relay pairing and direct Tailscale connections in its [connectivity guide](https://github.com/getpaseo/paseo/blob/main/public-docs/connectivity.md).

## Update checks

Pulse checks for official Paseo releases and Pulse releases independently. When the Pulse app-open check is enabled, it runs when the app opens. You can also check manually from Settings. Available Pulse APKs can be downloaded from the app, then Android asks you to confirm installation. Update checks need network access and do not run on a daily timer or promise background delivery.

## Notifications and background behavior

Pulse can show Android notifications for supported Paseo and plugin events. Grant notification permission when Android requests it. Android versions and manufacturers apply different background restrictions. Battery optimization, revoked permissions, force-stopping the app, lost network access, or a stopped daemon can delay synchronization or prevent notifications from arriving.

For more reliable background activity, allow notifications and, where appropriate, permit Pulse to run without restrictive battery optimization. The exact setting name and its effect vary by device. These steps cannot guarantee delivery while the device is offline or Android has stopped the app.

The optional `paseo-notify` Paseo plugin can provide supported agent-completion notifications. Install and configure it on the Paseo host according to that plugin's instructions if you need those events. Pulse does not require this plugin for ordinary host connections or app use.

## Network and security notes

- Pairing establishes a trusted relationship with a Paseo host. Only scan a pairing code or open a pairing link from a host you control.
- Direct local-network connections may use `ws://` without transport encryption. Use direct connections only on networks you trust. For traffic that crosses an untrusted network, use a protected route such as the Paseo relay or a properly configured encrypted connection.
- Relay traffic uses Paseo's relay security model. Review the [upstream security documentation](https://github.com/getpaseo/paseo/blob/main/SECURITY.md) when choosing a connection method.
- Do not publish pairing links, credentials, or diagnostic files that contain host addresses.

## Upgrade and troubleshooting

Install a newer Pulse APK over the existing Pulse installation to upgrade while retaining its app data. Because Pulse has its own application ID, installing it does not upgrade or replace the official Paseo app, and the two apps do not automatically share private app data. Back up important host and workspace information before major changes.

If a host does not connect, confirm that the Paseo daemon is running, the phone has network access to it, and the saved address, port, and password are correct. For relay connections, confirm that relay is enabled on the host and pair the device again if the pairing invitation has expired. For direct connections, confirm that both devices can reach one another and that the daemon is listening on the configured address and port.

If synchronization stops after Pulse is in the background, open the app and check the host connection, Android notification permission, and the device's battery settings. Notifications cannot arrive when the host cannot produce the event or the phone has no connection to the host or relay.

## Build from source

Pulse is maintained in this repository as an Android variant in the Paseo source checkout at `paseo/`. The published APK is built for ARM64. With Node.js/npm, the required Android SDK, and the Java version specified by the upstream checkout installed, a developer can generate and build the Pulse variant from PowerShell:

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

The APK is written under `paseo/packages/app/android/app/build/outputs/apk/release/`. This is a source build for local testing. It does not contain the private signing key used for the published APK, so Android may refuse to install it over the published app. A compatible upgrade must use the same application ID and signing certificate, with a higher version code. The upstream `npm run build:apk:arm64` command builds Paseo's `production` variant (`sh.paseo`), not Pulse. See [Paseo Android build documentation](https://github.com/getpaseo/paseo/blob/main/docs/android.md) and review the current `pulse/` configuration before building.

## License

The Paseo Pulse distribution and Pulse-specific contributions are licensed under the **GNU Affero General Public License v3.0 only (AGPL-3.0-only)**. See [`LICENSE`](LICENSE) and the [license scope and notices](LICENSES/README.md). This repository includes code from the Paseo upstream project, whose original Apache-2.0 license and notices are preserved in [`LICENSES/PASEO-APACHE-2.0.txt`](LICENSES/PASEO-APACHE-2.0.txt). Third-party components retain their respective licenses.

Paseo Pulse is independently maintained and is not an official release of the Paseo project.
