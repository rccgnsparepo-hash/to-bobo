import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.faratech.faraflick",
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
    PushNotifications: { presentationOptions: ["badge", "sound", "alert"] },
    LocalNotifications: { smallIcon: "ic_launcher", iconColor: "#C5E863" },
  },
};

export default config;