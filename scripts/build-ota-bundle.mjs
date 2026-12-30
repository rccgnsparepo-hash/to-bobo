#!/usr/bin/env node
/**
 * Zero-dependency Flick OTA web bundle builder.
 *
 * Packages dist/ into dist/ota/bundle-<buildId>.zip (excluding large unused
 * attachment folders like assets/aistudio/, source maps, and binaries), computes
 * the exact SHA-256 checksum, and writes OTA + optional native APK release metadata
 * into dist/version.json so Android APKs can auto-update in-app (~few MB instead of 71 MB).
 *
 * Usage:
 *   npm run build:ota
 *   node scripts/build-ota-bundle.mjs --apk path/to/app.apk --apk-url https://github.com/.../Flick.apk
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, "dist");
const OTA_DIR = path.join(DIST_DIR, "ota");
const VERSION_PATH = path.join(DIST_DIR, "version.json");
const BASE_URL = (process.env.FLICK_OTA_BASE_URL || "https://itzflick.vercel.app").replace(/\/+$/, "");

// Precompute CRC32 table for standard ZIP format
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function shouldExclude(relPosix) {
  if (!relPosix) return true;
  if (relPosix.startsWith("ota/")) return true;
  if (relPosix.startsWith("assets/aistudio/")) return true;
  if (relPosix.endsWith(".map")) return true;
  if (relPosix.endsWith(".apk")) return true;
  if (relPosix.endsWith(".exe")) return true;
  if (relPosix.endsWith(".DS_Store")) return true;
  // Don't package stale version.json inside the bundle so the APK checks live server
  return false;
}

function collectFiles(dir, prefix = "", out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (shouldExclude(rel)) continue;
    if (entry.isDirectory()) {
      collectFiles(abs, rel, out);
    } else if (entry.isFile()) {
      out.push({ abs, rel });
    }
  }
  return out;
}

function writeZip(files, outPath) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.rel, "utf8");
    const raw = fs.readFileSync(file.abs);
    const crc = crc32(raw);
    const compressed = zlib.deflateRawSync(raw, { level: 9 });
    const useStore = compressed.length >= raw.length;
    const payload = useStore ? raw : compressed;
    const method = useStore ? 0 : 8;

    // Local file header (30 bytes + name)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); // signature
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10); // mod time
    lfh.writeUInt16LE(0x5421, 12); // mod date
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra len

    localParts.push(lfh, nameBuf, payload);

    // Central directory header (46 bytes + name)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0800, 8); // UTF-8
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0x5421, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30); // extra len
    cdh.writeUInt16LE(0, 32); // comment len
    cdh.writeUInt16LE(0, 34); // disk start
    cdh.writeUInt16LE(0, 36); // internal attrs
    cdh.writeUInt32LE(0, 38); // external attrs
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + payload.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.writeFileSync(outPath, Buffer.concat([...localParts, centralBuf, eocd]));
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function parseArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return "";
  return process.argv[idx + 1];
}

function main() {
  if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
    console.error("[build-ota-bundle] dist/index.html not found. Run `npm run build` first.");
    process.exit(1);
  }

  let manifest = {};
  if (fs.existsSync(VERSION_PATH)) {
    manifest = JSON.parse(fs.readFileSync(VERSION_PATH, "utf8"));
  }

  const rawBuildId = String(manifest.buildId || `b${Math.floor(Date.now() / 1000)}`);
  const safeBuildId = rawBuildId.replace(/[^a-zA-Z0-9._-]/g, "");
  fs.mkdirSync(OTA_DIR, { recursive: true });

  // Clean previous OTA zips inside dist/ota
  for (const existing of fs.readdirSync(OTA_DIR)) {
    if (existing.endsWith(".zip")) {
      fs.unlinkSync(path.join(OTA_DIR, existing));
    }
  }

  const files = collectFiles(DIST_DIR).sort((a, b) => a.rel.localeCompare(b.rel));
  const zipName = `bundle-${safeBuildId}.zip`;
  const zipPath = path.join(OTA_DIR, zipName);
  writeZip(files, zipPath);

  const stat = fs.statSync(zipPath);
  const otaSha256 = sha256File(zipPath);
  const otaUrl = `${BASE_URL}/ota/${zipName}`;

  const nextManifest = {
    ...manifest,
    buildId: safeBuildId,
    otaBuildId: safeBuildId,
    otaUrl,
    otaSha256,
    otaSizeBytes: stat.size,
  };

  // Optional native APK release metadata passed via CLI or env vars
  const apkArg = parseArg("--apk");
  const apkUrl = parseArg("--apk-url") || process.env.FLICK_APK_URL || manifest.apkUrl || "";
  if (apkArg && fs.existsSync(apkArg)) {
    nextManifest.apkSha256 = sha256File(apkArg);
    nextManifest.apkSizeBytes = fs.statSync(apkArg).size;
  } else if (process.env.FLICK_APK_SHA256) {
    nextManifest.apkSha256 = process.env.FLICK_APK_SHA256.trim().toLowerCase();
  }
  if (apkUrl) nextManifest.apkUrl = apkUrl;

  const nativeCode = Number(process.env.ANDROID_VERSION_CODE || manifest.nativeVersionCode || 0);
  if (nativeCode > 0) nextManifest.nativeVersionCode = nativeCode;
  const nativeName = process.env.ANDROID_VERSION_NAME || manifest.nativeVersionName || "";
  if (nativeName) nextManifest.nativeVersionName = nativeName;

  fs.writeFileSync(VERSION_PATH, JSON.stringify(nextManifest, null, 2), "utf8");
  fs.writeFileSync(
    path.join(OTA_DIR, "manifest.json"),
    JSON.stringify(
      {
        version: nextManifest.version,
        buildId: safeBuildId,
        otaUrl,
        otaSha256,
        otaSizeBytes: stat.size,
        fileCount: files.length,
        generatedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
    "utf8",
  );

  const mb = (stat.size / (1024 * 1024)).toFixed(2);
  console.log(`[build-ota-bundle] Built ${zipName} (${mb} MB, ${files.length} files)`);
  console.log(`[build-ota-bundle] SHA-256: ${otaSha256}`);
  console.log(`[build-ota-bundle] Updated dist/version.json -> ${otaUrl}`);
}

main();
