import {
  memo,
  useEffect,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Bookmark, Camera, Mic, Paperclip, Send, Smile, X } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { extractImagesFromDataTransfer } from "@/lib/chat/clipboardImages";
import { useAppPrefs } from "@/lib/appPrefs";

export interface FlickChatComposerProps {
  text: string;
  onTextChange: (value: string) => void;
  onBlur: () => void;
  onSubmit: () => void;
  avatarUrl?: string | null;
  avatarName?: string | null;
  showEmojiPicker: boolean;
  onToggleEmojiPicker: () => void;
  onAttachFile: (file: File) => void;
  onAttachFiles?: (files: File[]) => void;
  onCapturePhoto: (file: File) => void;
  onPasteImages?: (files: File[]) => void;
  hasPendingMedia?: boolean;
  recording: boolean;
  recordSeconds: number;
  onStartRecord: () => void;
  onCancelRecord: () => void;
  onDraftVoice: () => void;
  onSendVoice: () => void;
  extraAction?: ReactNode;
  inputRef?: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
}

/**
 * Flick's signature chat composer:
 * [Avatar] [Camera] [Paperclip] ( auto-expanding message box  [😊] ) [Mic] [ SEND ➤ ]
 *
 * Supports user-configurable Enter-key behavior ("send" vs "newline" in Chat Settings),
 * comfortable touch targets, multi-line auto-grow capped at ~128px, and image paste.
 */
export const FlickChatComposer = memo(function FlickChatComposer({
  text,
  onTextChange,
  onBlur,
  onSubmit,
  avatarUrl,
  avatarName,
  showEmojiPicker,
  onToggleEmojiPicker,
  onAttachFile,
  onAttachFiles,
  onCapturePhoto,
  onPasteImages,
  hasPendingMedia = false,
  recording,
  recordSeconds,
  onStartRecord,
  onCancelRecord,
  onDraftVoice,
  onSendVoice,
  extraAction,
  inputRef,
}: FlickChatComposerProps) {
  const { prefs } = useAppPrefs();
  const enterSends = prefs.enterKeyMode !== "newline";
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const localTaRef = useRef<HTMLTextAreaElement | null>(null);
  const canSend = text.trim().length > 0 || hasPendingMedia;

  // Keep textarea height snugly fitted to content up to 128px max
  useEffect(() => {
    const el = localTaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const next = Math.min(128, Math.max(24, el.scrollHeight));
    el.style.height = `${next}px`;
  }, [text]);

  const setCombinedRef = (el: HTMLTextAreaElement | null) => {
    localTaRef.current = el;
    if (inputRef && "current" in inputRef) {
      (inputRef as { current: HTMLTextAreaElement | HTMLInputElement | null }).current = el;
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!onPasteImages) return;
    const images = extractImagesFromDataTransfer(e.clipboardData);
    if (images.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      onPasteImages(images);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    if (enterSends && !e.shiftKey) {
      e.preventDefault();
      if (canSend) onSubmit();
    } else if (!enterSends && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (canSend) onSubmit();
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSend) return;
        onSubmit();
      }}
      className="shrink-0 relative z-30 bg-card/95 dark:bg-[#14171c]/95 backdrop-blur-xl border-t border-border/70 px-2.5 sm:px-4 py-2.5 flex items-end gap-1.5 sm:gap-2.5 min-w-0"
    >
      {/* Hidden attach & camera inputs */}
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const list = e.target.files ? Array.from(e.target.files) : [];
          if (list.length > 0) {
            if (onAttachFiles) {
              onAttachFiles(list);
            } else {
              list.forEach((f) => onAttachFile(f));
            }
          }
          e.target.value = "";
        }}
      />
      <input
        ref={cameraRef}
        type="file"
        hidden
        accept="image/*"
        capture="environment"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onCapturePhoto(file);
          e.target.value = "";
        }}
      />

      {recording ? (
        <div className="flex-1 flex items-center gap-2 bg-red-950/40 border border-red-500/50 rounded-full px-3.5 py-2 min-w-0">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping shrink-0" />
          <span className="text-sm font-mono font-bold text-red-400 shrink-0">
            {Math.floor(recordSeconds / 60)}:{String(recordSeconds % 60).padStart(2, "0")}
          </span>
          <div className="flex-1" />
          <button
            type="button"
            onClick={onCancelRecord}
            className="p-2 text-zinc-400 hover:text-white rounded-full transition cursor-pointer"
            title="Cancel recording"
            aria-label="Cancel recording"
          >
            <X className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onDraftVoice}
            className="px-3 py-1.5 bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded-full text-xs font-bold hover:bg-amber-500/30 transition flex items-center gap-1 cursor-pointer"
            title="Save voice note as draft"
          >
            <Bookmark className="w-3.5 h-3.5 text-amber-300" />
            <span className="hidden sm:inline">Draft</span>
          </button>
          <button
            type="button"
            onClick={onSendVoice}
            className="px-3.5 py-1.5 bg-red-500 text-white rounded-full text-xs font-bold shadow hover:bg-red-600 transition flex items-center gap-1 cursor-pointer"
          >
            <span>Send</span>
            <Send className="w-3.5 h-3.5 stroke-[2.5]" />
          </button>
        </div>
      ) : (
        <>
          {/* Left user avatar — signature Flick identity */}
          <div className="shrink-0 mb-1 hidden xs:block">
            <Avatar url={avatarUrl} name={avatarName} size={34} />
          </div>

          {/* Camera icon */}
          <button
            type="button"
            onClick={() => cameraRef.current?.click()}
            className="p-2 text-muted-foreground hover:text-snap rounded-full transition shrink-0 cursor-pointer mb-0.5"
            title="Snap photo"
            aria-label="Snap photo"
          >
            <Camera className="w-5 h-5" />
          </button>

          {/* Paperclip icon */}
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="p-2 text-muted-foreground hover:text-foreground rounded-full transition shrink-0 cursor-pointer mb-0.5"
            title="Attach file"
            aria-label="Attach file"
          >
            <Paperclip className="w-5 h-5" />
          </button>

          {extraAction}

          {/* Auto-expanding bordered message container with emoji toggle inside */}
          <div className="flex-1 min-w-0 min-h-[46px] sm:min-h-[48px] flex items-end bg-secondary/90 dark:bg-[#181c24] border border-border dark:border-white/15 rounded-[24px] pl-4 pr-2 py-2 focus-within:border-snap/70 focus-within:ring-1 focus-within:ring-snap/30 transition">
            <textarea
              ref={setCombinedRef}
              rows={1}
              value={text}
              onChange={(e) => onTextChange(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              onBlur={onBlur}
              placeholder={hasPendingMedia ? "Add a caption..." : "Message..."}
              aria-label={hasPendingMedia ? "Add a caption" : "Message"}
              enterKeyHint={enterSends ? "send" : "enter"}
              className="bg-transparent flex-1 text-[15px] sm:text-[16px] leading-relaxed focus:outline-none placeholder:text-muted-foreground dark:placeholder:text-zinc-500 min-w-0 text-foreground dark:text-white resize-none max-h-32 overflow-y-auto py-0.5"
            />
            <button
              type="button"
              onClick={onToggleEmojiPicker}
              className={`p-1.5 rounded-full transition shrink-0 cursor-pointer ${
                showEmojiPicker
                  ? "text-snap bg-snap/15"
                  : "text-muted-foreground dark:text-zinc-400 hover:text-foreground dark:hover:text-white"
              }`}
              title="Emoji"
              aria-label="Emoji picker"
            >
              <Smile className="w-5 h-5" />
            </button>
          </div>

          {/* Voice note mic button outside input pill */}
          <button
            type="button"
            onClick={onStartRecord}
            className="p-2 text-muted-foreground hover:text-snap rounded-full transition shrink-0 cursor-pointer mb-0.5"
            title="Record voice note"
            aria-label="Record voice note"
          >
            <Mic className="w-5 h-5" />
          </button>

          {/* Signature rounded SEND pill button */}
          <button
            type="submit"
            disabled={!canSend}
            aria-label="Send message"
            className={`h-11 sm:h-12 px-3.5 sm:px-5 rounded-full font-extrabold text-[11px] sm:text-xs tracking-wider uppercase flex items-center gap-1.5 shrink-0 transition mb-0.5 ${
              canSend
                ? "bg-[#114232] hover:bg-[#175742] text-emerald-50 shadow-md shadow-emerald-950/50 active:scale-95 cursor-pointer"
                : "bg-[#114232]/85 text-emerald-100/60 cursor-default"
            }`}
          >
            <span className="hidden sm:inline">SEND</span>
            <Send className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.2]" />
          </button>
        </>
      )}
    </form>
  );
});
