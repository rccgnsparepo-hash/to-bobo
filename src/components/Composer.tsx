import { useState, useRef, useEffect } from "react";
import { ImagePlus, X, Mic, Video, Music, Link2, Sparkles, Loader2, Smile, Building2, Newspaper, Check, Globe, Users, Lock, Undo2 } from "lucide-react";
import { FullEmojiPicker } from "@/components/common/FullEmojiPicker";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { toast } from "sonner";
import { Avatar } from "./Avatar";
import { UploadProgress, type UploadStage } from "./UploadProgress";
import { notify } from "@/lib/notify";
import { triggerNotchNotification } from "@/lib/notchNotification";
import {
  getSupportedAudioMimeType,
  classifyMicError,
  type MicErrorInfo,
} from "@/lib/audioRecorder";
import { MicPermissionModal } from "@/components/chat/MicPermissionModal";
import { detectSocialUrl, resolveSocialEmbed, type SocialEmbed } from "@/lib/socialEmbeds";
import { SocialEmbedCard } from "@/components/social/SocialEmbedCard";
import { motion } from "framer-motion";
import { AutocorrectBar } from "@/components/common/AutocorrectBar";
import { applyInlineAutocorrect } from "@/lib/autocorrect";
import { isUserVerified } from "@/lib/verification";
import {
  checkDailyPostLimit,
  getDailyPostLimit,
  recordPostCreation,
  getCachedTodayCount,
} from "@/lib/dailyPostLimits";
import {
  INSTITUTION_NEWS_CATEGORIES,
  INSTITUTION_TYPES,
  type InstitutionNewsCategoryId,
  type InstitutionType,
  type NewsUrgency,
} from "@/lib/institutionalNews";
import { useInstitutionalNews } from "@/context/InstitutionalNewsProvider";
import { encodePostMeta, getReplyPolicyLabel, type ReplyPolicy } from "@/lib/postMeta";
import { QuotedPostPreview, type QuotedPostData } from "@/components/post/QuotedPostPreview";

export function Composer({
  onPosted,
  defaultMode = "flick",
  quotedPost = null,
}: {
  onPosted: () => void;
  defaultMode?: "flick" | "institution";
  quotedPost?: QuotedPostData | null;
}) {
  const { user, profile } = useAuth();
  const {
    institutionProfile,
    isDesignatedInstitution,
    activateInstitutionAccount,
    deactivateInstitutionAccount,
    encodeNewsPost,
  } = useInstitutionalNews();
  const [composeMode, setComposeMode] = useState<"flick" | "institution">(defaultMode);
  const [text, setText] = useState("");
  const [newsHeadline, setNewsHeadline] = useState("");
  const [newsCategory, setNewsCategory] = useState<InstitutionNewsCategoryId>(
    institutionProfile?.defaultCategory || "campus"
  );
  const [newsUrgency, setNewsUrgency] = useState<NewsUrgency>("standard");
  const [editingInstitution, setEditingInstitution] = useState(false);
  const [instNameDraft, setInstNameDraft] = useState("");
  const [instTypeDraft, setInstTypeDraft] = useState<InstitutionType>("University / Faculty");
  const [savingInst, setSavingInst] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [stages, setStages] = useState<UploadStage[]>([]);
  const [micModalOpen, setMicModalOpen] = useState(false);
  const [micErrorInfo, setMicErrorInfo] = useState<MicErrorInfo | null>(null);
  const [embed, setEmbed] = useState<SocialEmbed | null>(null);
  const [resolvingEmbed, setResolvingEmbed] = useState(false);
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkInput, setLinkInput] = useState("");
  const [showEmoji, setShowEmoji] = useState(false);
  const [replyPolicy, setReplyPolicy] = useState<ReplyPolicy>("everyone");
  const [showReplyMenu, setShowReplyMenu] = useState(false);
  const [altText, setAltText] = useState("");
  const [showAltEditor, setShowAltEditor] = useState(false);
  const [undoCountdown, setUndoCountdown] = useState<number | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const undoIntervalRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const imgRef = useRef<HTMLInputElement>(null);
  const vidRef = useRef<HTMLInputElement>(null);
  const audRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
      if (undoIntervalRef.current) window.clearInterval(undoIntervalRef.current);
    };
  }, []);

  // Daily post limits: 12 for verified, 9 for unverified
  const isVerified = Boolean(
    isUserVerified(user?.id) || profile?.is_verified || (profile as unknown as { verified?: boolean })?.verified
  );
  const dailyLimit = getDailyPostLimit(isVerified);
  const [todayPostCount, setTodayPostCount] = useState<number>(() =>
    user ? getCachedTodayCount(user.id) : 0
  );

  useEffect(() => {
    if (!user) return;
    void checkDailyPostLimit(user.id, isVerified).then((res) => {
      setTodayPostCount(res.count);
    });

    const onLimitUpdate = () => {
      setTodayPostCount(getCachedTodayCount(user.id));
    };
    window.addEventListener("flick:daily-limit-updated", onLimitUpdate);

    return () => window.removeEventListener("flick:daily-limit-updated", onLimitUpdate);
  }, [user, isVerified]);

  useEffect(() => {
    if (institutionProfile) {
      setNewsCategory(institutionProfile.defaultCategory || "campus");
      setInstNameDraft(institutionProfile.institutionName);
      setInstTypeDraft(institutionProfile.institutionType);
    } else {
      setInstNameDraft(profile?.display_name || "");
    }
  }, [institutionProfile, profile?.display_name]);

  useEffect(() => {
    setComposeMode(defaultMode);
  }, [defaultMode]);

  const handleSaveInstitution = async () => {
    if (!user) return;
    setSavingInst(true);
    try {
      const saved = await activateInstitutionAccount({
        institutionName: instNameDraft,
        institutionType: instTypeDraft,
        defaultCategory: newsCategory,
      });
      if (saved) {
        setEditingInstitution(false);
        toast.success(`Designated Institution active: ${saved.institutionName}`);
      }
    } finally {
      setSavingInst(false);
    }
  };

  const remainingFlicks = Math.max(0, dailyLimit - todayPostCount);

  const checkTextForEmbed = async (val: string, skipAutocorrect = false) => {
    let finalVal = val;
    if (!skipAutocorrect && val.endsWith(" ") && !text.endsWith(" ")) {
      const res = applyInlineAutocorrect(val);
      if (res.corrected) {
        finalVal = res.newText;
      }
    }
    setText(finalVal);
    if (embed) return;
    const detected = detectSocialUrl(finalVal);
    if (detected) {
      setResolvingEmbed(true);
      try {
        const resolved = await resolveSocialEmbed(detected.url);
        if (resolved) {
          setEmbed(resolved);
          toast.success(`Imported post from ${resolved.platform === "twitter" ? "X" : resolved.platform}!`);
        }
      } catch {}
      setResolvingEmbed(false);
    }
  };

  const importLinkDirectly = async (urlToImport: string) => {
    if (!urlToImport.trim()) return;
    setResolvingEmbed(true);
    try {
      const resolved = await resolveSocialEmbed(urlToImport.trim());
      if (resolved) {
        setEmbed(resolved);
        if (!text.trim()) {
          setText(resolved.caption || resolved.url);
        } else if (!text.includes(resolved.url)) {
          setText((prev) => `${prev}\n${resolved.url}`);
        }
        setShowLinkInput(false);
        setLinkInput("");
        toast.success(`Imported post from ${resolved.platform === "twitter" ? "X" : resolved.platform}! ⚡️`);
      } else {
        toast.error("Please paste a valid Instagram, Twitter (X), or TikTok post link");
      }
    } catch {
      toast.error("Failed to parse social link");
    } finally {
      setResolvingEmbed(false);
    }
  };

  const pick = (f: File, maxMb: number) => {
    if (f.size > maxMb * 1024 * 1024) {
      toast.error(`File over ${maxMb}MB`);
      return;
    }
    setFile(f);
    setPreview(URL.createObjectURL(f));
  };

  const recordVoice = async () => {
    if (recording) {
      recorderRef.current?.stop();
      return;
    }
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Microphone API not available in this browser context.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const { mimeType, extension } = getSupportedAudioMimeType();
      const options = mimeType ? { mimeType } : undefined;
      const rec = new MediaRecorder(stream, options);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: mimeType || "audio/webm" });
        const f = new File([blob], `voice-${Date.now()}.${extension}`, { type: mimeType || "audio/webm" });
        setFile(f);
        setPreview(URL.createObjectURL(f));
        setRecording(false);
      };
      rec.start(250);
      recorderRef.current = rec;
      setRecording(true);
      setTimeout(() => {
        if (rec.state === "recording") rec.stop();
      }, 120000);
    } catch (err) {
      const info = classifyMicError(err);
      setMicErrorInfo(info);
      setMicModalOpen(true);
      toast.error(info.title, { description: info.message });
    }
  };

  const retryMicPermission = async (): Promise<boolean> => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      return true;
    } catch {
      return false;
    }
  };

  const cancelUndoPost = () => {
    if (undoTimerRef.current) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    if (undoIntervalRef.current) {
      window.clearInterval(undoIntervalRef.current);
      undoIntervalRef.current = null;
    }
    setUndoCountdown(null);
    toast.info("Post cancelled — back to editing");
  };

  const commitPost = async () => {
    const isInstitutionMode = composeMode === "institution";
    if (!user) return;
    setBusy(true);
    const upStage: UploadStage = {
      label: file ? `Uploading ${file.name}` : "Preparing",
      progress: 5,
      status: "active",
    };
    const postStage: UploadStage = {
      label: isInstitutionMode ? "Publishing bulletin" : "Publishing flick",
      progress: 0,
      status: "active",
    };
    setStages([upStage, postStage]);
    try {
      let media_url: string | null = null;
      let media_type = "text";
      let image_url: string | null = null;
      if (file) {
        const path = `${user.id}/${crypto.randomUUID()}-${file.name}`;
        const ticker = setInterval(() => {
          setStages((s) =>
            s.map((x, i) => (i === 0 && x.progress < 88 ? { ...x, progress: x.progress + 7 } : x)),
          );
        }, 250);
        const { error: upErr } = await supabase.storage
          .from("media")
          .upload(path, file, { contentType: file.type });
        clearInterval(ticker);
        if (upErr) throw upErr;
        setStages((s) => s.map((x, i) => (i === 0 ? { ...x, progress: 100, status: "done" } : x)));
        media_url = supabase.storage.from("media").getPublicUrl(path).data.publicUrl;
        if (file.type.startsWith("image/")) {
          media_type = "image";
          image_url = media_url;
        } else if (file.type.startsWith("video/")) media_type = "video";
        else if (file.type.startsWith("audio/")) media_type = "audio";
      } else {
        setStages((s) => s.map((x, i) => (i === 0 ? { ...x, progress: 100, status: "done" } : x)));
        if (embed) {
          image_url = embed.mediaUrl || null;
          media_url = embed.mediaUrl || null;
          media_type = embed.mediaType || "image";
        }
      }
      setStages((s) => s.map((x, i) => (i === 1 ? { ...x, progress: 60 } : x)));

      const baseContent = isInstitutionMode && isDesignatedInstitution
        ? encodeNewsPost({
            category: newsCategory,
            urgency: newsUrgency,
            headline: newsHeadline.trim(),
            body: text.trim() || (embed ? embed.caption || embed.url : ""),
          })
        : text.trim() || (embed ? embed.caption || embed.url : "");

      const finalContent = encodePostMeta(baseContent, {
        replyPolicy,
        altText: media_type === "image" && altText.trim() ? altText.trim() : undefined,
        quotedPostId: quotedPost?.id,
      });

      const { data: insertedPost, error } = await supabase
        .from("posts")
        .insert({
          author_id: user.id,
          content: finalContent,
          image_url,
          media_url,
          media_type,
        })
        .select("id")
        .single();
      if (error) throw error;
      const createdPostId = insertedPost?.id as string | undefined;
      setStages((s) => s.map((x, i) => (i === 1 ? { ...x, progress: 100, status: "done" } : x)));
      const { data: recipients } = await supabase
        .from("profiles")
        .select("id")
        .neq("id", user.id)
        .limit(500);

      const categoryLabel =
        INSTITUTION_NEWS_CATEGORIES.find((c) => c.id === newsCategory)?.label || "News";
      const bulletinUrl = createdPostId
        ? `/?post=${createdPostId}`
        : `/explore?tab=news&cat=${newsCategory}`;
      const authorMeta = {
        id: user.id,
        handle: profile?.handle || "",
        display_name: profile?.display_name || "",
        avatar_url: profile?.avatar_url ?? null,
      };

      notify({
        kind: "post",
        title: isInstitutionMode
          ? `${institutionProfile?.institutionName || "Institution"} · ${categoryLabel}`
          : undefined,
        message: isInstitutionMode
          ? newsHeadline.trim()
          : text.trim().slice(0, 120) || "Posted a flick",
        actor: authorMeta,
        recipients: (recipients ?? []).map((r) => r.id),
        url: isInstitutionMode
          ? bulletinUrl
          : profile?.handle
            ? `/u/${profile.handle}`
            : "/",
        data: isInstitutionMode
          ? {
              post_id: createdPostId,
              news_category: newsCategory,
              urgency: newsUrgency,
              institution: institutionProfile?.institutionName,
            }
          : undefined,
        dedupe_id: createdPostId ? `post:${createdPostId}` : `post:${user.id}:${Date.now()}`,
      });
      if (isInstitutionMode) {
        window.dispatchEvent(
          new CustomEvent("flick:institutional-news-alert", {
            detail: {
              id: createdPostId || `pub-${Date.now()}`,
              postId: createdPostId,
              category: newsCategory,
              categoryLabel,
              institutionName: institutionProfile?.institutionName || profile?.display_name || "Institution",
              institutionType: institutionProfile?.institutionType || "Organization",
              urgency: newsUrgency,
              headline: newsHeadline.trim(),
              body: text.trim().slice(0, 140),
              url: bulletinUrl,
              author: authorMeta,
            },
          })
        );
      } else {
        triggerNotchNotification({
          kind: "post",
          title: "Your flick is live! ⚡️",
          message: text.trim().slice(0, 80) || "Published to Explore feed",
          actor: {
            id: user.id,
            display_name: profile?.display_name || "You",
            handle: profile?.handle || "user",
            avatar_url: profile?.avatar_url,
          },
          url: profile?.handle ? `/u/${profile.handle}` : "/",
        });
      }
      toast.success(isInstitutionMode ? "Institutional news bulletin published" : "Flick posted");
      recordPostCreation(user.id);
      setTodayPostCount((prev) => prev + 1);
      window.dispatchEvent(new CustomEvent("flick:feed-refresh"));
      setTimeout(() => setStages([]), 1800);
      setText("");
      setNewsHeadline("");
      setNewsUrgency("standard");
      setFile(null);
      setPreview(null);
      setEmbed(null);
      setAltText("");
      setShowAltEditor(false);
      setReplyPolicy("everyone");
      onPosted();
    } catch (e) {
      setStages((s) =>
        s.map((x) => (x.status === "active" ? { ...x, status: "error", detail: "failed" } : x)),
      );
      toast.error((e as Error).message);
      setTimeout(() => setStages([]), 4000);
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    const isInstitutionMode = composeMode === "institution";
    if (!user) return;
    if (isInstitutionMode) {
      if (!isDesignatedInstitution || !institutionProfile?.institutionName.trim()) {
        setEditingInstitution(true);
        toast.info("Activate your Designated Institution Account first to post categorized news");
        return;
      }
      if (!newsHeadline.trim() || (!text.trim() && !file && !embed)) {
        toast.error("Add a headline and news summary to publish");
        return;
      }
    } else if (!text.trim() && !file && !embed && !quotedPost) {
      return;
    }

    if (remainingFlicks <= 0) {
      toast.error(
        `Daily flick limit reached (${dailyLimit}/day). ${
          isVerified ? "Limit resets at midnight." : "Get Verified to unlock 12 flicks daily!"
        }`
      );
      return;
    }

    // 5-second Undo Post grace window before committing (like X)
    if (undoCountdown !== null) return;
    setUndoCountdown(4);
    undoIntervalRef.current = window.setInterval(() => {
      setUndoCountdown((prev) => (prev !== null && prev > 1 ? prev - 1 : prev));
    }, 1000);
    undoTimerRef.current = window.setTimeout(() => {
      if (undoIntervalRef.current) {
        window.clearInterval(undoIntervalRef.current);
        undoIntervalRef.current = null;
      }
      undoTimerRef.current = null;
      setUndoCountdown(null);
      void commitPost();
    }, 4000);
  };

  const isImage = file?.type.startsWith("image/");
  const isVideo = file?.type.startsWith("video/");
  const isAudio = file?.type.startsWith("audio/");

  return (
    <div data-coach="coach-composer" className="border-b border-border p-4 flex gap-3">
      <Avatar url={profile?.avatar_url} name={profile?.display_name} size={44} />
      <div className="flex-1">
        {/* Post Type Switcher: Standard Flick vs Institutional News Bulletin */}
        <div className="mb-3 flex items-center justify-between gap-2 flex-wrap">
          <div
            role="group"
            aria-label="Composer mode"
            className="inline-flex items-center bg-secondary/80 p-0.5 rounded-xl border border-border"
          >
            <button
              type="button"
              onClick={() => setComposeMode("flick")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
                composeMode === "flick"
                  ? "bg-snap text-snap-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Flick</span>
            </button>
            <button
              type="button"
              onClick={() => setComposeMode("institution")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
                composeMode === "institution"
                  ? "bg-snap text-snap-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Institution News</span>
            </button>
          </div>

          <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
            {remainingFlicks}/{dailyLimit} left today
          </span>
        </div>

        {/* Institutional News Desk & Category Controls */}
        {composeMode === "institution" && (
          <div className="mb-3 p-3.5 rounded-2xl bg-secondary/50 border border-border space-y-3">
            {!isDesignatedInstitution || editingInstitution ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-snap" />
                    {isDesignatedInstitution
                      ? "Update Designated Institution"
                      : "Designate Institution Account"}
                  </span>
                  {isDesignatedInstitution && (
                    <button
                      type="button"
                      onClick={() => setEditingInstitution(false)}
                      className="text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      Cancel
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Only designated institution accounts can publish categorized news updates.
                </p>
                <div className="grid sm:grid-cols-2 gap-2">
                  <input
                    value={instNameDraft}
                    onChange={(e) => setInstNameDraft(e.target.value)}
                    placeholder="Institution name (e.g. CS Dept, Student Union)"
                    className="bg-background border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-snap"
                  />
                  <select
                    value={instTypeDraft}
                    onChange={(e) => setInstTypeDraft(e.target.value as InstitutionType)}
                    className="bg-background border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-snap"
                  >
                    {INSTITUTION_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingInst}
                    onClick={() => void handleSaveInstitution()}
                    className="px-3.5 py-1.5 rounded-xl bg-snap text-snap-foreground text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{savingInst ? "Saving…" : "Activate Institution Desk"}</span>
                  </button>
                  {isDesignatedInstitution && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingInstitution(false);
                        void deactivateInstitutionAccount();
                      }}
                      className="px-3 py-1.5 rounded-xl bg-background border border-border text-xs text-muted-foreground hover:text-foreground"
                    >
                      Pause Desk
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Newspaper className="w-4 h-4 text-snap shrink-0" />
                  <span className="font-bold text-foreground truncate">
                    {institutionProfile?.institutionName}
                  </span>
                  <span className="text-muted-foreground truncate">
                    · {institutionProfile?.institutionType}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (institutionProfile) {
                      setInstNameDraft(institutionProfile.institutionName);
                      setInstTypeDraft(institutionProfile.institutionType);
                    }
                    setEditingInstitution(true);
                  }}
                  className="text-[11px] font-semibold text-snap hover:underline shrink-0"
                >
                  Edit Desk
                </button>
              </div>
            )}

            {/* News Category Selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span className="font-semibold uppercase tracking-wider">News Category</span>
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNewsUrgency("standard")}
                    className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-semibold transition ${
                      newsUrgency === "standard"
                        ? "bg-foreground text-background"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Standard
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewsUrgency("breaking")}
                    className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-semibold transition ${
                      newsUrgency === "breaking"
                        ? "bg-rose-500 text-white"
                        : "text-muted-foreground hover:text-rose-400"
                    }`}
                  >
                    Breaking Alert
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {INSTITUTION_NEWS_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setNewsCategory(cat.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition whitespace-nowrap ${
                      newsCategory === cat.id
                        ? "bg-snap text-snap-foreground border-transparent"
                        : "bg-background/70 text-muted-foreground hover:text-foreground border-border"
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            <input
              value={newsHeadline}
              onChange={(e) => setNewsHeadline(e.target.value.slice(0, 140))}
              placeholder="Official bulletin headline (required)…"
              className="w-full bg-background border border-border rounded-xl px-3 py-2 text-sm font-semibold text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-snap"
            />
          </div>
        )}

        <textarea
          value={text}
          onChange={(e) => checkTextForEmbed(e.target.value.slice(0, 500))}
          placeholder={
            composeMode === "institution"
              ? "Write the full institutional announcement or update…"
              : "What's flickering? (Paste Instagram, X, or TikTok links to auto-embed)"
          }
          className="w-full bg-transparent text-xl placeholder:text-muted-foreground resize-none focus:outline-none min-h-[60px]"
        />

        {/* Live Auto-Correct & Spelling Suggestions Bar */}
        <AutocorrectBar
          currentText={text}
          onApplyCorrection={(updated) => checkTextForEmbed(updated.slice(0, 500), true)}
          className="rounded-xl my-1"
        />

        {resolvingEmbed && (
          <div className="flex items-center gap-2 py-2 px-3 rounded-xl bg-secondary/60 text-xs text-snap animate-pulse font-mono">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Resolving social media embed preview…</span>
          </div>
        )}

        {/* Social Link Importer Box */}
        {showLinkInput && (
          <div className="p-3 mb-3 rounded-2xl bg-secondary/80 border border-border space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-foreground">
              <span className="flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-snap" />
                <span>Import from Instagram, X, or TikTok</span>
              </span>
              <button
                type="button"
                onClick={() => setShowLinkInput(false)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex gap-2">
              <input
                value={linkInput}
                onChange={(e) => setLinkInput(e.target.value)}
                placeholder="Paste link: https://x.com/..., instagram.com/p/..., tiktok.com/..."
                className="flex-1 bg-background px-3 py-1.5 rounded-xl text-xs border border-border focus:outline-none focus:ring-1 focus:ring-snap text-foreground"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void importLinkDirectly(linkInput);
                  }
                }}
              />
              <button
                type="button"
                onClick={() => importLinkDirectly(linkInput)}
                disabled={resolvingEmbed || !linkInput.trim()}
                className="px-3.5 py-1.5 rounded-xl bg-snap text-snap-foreground text-xs font-bold hover:brightness-105 transition disabled:opacity-50"
              >
                Import
              </button>
            </div>
          </div>
        )}

        {/* Live Social Embed Preview */}
        {embed && (
          <div className="relative mt-2">
            <SocialEmbedCard embed={embed} />
            <button
              type="button"
              onClick={() => setEmbed(null)}
              className="absolute top-2 right-2 bg-black/70 hover:bg-black p-1.5 rounded-full text-white transition z-10"
              title="Remove embed"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {preview && (
          <div className="space-y-2">
            <div className="relative inline-block max-w-full">
              {isImage && (
                <img src={preview} alt={altText || ""} className="rounded-2xl max-h-72 border border-border" />
              )}
              {isVideo && (
                <video src={preview} controls className="rounded-2xl max-h-72 border border-border" />
              )}
              {isAudio && <audio src={preview} controls className="w-full" />}
              {isImage && (
                <button
                  type="button"
                  onClick={() => setShowAltEditor((v) => !v)}
                  className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-black/75 text-white text-[10px] font-bold tracking-wider hover:bg-black transition"
                >
                  {altText.trim() ? "ALT ✓" : "+ ALT"}
                </button>
              )}
              <button
                onClick={() => {
                  setFile(null);
                  setPreview(null);
                  setAltText("");
                  setShowAltEditor(false);
                }}
                className="absolute top-2 right-2 bg-black/60 backdrop-blur p-1.5 rounded-full"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {isImage && showAltEditor && (
              <div className="p-2.5 rounded-xl bg-secondary/50 border border-border space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
                  <span>Image description (ALT)</span>
                  <span className="font-mono">{480 - altText.length}</span>
                </div>
                <input
                  value={altText}
                  onChange={(e) => setAltText(e.target.value.slice(0, 480))}
                  placeholder="Describe this photo for people who can't see it…"
                  className="w-full bg-background border border-border rounded-lg px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-snap"
                />
              </div>
            )}
          </div>
        )}

        {/* Quoted Post Preview when quoting */}
        {quotedPost && (
          <QuotedPostPreview post={quotedPost} compact clickable={false} />
        )}

        {/* Reply Audience Selector */}
        <div className="relative mt-2.5 pt-2 border-t border-border/50 flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setShowReplyMenu((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold text-snap hover:bg-snap/10 transition"
          >
            {replyPolicy === "everyone" && <Globe className="w-3.5 h-3.5" />}
            {replyPolicy === "following" && <Users className="w-3.5 h-3.5" />}
            {replyPolicy === "none" && <Lock className="w-3.5 h-3.5" />}
            <span>{getReplyPolicyLabel(replyPolicy)}</span>
          </button>

          {showReplyMenu && (
            <div className="absolute left-0 top-10 z-20 w-56 rounded-2xl bg-card border border-border shadow-xl p-1.5 space-y-0.5">
              {(["everyone", "following", "none"] as ReplyPolicy[]).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => {
                    setReplyPolicy(opt);
                    setShowReplyMenu(false);
                  }}
                  className={`w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium transition ${
                    replyPolicy === opt
                      ? "bg-snap/15 text-snap font-bold"
                      : "text-foreground hover:bg-secondary"
                  }`}
                >
                  {opt === "everyone" && <Globe className="w-3.5 h-3.5" />}
                  {opt === "following" && <Users className="w-3.5 h-3.5" />}
                  {opt === "none" && <Lock className="w-3.5 h-3.5" />}
                  <span>{getReplyPolicyLabel(opt)}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Undo Post grace countdown bar */}
        {undoCountdown !== null && (
          <div className="mt-2.5 p-2.5 rounded-xl bg-snap/15 border border-snap/40 flex items-center justify-between gap-3 text-xs">
            <span className="font-semibold text-foreground">
              Sending in <span className="font-mono text-snap">{undoCountdown}s</span>…
            </span>
            <button
              type="button"
              onClick={cancelUndoPost}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-background border border-border text-foreground font-bold hover:bg-secondary transition"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>Undo</span>
            </button>
          </div>
        )}

        <div className="flex items-center justify-between mt-3">
          <div className="flex gap-1 items-center">
            <button
              onClick={() => imgRef.current?.click()}
              className="p-2 rounded-full hover:bg-secondary text-primary"
              title="Add Image"
            >
              <ImagePlus className="w-5 h-5" />
            </button>
            <button
              onClick={() => vidRef.current?.click()}
              className="p-2 rounded-full hover:bg-secondary text-primary"
              title="Add Video"
            >
              <Video className="w-5 h-5" />
            </button>
            <button
              onClick={() => audRef.current?.click()}
              className="p-2 rounded-full hover:bg-secondary text-primary"
              title="Add Audio"
            >
              <Music className="w-5 h-5" />
            </button>
            <button
              onClick={recordVoice}
              className={`p-2 rounded-full hover:bg-secondary ${recording ? "text-red-500 animate-pulse" : "text-primary"}`}
              title="Record Voice"
            >
              <Mic className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setShowLinkInput(!showLinkInput)}
              className={`p-2 rounded-full hover:bg-secondary ${showLinkInput ? "text-snap bg-snap/15" : "text-primary"}`}
              title="Import Instagram, X, or TikTok Post"
            >
              <Link2 className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setShowEmoji(!showEmoji)}
              className={`p-2 rounded-full hover:bg-secondary transition ${showEmoji ? "text-snap bg-snap/15" : "text-primary"}`}
              title="Add emojis"
            >
              <Smile className="w-5 h-5" />
            </button>
            <input
              ref={imgRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => e.target.files?.[0] && pick(e.target.files[0], 10)}
            />
            <input
              ref={vidRef}
              type="file"
              accept="video/*"
              hidden
              onChange={(e) => e.target.files?.[0] && pick(e.target.files[0], 50)}
            />
            <input
              ref={audRef}
              type="file"
              accept="audio/*"
              hidden
              onChange={(e) => e.target.files?.[0] && pick(e.target.files[0], 25)}
            />
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono tabular-nums text-muted-foreground">{500 - text.length}</span>
            <button
              disabled={
                busy ||
                undoCountdown !== null ||
                remainingFlicks <= 0 ||
                (composeMode === "institution"
                  ? !newsHeadline.trim() || (!text.trim() && !file && !embed)
                  : !text.trim() && !file && !embed && !quotedPost)
              }
              onClick={submit}
              className="px-5 py-2 rounded-full bg-primary text-primary-foreground font-bold disabled:opacity-50 transition hover:brightness-110 shadow-sm cursor-pointer whitespace-nowrap"
            >
              {undoCountdown !== null
                ? `Posting (${undoCountdown}s)`
                : composeMode === "institution"
                ? "Publish News"
                : quotedPost
                ? "Quote"
                : "Flick"}
            </button>
          </div>
        </div>

        {/* Full WhatsApp Emoji Keyboard for Post Composer */}
        {showEmoji && (
          <div className="mt-3 flex justify-center border-t border-border pt-3">
            <FullEmojiPicker
              onSelectEmoji={(emoji) => {
                setText((prev) => `${prev} ${emoji}`);
              }}
              onClose={() => setShowEmoji(false)}
              height={320}
              width="100%"
            />
          </div>
        )}
      </div>
      <UploadProgress stages={stages} onDismiss={() => setStages([])} />
      <MicPermissionModal
        open={micModalOpen}
        errorInfo={micErrorInfo}
        onClose={() => setMicModalOpen(false)}
        onRetry={retryMicPermission}
      />
    </div>
  );
}
