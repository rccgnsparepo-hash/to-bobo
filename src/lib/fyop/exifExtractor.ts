/**
 * Lightweight client-side EXIF, Camera, GPS & Binary Header Extractor.
 * Parses real JPEG APP1/TIFF EXIF, PNG IHDR/tEXt, and WebP headers without external libs.
 */

export type ExifStatus = "parsed" | "stripped" | "cors_blocked" | "unsupported" | "error";

export interface ExtractedExif {
  status: ExifStatus;
  format: string | null;
  mimeType: string | null;
  byteSize: number | null;
  lastModified: string | null;
  serverHeader: string | null;
  width: number | null;
  height: number | null;
  cameraMake: string | null;
  cameraModel: string | null;
  software: string | null;
  dateTimeOriginal: string | null;
  orientation: number | null;
  exposureTime: string | null;
  aperture: string | null;
  iso: number | null;
  focalLength: string | null;
  gps: {
    lat: number;
    lng: number;
    altitudeM: number | null;
    mapsUrl: string;
  } | null;
  pngText: Record<string, string>;
  message: string;
}

function emptyExif(status: ExifStatus, message: string): ExtractedExif {
  return {
    status,
    format: null,
    mimeType: null,
    byteSize: null,
    lastModified: null,
    serverHeader: null,
    width: null,
    height: null,
    cameraMake: null,
    cameraModel: null,
    software: null,
    dateTimeOriginal: null,
    orientation: null,
    exposureTime: null,
    aperture: null,
    iso: null,
    focalLength: null,
    gps: null,
    pngText: {},
    message,
  };
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = "";
  const max = Math.min(view.byteLength, offset + length);
  for (let i = offset; i < max; i++) {
    const code = view.getUint8(i);
    if (code === 0) break;
    if (code >= 32 && code <= 126) out += String.fromCharCode(code);
  }
  return out.trim();
}

function readRational(view: DataView, offset: number, little: boolean): number | null {
  if (offset + 8 > view.byteLength) return null;
  const num = view.getUint32(offset, little);
  const den = view.getUint32(offset + 4, little);
  if (!den) return null;
  return num / den;
}

function dmsToDecimal(
  view: DataView,
  offset: number,
  little: boolean,
  ref: string | null,
): number | null {
  const deg = readRational(view, offset, little);
  const min = readRational(view, offset + 8, little);
  const sec = readRational(view, offset + 16, little);
  if (deg === null || min === null || sec === null) return null;
  let dec = deg + min / 60 + sec / 3600;
  if (ref === "S" || ref === "W") dec = -dec;
  return Number.isFinite(dec) && Math.abs(dec) <= 180 ? dec : null;
}

function parseIfd(
  view: DataView,
  tiffStart: number,
  ifdOffset: number,
  little: boolean,
): Map<number, { type: number; count: number; valueOffset: number; rawVal: number }> {
  const entries = new Map<number, { type: number; count: number; valueOffset: number; rawVal: number }>();
  const start = tiffStart + ifdOffset;
  if (start + 2 > view.byteLength) return entries;
  const count = view.getUint16(start, little);
  for (let i = 0; i < count; i++) {
    const entryOff = start + 2 + i * 12;
    if (entryOff + 12 > view.byteLength) break;
    const tag = view.getUint16(entryOff, little);
    const type = view.getUint16(entryOff + 2, little);
    const valCount = view.getUint32(entryOff + 4, little);
    const rawVal =
      type === 3 && valCount === 1
        ? view.getUint16(entryOff + 8, little)
        : view.getUint32(entryOff + 8, little);
    entries.set(tag, { type, count: valCount, valueOffset: entryOff + 8, rawVal });
  }
  return entries;
}

function getAsciiTag(
  view: DataView,
  tiffStart: number,
  entry: { type: number; count: number; valueOffset: number; rawVal: number } | undefined,
): string | null {
  if (!entry || entry.type !== 2 || entry.count === 0) return null;
  const offset = entry.count <= 4 ? entry.valueOffset : tiffStart + entry.rawVal;
  const s = readAscii(view, offset, entry.count);
  return s || null;
}

function parseJpegExif(buf: ArrayBuffer, out: ExtractedExif): boolean {
  const view = new DataView(buf);
  if (view.byteLength < 4 || view.getUint16(0, false) !== 0xffd8) return false;
  out.format = "JPEG";

  let offset = 2;
  let foundExif = false;

  while (offset + 4 < view.byteLength) {
    if (view.getUint8(offset) !== 0xff) break;
    const marker = view.getUint8(offset + 1);
    if (marker === 0xda || marker === 0xd9) break; // SOS or EOI
    const segLen = view.getUint16(offset + 2, false);
    if (segLen < 2) break;

    // SOF0 / SOF2 frame dimensions
    if ((marker === 0xc0 || marker === 0xc2) && offset + 9 < view.byteLength) {
      out.height = view.getUint16(offset + 5, false);
      out.width = view.getUint16(offset + 7, false);
    }

    // APP1 EXIF segment
    if (marker === 0xe1 && offset + 10 < view.byteLength) {
      const header = readAscii(view, offset + 4, 6);
      if (header === "Exif") {
        foundExif = true;
        const tiffStart = offset + 10;
        const endian = readAscii(view, tiffStart, 2);
        const little = endian === "II";
        if (endian !== "II" && endian !== "MM") {
          offset += 2 + segLen;
          continue;
        }
        const firstIfd = view.getUint32(tiffStart + 4, little);
        const ifd0 = parseIfd(view, tiffStart, firstIfd, little);

        out.cameraMake = getAsciiTag(view, tiffStart, ifd0.get(0x010f));
        out.cameraModel = getAsciiTag(view, tiffStart, ifd0.get(0x0110));
        out.software = getAsciiTag(view, tiffStart, ifd0.get(0x0131));
        out.dateTimeOriginal = getAsciiTag(view, tiffStart, ifd0.get(0x0132));
        const orient = ifd0.get(0x0112);
        if (orient) out.orientation = orient.rawVal;

        // Exif SubIFD
        const exifPtr = ifd0.get(0x8769);
        if (exifPtr) {
          const exifIfd = parseIfd(view, tiffStart, exifPtr.rawVal, little);
          const origDate = getAsciiTag(view, tiffStart, exifIfd.get(0x9003));
          if (origDate) out.dateTimeOriginal = origDate;

          const expEntry = exifIfd.get(0x829a);
          if (expEntry) {
            const val = readRational(view, tiffStart + expEntry.rawVal, little);
            if (val && val > 0) {
              out.exposureTime = val < 1 ? `1/${Math.round(1 / val)}s` : `${val.toFixed(2)}s`;
            }
          }

          const fEntry = exifIfd.get(0x829d);
          if (fEntry) {
            const val = readRational(view, tiffStart + fEntry.rawVal, little);
            if (val && val > 0) out.aperture = `f/${val.toFixed(1)}`;
          }

          const isoEntry = exifIfd.get(0x8827);
          if (isoEntry) out.iso = isoEntry.rawVal;

          const flEntry = exifIfd.get(0x920a);
          if (flEntry) {
            const val = readRational(view, tiffStart + flEntry.rawVal, little);
            if (val && val > 0) out.focalLength = `${val.toFixed(1)}mm`;
          }

          const pxW = exifIfd.get(0xa002);
          const pxH = exifIfd.get(0xa003);
          if (pxW && !out.width) out.width = pxW.rawVal;
          if (pxH && !out.height) out.height = pxH.rawVal;
        }

        // GPS IFD
        const gpsPtr = ifd0.get(0x8825);
        if (gpsPtr) {
          const gpsIfd = parseIfd(view, tiffStart, gpsPtr.rawVal, little);
          const latRef = getAsciiTag(view, tiffStart, gpsIfd.get(0x0001));
          const latEntry = gpsIfd.get(0x0002);
          const lngRef = getAsciiTag(view, tiffStart, gpsIfd.get(0x0003));
          const lngEntry = gpsIfd.get(0x0004);
          const altEntry = gpsIfd.get(0x0006);
          if (latEntry && lngEntry) {
            const lat = dmsToDecimal(view, tiffStart + latEntry.rawVal, little, latRef);
            const lng = dmsToDecimal(view, tiffStart + lngEntry.rawVal, little, lngRef);
            if (lat !== null && lng !== null) {
              const alt = altEntry ? readRational(view, tiffStart + altEntry.rawVal, little) : null;
              out.gps = {
                lat: Number(lat.toFixed(6)),
                lng: Number(lng.toFixed(6)),
                altitudeM: alt !== null ? Math.round(alt) : null,
                mapsUrl: `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`,
              };
            }
          }
        }
      }
    }

    offset += 2 + segLen;
  }

  return foundExif;
}

function parsePngMeta(buf: ArrayBuffer, out: ExtractedExif): boolean {
  const view = new DataView(buf);
  if (
    view.byteLength < 24 ||
    view.getUint32(0, false) !== 0x89504e47 ||
    view.getUint32(4, false) !== 0x0d0a1a0a
  ) {
    return false;
  }
  out.format = "PNG";
  let offset = 8;
  let hasExtra = false;

  while (offset + 8 <= view.byteLength) {
    const length = view.getUint32(offset, false);
    const type = readAscii(view, offset + 4, 4);
    const dataStart = offset + 8;

    if (type === "IHDR" && dataStart + 8 <= view.byteLength) {
      out.width = view.getUint32(dataStart, false);
      out.height = view.getUint32(dataStart + 4, false);
    } else if (type === "tEXt" && dataStart + length <= view.byteLength && length < 2048) {
      const raw = readAscii(view, dataStart, length);
      // tEXt uses null byte separating keyword and text
      let sep = -1;
      for (let i = 0; i < length; i++) {
        if (view.getUint8(dataStart + i) === 0) {
          sep = i;
          break;
        }
      }
      if (sep > 0) {
        const key = readAscii(view, dataStart, sep);
        const val = readAscii(view, dataStart + sep + 1, length - sep - 1);
        if (key && val) {
          out.pngText[key] = val.slice(0, 120);
          if (/software/i.test(key)) out.software = val;
          hasExtra = true;
        }
      } else if (raw) {
        hasExtra = true;
      }
    } else if (type === "eXIf" && length > 8 && dataStart + length <= view.byteLength) {
      hasExtra = true;
    } else if (type === "IEND") {
      break;
    }

    offset = dataStart + length + 4;
  }

  return hasExtra;
}

function parseWebpMeta(buf: ArrayBuffer, out: ExtractedExif): boolean {
  const view = new DataView(buf);
  if (
    view.byteLength < 30 ||
    readAscii(view, 0, 4) !== "RIFF" ||
    readAscii(view, 8, 4) !== "WEBP"
  ) {
    return false;
  }
  out.format = "WEBP";
  const chunk = readAscii(view, 12, 4);
  if (chunk === "VP8X" && view.byteLength >= 30) {
    out.width = 1 + (view.getUint8(24) | (view.getUint8(25) << 8) | (view.getUint8(26) << 16));
    out.height = 1 + (view.getUint8(27) | (view.getUint8(28) << 8) | (view.getUint8(29) << 16));
  }
  return false;
}

export async function extractMediaExif(mediaUrl?: string | null): Promise<ExtractedExif> {
  if (!mediaUrl || !/^https?:\/\//i.test(mediaUrl)) {
    return emptyExif("unsupported", "No remote image/media URL attached to this post.");
  }

  // Skip video/audio binary EXIF scans
  if (/\.(mp4|mov|webm|m4v|mp3|wav|ogg|m4a)(\?|#|$)/i.test(mediaUrl)) {
    return emptyExif("unsupported", "Container streams (video/audio) do not carry JPEG/PNG EXIF headers.");
  }

  try {
    const res = await fetch(mediaUrl, {
      method: "GET",
      mode: "cors",
      credentials: "omit",
      headers: { Range: "bytes=0-262143" },
    });

    if (!res.ok && res.status !== 206) {
      return emptyExif("error", `Media host returned HTTP ${res.status}.`);
    }

    const buf = await res.arrayBuffer();
    const out = emptyExif("stripped", "No EXIF camera or GPS tags found (stripped by host/uploader).");
    out.mimeType = res.headers.get("content-type");
    out.lastModified = res.headers.get("last-modified");
    out.serverHeader = res.headers.get("server");

    const rangeHeader = res.headers.get("content-range");
    const lenHeader = res.headers.get("content-length");
    if (rangeHeader && rangeHeader.includes("/")) {
      const total = parseInt(rangeHeader.split("/")[1] || "", 10);
      if (Number.isFinite(total)) out.byteSize = total;
    } else if (lenHeader) {
      const total = parseInt(lenHeader, 10);
      if (Number.isFinite(total)) out.byteSize = total;
    } else {
      out.byteSize = buf.byteLength;
    }

    const view = new DataView(buf);
    if (view.byteLength >= 4 && view.getUint16(0, false) === 0xffd8) {
      const hasExif = parseJpegExif(buf, out);
      if (hasExif && (out.cameraMake || out.cameraModel || out.gps || out.dateTimeOriginal || out.software || out.iso)) {
        out.status = "parsed";
        out.message = "EXIF camera/header metadata extracted directly from binary bytes.";
      }
    } else if (view.byteLength >= 8 && view.getUint32(0, false) === 0x89504e47) {
      const hasText = parsePngMeta(buf, out);
      if (hasText) {
        out.status = "parsed";
        out.message = "PNG metadata chunks extracted from binary header.";
      }
    } else if (view.byteLength >= 12 && readAscii(view, 0, 4) === "RIFF") {
      parseWebpMeta(buf, out);
    }

    return out;
  } catch {
    return emptyExif(
      "cors_blocked",
      "Cross-origin policy on this media host blocked direct binary EXIF inspection.",
    );
  }
}

export function extractExifFromBuffer(
  buf: ArrayBuffer,
  mimeType: string | null = null,
  byteSize: number | null = null,
  lastModified: string | null = null,
): ExtractedExif {
  const out = emptyExif("stripped", "No EXIF camera or GPS tags found in this file.");
  out.mimeType = mimeType;
  out.byteSize = byteSize ?? buf.byteLength;
  out.lastModified = lastModified;

  const view = new DataView(buf);
  if (view.byteLength >= 4 && view.getUint16(0, false) === 0xffd8) {
    const hasExif = parseJpegExif(buf, out);
    if (
      hasExif &&
      (out.cameraMake || out.cameraModel || out.gps || out.dateTimeOriginal || out.software || out.iso)
    ) {
      out.status = "parsed";
      out.message = "EXIF camera/header metadata extracted directly from binary bytes.";
    }
  } else if (view.byteLength >= 8 && view.getUint32(0, false) === 0x89504e47) {
    const hasText = parsePngMeta(buf, out);
    if (hasText) {
      out.status = "parsed";
      out.message = "PNG metadata chunks extracted from binary header.";
    }
  } else if (view.byteLength >= 12 && readAscii(view, 0, 4) === "RIFF") {
    parseWebpMeta(buf, out);
    if (out.width && out.height) {
      out.status = "parsed";
      out.message = "WebP binary dimensions extracted.";
    }
  } else {
    out.status = "unsupported";
    out.message = "Non-EXIF container format (use self-hosted ExifTool for PDF/DOCX/MP4/MOV/MP3).";
  }
  return out;
}

export function formatBytes(bytes: number | null): string {
  if (!bytes || !Number.isFinite(bytes)) return "Unknown";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
