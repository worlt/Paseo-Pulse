<div align="center">
  <img src="packages/app/pulse/icon.png" alt="Paseo Pulse icon" width="128" height="128" />
  <h1>Paseo Pulse</h1>
  <p>Android向けに独立して保守されているPaseoモバイル版です。</p>
  <p><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a></p>
</div>

Paseo Pulseは、パソコンやサーバーで動作するPaseo daemonに接続し、モバイル端末からワークスペースやエージェントのセッションを確認・操作するAndroidアプリです。Pulseは専用のアプリID `dev.worlt.paseopulse` を使用します。

## ダウンロード

最新のAndroid ARM64 APKは[GitHub Releases](https://github.com/worlt/Paseo-Pulse/releases/latest)から取得できます。インストール後、利用するPaseo daemonに端末をペアリングしてください。daemonが停止中、端末がオフライン、またはAndroidがアプリを停止している場合、同期や通知が遅れることがあります。

現在のリリースは `0.21.3-pulse.23`（Android version code `23`）です。

## ソースとライセンス

このリポジトリはPaseo PulseのAndroid向けソースを含みます。Pulse配布物とPulse固有の変更はGNU Affero General Public License v3.0 only（AGPL-3.0-only）で提供されます。Paseo上流コードのApache-2.0表示と第三者コンポーネントの各ライセンスは保持されます。詳細は[LICENSE](LICENSE)と[ライセンス範囲の説明](LICENSES/README.md)を参照してください。

Paseo Pulseは独立して保守される派生版であり、Paseo公式のAndroidリリースではありません。
