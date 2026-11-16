export interface ElectronAPI {
  isElectron?: boolean;
  platform?: string;
  showNotification?: (payload: { title: string; body: string; url?: string; message?: string }) => void;
  flashFrame?: () => void;
  showOverlay?: () => void;
  hideOverlay?: () => void;
  hideMainWindow?: () => void;
  showMainWindow?: () => void;
  setBadgeCount?: (count: number) => void;
  onNavigate?: (callback: (url: string) => void) => void;
  checkForUpdates?: () => Promise<unknown>;
  applyHotUpdate?: () => Promise<unknown>;
  getAppVersion?: () => Promise<string>;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export {};
