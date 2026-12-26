import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, ExternalLink, RotateCw } from "lucide-react";
import { motion } from "framer-motion";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { supabase } from "@/integrations/supabase/client";

function cleanReader(md: string): string {
  const s = md
    .replace(/^Title:.*$/im, "")
    .replace(/^URL Source:.*$/im, "")
    .replace(/^Published Time:.*$/im, "")
    .replace(/^Markdown Content:\s*/im, "")
    .replace(/^Warning:.*$/gim, "")
    .replace(/^Image \d+:.*$/gim, "")
    .trim();
  const lines = s.split("\n").filter((l) => {
    const t = l.trim();
    if (!t) return true;
    if (/^#\w[\w-]*(?:\s*,\s*#\w[\w-]*)*$/.test(t)) return false;
    return true;
  });
  return lines.join("\n").trim();
}

function safeExternalUrl(raw: string | null | undefined): string {
  if (!raw) return "";
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "";
  } catch {
    return "";
  }
}

export default function NewsReaderPage() {
  const [params] = useSearchParams();
  const itemId = params.get("id") ?? "";
  const paramUrl = safeExternalUrl(params.get("u"));
  const paramTitle = params.get("t") ?? "";
  const paramSource = params.get("s") ?? "";

  const [url, setUrl] = useState(paramUrl);
  const [title, setTitle] = useState(paramTitle || "Flick News Wire");
  const [source, setSource] = useState(paramSource || "News Wire");
  const [summary, setSummary] = useState("");
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [missingItem, setMissingItem] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setMissingItem(false);

    let targetUrl = paramUrl;
    let targetTitle = paramTitle || "Flick News Wire";
    let targetSource = paramSource || "News Wire";
    let targetSummary = "";

    // Resolve deep-linked News Wire notifications by unique ID (?id=...)
    if (itemId && !targetUrl) {
      try {
        const client = supabase as unknown as {
          from: (table: string) => {
            select: (cols: string) => {
              eq: (col: string, val: string) => {
                maybeSingle: () => Promise<{
                  data: {
                    title?: string;
                    summary?: string | null;
                    url?: string | null;
                    source?: string | null;
                  } | null;
                  error: { message: string } | null;
                }>;
              };
            };
          };
        };
        const { data } = await client
          .from("news_wire_items")
          .select("title, summary, url, source")
          .eq("id", itemId)
          .maybeSingle();

        if (!data) {
          setMissingItem(true);
          setLoading(false);
          return;
        }
        targetTitle = data.title || targetTitle;
        targetSource = data.source || targetSource;
        targetSummary = data.summary || "";
        targetUrl = safeExternalUrl(data.url);
      } catch {
        setMissingItem(true);
        setLoading(false);
        return;
      }
    }

    setUrl(targetUrl);
    setTitle(targetTitle);
    setSource(targetSource);
    setSummary(targetSummary);

    if (!targetUrl) {
      setContent(targetSummary);
      setLoading(false);
      return;
    }

    try {
      const res = await fetch(`https://r.jina.ai/${targetUrl}`, {
        headers: { "X-Return-Format": "markdown" },
      });
      if (!res.ok) throw new Error("Reader unavailable");
      const md = await res.text();
      setContent(cleanReader(md));
    } catch (e) {
      if (targetSummary) {
        setContent(targetSummary);
      } else {
        setError((e as Error).message);
      }
    } finally {
      setLoading(false);
    }
  }, [itemId, paramUrl, paramTitle, paramSource]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <header className="sticky top-0 z-30 bg-background/85 backdrop-blur-xl border-b border-border px-3 py-3 flex items-center gap-2">
        <Link to="/news" className="p-2" aria-label="Back to news">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div className="flex-1 min-w-0">
          <div className="text-[10px] uppercase tracking-wider text-snap font-bold truncate">
            {source}
          </div>
          <div className="text-sm font-semibold truncate">{title}</div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="p-2 text-muted-foreground cursor-pointer"
          aria-label="Reload"
        >
          <RotateCw className="w-4 h-4" />
        </button>
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="p-2 text-muted-foreground"
            aria-label="Open original"
          >
            <ExternalLink className="w-4 h-4" />
          </a>
        )}
      </header>
      <motion.article
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full px-5 py-6 pb-40 max-w-4xl mx-auto"
      >
        <h1 className="font-display text-2xl mb-4 leading-tight">{title}</h1>
        {missingItem && (
          <div className="rounded-2xl border border-border bg-card p-6 text-center space-y-3">
            <p className="font-semibold text-foreground">This News Wire item is no longer available.</p>
            <p className="text-sm text-muted-foreground">
              It may have been removed or is unavailable while offline.
            </p>
            <Link
              to="/news"
              className="inline-flex items-center justify-center rounded-full bg-snap text-snap-foreground px-4 py-2 text-sm font-bold"
            >
              Return to Feed
            </Link>
          </div>
        )}
        {!missingItem && loading && (
          <div className="space-y-3 animate-pulse">
            <div className="h-4 bg-secondary rounded w-3/4" />
            <div className="h-4 bg-secondary rounded w-full" />
            <div className="h-4 bg-secondary rounded w-5/6" />
            <div className="h-48 bg-secondary rounded-2xl" />
            <div className="h-4 bg-secondary rounded w-full" />
          </div>
        )}
        {!missingItem && error && (
          <p className="text-destructive">
            Couldn&apos;t load reader: {error}.{" "}
            {url && (
              <a className="underline text-snap" href={url} target="_blank" rel="noreferrer">
                Open original ↗
              </a>
            )}
          </p>
        )}
        {!missingItem && !loading && !error && content && (
          <div
            className="article-body text-foreground/90"
            dangerouslySetInnerHTML={{
              __html: DOMPurify.sanitize(marked.parse(content, { async: false }) as string),
            }}
          />
        )}
        {!missingItem && !loading && !error && !content && summary && (
          <p className="text-foreground/90 leading-relaxed">{summary}</p>
        )}
        {!missingItem && !loading && !error && !content && !summary && (
          <p className="text-muted-foreground">
            No readable content.{" "}
            {url && (
              <a className="underline text-snap" href={url} target="_blank" rel="noreferrer">
                Open original ↗
              </a>
            )}
          </p>
        )}
      </motion.article>
    </>
  );
}