const MIME_EXT_MAP: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/avif": "avif",
  "image/heic": "heic",
  "image/heif": "heif",
};

function normalizeImageFile(file: File, index: number, fallbackMime?: string): File {
  const mime = (file.type || fallbackMime || "image/png").toLowerCase();
  const ext = MIME_EXT_MAP[mime] ?? "png";
  const rawName = (file.name || "").trim();
  const hasRealExt = /\.[a-z0-9]{2,5}$/i.test(rawName);
  const safeName =
    rawName && hasRealExt && rawName.toLowerCase() !== "image.png" && rawName.toLowerCase() !== "blob"
      ? rawName
      : `pasted-${Date.now()}-${index + 1}.${ext}`;

  if (file.name === safeName && file.type === mime) {
    return file;
  }

  return new File([file], safeName, {
    type: mime,
    lastModified: Date.now(),
  });
}

/**
 * Extracts image files from a ClipboardEvent's clipboardData or a DragEvent's dataTransfer.
 * Handles desktop Ctrl/Cmd+V screenshots, browser "Copy Image", and mobile keyboard clipboard pastes.
 */
export function extractImagesFromDataTransfer(data: DataTransfer | null | undefined): File[] {
  if (!data) return [];
  const results: File[] = [];
  const seen = new Set<string>();

  const pushUnique = (file: File, mimeHint?: string) => {
    const normalized = normalizeImageFile(file, results.length, mimeHint);
    const sig = `${normalized.type}:${normalized.size}:${normalized.lastModified}`;
    if (seen.has(sig)) return;
    seen.add(sig);
    results.push(normalized);
  };

  if (data.items && data.items.length > 0) {
    for (let i = 0; i < data.items.length; i++) {
      const item = data.items[i];
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          pushUnique(file, item.type);
        }
      }
    }
  }

  if (results.length === 0 && data.files && data.files.length > 0) {
    for (let i = 0; i < data.files.length; i++) {
      const file = data.files[i];
      if (file.type.startsWith("image/")) {
        pushUnique(file, file.type);
      }
    }
  }

  return results;
}

export function formatBytesShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
