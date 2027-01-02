# Flick — Capgo OTA Live Updates Guide

Flick uses **Capgo (`@capgo/capacitor-updater` v8)** to deliver compact, delta-based live updates to the Android app (`com.faratech.flick`) without forcing users to download and reinstall the full ~71 MB APK for web/UI/feature updates.

---

## 1. Architecture Summary

| Layer | Responsibility |
| --- | --- |
| `@capgo/capacitor-updater@8.54.17` | Compatible with Flick's `@capacitor/core ^8.4.1`. Manages HTTPS bundle downloads, delta updates, channel lookup, and automatic rollback. |
| `capacitor.config.ts` | Configured with `autoUpdate: "onlyDownload"`, `defaultChannel: "production"`, `periodCheckDelay: 1800`, `httpsOnly: true`, `appReadyTimeout: 10000`, `autoDeleteFailed: true`, `autoDeletePrevious: true`, `resetWhenUpdate: true`, `keepUrlPathAfterReload: true`. |
| `src/lib/updates/capgoUpdater.ts` | Calls `notifyAppReady()` on startup, listens to `updaterEvent`, protects active calls/music/typing, handles retry backoff & deduplication, and manages channel switching. |
| `src/components/settings/AppUpdatesPanel.tsx` | **Flick Update Center** inside Settings — displays installed version, latest version, progress bar, friendly status, release notes, auto-update toggle, channel selector, and separate direct APK update card. |
| `android/.../FlickOtaManager.java` | Performs a **one-time migration cleanup** of the legacy `flick_ota` folder so Capgo exclusively owns `CAP_SERVER_PATH`. Keeps SHA-256 verified direct APK downloading/installing intact. |
| `.github/workflows/capgo-live-update.yml` | Builds `dist/`, validates `dist/index.html`, and uploads delta bundles via `@capgo/cli` using `CAPGO_TOKEN` and optional `CAPGO_PRIVATE_KEY`. |

---

## 2. Capgo Dashboard Setup (One-Time Manual Steps)

1. Create or sign in to your account at <https://capgo.app/>.
2. Add your app with the exact package/app ID: **`com.faratech.flick`** (matching `capacitor.config.ts` and `android/app/build.gradle`).
3. Create three release channels:
   - **`production`** — set as the **default** channel for all users.
   - **`testing`** — enable **Allow devices to self-assign** if you want testers to switch in Settings → Flick Update Center.
   - **`development`** — optional internal channel (also requires self-assign if switching from the app).
4. Generate an **API Key (`CAPGO_TOKEN`)** in Capgo Dashboard → Settings → API Keys (with upload permissions).
5. In your GitHub repository → Settings → Secrets and variables → Actions, add:
   - **`CAPGO_TOKEN`** (required)
   - **`CAPGO_PRIVATE_KEY`** (optional — recommended for End-to-End Encryption v2; keep the **private** key ONLY in GitHub Secrets and place the matching **public** key in `capacitor.config.ts` under `plugins.CapacitorUpdater.publicKey`, then run `npx cap sync android` and rebuild the APK).

> **Security Note:** Never prefix `CAPGO_TOKEN` or `CAPGO_PRIVATE_KEY` with `VITE_`, and never commit them to Git.

---

## 3. Enabling End-to-End Signed/Encrypted Updates (Optional, Recommended)

Using `--key-data-v2` ensures a device will only accept bundles produced by your matching private key (stronger than plain checksum verification):

```bash
# Generate an RSA keypair with Capgo CLI
npx @capgo/cli@latest key create
```

- Paste the **public key** into `capacitor.config.ts` → `plugins.CapacitorUpdater.publicKey`.
- Store the **private key** only inside GitHub Actions secret `CAPGO_PRIVATE_KEY`.
- Rebuild & distribute your next APK so the public key is shipped inside the binary.

---

## 4. The First Capgo-Enabled APK Transition

- **Existing APK users cannot receive Capgo updates automatically** until they install one APK built with `@capgo/capacitor-updater@8.54.17`.
- On first launch of that new APK, `FlickOtaManager.prepareBootBundle()` clears any old custom `flick_ota` folder once and hands full control to Capgo.
- Release signing and `applicationId "com.faratech.flick"` remain unchanged so the new APK installs cleanly over existing installations (keeping user accounts, chats, and local data intact).
- Distribute this one-time upgrade APK via your existing direct release link or Telegram channel.

---

## 5. Publishing Live Updates

### Via GitHub Actions (Recommended)
1. Go to **GitHub → Actions → Capgo Live Update Publish → Run workflow**.
2. Choose target channel (`development`, `testing`, or `production`).
3. Optionally enter a bundle version and release note comment (displayed in Flick Update Center).
4. Click **Run workflow**.

> Pushes to `release/**` automatically publish to **`testing`** only — **never** to `production`.

### Via Local CLI
```bash
export CAPGO_TOKEN="your_secret_token"
npm run build
npm run capgo:upload:testing   # or capgo:upload:dev / capgo:upload:prod
```

---

## 6. When You MUST Still Build a New APK

Capgo live updates replace the **web layer** (`dist/` — React UI, TypeScript, CSS, assets, business logic). You **must** build and distribute a new Android APK only when changing:
- Native Java/Kotlin files under `android/app/src/main/java/`
- `AndroidManifest.xml` permissions or services
- Adding/upgrading Capacitor native plugins
- Changing `capacitor.config.ts` native options (e.g., `publicKey`, `appReadyTimeout`, `defaultChannel`)
- Updating the app icon, splash screen, or `applicationId`
