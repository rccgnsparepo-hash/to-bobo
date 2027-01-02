// Per-conversation chat background preference helpers.
// Default for every new conversation (DM or group) is Flick Doodles ("doodles").
// Existing custom `bg_url` wallpapers are always preserved.

export type ChatBgMode = "doodles" | "plain" | "custom";

export function getChatBgModeStorageKey(scopeId: string): string {
  return `flick:chat_bg_mode:${scopeId}`;
}

export function readChatBgMode(scopeId: string | undefined | null, customBgUrl: string | null): ChatBgMode {
  if (customBgUrl) return "custom";
  if (!scopeId) return "doodles";
  try {
    const raw = localStorage.getItem(getChatBgModeStorageKey(scopeId));
    if (raw === "plain" || raw === "doodles") return raw;
  } catch {}
  return "doodles";
}

export function writeChatBgMode(scopeId: string | undefined | null, mode: ChatBgMode): void {
  if (!scopeId) return;
  try {
    localStorage.setItem(getChatBgModeStorageKey(scopeId), mode);
  } catch {}
}
