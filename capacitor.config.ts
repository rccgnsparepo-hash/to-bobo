import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.faratech.flick",
  appName: "Flick",
  webDir: "dist",
  backgroundColor: "#0a0a0a",
  server: {
    // Strictly serve bundled dist/ files inside the APK — never a remote browser URL
    androidScheme: "https",
    cleartext: false,
  },
  android: {
    path: "android",
    backgroundColor: "#0a0a0a",
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    LocalNotifications: { smallIcon: "ic_launcher", iconColor: "#C5E863" },
    SplashScreen: {
      backgroundColor: "#0a0a0a",
      launchAutoHide: true,
      launchShowDuration: 600,
      launchFadeOutDuration: 240,
      showSpinner: false,
      androidSplashResourceName: "splash",
      androidScaleType: "CENTER_CROP",
    },
    CapacitorUpdater: {
      // Check and download live bundles automatically without forcing a mid-session reload.
      // Flick's Update Center + idle guards queue and apply updates safely when appropriate.
      autoUpdate: "onlyDownload",
      defaultChannel: "production",
      allowSetDefaultChannel: true,
      persistDefaultChannelOnReinstall: true,
      appReadyTimeout: 10000,
      responseTimeout: 20,
      periodCheckDelay: 1800,
      autoDeleteFailed: true,
      autoDeletePrevious: true,
      resetWhenUpdate: true,
      keepUrlPathAfterReload: true,
      httpsOnly: true,
      allowHttpsToHttpRedirect: false,
      allowModifyUrl: false,
      allowModifyAppId: false,
      disableJSLogging: true,
      osLogging: true,
      // To enable end-to-end signed/encrypted live updates (v2), place your PUBLIC key here
      // and store the matching PRIVATE key ONLY in GitHub Actions secret CAPGO_PRIVATE_KEY.
      // publicKey: "-----BEGIN RSA PUBLIC KEY-----\n...\n-----END RSA PUBLIC KEY-----",
    },
  },
};

export default config;