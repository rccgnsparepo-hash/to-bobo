export interface ElectronAPI {
  isElectron?: boolean;
  platform?: string;
  showNotification?: (payload: {
    title: string;
    body: string;
    url?: string;
    message?: string;
    tag?: string;
    silent?: boolean;
    urgency?: "low" | "normal" | "critical";
  }) => void;
  flashFrame?: () => void;
  hideMainWindow?: () => void;
  showMainWindow?: () => void;
  setBadgeCount?: (count: number) => void;
  onNavigate?: (callback: (url: string) => void) => () => void;
  getWindowState?: () => Promise<{ visible: boolean; focused: boolean; minimized: boolean }>;
  checkForUpdates?: () => Promise<unknown>;
  applyHotUpdate?: () => Promise<unknown>;
  getAppVersion?: () => Promise<{ version: string; build: number; platform: string; isElectron: boolean }>;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export {};
