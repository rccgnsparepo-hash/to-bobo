# Flick — Android build + closed-app push (OneSignal + FCM)

The `android/` folder is committed so GitHub Actions (or Android Studio) builds the APK directly.

## OneSignal App ID linked to this project
`050ecfbd-c43d-453d-a578-2f3ece4649ea` (see `src/config/onesignal.ts`)  
Android package: `com.faratech.flick` (aligned with Firebase project `gen-lang-client-0982710068`, app ID `1:894267205842:android:f37fa6c6c6b92fe82c250b`)

## What powers closed-app, minimized & post-reboot delivery
1. **FCM (`google-services.json`)** — REQUIRED for Android OS-level push when Flick is closed, minimized, or rebooted.
   - `android/app/google-services.json` is now committed directly in the repo (and can still be overridden at build time via the `GOOGLE_SERVICES_JSON` GitHub Actions secret).
   - In **OneSignal Dashboard → Settings → Platforms → Google Android (FCM)**, make sure the Firebase service account private key JSON for `gen-lang-client-0982710068` (`com.faratech.flick`) is uploaded.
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
