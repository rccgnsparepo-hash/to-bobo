import { memo, useRef, type ClipboardEvent, type RefObject } from "react";
import { Bookmark, Camera, Mic, Paperclip, Send, Smile, X } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { extractImagesFromDataTransfer } from "@/lib/chat/clipboardImages";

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
  inputRef?: RefObject<HTMLInputElement | null>;
}

/**
 * Flick's signature chat composer:
 * [Avatar] [Camera] [Paperclip] ( Send a flick message...  [😊] ) [Mic] [ SEND ➤ ]
 *
 * Memoized to keep typing responsive during long conversations.
 * Uses shrink-0 single-row layout so it sits flush above the mobile soft keyboard.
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
  inputRef,
}: FlickChatComposerProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const canSend = text.trim().length > 0 || hasPendingMedia;

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    if (!onPasteImages) return;
    const images = extractImagesFromDataTransfer(e.clipboardData);
    if (images.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      onPasteImages(images);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSend) return;
        onSubmit();
      }}
      className="shrink-0 relative z-30 bg-card/95 dark:bg-[#14171c]/95 backdrop-blur-xl border-t border-border/70 px-2.5 sm:px-4 py-2 flex items-center gap-1.5 sm:gap-2.5 min-w-0"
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
            if (onAttachFiles && list.length > 1) {
              onAttachFiles(list);
            } else if (onAttachFiles) {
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
            className="p-1.5 text-zinc-400 hover:text-white rounded-full transition cursor-pointer"
            title="Cancel recording"
            aria-label="Cancel recording"
          >
            <X className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onDraftVoice}
            className="px-2.5 py-1 bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded-full text-xs font-bold hover:bg-amber-500/30 transition flex items-center gap-1 cursor-pointer"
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
          <div className="shrink-0">
            <Avatar url={avatarUrl} name={avatarName} size={34} />
          </div>

          {/* Camera icon */}
          <button
            type="button"
            onClick={() => cameraRef.current?.click()}
            className="p-1.5 text-muted-foreground hover:text-snap rounded-full transition shrink-0 cursor-pointer"
            title="Snap photo"
            aria-label="Snap photo"
          >
            <Camera className="w-5 h-5" />
          </button>

          {/* Paperclip icon */}
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="p-1.5 text-muted-foreground hover:text-foreground rounded-full transition shrink-0 cursor-pointer"
            title="Attach file"
            aria-label="Attach file"
          >
            <Paperclip className="w-5 h-5" />
          </button>

          {/* Unique bordered pill input with smiley inside right edge */}
          <div className="flex-1 min-w-0 h-11 sm:h-12 flex items-center bg-secondary/90 dark:bg-[#181c24] border border-border dark:border-white/15 rounded-full pl-4 pr-2 focus-within:border-snap/70 focus-within:ring-1 focus-within:ring-snap/30 transition">
            <input
              ref={inputRef}
              value={text}
              onChange={(e) => onTextChange(e.target.value)}
              onPaste={handlePaste}
              onBlur={onBlur}
              placeholder={hasPendingMedia ? "Add a caption..." : "Send a flick message..."}
              aria-label={hasPendingMedia ? "Add a caption" : "Send a flick message"}
              enterKeyHint="send"
              className="bg-transparent flex-1 text-[15px] sm:text-[16px] leading-snug focus:outline-none placeholder:text-muted-foreground dark:placeholder:text-zinc-500 min-w-0 text-foreground dark:text-white py-1"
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
            className="p-1.5 text-muted-foreground hover:text-snap rounded-full transition shrink-0 cursor-pointer"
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
            className={`h-11 sm:h-12 px-3.5 sm:px-5 rounded-full font-extrabold text-[11px] sm:text-xs tracking-wider uppercase flex items-center gap-1.5 shrink-0 transition ${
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
