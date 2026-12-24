# Flick — Android build + closed-app push (OneSignal + FCM)

The `android/` folder is committed so GitHub Actions (or Android Studio) builds the APK directly.

## OneSignal App ID linked to this project
`050ecfbd-c43d-453d-a578-2f3ece4649ea` (see `src/config/onesignal.ts`)  
Android package: `com.faratech.faraflick`

## What powers closed-app, minimized & post-reboot delivery
1. **FCM (`google-services.json`)** — REQUIRED for Android OS-level push when Flick is closed, minimized, or rebooted.
   - Because `android/app/google-services.json` is gitignored, store its contents (raw JSON or base64) in GitHub Actions secret **`GOOGLE_SERVICES_JSON`**. Both `android-build.yml`, `android.yml`, and `release.yml` automatically write `android/app/google-services.json` during the APK build.
   - In **OneSignal Dashboard → Settings → Platforms → Google Android (FCM)**, make sure the Firebase service account private key JSON for `com.faratech.faraflick` is uploaded.
2. **Supabase Edge Function secrets**
   - `ONESIGNAL_APP_ID`: `050ecfbd-c43d-453d-a578-2f3ece4649ea` (also defaulted in code)
   - `ONESIGNAL_REST_API_KEY`: supports both legacy REST keys (`Basic`) and modern `os_v2_app_...` keys (`Key`).
   - Deploy both Edge Functions:
     - `supabase functions deploy notify`
     - `supabase functions deploy news-wire-push`
3. **Background News Wire**
   - Schedule `news-wire-push` every 15 minutes (via Supabase Cron / `pg_cron` or external scheduler hitting `POST /functions/v1/news-wire-push`) so Sports, Nigeria Local, and Tech headlines push to Android even when Flick is closed.
4. **Deep Links (`flick://...`)**
   - `notify` and `news-wire-push` now send `flick://<route>` and `existing_android_channel_id` (matching the local channels created by `src/lib/native/channels.ts`).
   - Cold-start taps are queued in `src/lib/native/deepLink.ts` and drained automatically once React Router mounts in `AppShell`.
