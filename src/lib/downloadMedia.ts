import { toast } from "sonner";

const inFlightDownloads = new Set<string>();

function sanitizeFilename(raw: string | undefined, ext: string): string {
  const cleaned = (raw || "")
    .split(/[\\/]/).pop() // strip any directory or bucket path
    ?.split("?")[0]
    ?.replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 64);

  if (!cleaned) return `flick-${Date.now()}.${ext}`;
  const lower = cleaned.toLowerCase();
  if (lower.includes("supabase") || lower.includes("storage")) {
    return `flick-${Date.now()}.${ext}`;
  }
  const hasExt = /\.[a-z0-9]{2,5}$/i.test(cleaned);
  return hasExt ? cleaned : `${cleaned}.${ext}`;
}

/**
 * Downloads media directly as a local Blob with a clean Flick filename.
 * Never opens remote storage URLs in a new tab or exposes backend links.
 */
export async function downloadMedia(
  url: string,
  suggestedFilename?: string,
  mediaType?: "image" | "video" | "audio" | string
): Promise<boolean> {
  if (!url || typeof url !== "string") {
    toast.error("No media file available to download");
    return false;
  }

  if (inFlightDownloads.has(url)) {
    toast.info("Download already in progress.");
    return false;
  }

  inFlightDownloads.add(url);

  let ext = "jpg";
  if (mediaType === "video") ext = "mp4";
  else if (mediaType === "audio") ext = "mp3";
  else {
    try {
      const pathname = new URL(url, window.location.origin).pathname;
      const match = pathname.match(/\.([a-zA-Z0-9]+)(?:[?#]|$)/);
      if (match && match[1]) {
        const found = match[1].toLowerCase();
        if (["mp4", "webm", "mov", "m4v"].includes(found)) ext = "mp4";
        else if (["mp3", "wav", "ogg", "aac", "m4a"].includes(found)) ext = "mp3";
        else if (["png", "jpg", "jpeg", "webp", "gif"].includes(found)) ext = found;
      }
    } catch {
      /* keep default ext */
    }
  }

  const filename = sanitizeFilename(suggestedFilename, ext);
  const toastId = `download-${Date.now()}`;
  toast.loading("Saving media...", { id: toastId });

  const saveBlob = (blob: Blob, name: string) => {
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = name;
    a.rel = "noopener noreferrer";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
  };

  try {
    // 1. Primary: XHR blob download with progress
    const blob = await new Promise<Blob>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("GET", url, true);
      xhr.responseType = "blob";

      xhr.onprogress = (evt) => {
        if (evt.lengthComputable && evt.total > 0) {
          const percent = Math.min(99, Math.round((evt.loaded / evt.total) * 100));
          toast.loading(`Downloading (${percent}%)...`, { id: toastId });
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300 && xhr.response && (xhr.response as Blob).size > 0) {
          resolve(xhr.response as Blob);
        } else {
          reject(new Error(`HTTP ${xhr.status}`));
        }
      };

      xhr.onerror = () => reject(new Error("Network error"));
      xhr.ontimeout = () => reject(new Error("Timeout"));
      xhr.timeout = 30000;
      xhr.send();
    });

    saveBlob(blob, filename);
    toast.success("Saved to your device", { id: toastId });
    return true;
  } catch {
    // 2. Secondary: fetch() blob download
    try {
      const res = await fetch(url, { mode: "cors", credentials: "omit" });
      if (res.ok) {
        const fetchedBlob = await res.blob();
        if (fetchedBlob.size > 0) {
          saveBlob(fetchedBlob, filename);
          toast.success("Saved to your device", { id: toastId });
          return true;
        }
      }
    } catch {
      /* continue to canvas fallback */
    }

    // 3. Tertiary for images: offscreen canvas export
    if (ext !== "mp4" && ext !== "mp3") {
      try {
        const canvasBlob = await new Promise<Blob>((resolve, reject) => {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.onload = () => {
            try {
              const canvas = document.createElement("canvas");
              canvas.width = img.naturalWidth || img.width;
              canvas.height = img.naturalHeight || img.height;
              const ctx = canvas.getContext("2d");
              if (!ctx) return reject(new Error("Canvas unavailable"));
              ctx.drawImage(img, 0, 0);
              canvas.toBlob(
                (b) => (b ? resolve(b) : reject(new Error("Empty blob"))),
                ext === "png" ? "image/png" : "image/jpeg",
                0.95
              );
            } catch (err) {
              reject(err);
            }
          };
          img.onerror = () => reject(new Error("Image load failed"));
          img.src = url;
        });

        saveBlob(canvasBlob, filename);
        toast.success("Saved to your device", { id: toastId });
        return true;
      } catch {
        /* fall through to clean error message */
      }
    }

    // Never open raw storage URLs in a new tab or expose backend addresses.
    toast.error("Could not save this file right now. Please try again.", { id: toastId });
    return false;
  } finally {
    inFlightDownloads.delete(url);
  }
}
