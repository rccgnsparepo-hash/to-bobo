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
  },
};

export default config;