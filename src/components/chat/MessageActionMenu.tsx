import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Copy, Forward, Pencil, Reply, Trash2, UserX, AlertTriangle, Clock } from "lucide-react";
import {
  canDeleteForEveryone,
  canEditMessage,
  getRemainingActionWindowMs,
  isMessageDeletedForEveryone,
  type ManageableMessageLike,
} from "@/lib/messageActions";

export interface MessageActionMenuProps {
  message: ManageableMessageLike | null;
  anchor: { x: number; y: number } | null;
  currentUserId?: string | null;
  onClose: () => void;
  onReply: (msg: ManageableMessageLike) => void;
  onCopy: (msg: ManageableMessageLike) => void;
  onForward?: (msg: ManageableMessageLike) => void;
  onEdit: (msg: ManageableMessageLike) => void;
  onDeleteForEveryone: (msg: ManageableMessageLike) => void;
  onDeleteForMe: (msg: ManageableMessageLike) => void;
  allowForceDeleteForEveryone?: boolean;
}

function formatRemaining(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function MessageActionMenu({
  message,
  anchor,
  currentUserId,
  onClose,
  onReply,
  onCopy,
  onForward,
  onEdit,
  onDeleteForEveryone,
  onDeleteForMe,
  allowForceDeleteForEveryone = false,
}: MessageActionMenuProps) {
  const [confirmEveryone, setConfirmEveryone] = useState(false);
  const [, setTick] = useState(0);
  const openedAtRef = useRef(0);

  useEffect(() => {
    setConfirmEveryone(false);
    if (message) {
      openedAtRef.current = Date.now();
    }
  }, [message?.id, message]);

  // Live 1-second tick while menu is open so Edit / Delete-for-everyone automatically vanish at 5:00
  useEffect(() => {
    if (!message) return;
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, [message]);

  useEffect(() => {
    if (!message) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [message, onClose]);

  if (typeof document === "undefined") return null;

  const isDeleted = isMessageDeletedForEveryone(message);
  const allowEdit = message ? canEditMessage(message, currentUserId) : false;
  const allowDeleteEveryone = message
    ? !isDeleted && (canDeleteForEveryone(message, currentUserId) || allowForceDeleteForEveryone)
    : false;
  const allowCopy = Boolean(message && !isDeleted && message.content && message.media_type !== "fashion_look");
  const allowReply = Boolean(message && !isDeleted);
  const remainingMs = message ? getRemainingActionWindowMs(message.created_at) : 0;
  const showWindowHint = (allowEdit || allowDeleteEveryone) && remainingMs > 0;

  // Smart viewport positioning for desktop right-click popup
  const computeDesktopPos = () => {
    if (!anchor) return { left: 16, top: 16 };
    const menuW = 248;
    const menuH = 290;
    const pad = 12;
    const left = Math.max(pad, Math.min(anchor.x, window.innerWidth - menuW - pad));
    const top = Math.max(pad, Math.min(anchor.y, window.innerHeight - menuH - pad));
    return { left, top };
  };

  const pos = computeDesktopPos();
  const isMobileSheet = !anchor || (typeof window !== "undefined" && window.innerWidth < 640);

  const previewText = message
    ? isDeleted
      ? "This message was deleted."
      : message.content?.trim()
        ? message.content.trim().slice(0, 80)
        : message.media_type
          ? `${message.media_type.toUpperCase()} attachment`
          : "Message"
    : "";

  return createPortal(
    <AnimatePresence>
      {message && (
        <div
          className="fixed inset-0 z-[10050]"
          onClick={(e) => {
            if (e.target !== e.currentTarget) return;
            // Ignore synthetic click emitted right after mobile long-press finger release
            if (Date.now() - openedAtRef.current < 450) return;
            onClose();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            if (Date.now() - openedAtRef.current < 450) return;
            onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={(e) => {
              e.stopPropagation();
              if (Date.now() - openedAtRef.current < 450) return;
              onClose();
            }}
            className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
          />

          <motion.div
            role="menu"
            onClick={(e) => e.stopPropagation()}
            initial={
              isMobileSheet
                ? { opacity: 0, y: 48 }
                : { opacity: 0, scale: 0.92, y: -6 }
            }
            animate={
              isMobileSheet
                ? { opacity: 1, y: 0 }
                : { opacity: 1, scale: 1, y: 0 }
            }
            exit={
              isMobileSheet
                ? { opacity: 0, y: 48 }
                : { opacity: 0, scale: 0.94, y: -4 }
            }
            transition={{ type: "spring", stiffness: 460, damping: 32 }}
            style={
              isMobileSheet
                ? undefined
                : { left: `${pos.left}px`, top: `${pos.top}px`, width: "248px" }
            }
            className={
              isMobileSheet
                ? "fixed inset-x-0 bottom-0 rounded-t-[28px] bg-[#121417] border-t border-white/10 text-white shadow-2xl pb-[max(1rem,env(safe-area-inset-bottom))] px-3 pt-3"
                : "fixed rounded-2xl bg-[#121417]/98 border border-white/12 text-white shadow-[0_24px_60px_rgba(0,0,0,0.85)] backdrop-blur-xl p-1.5"
            }
          >
            {isMobileSheet && (
              <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-3" />
            )}

            {/* Subtle message preview */}
            <div className="px-3 py-2 mb-1 rounded-xl bg-white/[0.04] border border-white/[0.06]">
              <p className="text-xs text-white/75 truncate">{previewText}</p>
              {showWindowHint && !confirmEveryone && (
                <p className="mt-1 flex items-center gap-1 text-[10px] text-snap/90 font-mono">
                  <Clock className="w-3 h-3" />
                  <span>Edit / delete for all: {formatRemaining(remainingMs)} left</span>
                </p>
              )}
            </div>

            {confirmEveryone ? (
              <div className="p-2.5 space-y-3">
                <div className="flex items-start gap-2.5">
                  <span className="w-8 h-8 rounded-xl bg-rose-500/15 text-rose-400 grid place-items-center shrink-0">
                    <AlertTriangle className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h4 className="text-sm font-semibold text-white">Delete for everyone?</h4>
                    <p className="text-xs text-white/60 mt-0.5 leading-relaxed">
                      This will remove the message and any attachment for everyone in this chat.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmEveryone(false)}
                    className="flex-1 py-2.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = message;
                      setConfirmEveryone(false);
                      onClose();
                      onDeleteForEveryone(target);
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-xs font-semibold text-white transition"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-0.5">
                {allowReply && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = message;
                      onClose();
                      onReply(target);
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-white/[0.08] active:bg-white/[0.12] text-sm font-medium text-white transition text-left"
                  >
                    <Reply className="w-4 h-4 text-white/75" />
                    <span>Reply</span>
                  </button>
                )}

                {allowCopy && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = message;
                      onClose();
                      onCopy(target);
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-white/[0.08] active:bg-white/[0.12] text-sm font-medium text-white transition text-left"
                  >
                    <Copy className="w-4 h-4 text-white/75" />
                    <span>Copy</span>
                  </button>
                )}

                {onForward && !isDeleted && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = message;
                      onClose();
                      onForward(target);
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-white/[0.08] active:bg-white/[0.12] text-sm font-medium text-white transition text-left"
                  >
                    <Forward className="w-4 h-4 text-white/75" />
                    <span>Forward</span>
                  </button>
                )}

                {allowEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = message;
                      onClose();
                      onEdit(target);
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-snap/15 active:bg-snap/20 text-sm font-medium text-snap transition text-left"
                  >
                    <Pencil className="w-4 h-4" />
                    <span>Edit</span>
                  </button>
                )}

                {(allowReply || allowCopy || allowEdit) && (
                  <div className="my-1 h-px bg-white/[0.08]" />
                )}

                {allowDeleteEveryone && (
                  <button
                    type="button"
                    onClick={() => setConfirmEveryone(true)}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-rose-500/15 active:bg-rose-500/20 text-sm font-medium text-rose-400 transition text-left"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete for everyone</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const target = message;
                    onClose();
                    onDeleteForMe(target);
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-rose-500/15 active:bg-rose-500/20 text-sm font-medium text-rose-300 transition text-left"
                >
                  <UserX className="w-4 h-4" />
                  <span>Delete for myself</span>
                </button>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
