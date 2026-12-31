import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Copy,
  Headphones,
  LogOut,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Search,
  Send,
  Share2,
  SkipForward,
  Users,
  AlertCircle,
} from "lucide-react";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import { openGlobalShareMusic } from "@/components/music/GlobalMusicPlayerHost";
import { useAuth } from "@/lib/auth";
import { formatTrackDuration, searchAudiusCatalog } from "@/lib/music/audiusClient";
import {
  computeExpectedPosition,
  connectListeningRoom,
  generateRoomCode,
  loadRecentListeningRooms,
  normalizeRoomCode,
  rememberListeningRoom,
  subscribeActiveRooms,
  type ListeningRoomChatMsg,
  type ListeningRoomConnection,
  type ListeningRoomParticipant,
  type ListeningRoomPlaybackState,
  type ListeningRoomReaction,
  type SavedRoomSummary,
} from "@/lib/music/listeningRoomsService";
import {
  getMusicPlayerSnapshot,
  pauseMusic,
  playTrack,
  resumeMusic,
  seekMusic,
  useMusicPlayer,
} from "@/lib/music/musicPlayerEngine";
import type { MusicTrack } from "@/lib/music/types";
import { toast } from "sonner";

const REACTIONS = ["🔥", "❤️", "🎧", "💃", "✨", "👏"] as const;

export default function MusicRooms() {
  const { user, profile } = useAuth();
  const player = useMusicPlayer();
  const [searchParams, setSearchParams] = useSearchParams();

  const [recentRooms, setRecentRooms] = useState<SavedRoomSummary[]>(() =>
    loadRecentListeningRooms(),
  );

  const [roomId, setRoomId] = useState<string | null>(() =>
    normalizeRoomCode(searchParams.get("room")),
  );

  useEffect(() => {
    if (roomId) return;
    const unsubscribe = subscribeActiveRooms(setRecentRooms);
    return unsubscribe;
  }, [roomId]);
  const [roomNameInput, setRoomNameInput] = useState(
    searchParams.get("name") || "Late Night Listening",
  );
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [isHost, setIsHost] = useState(searchParams.get("create") === "1");
  const [reconnectNonce, setReconnectNonce] = useState(0);

  const [connectionStatus, setConnectionStatus] = useState<string>("idle");
  const [roomState, setRoomState] = useState<ListeningRoomPlaybackState | null>(null);
  const [participants, setParticipants] = useState<ListeningRoomParticipant[]>([]);
  const [messages, setMessages] = useState<ListeningRoomChatMsg[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [floatingReactions, setFloatingReactions] = useState<ListeningRoomReaction[]>([]);
  const [trackQuery, setTrackQuery] = useState("");
  const [trackResults, setTrackResults] = useState<MusicTrack[]>([]);
  const [searchingTracks, setSearchingTracks] = useState(false);

  const connRef = useRef<ListeningRoomConnection | null>(null);
  const roomStateRef = useRef<ListeningRoomPlaybackState | null>(null);
  roomStateRef.current = roomState;

  const guestIdRef = useRef<string>(`guest_${Math.random().toString(36).slice(2, 8)}`);
  const myUserId = user?.id || guestIdRef.current;
  const myName =
    profile?.display_name ||
    profile?.handle ||
    user?.email?.split("@")[0] ||
    "Flick Listener";
  const myHandle = profile?.handle || user?.email?.split("@")[0] || "listener";

  // Keep roomId reactive when navigating via ?room=... or ?create=1 links
  useEffect(() => {
    const createParam = searchParams.get("create");
    const rawRoom = searchParams.get("room");
    const parsedRoom = normalizeRoomCode(rawRoom);

    if (createParam === "1" && !parsedRoom) {
      const code = generateRoomCode();
      const name = searchParams.get("name") || "Group Listening Room";
      setRoomNameInput(name);
      setIsHost(true);
      setRoomId(code);
      setSearchParams({ room: code }, { replace: true });
      rememberListeningRoom({
        roomId: code,
        roomName: name,
        hostId: myUserId,
        hostName: myName,
        updatedAtMs: Date.now(),
      });
      setRecentRooms(loadRecentListeningRooms());
      return;
    }

    if (parsedRoom && parsedRoom !== roomId) {
      setRoomId(parsedRoom);
      const saved = loadRecentListeningRooms().find((r) => r.roomId === parsedRoom);
      if (saved) {
        setRoomNameInput(saved.roomName);
        if (saved.hostId === myUserId) setIsHost(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Connect to Supabase Realtime Listening Room channel
  useEffect(() => {
    if (!roomId) return;

    const me: ListeningRoomParticipant = {
      userId: myUserId,
      name: myName,
      handle: myHandle,
      avatarUrl: profile?.avatar_url || null,
      isHost,
      joinedAtMs: Date.now(),
    };

    const playerSnap = getMusicPlayerSnapshot();
    let initialHostState = roomStateRef.current;
    if (isHost && !initialHostState) {
      initialHostState = {
        track: playerSnap.currentTrack,
        queue: playerSnap.queue.length
          ? playerSnap.queue
          : playerSnap.currentTrack
            ? [playerSnap.currentTrack]
            : [],
        isPlaying: Boolean(playerSnap.currentTrack && playerSnap.isPlaying),
        positionSec: playerSnap.currentTrack ? playerSnap.currentTime : 0,
        updatedAtMs: Date.now(),
        hostId: myUserId,
        roomName: roomNameInput || "Listening Room",
      };
      setRoomState(initialHostState);
    }

    const pushFreshHostSnapshot = () => {
      if (!isHost || !roomStateRef.current) return;
      const snap = getMusicPlayerSnapshot();
      const current = roomStateRef.current;
      const livePosition =
        current.track && snap.currentTrack?.id === current.track.id
          ? snap.currentTime
          : current.positionSec;
      const refreshed: ListeningRoomPlaybackState = {
        ...current,
        positionSec: livePosition,
        updatedAtMs: Date.now(),
      };
      connRef.current?.sendPlaybackState(refreshed);
    };

    const conn = connectListeningRoom({
      roomId,
      user: me,
      initialHostPlaybackState: isHost ? initialHostState : null,
      onStatus: setConnectionStatus,
      onParticipants: setParticipants,
      onChat: (msg) => {
        setMessages((prev) => {
          if (prev.some((existing) => existing.id === msg.id)) return prev;
          return [...prev.slice(-80), msg];
        });
      },
      onReaction: (reaction) => {
        setFloatingReactions((prev) => [...prev.slice(-10), reaction]);
        window.setTimeout(() => {
          setFloatingReactions((prev) => prev.filter((r) => r.id !== reaction.id));
        }, 2400);
      },
      onSyncRequested: pushFreshHostSnapshot,
      onPeerJoined: pushFreshHostSnapshot,
      onPlaybackState: (incoming) => {
        setRoomState(incoming);
        if (incoming.hostId === myUserId && !isHost) {
          setIsHost(true);
        }
        rememberListeningRoom({
          roomId,
          roomName: incoming.roomName,
          hostId: incoming.hostId,
          hostName: incoming.hostId === myUserId ? myName : "Host",
          currentTrackTitle: incoming.track?.title,
          currentTrackArtwork: incoming.track?.artworkUrl,
          updatedAtMs: Date.now(),
        });
        setRecentRooms(loadRecentListeningRooms());

        if (incoming.hostId === myUserId) return;

        if (!incoming.track) {
          pauseMusic();
          return;
        }
        const expected = computeExpectedPosition(incoming);
        const snap = getMusicPlayerSnapshot();
        const sameTrack = snap.currentTrack?.id === incoming.track.id;

        if (incoming.isPlaying) {
          if (sameTrack) {
            const drift = Math.abs((snap.currentTime || 0) - expected);
            if (!snap.isPlaying) {
              if (drift > 2) seekMusic(expected);
              void resumeMusic();
            } else if (drift > 3.5) {
              seekMusic(expected);
            }
          } else {
            void playTrack(incoming.track, {
              queue: incoming.queue.length ? incoming.queue : [incoming.track],
              startAtSec: expected,
            });
          }
        } else {
          if (sameTrack) {
            if (snap.isPlaying) pauseMusic();
            if (Math.abs((snap.currentTime || 0) - expected) > 2) {
              seekMusic(expected);
            }
          } else {
            pauseMusic();
          }
        }
      },
    });

    connRef.current = conn;

    // Periodic drift check heartbeat from host every 10s while playing
    const heartbeatId = window.setInterval(() => {
      if (!isHost || !roomStateRef.current?.isPlaying || !roomStateRef.current.track) return;
      pushFreshHostSnapshot();
    }, 10_000);

    return () => {
      window.clearInterval(heartbeatId);
      conn.leave();
      connRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, isHost, myUserId, myName, reconnectNonce]);

  // Search Audius tracks to queue inside the room
  useEffect(() => {
    const q = trackQuery.trim();
    if (!q) {
      setTrackResults([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearchingTracks(true);
      searchAudiusCatalog(q, controller.signal)
        .then((res) => {
          if (controller.signal.aborted) return;
          setTrackResults(res.tracks.slice(0, 8));
          setSearchingTracks(false);
        })
        .catch(() => {
          if (!controller.signal.aborted) setSearchingTracks(false);
        });
    }, 320);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trackQuery]);

  const broadcastState = (next: ListeningRoomPlaybackState) => {
    setRoomState(next);
    connRef.current?.sendPlaybackState(next);
    if (roomId) {
      rememberListeningRoom({
        roomId,
        roomName: next.roomName,
        hostId: next.hostId,
        hostName: myName,
        currentTrackTitle: next.track?.title,
        currentTrackArtwork: next.track?.artworkUrl,
        updatedAtMs: Date.now(),
      });
      setRecentRooms(loadRecentListeningRooms());
    }
  };

  const handleCreateRoom = () => {
    const code = generateRoomCode();
    const name = roomNameInput.trim() || "Flick Listening Room";
    setRoomState(null);
    setIsHost(true);
    setRoomId(code);
    setSearchParams({ room: code }, { replace: true });
    rememberListeningRoom({
      roomId: code,
      roomName: name,
      hostId: myUserId,
      hostName: myName,
      currentTrackTitle: player.currentTrack?.title,
      currentTrackArtwork: player.currentTrack?.artworkUrl,
      updatedAtMs: Date.now(),
    });
    setRecentRooms(loadRecentListeningRooms());
    toast.success(`Room ${code} created`);
  };

  const handleJoinRoom = (codeRaw: string) => {
    const code = normalizeRoomCode(codeRaw);
    if (!code) {
      toast.error("Enter a valid Flick room code or invite link");
      return;
    }
    const saved = loadRecentListeningRooms().find((r) => r.roomId === code);
    setRoomState(null);
    setIsHost(Boolean(saved && saved.hostId === myUserId));
    if (saved?.roomName) setRoomNameInput(saved.roomName);
    setRoomId(code);
    setJoinCodeInput(code);
    setSearchParams({ room: code }, { replace: true });
  };

  const handleLeaveRoom = () => {
    connRef.current?.leave();
    connRef.current = null;
    setRoomId(null);
    setRoomState(null);
    setIsHost(false);
    setParticipants([]);
    setMessages([]);
    setSearchParams({}, { replace: true });
  };

  const handleHostPlayTrack = (track: MusicTrack) => {
    const currentQueue = roomState?.queue ?? [];
    const nextQueue = currentQueue.some((t) => t.id === track.id)
      ? currentQueue
      : [...currentQueue, track];
    const next: ListeningRoomPlaybackState = {
      track,
      queue: nextQueue,
      isPlaying: true,
      positionSec: 0,
      updatedAtMs: Date.now(),
      hostId: myUserId,
      roomName: roomState?.roomName || roomNameInput || "Listening Room",
    };
    void playTrack(track, { queue: nextQueue, startAtSec: 0 });
    broadcastState(next);
    setTrackQuery("");
    setTrackResults([]);
  };

  const handleHostSyncCurrentPlaying = () => {
    if (!player.currentTrack) return;
    const next: ListeningRoomPlaybackState = {
      track: player.currentTrack,
      queue: player.queue.length ? player.queue : [player.currentTrack],
      isPlaying: player.isPlaying,
      positionSec: player.currentTime,
      updatedAtMs: Date.now(),
      hostId: myUserId,
      roomName: roomState?.roomName || roomNameInput || "Listening Room",
    };
    broadcastState(next);
    toast.success(`Synced "${player.currentTrack.title}" to room`);
  };

  const handleHostTogglePlay = () => {
    if (!roomState?.track) return;
    const nextPlaying = !roomState.isPlaying;
    const snap = getMusicPlayerSnapshot();
    const pos =
      snap.currentTrack?.id === roomState.track.id ? snap.currentTime : roomState.positionSec;
    if (nextPlaying) {
      if (snap.currentTrack?.id === roomState.track.id) {
        void resumeMusic();
      } else {
        void playTrack(roomState.track, { startAtSec: pos });
      }
    } else {
      pauseMusic();
    }
    broadcastState({
      ...roomState,
      isPlaying: nextPlaying,
      positionSec: pos,
      updatedAtMs: Date.now(),
    });
  };

  const handleHostSkip = () => {
    if (!roomState || roomState.queue.length === 0) return;
    const idx = roomState.track
      ? roomState.queue.findIndex((t) => t.id === roomState.track!.id)
      : -1;
    const nextTrack = roomState.queue[(idx + 1) % roomState.queue.length];
    if (!nextTrack) return;
    void playTrack(nextTrack, { queue: roomState.queue, startAtSec: 0 });
    broadcastState({
      ...roomState,
      track: nextTrack,
      isPlaying: true,
      positionSec: 0,
      updatedAtMs: Date.now(),
    });
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    const msg: ListeningRoomChatMsg = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      userId: myUserId,
      name: myName,
      handle: myHandle,
      text,
      sentAtMs: Date.now(),
    };
    setMessages((prev) => [...prev.slice(-80), msg]);
    connRef.current?.sendChat(msg);
    setChatInput("");
  };

  const handleReaction = (emoji: string) => {
    const r: ListeningRoomReaction = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      userId: myUserId,
      name: myName,
      emoji,
      sentAtMs: Date.now(),
    };
    setFloatingReactions((prev) => [...prev.slice(-10), r]);
    connRef.current?.sendReaction(r);
    window.setTimeout(() => {
      setFloatingReactions((prev) => prev.filter((item) => item.id !== r.id));
    }, 2400);
  };

  const copyInvite = () => {
    if (!roomId) return;
    const origin =
      typeof window !== "undefined" && window.location.origin.startsWith("http")
        ? window.location.origin
        : "https://itzflick.vercel.app";
    const link = `${origin}/music/rooms?room=${encodeURIComponent(roomId)}`;
    void navigator.clipboard
      ?.writeText(link)
      .then(() => toast.success(`Room code ${roomId} & invite link copied`))
      .catch(() => toast.error("Could not copy invite link"));
  };

  const shareInFlick = () => {
    if (!roomId) return;
    openGlobalShareMusic({
      kind: "room",
      id: roomId,
      provider: "flick",
      title: roomState?.roomName || roomNameInput || "Listening Room",
      subtitle: `${roomId}${roomState?.track ? ` · ${roomState.track.title}` : " · Live Room"}`,
      artworkUrl: roomState?.track?.artworkUrl ?? null,
    });
  };

  // Lobby view when not inside a room
  if (!roomId) {
    return (
      <div className="space-y-8">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-[#ff375f] flex items-center gap-1.5">
            <Radio className="w-3.5 h-3.5" />
            <span>Listen Together</span>
          </p>
          <h1 className="mt-1 text-3xl font-black tracking-tight text-white">
            Listening Rooms
          </h1>
          <p className="text-sm text-zinc-400 mt-1.5 max-w-2xl">
            Host synchronized music sessions with Flick friends. Playback timestamps stay synced in real time across devices.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Create Room */}
          <div className="rounded-3xl bg-white/[0.06] backdrop-blur-2xl border border-white/[0.12] p-6 space-y-4">
            <div className="w-11 h-11 rounded-2xl bg-[#ff375f]/15 text-[#ff375f] flex items-center justify-center">
              <Headphones className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-white">Create a room</h2>
              <p className="text-sm text-zinc-400 mt-1">
                Control the shared queue, play/pause, and invite friends with a room code.
              </p>
            </div>
            <input
              type="text"
              value={roomNameInput}
              onChange={(e) => setRoomNameInput(e.target.value)}
              placeholder="Room name"
              maxLength={60}
              className="w-full h-11 px-4 rounded-xl bg-white/[0.06] border border-white/10 focus:border-[#ff375f] focus:outline-none text-sm text-white"
            />
            <button
              type="button"
              onClick={handleCreateRoom}
              className="w-full h-11 rounded-full bg-[#ff375f] hover:bg-[#ff4f73] text-white font-bold text-sm transition shadow-lg shadow-[#ff375f]/25"
            >
              Start Listening Room
            </button>
          </div>

          {/* Join Room */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleJoinRoom(joinCodeInput);
            }}
            className="rounded-3xl bg-white/[0.06] backdrop-blur-2xl border border-white/[0.12] p-6 space-y-4"
          >
            <div className="w-11 h-11 rounded-2xl bg-white/[0.1] text-white flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-white">Join with a code</h2>
              <p className="text-sm text-zinc-400 mt-1">
                Paste a Flick room code (like FLK-8A4M2P) or full invite link to tune in live.
              </p>
            </div>
            <input
              type="text"
              value={joinCodeInput}
              onChange={(e) => setJoinCodeInput(e.target.value)}
              placeholder="FLK-XXXXXX or paste invite link"
              maxLength={220}
              className="w-full h-11 px-4 rounded-xl bg-white/[0.06] border border-white/10 focus:border-[#ff375f] focus:outline-none text-sm text-white tracking-wide"
            />
            <button
              type="submit"
              className="w-full h-11 rounded-full bg-white/15 hover:bg-white/25 text-white font-bold text-sm transition"
            >
              Join Room
            </button>
          </form>
        </div>

        {/* Recent rooms */}
        {recentRooms.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-lg font-bold text-white">Recent Rooms</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {recentRooms.map((r) => (
                <button
                  key={r.roomId}
                  type="button"
                  onClick={() => {
                    setRoomState(null);
                    setIsHost(r.hostId === myUserId);
                    setRoomNameInput(r.roomName);
                    setRoomId(r.roomId);
                    setSearchParams({ room: r.roomId }, { replace: true });
                  }}
                  className="flex items-center gap-3 p-3 rounded-2xl bg-white/[0.06] hover:bg-white/[0.1] backdrop-blur-xl border border-white/[0.1] text-left transition"
                >
                  <div className="w-12 h-12 rounded-xl overflow-hidden shrink-0">
                    <MusicArtwork
                      src={r.currentTrackArtwork}
                      alt={r.roomName}
                      className="w-full h-full"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">{r.roomName}</p>
                    <p className="text-xs text-zinc-400 truncate mt-0.5 tabular-nums">
                      {r.roomId}
                      {r.currentTrackTitle ? ` · ${r.currentTrackTitle}` : ""}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  const connectionLabel =
    connectionStatus === "SUBSCRIBED"
      ? "Live"
      : connectionStatus === "CHANNEL_ERROR" || connectionStatus === "TIMED_OUT"
        ? "Reconnecting…"
        : "Connecting…";

  // Active Listening Room
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
        <div>
          <p className="text-xs text-[#ff375f] font-semibold flex items-center gap-1.5 flex-wrap">
            <Radio className="w-3.5 h-3.5" />
            <span>
              {roomId} · {isHost ? "You are hosting" : "Synced listener"} · {connectionLabel}
            </span>
          </p>
          <h1 className="text-2xl font-extrabold text-white mt-0.5">
            {roomState?.roomName || roomNameInput}
          </h1>
        </div>
        <div className="flex items-center flex-wrap gap-2">
          {(connectionStatus === "CHANNEL_ERROR" || connectionStatus === "TIMED_OUT") && (
            <button
              type="button"
              onClick={() => setReconnectNonce((n) => n + 1)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-amber-500/20 hover:bg-amber-500/30 text-xs font-semibold text-amber-200 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          )}
          <button
            type="button"
            onClick={shareInFlick}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#ff375f]/20 hover:bg-[#ff375f]/30 border border-[#ff375f]/40 text-xs sm:text-sm font-semibold text-white whitespace-nowrap"
          >
            <Share2 className="w-4 h-4 text-[#ff375f]" />
            <span>Invite in Flick</span>
          </button>
          <button
            type="button"
            onClick={copyInvite}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 backdrop-blur-xl text-xs sm:text-sm font-semibold text-white whitespace-nowrap"
          >
            <Copy className="w-4 h-4" />
            <span>Copy code</span>
          </button>
          <button
            type="button"
            onClick={handleLeaveRoom}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-red-500/15 hover:bg-red-500/25 text-xs sm:text-sm font-semibold text-red-200 whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            <span>Leave</span>
          </button>
        </div>
      </div>

      {/* Main grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Now Playing + Host Queue Picker */}
        <div className="lg:col-span-2 space-y-5">
          <div className="relative rounded-3xl bg-white/[0.06] backdrop-blur-2xl border border-white/[0.12] p-6 overflow-hidden">
            {/* Floating reactions */}
            {floatingReactions.length > 0 && (
              <div className="absolute right-5 top-4 flex gap-1.5 pointer-events-none">
                {floatingReactions.map((r) => (
                  <span key={r.id} className="text-2xl animate-bounce" title={r.name}>
                    {r.emoji}
                  </span>
                ))}
              </div>
            )}

            {roomState?.track ? (
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-5">
                <div className="w-28 h-28 rounded-2xl overflow-hidden shrink-0 shadow-xl">
                  <MusicArtwork
                    src={roomState.track.artworkUrl}
                    alt={roomState.track.title}
                    className="w-full h-full"
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-[#ff375f]">
                    {roomState.isPlaying ? "Now Playing" : "Paused"}
                  </p>
                  <h2 className="text-2xl font-bold text-white truncate mt-0.5">
                    {roomState.track.title}
                  </h2>
                  <p className="text-sm text-zinc-400 truncate">
                    {roomState.track.artist.name} ·{" "}
                    <span className="tabular-nums">
                      {formatTrackDuration(roomState.track.durationSec)}
                    </span>
                  </p>

                  {player.error && (
                    <div className="mt-3 flex items-center gap-2 text-xs text-amber-200 bg-amber-500/15 px-3 py-2 rounded-xl">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{player.error}</span>
                    </div>
                  )}

                  <div className="mt-4 flex items-center flex-wrap gap-2.5">
                    {isHost ? (
                      <>
                        <button
                          type="button"
                          onClick={handleHostTogglePlay}
                          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-white text-[#08090c] font-bold text-sm shadow-lg"
                        >
                          {roomState.isPlaying ? (
                            <>
                              <Pause className="w-4 h-4 fill-current" />
                              <span>Pause</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-4 h-4 fill-current" />
                              <span>Play</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={handleHostSkip}
                          className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white"
                          aria-label="Skip track"
                        >
                          <SkipForward className="w-4 h-4" />
                        </button>
                        {player.currentTrack &&
                          player.currentTrack.id !== roomState.track.id && (
                            <button
                              type="button"
                              onClick={handleHostSyncCurrentPlaying}
                              className="px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold text-white"
                            >
                              Switch to: {player.currentTrack.title.slice(0, 20)}
                            </button>
                          )}
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          connRef.current?.requestSync();
                          toast("Syncing with host…");
                        }}
                        className="px-4 py-2 rounded-full bg-white/15 hover:bg-white/25 text-xs font-semibold text-white"
                      >
                        Re-sync with host
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-6 text-center space-y-2.5">
                <Headphones className="w-8 h-8 mx-auto text-zinc-600" />
                <p className="text-base font-bold text-white">No track playing yet</p>
                <p className="text-sm text-zinc-400">
                  {isHost
                    ? "Search below to pick a track for the room."
                    : "Waiting for the host to start the music."}
                </p>
                {isHost && player.currentTrack && (
                  <button
                    type="button"
                    onClick={handleHostSyncCurrentPlaying}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#ff375f] text-white text-xs font-bold"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Play “{player.currentTrack.title}” in room</span>
                  </button>
                )}
              </div>
            )}

            {/* Quick reactions */}
            <div className="mt-5 pt-4 border-t border-white/[0.06] flex items-center gap-2 flex-wrap">
              <span className="text-xs text-zinc-500 mr-1">React:</span>
              {REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => handleReaction(emoji)}
                  className="w-9 h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.18] text-base flex items-center justify-center transition active:scale-90"
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>

          {/* Host Track Search */}
          {isHost && (
            <div className="rounded-3xl bg-white/[0.06] backdrop-blur-2xl border border-white/[0.12] p-5 space-y-3">
              <h3 className="text-sm font-bold text-white">Pick a track for the room</h3>
              <div className="relative">
                <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={trackQuery}
                  onChange={(e) => setTrackQuery(e.target.value)}
                  placeholder="Search songs to play together..."
                  className="w-full h-11 pl-10 pr-4 rounded-xl bg-white/[0.06] border border-white/10 focus:border-[#ff375f] focus:outline-none text-sm text-white"
                />
              </div>
              {searchingTracks && (
                <p className="text-xs text-zinc-400">Searching Flick Music…</p>
              )}
              {trackResults.length > 0 && (
                <div className="space-y-1 max-h-72 overflow-y-auto">
                  {trackResults.map((track) => (
                    <button
                      key={track.id}
                      type="button"
                      onClick={() => handleHostPlayTrack(track)}
                      className="w-full flex items-center gap-3 p-2 rounded-xl hover:bg-white/[0.08] text-left transition"
                    >
                      <div className="w-10 h-10 rounded-lg overflow-hidden shrink-0">
                        <MusicArtwork
                          src={track.artworkUrl}
                          alt={track.title}
                          className="w-full h-full"
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{track.title}</p>
                        <p className="text-xs text-zinc-400 truncate">{track.artist.name}</p>
                      </div>
                      <span className="text-xs text-[#ff375f] font-semibold px-2.5 py-1 rounded-full bg-[#ff375f]/15">
                        Play
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Participants */}
          <div className="rounded-3xl bg-white/[0.06] backdrop-blur-2xl border border-white/[0.12] p-5 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-[#ff375f]" />
              <span className="tabular-nums">Listeners ({participants.length || 1})</span>
            </h3>
            <div className="flex flex-wrap gap-2">
              {(participants.length
                ? participants
                : [
                    {
                      userId: myUserId,
                      name: myName,
                      handle: myHandle,
                      isHost,
                      joinedAtMs: Date.now(),
                    },
                  ]
              ).map((p) => (
                <div
                  key={p.userId}
                  className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/[0.08] text-xs text-zinc-200"
                >
                  <span className="w-2 h-2 rounded-full bg-[#ff375f]" />
                  <span className="font-medium">{p.name}</span>
                  {p.isHost && <span className="text-[#ff375f] font-semibold">Host</span>}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Room Chat */}
        <div className="rounded-3xl bg-white/[0.06] backdrop-blur-2xl border border-white/[0.12] p-4 flex flex-col h-[460px] lg:h-[560px]">
          <h3 className="text-sm font-bold text-white pb-3 border-b border-white/[0.08]">
            Room Chat
          </h3>
          <div className="flex-1 overflow-y-auto py-3 space-y-2.5">
            {messages.length === 0 ? (
              <p className="text-xs text-zinc-500 text-center py-8">
                Say hi to everyone listening in this room.
              </p>
            ) : (
              messages.map((m) => {
                const mine = m.userId === myUserId;
                return (
                  <div
                    key={m.id}
                    className={`rounded-2xl px-3.5 py-2 text-sm ${
                      mine ? "bg-[#ff375f]/20 text-white ml-6" : "bg-white/[0.08] text-zinc-200 mr-6"
                    }`}
                  >
                    <p className="text-[11px] font-semibold text-zinc-400">
                      {mine ? "You" : m.name}
                    </p>
                    <p className="mt-0.5 break-words">{m.text}</p>
                  </div>
                );
              })
            )}
          </div>
          <form onSubmit={handleSendChat} className="pt-3 border-t border-white/[0.08] flex gap-2">
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Write a message..."
              className="flex-1 h-10 px-3.5 rounded-full bg-white/[0.06] border border-white/10 focus:border-[#ff375f] focus:outline-none text-sm text-white"
            />
            <button
              type="submit"
              aria-label="Send message"
              className="w-10 h-10 rounded-full bg-[#ff375f] text-white flex items-center justify-center shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
