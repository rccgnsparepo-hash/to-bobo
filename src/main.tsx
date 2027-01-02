import "./styles.css";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { registerAppSW } from "./pwa/registerSW";
import { initThemeMode } from "./lib/themeMode";
import { isNativePlatform } from "./lib/native/platform";
import { initOneSignal } from "./lib/native/onesignal";
import { initCapgoUpdater, notifyCapgoAppReadyEarly } from "./lib/updates/capgoUpdater";

initThemeMode();

// CRITICAL Capgo rollback guard: notify native plugin as early as possible on startup
// before network calls or heavy initialization.
if (isNativePlatform()) {
  notifyCapgoAppReadyEarly();
  void initOneSignal();
  initCapgoUpdater();
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// PWA service-worker registration (production only, guarded against previews).
void registerAppSW();