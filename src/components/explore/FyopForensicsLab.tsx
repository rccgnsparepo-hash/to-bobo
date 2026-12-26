import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Camera,
  Download,
  ExternalLink,
  FileSearch,
  Hash,
  Image as ImageIcon,
  MapPin,
  ShieldCheck,
  Upload,
} from "lucide-react";
import type { FyopIndexedPost } from "@/lib/fyop/fyopEngine";
import { extractExifFromBuffer, formatBytes, type ExtractedExif } from "@/lib/fyop/exifExtractor";
import {
  buildTextFingerprint,
  compareImageFingerprints,
  compareTexts,
  computeImageFingerprints,
  generateInvestigationRef,
  loadStoredImageHashes,
  saveStoredImageHash,
  sha256Hex,
  type ConfidenceLevel,
  type ImageFingerprint,
  type TextFingerprint,
} from "@/lib/fyop/osintAlgorithms";
import { toast } from "sonner";

interface TextMatchRecord {
  postId: string;
  authorHandle: string;
  authorName: string;
  observedAt: string;
  score: number;
  confidence: ConfidenceLevel;
  evidence: string[];
  excerpt: string;
}

interface ImageMatchRecord {
  id: string;
  label: string;
  sha256: string;
  observedAt: string;
  score: number;
  confidence: ConfidenceLevel;
  evidence: string[];
  exactHash: boolean;
}

interface InvestigationReport {
  referenceId: string;
  createdAt: string;
  contentType: "image" | "file" | "text";
  fileName: string | null;
  byteSize: number | null;
  mimeType: string | null;
  sha256: string;
  exif: ExtractedExif | null;
  imageFingerprint: ImageFingerprint | null;
  textFingerprint: TextFingerprint | null;
  textMatches: TextMatchRecord[];
  imageMatches: ImageMatchRecord[];
  earliestObservedAt: string | null;
  earliestObservedLabel: string | null;
  robotsResult: { robotsUrl: string; crawlAllowed: boolean; status: number } | null;
}

interface FyopForensicsLabProps {
  index: FyopIndexedPost[];
}

function confidenceClass(c: ConfidenceLevel): string {
  if (c === "HIGH") return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
  if (c === "MEDIUM") return "bg-amber-500/15 text-amber-400 border-amber-500/30";
  return "bg-secondary text-muted-foreground border-border";
}

export function FyopForensicsLab({ index }: FyopForensicsLabProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [textInput, setTextInput] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [report, setReport] = useState<InvestigationReport | null>(null);
  const [showTechDetails, setShowTechDetails] = useState(false);

  const runTextInvestigation = async () => {
    const raw = textInput.trim();
    if (!raw) {
      toast.info("Paste text or upload a file to generate a deterministic forensic report");
      return;
    }
    setAnalyzing(true);
    try {
      const encoded = new TextEncoder().encode(raw);
      const digest = await sha256Hex(encoded.buffer);
      const tf = buildTextFingerprint(raw);

      const matches: TextMatchRecord[] = [];
      for (const post of index) {
        if (!post.content) continue;
        const sim = compareTexts(raw, post.content);
        if (sim.score >= 22 || sim.exactMatch || sim.normalizedMatch) {
          matches.push({
            postId: post.postId,
            authorHandle: post.authorHandle,
            authorName: post.authorName,
            observedAt: post.createdAt,
            score: sim.score,
            confidence: sim.confidence,
            evidence: sim.evidence,
            excerpt: post.content.slice(0, 180),
          });
        }
      }
      matches.sort((a, b) => b.score - a.score);

      const earliest = matches
        .filter((m) => m.observedAt)
        .sort((a, b) => new Date(a.observedAt).getTime() - new Date(b.observedAt).getTime())[0];

      setReport({
        referenceId: generateInvestigationRef(digest),
        createdAt: new Date().toISOString(),
        contentType: "text",
        fileName: null,
        byteSize: encoded.byteLength,
        mimeType: "text/plain;charset=utf-8",
        sha256: digest,
        exif: null,
        imageFingerprint: null,
        textFingerprint: tf,
        textMatches: matches.slice(0, 12),
        imageMatches: [],
        earliestObservedAt: earliest?.observedAt ?? null,
        earliestObservedLabel: earliest ? `@${earliest.authorHandle}` : null,
        robotsResult: null,
      });
    } catch {
      toast.error("Could not generate forensic text report");
    } finally {
      setAnalyzing(false);
    }
  };

  const runFileInvestigation = async (file: File) => {
    setAnalyzing(true);
    try {
      // Read original bytes without modifying the file
      const buf = await file.arrayBuffer();
      const digest = await sha256Hex(buf);
      const isImage = file.type.startsWith("image/");
      const exif = extractExifFromBuffer(
        buf,
        file.type || null,
        file.size,
        file.lastModified ? new Date(file.lastModified).toISOString() : null,
      );

      let imgFp: ImageFingerprint | null = null;
      const imgMatches: ImageMatchRecord[] = [];
      let tf: TextFingerprint | null = null;
      const textMatches: TextMatchRecord[] = [];

      if (isImage) {
        try {
          imgFp = await computeImageFingerprints(file);
          const previous = loadStoredImageHashes();
          for (const rec of previous) {
            const exactHash = rec.sha256 === digest;
            const sim = compareImageFingerprints(imgFp, rec.fingerprint);
            if (exactHash || sim.score >= 60) {
              imgMatches.push({
                id: rec.id,
                label: rec.label,
                sha256: rec.sha256,
                observedAt: rec.observedAt,
                score: exactHash ? 100 : sim.score,
                confidence: exactHash ? "HIGH" : sim.confidence,
                evidence: exactHash ? ["Exact SHA-256 digest match", ...sim.evidence] : sim.evidence,
                exactHash,
              });
            }
          }
          imgMatches.sort((a, b) => b.score - a.score);
          saveStoredImageHash({
            id: `img_${Date.now()}`,
            label: file.name,
            sha256: digest,
            fingerprint: imgFp,
            observedAt: new Date().toISOString(),
          });
        } catch {
          toast.info("Image perceptual hash unavailable for this format; SHA-256 & EXIF preserved.");
        }
      } else if (file.type.startsWith("text/") || /\.(txt|md|csv|json|html)$/i.test(file.name)) {
        const text = new TextDecoder().decode(buf).slice(0, 50_000);
        tf = buildTextFingerprint(text);
        for (const post of index) {
          if (!post.content) continue;
          const sim = compareTexts(text.slice(0, 1000), post.content);
          if (sim.score >= 22) {
            textMatches.push({
              postId: post.postId,
              authorHandle: post.authorHandle,
              authorName: post.authorName,
              observedAt: post.createdAt,
              score: sim.score,
              confidence: sim.confidence,
              evidence: sim.evidence,
              excerpt: post.content.slice(0, 180),
            });
          }
        }
        textMatches.sort((a, b) => b.score - a.score);
      }

      const candidates = [
        ...textMatches.map((m) => ({ at: m.observedAt, label: `@${m.authorHandle}` })),
        ...imgMatches.map((m) => ({ at: m.observedAt, label: m.label })),
      ].filter((c) => Boolean(c.at));
      candidates.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

      setReport({
        referenceId: generateInvestigationRef(digest),
        createdAt: new Date().toISOString(),
        contentType: isImage ? "image" : "file",
        fileName: file.name,
        byteSize: file.size,
        mimeType: file.type || "application/octet-stream",
        sha256: digest,
        exif,
        imageFingerprint: imgFp,
        textFingerprint: tf,
        textMatches: textMatches.slice(0, 12),
        imageMatches: imgMatches.slice(0, 10),
        earliestObservedAt: candidates[0]?.at ?? null,
        earliestObservedLabel: candidates[0]?.label ?? null,
        robotsResult: null,
      });
    } catch {
      toast.error("Could not analyze evidence file");
    } finally {
      setAnalyzing(false);
    }
  };

  const handleExportJson = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${report.referenceId}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${report.referenceId}.json`);
  };

  return (
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 grid place-items-center shrink-0">
              <FileSearch className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-foreground">
                Check a Photo or Text
              </h3>
              <p className="text-xs text-muted-foreground">
                Private check — your file never leaves your device
              </p>
            </div>
          </div>
          <p className="text-xs text-muted-foreground max-w-2xl">
            Upload a picture to see when/where it was taken (if saved in the file), or paste text to find similar posts on Flick.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void runFileInvestigation(f);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={analyzing}
            onClick={() => fileRef.current?.click()}
            className="h-9 px-3.5 rounded-xl bg-secondary hover:bg-accent border border-border text-xs font-semibold text-foreground inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Upload className="w-3.5 h-3.5 text-snap" />
            <span>Analyze File</span>
          </button>
          {report && (
            <button
              type="button"
              onClick={handleExportJson}
              className="h-9 px-3 rounded-xl bg-snap/15 border border-snap/40 text-snap text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export JSON</span>
            </button>
          )}
        </div>
      </div>

      {/* Text provenance input */}
      <div className="flex flex-col sm:flex-row gap-2">
        <textarea
          rows={2}
          value={textInput}
          onChange={(e) => setTextInput(e.target.value)}
          placeholder="Paste a caption, message, or quote to see where it appeared on Flick…"
          className="flex-1 rounded-xl bg-secondary/60 border border-border px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-snap/40 resize-none"
        />
        <button
          type="button"
          disabled={analyzing}
          onClick={() => void runTextInvestigation()}
          className="sm:w-36 h-10 sm:h-auto rounded-xl bg-foreground text-background text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-90 cursor-pointer disabled:opacity-60 shrink-0"
        >
          <ShieldCheck className="w-4 h-4" />
          <span>{analyzing ? "Analyzing…" : "Run Check"}</span>
        </button>
      </div>

      {/* Structured Investigation Report */}
      {report && (
        <div className="rounded-xl border border-snap/30 bg-background/70 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
            <div>
              <span className="text-[10px] font-mono uppercase tracking-wider text-snap font-bold">
                Investigation Reference
              </span>
              <div className="text-sm font-mono font-bold text-foreground">{report.referenceId}</div>
            </div>
            <div className="text-right text-[11px] font-mono text-muted-foreground">
              <div>{report.contentType.toUpperCase()} · {formatBytes(report.byteSize)}</div>
              <div>{new Date(report.createdAt).toLocaleString()}</div>
            </div>
          </div>

          {/* Collapsible Technical Fingerprints */}
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setShowTechDetails((v) => !v)}
              className="text-[11px] font-semibold text-muted-foreground hover:text-snap underline cursor-pointer"
            >
              {showTechDetails ? "Hide technical details" : "Show technical details"}
            </button>
            {showTechDetails && (
              <div className="space-y-2 pt-1">
                <div className="space-y-1">
                  <div className="text-[10px] font-mono uppercase text-muted-foreground flex items-center gap-1">
                    <Hash className="w-3 h-3 text-snap" />
                    <span>File Fingerprint (SHA-256)</span>
                  </div>
                  <div className="font-mono text-[11px] break-all bg-secondary/70 border border-border rounded-lg px-2.5 py-1.5 text-foreground select-all">
                    {report.sha256}
                  </div>
                </div>

                {report.textFingerprint && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                    <div className="rounded-lg bg-secondary/50 border border-border p-2.5">
                      <div className="text-[10px] font-mono uppercase text-muted-foreground">SimHash</div>
                      <div className="font-mono font-bold text-foreground mt-0.5">{report.textFingerprint.simhashHex}</div>
                    </div>
                    <div className="rounded-lg bg-secondary/50 border border-border p-2.5">
                      <div className="text-[10px] font-mono uppercase text-muted-foreground">Words</div>
                      <div className="font-mono font-bold text-foreground mt-0.5">
                        {report.textFingerprint.wordCount} words
                      </div>
                    </div>
                    <div className="rounded-lg bg-secondary/50 border border-border p-2.5">
                      <div className="text-[10px] font-mono uppercase text-muted-foreground">MinHash</div>
                      <div className="font-mono font-bold text-foreground truncate mt-0.5">
                        {report.textFingerprint.minhashSig.slice(0, 4).map((n) => n.toString(16)).join(":")}…
                      </div>
                    </div>
                  </div>
                )}

                {report.imageFingerprint && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div className="rounded-lg bg-secondary/50 border border-border p-2.5">
                      <div className="text-[10px] font-mono uppercase text-muted-foreground flex items-center gap-1">
                        <ImageIcon className="w-3 h-3" /> Size
                      </div>
                      <div className="font-mono font-bold text-foreground mt-0.5">
                        {report.imageFingerprint.width}×{report.imageFingerprint.height}
                      </div>
                    </div>
                    <div className="rounded-lg bg-secondary/50 border border-border p-2.5">
                      <div className="text-[10px] font-mono uppercase text-muted-foreground">pHash</div>
                      <div className="font-mono font-bold text-foreground mt-0.5">{report.imageFingerprint.pHashHex}</div>
                    </div>
                    <div className="rounded-lg bg-secondary/50 border border-border p-2.5">
                      <div className="text-[10px] font-mono uppercase text-muted-foreground">dHash</div>
                      <div className="font-mono font-bold text-foreground mt-0.5">{report.imageFingerprint.dHashHex}</div>
                    </div>
                    <div className="rounded-lg bg-secondary/50 border border-border p-2.5">
                      <div className="text-[10px] font-mono uppercase text-muted-foreground">aHash</div>
                      <div className="font-mono font-bold text-foreground mt-0.5">{report.imageFingerprint.aHashHex}</div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* EXIF & GPS Metadata */}
          {report.exif && (
            <div className="rounded-lg bg-secondary/40 border border-border p-3 space-y-2 text-[11px]">
              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                <Camera className="w-3.5 h-3.5 text-snap" />
                <span>Extracted Binary Metadata</span>
                <span className="text-[10px] font-mono text-muted-foreground">({report.exif.status})</span>
              </div>
              <p className="text-muted-foreground">{report.exif.message}</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
                {report.exif.format && <div><span className="text-muted-foreground">Format:</span> {report.exif.format}</div>}
                {(report.exif.cameraMake || report.exif.cameraModel) && (
                  <div className="col-span-2"><span className="text-muted-foreground">Camera:</span> {[report.exif.cameraMake, report.exif.cameraModel].filter(Boolean).join(" ")}</div>
                )}
                {report.exif.software && <div><span className="text-muted-foreground">Software:</span> {report.exif.software}</div>}
                {report.exif.dateTimeOriginal && <div className="col-span-2"><span className="text-muted-foreground">Captured:</span> {report.exif.dateTimeOriginal}</div>}
              </div>
              {report.exif.gps && (
                <a
                  href={`https://www.openstreetmap.org/?mlat=${report.exif.gps.lat}&mlon=${report.exif.gps.lng}#map=15/${report.exif.gps.lat}/${report.exif.gps.lng}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 font-mono text-[11px] hover:underline"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>
                    GPS {report.exif.gps.lat.toFixed(5)}, {report.exif.gps.lng.toFixed(5)} · Open on OpenStreetMap
                  </span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          {/* Earliest OBSERVED publication notice */}
          {report.earliestObservedAt && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
              <strong className="font-semibold">Earliest observed match:</strong>{" "}
              {new Date(report.earliestObservedAt).toLocaleString()} ({report.earliestObservedLabel}).{" "}
              <span className="opacity-80">
                Note: the earliest indexed observation is not guaranteed to be the original creator.
              </span>
            </div>
          )}

          {/* Image Similarity Matches */}
          {report.imageMatches.length > 0 && (
            <div className="space-y-2">
              <div className="text-[10px] font-mono uppercase text-muted-foreground">
                Matched Image Evidence ({report.imageMatches.length})
              </div>
              {report.imageMatches.map((m) => (
                <div key={m.id} className="rounded-lg border border-border bg-secondary/40 p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-foreground truncate">{m.label}</div>
                    <div className="text-[10px] font-mono text-muted-foreground">
                      Observed {new Date(m.observedAt).toLocaleString()} · {m.evidence.join(" · ")}
                    </div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full border text-[10px] font-mono font-bold ${confidenceClass(m.confidence)}`}>
                    {m.score}% · {m.confidence}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Text Similarity Matches */}
          {report.textMatches.length > 0 && (
            <div className="space-y-2">
              <div className="text-[10px] font-mono uppercase text-muted-foreground">
                Correlated Index Matches ({report.textMatches.length})
              </div>
              {report.textMatches.map((m) => (
                <Link
                  key={m.postId}
                  to={`/post/${m.postId}`}
                  className="block rounded-lg border border-border bg-secondary/40 hover:border-snap/40 p-2.5 space-y-1 transition"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground truncate">
                      {m.authorName} <span className="text-muted-foreground font-normal">@{m.authorHandle}</span>
                    </span>
                    <span className={`px-2 py-0.5 rounded-full border text-[10px] font-mono font-bold shrink-0 ${confidenceClass(m.confidence)}`}>
                      {m.score}% · {m.confidence}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground line-clamp-2">{m.excerpt}</p>
                  <div className="text-[10px] font-mono text-snap/90">{m.evidence.join(" · ")}</div>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
