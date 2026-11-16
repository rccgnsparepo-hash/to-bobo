import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Avatar } from "@/components/Avatar";
import { type ActivePresenceUser } from "@/lib/chat/typingPresenceService";

interface ChatPresencePeekProps {
  inChatUsers: ActivePresenceUser[];
  defaultAvatarUrl?: string | null;
  defaultName?: string;
}

export function ChatPresencePeek({
  inChatUsers,
  defaultAvatarUrl,
  defaultName,
}: ChatPresencePeekProps) {
  const isInChat = inChatUsers.length > 0;
  const firstUser = inChatUsers[0];
  const avatarUrl = firstUser?.avatar_url ?? defaultAvatarUrl;
  const displayName = firstUser?.display_name ?? defaultName ?? "Friend";

  return (
    <AnimatePresence>
      {isInChat && (
        <motion.div
          initial={{ opacity: 0, y: 10, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.95, transition: { duration: 0.2, ease: "easeOut" } }}
          transition={{
            duration: 0.15,
            ease: "easeOut",
          }}
          className="flex items-center gap-2 px-3 py-1.5 my-1.5 rounded-full bg-secondary/80 border border-white/10 w-fit backdrop-blur shadow-sm select-none"
        >
          {/* Peeking avatar with subtle lime dot */}
          <div className="relative shrink-0">
            <Avatar url={avatarUrl} name={displayName} size={22} />
            <span
              className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-snap ring-1 ring-background shadow-sm"
              title="In chat"
            />
          </div>

          <span className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
            <span className="font-semibold text-foreground truncate max-w-[120px]">
              {displayName}
            </span>
            <span>is in chat</span>
          </span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
