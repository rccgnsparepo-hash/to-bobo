const { app, BrowserWindow, ipcMain, Notification, protocol, net, shell, powerMonitor, session, Tray, Menu } = require("electron");
const path = require("path");
const url = require("url");
const fs = require("fs");

const APP_ID = "com.faratech.faraflick";

// Set Application User Model ID for Windows 10/11 Action Center & Toast Notifications
if (process.platform === "win32") {
  app.setAppUserModelId(APP_ID);
}

// Configure automatic launch on Windows startup
try {
  app.setLoginItemSettings({
    openAtLogin: true,
    openAsHidden: true,
    name: "Flick",
  });
} catch (err) {
  console.warn("[Electron] Startup setting warning:", err);
}

// Register custom scheme privilege before app is ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      allowServiceWorkers: true,
    },
  },
]);

let mainWindow = null;
let tray = null;
let isQuitting = false;
let currentUnreadCount = 0;
let currentMusicState = null;
const activeNotifications = new Map();

// Ensure only one desktop instance runs so notification clicks always focus the active window
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function sendMusicAction(action) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("flick-music-action", { action });
  }
}

function updateTrayTooltip() {
  if (!tray) return;
  const parts = [];
  if (currentMusicState && currentMusicState.title) {
    const icon = currentMusicState.isPlaying ? "▶" : "⏸";
    parts.push(`${icon} ${currentMusicState.title}${currentMusicState.artist ? ` — ${currentMusicState.artist}` : ""}`);
  }
  if (currentUnreadCount > 0) {
    parts.push(`Flick (${currentUnreadCount} unread)`);
  } else if (parts.length === 0) {
    parts.push("Flick - Modern Social, Stories & Chat");
  } else {
    parts.push("Flick");
  }
  tray.setToolTip(parts.join(" · "));
}

function rebuildTrayMenu() {
  if (!tray) return;

  const musicItems = currentMusicState && currentMusicState.title
    ? [
        {
          label: `${currentMusicState.isPlaying ? "▶ Now Playing" : "⏸ Paused"}: ${currentMusicState.title.slice(0, 36)}`,
          enabled: false,
        },
        {
          label: currentMusicState.isPlaying ? "Pause" : "Play",
          click: () => sendMusicAction(currentMusicState.isPlaying ? "pause" : "play"),
        },
        {
          label: "Previous Track",
          click: () => sendMusicAction("previous"),
        },
        {
          label: "Next Track",
          click: () => sendMusicAction("next"),
        },
        {
          label: "Shuffle",
          type: "checkbox",
          checked: Boolean(currentMusicState.shuffle),
          click: () => sendMusicAction("shuffle"),
        },
        {
          label: "Stop Music",
          click: () => sendMusicAction("stop"),
        },
        { type: "separator" },
      ]
    : [];

  const contextMenu = Menu.buildFromTemplate([
    ...musicItems,
    {
      label: "Open Flick",
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: "Direct Messages & Chats",
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
          mainWindow.webContents.send("navigate-to", "/messages");
        }
      },
    },
    { type: "separator" },
    {
      label: "Launch at Windows Startup",
      type: "checkbox",
      checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => {
        app.setLoginItemSettings({
          openAtLogin: item.checked,
          openAsHidden: true,
          name: "Flick",
        });
      },
    },
    { type: "separator" },
    {
      label: "Quit Flick",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
  updateTrayTooltip();
}

function createTray() {
  if (tray) return;
  const iconPath = path.join(__dirname, "../public/icon-512.png");
  if (!fs.existsSync(iconPath)) {
    console.warn("[Electron] Tray icon missing at:", iconPath);
    return;
  }
  tray = new Tray(iconPath);
  rebuildTrayMenu();

  tray.on("double-click", () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
  tray.on("click", () => {
    if (mainWindow) {
      if (mainWindow.isVisible()) {
        mainWindow.focus();
      } else {
        mainWindow.show();
        mainWindow.focus();
      }
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 840,
    minWidth: 420,
    minHeight: 600,
    title: "Flick",
    backgroundColor: "#0a0a0a",
    icon: path.join(__dirname, "../public/icon-512.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      backgroundThrottling: false,
    },
    autoHideMenuBar: true,
    show: false,
  });

  mainWindow.once("ready-to-show", () => {
    // If launched with --hidden argument, stay in tray
    const startHidden = process.argv.includes("--hidden");
    if (mainWindow && !startHidden) {
      mainWindow.show();
    }
  });

  mainWindow.on("minimize", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("system-background");
    }
  });

  mainWindow.on("restore", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("system-resume");
    }
  });

  mainWindow.on("hide", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("system-background");
    }
  });

  mainWindow.on("show", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("system-resume");
    }
  });

  mainWindow.on("focus", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.flashFrame(false);
      mainWindow.webContents.send("window-focus-change", true);
    }
  });

  mainWindow.on("blur", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("window-focus-change", false);
    }
  });

  // Minimize to System Tray when user clicks the Close (X) button
  mainWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
      if (Notification.isSupported() && process.platform === "win32") {
        new Notification({
          title: "Flick is still running",
          body: "Flick is minimized to the system tray and will notify you of new Flicks.",
          icon: path.join(__dirname, "../public/icon-512.png"),
          silent: true,
        }).show();
      }
    }
  });

  // Handle external link clicks securely
  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (targetUrl.startsWith("http:") || targetUrl.startsWith("https:")) {
      shell.openExternal(targetUrl);
    }
    return { action: "deny" };
  });

  // Auto-Updating URL Loader:
  // Loads latest release from itzflick.vercel.app with instant local offline fallback
  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  const REMOTE_APP_URL = "https://itzflick.vercel.app";

  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    // Check if live cloud stream is reachable; fallback to packaged offline bundle
    net
      .fetch(REMOTE_APP_URL + "/version.json", { method: "HEAD" })
      .then((res) => {
        if (res.ok && mainWindow) {
          mainWindow.loadURL(REMOTE_APP_URL);
        } else if (mainWindow) {
          mainWindow.loadURL("app://localhost/index.html");
        }
      })
      .catch(() => {
        if (mainWindow) {
          mainWindow.loadURL("app://localhost/index.html");
        }
      });
  }
}

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  // Protocol handler for app:// to serve local files correctly with SPA routing fallback
  const distDir = path.join(__dirname, "../dist");

  protocol.handle("app", (request) => {
    const parsed = new URL(request.url);
    let filePath = path.normalize(path.join(distDir, parsed.pathname));

    // Security check: ensure path stays strictly inside dist directory
    const relativePath = path.relative(distDir, filePath);
    if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
      return new Response("Forbidden", { status: 403 });
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(distDir, "index.html");
    }

    return net.fetch(url.pathToFileURL(filePath).toString());
  });

  createWindow();
  createTray();

  // Explicitly grant microphone, camera, and notification permissions
  if (session && session.defaultSession) {
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
      const allowed = ["media", "audioCapture", "mediaKeySystem", "notifications"];
      if (allowed.includes(permission)) {
        return callback(true);
      }
      callback(false);
    });

    session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
      const allowed = ["media", "audioCapture", "mediaKeySystem", "notifications"];
      return allowed.includes(permission);
    });
  }

  // Telegram-style notification trigger on system wake / resume / unlock & backgrounding
  if (powerMonitor) {
    powerMonitor.on("suspend", () => {
      if (mainWindow) {
        mainWindow.webContents.send("system-background");
      }
    });
    powerMonitor.on("lock-screen", () => {
      if (mainWindow) {
        mainWindow.webContents.send("system-background");
      }
    });
    powerMonitor.on("resume", () => {
      if (mainWindow) {
        mainWindow.webContents.send("system-resume");
      }
    });
    powerMonitor.on("unlock-screen", () => {
      if (mainWindow) {
        mainWindow.webContents.send("system-resume");
      }
    });
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

// IPC Handler: Smart Native Windows Toast Notifications via Notification API
ipcMain.on("show-notification", (_event, payload) => {
  try {
    const {
      title,
      body,
      url: targetUrl,
      tag,
      silent = false,
      urgency = "normal",
    } = payload || {};
    if (!Notification.isSupported()) return;

    // Strict rule: Typing must NEVER be delivered through Windows notifications
    if (
      (title && (title.includes("is typing") || title.includes("Typing"))) ||
      (body && (body.includes("is typing") || body === "Typing…"))
    ) {
      return;
    }

    const notifTag = typeof tag === "string" && tag.trim() ? tag.trim() : null;
    if (notifTag && activeNotifications.has(notifTag)) {
      try {
        activeNotifications.get(notifTag).close();
      } catch {
        // ignore close error
      }
      activeNotifications.delete(notifTag);
    }

    const notif = new Notification({
      title: title || "Flick Notification",
      body: body || "",
      icon: path.join(__dirname, "../public/icon-512.png"),
      silent: Boolean(silent),
      urgency: urgency === "critical" || urgency === "low" ? urgency : "normal",
    });

    if (notifTag) {
      activeNotifications.set(notifTag, notif);
      notif.on("close", () => {
        if (activeNotifications.get(notifTag) === notif) {
          activeNotifications.delete(notifTag);
        }
      });
    }

    notif.on("click", () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (!mainWindow.isVisible()) mainWindow.show();
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
        if (targetUrl) {
          mainWindow.webContents.send("navigate-to", targetUrl);
        }
      }
    });

    notif.show();
  } catch (err) {
    console.error("[Electron] Failed to display Windows notification:", err);
  }
});

// IPC Handler: Flash taskbar icon on Windows
ipcMain.on("flash-frame", () => {
  if (mainWindow && (!mainWindow.isFocused() || !mainWindow.isVisible())) {
    mainWindow.flashFrame(true);
  }
});

// IPC Handlers: Hide / show desktop window cleanly from renderer
ipcMain.on("app:hide", () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.hide();
  }
});

ipcMain.on("app:show", () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (!mainWindow.isVisible()) mainWindow.show();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

// IPC Handler: Query current desktop window visibility/focus state
ipcMain.handle("get-window-state", async () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return { visible: false, focused: false, minimized: false };
  }
  return {
    visible: mainWindow.isVisible(),
    focused: mainWindow.isFocused(),
    minimized: mainWindow.isMinimized(),
  };
});

// IPC Handler: Set Application Badge Count & Tray Tooltip
ipcMain.on("set-badge-count", (_event, count) => {
  try {
    const num = typeof count === "number" ? count : 0;
    currentUnreadCount = num;
    if (app.setBadgeCount) {
      app.setBadgeCount(num);
    }
    updateTrayTooltip();
  } catch (err) {
    console.warn("[Electron] setBadgeCount error:", err);
  }
});

// IPC Handler: Live Flick Music playback state -> System Tray menu & tooltip
ipcMain.on("sync-music-playback", (_event, payload) => {
  try {
    if (!payload || !payload.title) {
      if (currentMusicState !== null) {
        currentMusicState = null;
        rebuildTrayMenu();
      }
      return;
    }
    const nextKey = `${payload.trackId || ""}:${payload.isPlaying ? "1" : "0"}:${payload.shuffle ? "1" : "0"}:${payload.title}`;
    const prevKey = currentMusicState
      ? `${currentMusicState.trackId || ""}:${currentMusicState.isPlaying ? "1" : "0"}:${currentMusicState.shuffle ? "1" : "0"}:${currentMusicState.title}`
      : "";
    currentMusicState = payload;
    if (nextKey !== prevKey) {
      rebuildTrayMenu();
    } else {
      updateTrayTooltip();
    }
  } catch (err) {
    console.warn("[Electron] sync-music-playback error:", err);
  }
});

// IPC Handler: In-App Hot Updates (checks itzflick.vercel.app without downloading 102MB installer)
ipcMain.handle("check-for-updates", async () => {
  try {
    const res = await net.fetch("https://itzflick.vercel.app/version.json", {
      headers: { "Cache-Control": "no-cache" },
    });
    if (res.ok) {
      const data = await res.json();
      return {
        success: true,
        currentVersion: "2.2.0",
        latestVersion: data.version || "2.2.0",
        hasUpdate: data.version && data.version !== "2.2.0",
        changelog: data.changelog || [],
        source: "https://itzflick.vercel.app",
      };
    }
  } catch (e) {
    console.warn("[Electron Update Check] Offline or unreachable:", e.message);
  }
  return {
    success: false,
    currentVersion: "2.2.0",
    latestVersion: "2.2.0",
    hasUpdate: false,
    source: "local",
  };
});

ipcMain.handle("apply-hot-update", async () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    const currentUrl = mainWindow.webContents.getURL() || "";
    if (currentUrl.startsWith("https://itzflick.vercel.app")) {
      mainWindow.webContents.reload();
    } else {
      mainWindow.loadURL("https://itzflick.vercel.app");
    }
    return { success: true };
  }
  return { success: false };
});

ipcMain.handle("get-app-version", async () => {
  return {
    version: "2.2.0",
    build: 220,
    platform: process.platform,
    isElectron: true,
  };
});

