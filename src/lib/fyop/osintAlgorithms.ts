/**
 * Deterministic, Zero-AI Digital Forensics & Content Provenance Engine for FYOP.
 *
 * Strict guarantees:
 * - Zero LLMs, zero neural embeddings, zero commercial APIs.
 * - Pure cryptographic, statistical, lexical, and perceptual algorithms.
 * - Never modifies original evidence files.
 * - Earliest observed timestamp is never asserted as original authorship.
 */

export interface TextFingerprint {
  normalized: string;
  wordCount: number;
  shingleCount: number;
  simhashHex: string;
  minhashSig: number[];
  ngrams: string[];
}

export interface ImageFingerprint {
  width: number;
  height: number;
  aspectRatio: string;
  aHashHex: string;
  dHashHex: string;
  pHashHex: string;
}

export type ConfidenceLevel = "HIGH" | "MEDIUM" | "LOW";

export interface TextSimilarityResult {
  score: number; // 0..100
  exactMatch: boolean;
  normalizedMatch: boolean;
  ngramJaccard: number; // 0..1
  simhashSimilarity: number; // 0..1
  minhashEstimate: number; // 0..1
  fuzzyScore: number; // 0..1
  matchedTerms: string[];
  evidence: string[];
  confidence: ConfidenceLevel;
}

export interface ImageSimilarityResult {
  score: number; // 0..100
  aHashSimilarity: number; // 0..1
  dHashSimilarity: number; // 0..1
  pHashSimilarity: number; // 0..1
  confidence: ConfidenceLevel;
  evidence: string[];
}

/** Compute real SHA-256 hex digest using Web Crypto API without altering original bytes. */
export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hashBuf = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Deterministic normalization for exact & near-duplicate text matching. */
export function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractWords(raw: string): string[] {
  const norm = normalizeText(raw);
  if (!norm) return [];
  return norm.split(" ").filter((w) => w.length >= 2);
}

/** Word n-gram shingles (defaults to trigrams for balanced duplicate recall). */
export function extractNGrams(raw: string, n = 3): string[] {
  const words = extractWords(raw);
  if (words.length === 0) return [];
  if (words.length < n) return [words.join(" ")];
  const out = new Set<string>();
  for (let i = 0; i <= words.length - n; i++) {
    out.add(words.slice(i, i + n).join(" "));
  }
  return Array.from(out).slice(0, 200);
}

/** 32-bit FNV-1a deterministic hash. */
function fnv1a32(str: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 64-bit deterministic token-weighted SimHash returned as 16-char hex string. */
export function computeSimHash(raw: string): string {
  const words = extractWords(raw);
  if (words.length === 0) return "0000000000000000";
  const vec = new Int32Array(64);
  const tf = new Map<string, number>();
  for (const w of words) tf.set(w, (tf.get(w) ?? 0) + 1);

  for (const [token, weight] of tf.entries()) {
    const hi = fnv1a32(token, 0x811c9dc5);
    const lo = fnv1a32(token, 0x9e3779b1);
    for (let bit = 0; bit < 32; bit++) {
      vec[bit] += (hi >>> bit) & 1 ? weight : -weight;
      vec[bit + 32] += (lo >>> bit) & 1 ? weight : -weight;
    }
  }

  let hex = "";
  for (let nibble = 0; nibble < 16; nibble++) {
    let val = 0;
    for (let i = 0; i < 4; i++) {
      const idx = nibble * 4 + i;
      if (vec[idx] > 0) val |= 1 << (3 - i);
    }
    hex += val.toString(16);
  }
  return hex;
}

/** Hamming distance between two equal-length hex digests. */
export function hammingDistanceHex(hexA: string, hexB: string): number {
  const len = Math.min(hexA.length, hexB.length);
  let dist = Math.abs(hexA.length - hexB.length) * 4;
  for (let i = 0; i < len; i++) {
    let xor = parseInt(hexA[i], 16) ^ parseInt(hexB[i], 16);
    while (xor) {
      dist += xor & 1;
      xor >>>= 1;
    }
  }
  return dist;
}

const MINHASH_SEEDS = [
  0x27d4eb2d, 0x165667b1, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35, 0x7feb352d, 0x846ca68b, 0x3c6ef372,
  0x517cc1b7, 0x2c1b3c6d, 0x297a2d39, 0x6c8e9cf5, 0x1b873593, 0xe6546b64, 0x45d9f3b, 0x3335b369,
];

/** Compute compact 16-permutation MinHash signature over word n-gram shingles. */
export function computeMinHashSignature(raw: string): number[] {
  const shingles = extractNGrams(raw, 2);
  if (shingles.length === 0) return MINHASH_SEEDS.map(() => 0);
  return MINHASH_SEEDS.map((seed) => {
    let min = 0xffffffff;
    for (const s of shingles) {
      const h = fnv1a32(s, seed);
      if (h < min) min = h;
    }
    return min >>> 0;
  });
}

export function estimateMinHashJaccard(sigA: number[], sigB: number[]): number {
  const len = Math.min(sigA.length, sigB.length);
  if (len === 0) return 0;
  let equal = 0;
  for (let i = 0; i < len; i++) {
    if (sigA[i] === sigB[i]) equal += 1;
  }
  return equal / len;
}

export function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const item of setA) {
    if (setB.has(item)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

/** Normalized Levenshtein fuzzy similarity (bounded length for fast deterministic execution). */
export function fuzzyRatio(a: string, b: string): number {
  const s1 = normalizeText(a).slice(0, 220);
  const s2 = normalizeText(b).slice(0, 220);
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  const m = s1.length;
  const n = s2.length;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return 1 - prev[n] / Math.max(m, n);
}

export function buildTextFingerprint(raw: string): TextFingerprint {
  const normalized = normalizeText(raw);
  const words = extractWords(raw);
  const ngrams = extractNGrams(raw, 2);
  return {
    normalized,
    wordCount: words.length,
    shingleCount: ngrams.length,
    simhashHex: computeSimHash(raw),
    minhashSig: computeMinHashSignature(raw),
    ngrams,
  };
}

export function compareTexts(queryText: string, targetText: string): TextSimilarityResult {
  const normQ = normalizeText(queryText);
  const normT = normalizeText(targetText);
  const exactMatch = queryText.trim().length > 0 && queryText.trim() === targetText.trim();
  const normalizedMatch = normQ.length > 0 && (normQ === normT || (normQ.length >= 12 && normT.includes(normQ)));

  const qWords = new Set(extractWords(queryText));
  const tWords = new Set(extractWords(targetText));
  const matchedTerms = Array.from(qWords).filter((w) => tWords.has(w)).slice(0, 10);

  const ngramJaccard = jaccardSimilarity(extractNGrams(queryText, 2), extractNGrams(targetText, 2));
  const simhashDist = hammingDistanceHex(computeSimHash(queryText), computeSimHash(targetText));
  const simhashSimilarity = 1 - simhashDist / 64;
  const minhashEstimate = estimateMinHashJaccard(
    computeMinHashSignature(queryText),
    computeMinHashSignature(targetText),
  );
  const fuzzyScore = fuzzyRatio(queryText, targetText);
  const wordOverlap = qWords.size === 0 ? 0 : matchedTerms.length / qWords.size;

  const weighted = normalizedMatch
    ? Math.max(0.88, wordOverlap)
    : Math.min(
        1,
        ngramJaccard * 0.35 + simhashSimilarity * 0.2 + minhashEstimate * 0.15 + fuzzyScore * 0.15 + wordOverlap * 0.15,
      );
  const score = Math.round(weighted * 100);

  const evidence: string[] = [];
  if (exactMatch) evidence.push("Exact string match");
  else if (normalizedMatch) evidence.push("Normalized substring/exact match");
  if (ngramJaccard >= 0.25) evidence.push(`N-gram Jaccard ${(ngramJaccard * 100).toFixed(0)}%`);
  if (simhashSimilarity >= 0.72) evidence.push(`SimHash ${(simhashSimilarity * 100).toFixed(0)}%`);
  if (minhashEstimate >= 0.3) evidence.push(`MinHash ${(minhashEstimate * 100).toFixed(0)}%`);
  if (fuzzyScore >= 0.55) evidence.push(`Fuzzy ${(fuzzyScore * 100).toFixed(0)}%`);
  if (matchedTerms.length > 0) evidence.push(`Shared tokens: ${matchedTerms.slice(0, 4).join(", ")}`);

  const confidence: ConfidenceLevel = score >= 70 ? "HIGH" : score >= 40 ? "MEDIUM" : "LOW";
  return {
    score,
    exactMatch,
    normalizedMatch,
    ngramJaccard,
    simhashSimilarity,
    minhashEstimate,
    fuzzyScore,
    matchedTerms,
    evidence,
    confidence,
  };
}

function bitsToHex(bits: number[]): string {
  let hex = "";
  for (let i = 0; i < bits.length; i += 4) {
    let val = 0;
    for (let j = 0; j < 4; j++) {
      val = (val << 1) | (bits[i + j] ? 1 : 0);
    }
    hex += val.toString(16);
  }
  return hex;
}

/** 2D Discrete Cosine Transform (top-left 8x8 coefficients of 32x32 grayscale block) for pHash. */
function computePHashFrom32(gray: number[]): string {
  const N = 32;
  const K = 8;
  const dct: number[] = [];
  for (let u = 0; u < K; u++) {
    for (let v = 0; v < K; v++) {
      let sum = 0;
      for (let x = 0; x < N; x++) {
        const cx = Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N));
        for (let y = 0; y < N; y++) {
          sum += gray[x * N + y] * cx * Math.cos(((2 * y + 1) * v * Math.PI) / (2 * N));
        }
      }
      dct.push(sum);
    }
  }
  // Exclude DC term (index 0) when computing median threshold
  const ac = dct.slice(1).sort((a, b) => a - b);
  const median = ac[Math.floor(ac.length / 2)] ?? 0;
  return bitsToHex(dct.map((val) => (val > median ? 1 : 0)));
}

function drawGrayscale(img: HTMLImageElement, w: number, h: number): number[] {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new Array(w * h).fill(0);
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const gray: number[] = new Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }
  return gray;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

/**
 * Compute perceptual image fingerprints (aHash, dHash, pHash) strictly in-memory
 * without modifying the original image file.
 */
export async function computeImageFingerprints(file: File | Blob): Promise<ImageFingerprint> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image for perceptual hashing"));
      el.src = url;
    });

    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const d = gcd(w, h);
    const aspectRatio = `${Math.round(w / d)}:${Math.round(h / d)}`;

    // aHash (8x8 mean)
    const g8 = drawGrayscale(img, 8, 8);
    const avg = g8.reduce((acc, v) => acc + v, 0) / g8.length;
    const aHashHex = bitsToHex(g8.map((v) => (v >= avg ? 1 : 0)));

    // dHash (9x8 horizontal gradient)
    const g9x8 = drawGrayscale(img, 9, 8);
    const dBits: number[] = [];
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        dBits.push(g9x8[y * 9 + x] < g9x8[y * 9 + x + 1] ? 1 : 0);
      }
    }
    const dHashHex = bitsToHex(dBits);

    // pHash (32x32 DCT)
    const g32 = drawGrayscale(img, 32, 32);
    const pHashHex = computePHashFrom32(g32);

    return { width: w, height: h, aspectRatio, aHashHex, dHashHex, pHashHex };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function compareImageFingerprints(a: ImageFingerprint, b: ImageFingerprint): ImageSimilarityResult {
  const aHashSimilarity = 1 - hammingDistanceHex(a.aHashHex, b.aHashHex) / 64;
  const dHashSimilarity = 1 - hammingDistanceHex(a.dHashHex, b.dHashHex) / 64;
  const pHashSimilarity = 1 - hammingDistanceHex(a.pHashHex, b.pHashHex) / 64;
  const weighted = pHashSimilarity * 0.5 + dHashSimilarity * 0.3 + aHashSimilarity * 0.2;
  const score = Math.round(weighted * 100);
  const evidence = [
    `pHash ${(pHashSimilarity * 100).toFixed(0)}%`,
    `dHash ${(dHashSimilarity * 100).toFixed(0)}%`,
    `aHash ${(aHashSimilarity * 100).toFixed(0)}%`,
  ];
  const confidence: ConfidenceLevel = score >= 85 ? "HIGH" : score >= 68 ? "MEDIUM" : "LOW";
  return { score, aHashSimilarity, dHashSimilarity, pHashSimilarity, confidence, evidence };
}

/** Generate a deterministic, sortable investigation reference ID. */
export function generateInvestigationRef(seedHex?: string): string {
  const d = new Date();
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  const suffix = (seedHex || Math.random().toString(16).slice(2)).slice(0, 6).toUpperCase();
  return `FYOP-INV-${ymd}-${suffix}`;
}

export interface StoredImageHashRecord {
  id: string;
  label: string;
  sha256: string;
  fingerprint: ImageFingerprint;
  observedAt: string;
  sourceUrl?: string;
}

const IMG_HASH_INDEX_KEY = "flick:fyop_img_hash_index_v1";

export function loadStoredImageHashes(): StoredImageHashRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(IMG_HASH_INDEX_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as StoredImageHashRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveStoredImageHash(rec: StoredImageHashRecord): StoredImageHashRecord[] {
  const existing = loadStoredImageHashes().filter((r) => r.sha256 !== rec.sha256);
  const next = [rec, ...existing].slice(0, 60);
  try {
    localStorage.setItem(IMG_HASH_INDEX_KEY, JSON.stringify(next));
  } catch {
    /* ignore storage quota */
  }
  return next;
}
