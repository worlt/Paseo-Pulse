# Paseo Pulse 0.21.3-pulse.23

Android version code 23 · ARM64 only · application ID `dev.worlt.paseopulse`

This release improves Pulse's in-app update flow.

- Shows connection state, download size, and progress in a shared update dialog.
- Allows the download to be hidden, cancelled, or retried.
- Shows download progress in Android notifications when notifications are allowed. The in-app progress stays available without notification access.
- Keeps the download state shared between the automatic update prompt and About.
- Retries a connection interrupted before transfer, then uses GitHub's API URL for the same pinned release asset. Certificate failures do not bypass or relax TLS verification.
- Gives specific official and Pulse release-check errors. “What's new” still reads the upstream changelog separately.
- Checks the downloaded asset size before handing it to Android. Android still asks the user to confirm installation.

The existing application ID and release certificate are retained. Updating over an installed Pulse keeps its app data.

APK size: 137,281,110 bytes

SHA-256: `66BD6265998D50004A8C6FEDBB0E96724A2531A4B562EB403A49A8A53667F05A`

Notification visibility depends on Android's notification permission and channel settings. If notifications are disabled, progress remains visible in the app.
