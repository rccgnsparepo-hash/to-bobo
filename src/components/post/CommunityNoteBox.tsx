import { useCallback, useEffect, useState } from "react";
import { FileText, ThumbsUp, ThumbsDown, Send, Loader2, X, Users } from "lucide-react";
import { formatDistanceToNowStrict } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import {
  encodeCommunityNote,
  encodeNoteVote,
  isCommunityNoteComment,
  isNoteVoteComment,
  parseCommunityNoteText,
  parseNoteVote,
} from "@/lib/postMeta";
import { toast } from "sonner";

export interface CommunityNoteItem {
  id: string;
  authorId: string;
  text: string;
  createdAt: string;
  helpfulCount: number;
  notHelpfulCount: number;
  myVote: "up" | "down" | null;
}

interface CommunityNoteBoxProps {
  postId: string;
  /** When true, always displays composer/all notes section (used on PostDetail). */
  expanded?: boolean;
  /** Optional external trigger to open the add-note composer. */
  showComposer?: boolean;
  onCloseComposer?: () => void;
  /** Called with total count of community notes for this post. */
  onNotesLoaded?: (count: number) => void;
}

export function CommunityNoteBox({
  postId,
  expanded = false,
  showComposer = false,
  onCloseComposer,
  onNotesLoaded,
}: CommunityNoteBoxProps) {
  const { user } = useAuth();
  const [notes, setNotes] = useState<CommunityNoteItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [composerOpen, setComposerOpen] = useState(showComposer);
  const [votingId, setVotingId] = useState<string | null>(null);

  useEffect(() => {
    if (showComposer) setComposerOpen(true);
  }, [showComposer]);

  const loadNotes = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await supabase
        .from("comments")
        .select("id, author_id, content, created_at")
        .eq("post_id", postId)
        .order("created_at", { ascending: true });

      const rows = data ?? [];
      const noteRows = rows.filter((r) => isCommunityNoteComment(r.content));
      const voteRows = rows.filter((r) => isNoteVoteComment(r.content));

      const voteMap = new Map<string, Map<string, "up" | "down">>();
      for (const vr of voteRows) {
        const parsed = parseNoteVote(vr.content);
        if (!parsed) continue;
        if (!voteMap.has(parsed.noteId)) voteMap.set(parsed.noteId, new Map());
        voteMap.get(parsed.noteId)!.set(vr.author_id, parsed.helpful ? "up" : "down");
      }

      const list: CommunityNoteItem[] = noteRows.map((nr) => {
        const votes = voteMap.get(nr.id);
        let helpfulCount = 0;
        let notHelpfulCount = 0;
        let myVote: "up" | "down" | null = null;
        if (votes) {
          votes.forEach((v, voterId) => {
            if (v === "up") helpfulCount += 1;
            else notHelpfulCount += 1;
            if (user && voterId === user.id) myVote = v;
          });
        }
        return {
          id: nr.id,
          authorId: nr.author_id,
          text: parseCommunityNoteText(nr.content),
          createdAt: nr.created_at,
          helpfulCount,
          notHelpfulCount,
          myVote,
        };
      });

      list.sort((a, b) => (b.helpfulCount - b.notHelpfulCount) - (a.helpfulCount - a.notHelpfulCount));
      setNotes(list);
      onNotesLoaded?.(list.length);
    } catch {
      // ignore load errors silently
    } finally {
      setLoading(false);
    }
  }, [postId, user, onNotesLoaded]);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  const handleSubmitNote = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!user) {
      toast.error("Please sign in to add context");
      return;
    }
    const clean = draft.trim();
    if (clean.length < 10) {
      toast.error("Add at least a short sentence of helpful context");
      return;
    }
    setSubmitting(true);
    try {
      const { error } = await supabase.from("comments").insert({
        post_id: postId,
        author_id: user.id,
        content: encodeCommunityNote(clean),
      });
      if (error) throw error;
      setDraft("");
      setComposerOpen(false);
      onCloseComposer?.();
      toast.success("Context note added");
      await loadNotes();
    } catch {
      toast.error("Could not save note");
    } finally {
      setSubmitting(false);
    }
  };

  const handleVote = async (e: React.MouseEvent, noteId: string, helpful: boolean) => {
    e.stopPropagation();
    if (!user) {
      toast.error("Please sign in to rate notes");
      return;
    }
    setVotingId(noteId);
    try {
      // Remove any previous vote by this user for this note
      const { data: existingVotes } = await supabase
        .from("comments")
        .select("id, content")
        .eq("post_id", postId)
        .eq("author_id", user.id);

      const priorIds = (existingVotes ?? [])
        .filter((row) => {
          const v = parseNoteVote(row.content);
          return v && v.noteId === noteId;
        })
        .map((r) => r.id);

      if (priorIds.length > 0) {
        await supabase.from("comments").delete().in("id", priorIds);
      }

      const currentNote = notes.find((n) => n.id === noteId);
      const clickedSame = currentNote?.myVote === (helpful ? "up" : "down");

      if (!clickedSame) {
        await supabase.from("comments").insert({
          post_id: postId,
          author_id: user.id,
          content: encodeNoteVote(noteId, helpful),
        });
      }

      await loadNotes();
    } catch {
      toast.error("Could not save your rating");
    } finally {
      setVotingId(null);
    }
  };

  const topNote = notes[0];
  const visibleNotes = expanded ? notes : topNote ? [topNote] : [];

  if (!expanded && !composerOpen && notes.length === 0) {
    return null;
  }

  return (
    <div
      className="mt-2.5 space-y-2"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Existing Context Notes */}
      {visibleNotes.map((note) => (
        <div
          key={note.id}
          className="rounded-2xl border border-snap/30 bg-snap/[0.06] p-3 space-y-2 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-bold text-foreground">
              <Users className="w-3.5 h-3.5 text-snap shrink-0" />
              <span>Readers added context</span>
            </div>
            <span className="text-[10px] text-muted-foreground shrink-0">
              {formatDistanceToNowStrict(new Date(note.createdAt))}
            </span>
          </div>

          <p className="text-foreground/90 leading-relaxed whitespace-pre-wrap break-anywhere">
            {note.text}
          </p>

          <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/40 flex-wrap">
            <span className="text-[10px] text-muted-foreground">Was this helpful?</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={votingId === note.id}
                onClick={(e) => handleVote(e, note.id, true)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition ${
                  note.myVote === "up"
                    ? "bg-snap text-snap-foreground border-transparent"
                    : "bg-background/60 text-muted-foreground hover:text-foreground border-border"
                }`}
              >
                <ThumbsUp className="w-3 h-3" />
                <span>Yes</span>
                {note.helpfulCount > 0 && <span className="font-mono">{note.helpfulCount}</span>}
              </button>
              <button
                type="button"
                disabled={votingId === note.id}
                onClick={(e) => handleVote(e, note.id, false)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition ${
                  note.myVote === "down"
                    ? "bg-rose-500/20 text-rose-400 border-rose-500/40"
                    : "bg-background/60 text-muted-foreground hover:text-foreground border-border"
                }`}
              >
                <ThumbsDown className="w-3 h-3" />
                <span>No</span>
                {note.notHelpfulCount > 0 && <span className="font-mono">{note.notHelpfulCount}</span>}
              </button>
            </div>
          </div>
        </div>
      ))}

      {/* Toggle Button on PostDetail */}
      {expanded && !composerOpen && (
        <button
          type="button"
          onClick={() => setComposerOpen(true)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-snap transition px-1 py-1"
        >
          <FileText className="w-3.5 h-3.5" />
          <span>{notes.length > 0 ? "Add another context note" : "Add helpful context to this post"}</span>
        </button>
      )}

      {/* Composer */}
      {composerOpen && (
        <form
          onSubmit={handleSubmitNote}
          className="rounded-2xl border border-border bg-secondary/40 p-3 space-y-2"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-foreground">
            <span className="flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-snap" />
              <span>Add helpful context</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setComposerOpen(false);
                onCloseComposer?.();
              }}
              className="text-muted-foreground hover:text-foreground p-0.5"
              aria-label="Close context note form"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, 400))}
            rows={2}
            placeholder="Share verified context, a correction, or a helpful note for readers…"
            className="w-full bg-background border border-border rounded-xl px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:border-snap"
          />
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono text-muted-foreground">{400 - draft.length}</span>
            <button
              type="submit"
              disabled={submitting || draft.trim().length < 10}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-snap text-snap-foreground text-xs font-bold disabled:opacity-40 hover:brightness-110 transition"
            >
              {submitting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
              <span>Post note</span>
            </button>
          </div>
        </form>
      )}

      {loading && expanded && notes.length === 0 && (
        <div className="h-10 rounded-xl bg-secondary/40 animate-pulse" />
      )}
    </div>
  );
}
