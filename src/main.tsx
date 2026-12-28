import "./styles.css";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { registerAppSW } from "./pwa/registerSW";
import { initThemeMode } from "./lib/themeMode";
import { isNativePlatform } from "./lib/native/platform";
import { initOneSignal } from "./lib/native/onesignal";

initThemeMode();

// Initialize OneSignal Capacitor listeners once at startup (Android native SDK
// already initializes earlier in FlickApplication.onCreate()).
if (isNativePlatform()) {
  void initOneSignal();
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// PWA service-worker registration (production only, guarded against previews).
void registerAppSW();