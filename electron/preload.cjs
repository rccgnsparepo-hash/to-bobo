const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  isElectron: true,
  platform: process.platform,
  showNotification: (payload) => {
    ipcRenderer.send("show-notification", payload);
  },
  flashFrame: () => {
    ipcRenderer.send("flash-frame");
  },
  hideMainWindow: () => {
    ipcRenderer.send("app:hide");
  },
  showMainWindow: () => {
    ipcRenderer.send("app:show");
  },
  setBadgeCount: (count) => {
    ipcRenderer.send("set-badge-count", count);
  },
  syncMusicPlayback: (payload) => {
    ipcRenderer.send("sync-music-playback", payload);
  },
  onNavigate: (callback) => {
    const handler = (_event, targetUrl) => {
      callback(targetUrl);
    };
    ipcRenderer.on("navigate-to", handler);
    return () => ipcRenderer.removeListener("navigate-to", handler);
  },
  getWindowState: () => ipcRenderer.invoke("get-window-state"),
  checkForUpdates: () => ipcRenderer.invoke("check-for-updates"),
  applyHotUpdate: () => ipcRenderer.invoke("apply-hot-update"),
  getAppVersion: () => ipcRenderer.invoke("get-app-version"),
});

// Forward navigate-to events directly to window custom event for React Router
ipcRenderer.on("navigate-to", (_event, targetUrl) => {
  window.dispatchEvent(
    new CustomEvent("flick:push-navigate", {
      detail: { url: targetUrl },
    })
  );
});

// Forward window focus/blur events from Electron native shell
ipcRenderer.on("window-focus-change", (_event, focused) => {
  window.dispatchEvent(
    new CustomEvent("flick:electron-focus", {
      detail: { focused: Boolean(focused) },
    })
  );
});

// Forward system resume events for reconnect notifications
ipcRenderer.on("system-resume", () => {
  window.dispatchEvent(new CustomEvent("flick:system-resume"));
});

// Forward system background events for typing:stop and chat:close
ipcRenderer.on("system-background", () => {
  window.dispatchEvent(new CustomEvent("flick:platform-background"));
});

// Forward native desktop tray/media playback commands to Flick Music player
ipcRenderer.on("flick-music-action", (_event, detail) => {
  window.dispatchEvent(
    new CustomEvent("flick:native-music-action", {
      detail: detail || {},
    })
  );
});

