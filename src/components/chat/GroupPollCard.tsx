import { Check, Lock } from "lucide-react";
import type { GroupPollPayload, GroupPollState } from "@/lib/groups/groupPolls";

export function GroupPollCard({
  poll,
  state,
  currentUserId,
  isMine,
  isAdmin,
  onVote,
  onClose,
}: {
  poll: GroupPollPayload;
  state?: GroupPollState;
  currentUserId: string;
  isMine: boolean;
  isAdmin: boolean;
  onVote: (optionId: string) => void;
  onClose: () => void;
}) {
  const votes = state?.votes || {};
  const isClosed = Boolean(state?.closed);
  const canClose = !isClosed && (poll.createdBy === currentUserId || isAdmin);

  const uniqueVoters = new Set<string>();
  let totalSelections = 0;
  for (const opt of poll.options) {
    const list = votes[opt.id] || [];
    totalSelections += list.length;
    for (const uid of list) uniqueVoters.add(uid);
  }
  const voterCount = uniqueVoters.size;

  return (
    <div
      className={`my-1 min-w-[240px] max-w-[300px] rounded-xl p-3 space-y-2.5 border ${
        isMine
          ? "bg-black/10 border-black/15 text-black"
          : "bg-secondary/50 border-border/80 text-foreground"
      }`}
    >
      <div className="space-y-0.5">
        <div className="text-[13px] font-bold leading-snug">{poll.question}</div>
        <div className={`text-[10px] font-medium ${isMine ? "text-black/65" : "text-muted-foreground"}`}>
          {isClosed
            ? "Poll closed"
            : poll.multiSelect
              ? "Select one or more"
              : "Select one"}
        </div>
      </div>

      <div className="space-y-1.5">
        {poll.options.map((opt) => {
          const optVotes = votes[opt.id] || [];
          const picked = optVotes.includes(currentUserId);
          const denom = poll.multiSelect ? Math.max(1, voterCount) : Math.max(1, totalSelections);
          const pct = voterCount > 0 ? Math.round((optVotes.length / denom) * 100) : 0;

          return (
            <button
              key={opt.id}
              type="button"
              disabled={isClosed}
              onClick={() => onVote(opt.id)}
              className={`relative w-full text-left rounded-lg overflow-hidden border transition px-2.5 py-2 ${
                isMine
                  ? picked
                    ? "border-black/60 bg-black/5"
                    : "border-black/15 hover:bg-black/5"
                  : picked
                    ? "border-snap bg-snap/10"
                    : "border-border/70 bg-background/40 hover:bg-background/70"
              } ${isClosed ? "cursor-default" : "cursor-pointer active:scale-[0.99]"}`}
            >
              {/* Animated percentage bar */}
              <div
                className={`absolute inset-y-0 left-0 transition-[width] duration-300 ${
                  isMine
                    ? picked
                      ? "bg-black/20"
                      : "bg-black/10"
                    : picked
                      ? "bg-[#C5E863]/25"
                      : "bg-white/10"
                }`}
                style={{ width: `${pct}%` }}
              />
              <div className="relative flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 min-w-0 font-medium">
                  {picked && (
                    <span
                      className={`w-4 h-4 rounded-full grid place-items-center shrink-0 ${
                        isMine ? "bg-black text-snap" : "bg-snap text-black"
                      }`}
                    >
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </span>
                  )}
                  <span className="truncate">{opt.text}</span>
                </span>
                <span
                  className={`text-[10px] tabular-nums shrink-0 font-semibold ${
                    isMine ? "text-black/75" : "text-muted-foreground"
                  }`}
                >
                  {optVotes.length} · {pct}%
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between pt-0.5 text-[10px]">
        <span className={`tabular-nums ${isMine ? "text-black/65" : "text-muted-foreground"}`}>
          {voterCount} vote{voterCount === 1 ? "" : "s"}
        </span>
        {isClosed ? (
          <span className="inline-flex items-center gap-1 opacity-75">
            <Lock className="w-3 h-3" />
            Closed
          </span>
        ) : canClose ? (
          <button
            type="button"
            onClick={onClose}
            className={`font-semibold hover:underline ${isMine ? "text-black/80" : "text-snap"}`}
          >
            End poll
          </button>
        ) : null}
      </div>
    </div>
  );
}
