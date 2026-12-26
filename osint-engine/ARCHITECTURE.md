# FYOP Autonomous Open-Source Intelligence Engine — Architecture Blueprint

> **Strict Requirement**: Zero AI models, zero LLMs, zero commercial/paid intelligence APIs.
> Every component below is open-source, self-hostable, deterministic, and inspectable.

## Scope & Relationship to Flick

This standalone stack under `/osint-engine/` is the **self-hosted Linux/Docker backend** that extends Flick's in-app **FYOP** workbench (`/explore?tab=fyop`). It does **not** replace Flick's existing React/Vite/Supabase application.

- **In-app today (Flick preview/web)**:
  - Deterministic browser-side SHA-256 hashing, SimHash/MinHash/n-gram/Levenshtein text matching, `aHash`/`dHash`/`pHash` perceptual image hashing, binary EXIF/GPS parsing with OpenStreetMap links, JSON dossier export, and earliest-observed disclaimers.
  - Zero-AI discovery middleware (`/api/osint/discover`, `/api/osint/robots-check`) connecting to optional self-hosted `SEARXNG_BASE_URL`, public Hacker News Algolia index, and public RSS feeds with SSRF protection.
- **Self-hosted extension (this directory)**:
  - Heavyweight crawling (Scrapy/Playwright/Trafilatura), full ExifTool/FFmpeg/OpenCV/Tesseract pipelines, PostgreSQL + PostGIS, OpenSearch indexing, SearXNG metasearch, Redis + Celery task orchestration, and NetworkX graph analysis.

---

## Core Modules (A–F)

| Module | Purpose | Deterministic Open-Source Stack |
|---|---|---|
| **A. Web Crawler** | Crawl public websites, extract links/articles/media references, track crawl history, respect `robots.txt` and rate limits | Scrapy, Playwright, BeautifulSoup4, Trafilatura, SearXNG |
| **B. Content Originality & Source Detection** | Exact SHA-256, normalized text match, n-gram Jaccard, SimHash, MinHash LSH, RapidFuzz; surface earliest *observed* timestamp | `hashlib`, `datasketch`, `rapidfuzz`, PostgreSQL, OpenSearch |
| **C. Media Forensics & Metadata** | Read-only binary preservation, full EXIF/IPTC/XMP extraction, video keyframe extraction, perceptual hashing, OCR | ExifTool, FFmpeg, Pillow, `imagehash`, OpenCV (`opencv-python-headless`), Tesseract (`pytesseract`) |
| **D. Indexing & Search** | Full-text, domain, author-claim, hash, and timestamp search across crawled corpus and investigation evidence | OpenSearch, PostgreSQL + PostGIS |
| **E. Correlation & Graph Analysis** | Link shared domains, hashes, mentions, media reuse, and temporal clusters into auditable relationship edges | NetworkX, PostgreSQL (`relationship_edges`) |
| **F. Geospatial Observation (Consent & Embedded Only)** | Store embedded EXIF GPS points or publicly declared locations with PostGIS spatial indexing and OpenStreetMap links | PostGIS, GeoPandas, Pyrosm, OpenStreetMap |

---

## Verified Open-Source Software & Licenses

| Component | Role | License |
|---|---|---|
| Python 3.12 | Runtime | PSF |
| FastAPI / Uvicorn | REST API | MIT / BSD-3 |
| PostgreSQL 16 + PostGIS 3.4 | Structured evidence & geospatial DB | PostgreSQL / GPL-2.0 |
| Redis 7 | Task broker & crawl rate limiting | RSALv2 / SSPLv1 (or swap for **Valkey** BSD-3) |
| Celery | Distributed task queue & beat scheduler | BSD-3 |
| OpenSearch 2.x | Full-text & structured search index | Apache-2.0 |
| SearXNG | Self-hosted metasearch engine | AGPL-3.0 |
| Scrapy | Polite asynchronous crawler framework | BSD-3 |
| Playwright | Headless browser rendering (public pages only) | Apache-2.0 |
| Trafilatura / BeautifulSoup4 | Article & HTML metadata extraction | Apache-2.0 / MIT |
| ExifTool | Read-only media metadata extraction | Artistic / GPL-1+ |
| FFmpeg | Video keyframe & audio stream inspection | LGPL-2.1+ / GPL-2.0+ |
| ImageHash / OpenCV / Pillow | `aHash`/`dHash`/`pHash`, frame extraction | BSD-2 / Apache-2.0 / HPND |
| RapidFuzz / datasketch | Fuzzy string matching & MinHash LSH | MIT |
| Tesseract OCR | Text extraction from images/keyframes | Apache-2.0 |
| NetworkX | Deterministic entity/relationship graphs | BSD-3 |

---

## Minimum & Recommended Hardware Sizing

| Profile | CPU | RAM | Storage | Notes |
|---|---|---|---|---|
| **Starter (Single VPS)** | 4 vCPU | 8 GB | 100 GB NVMe | Small targeted crawls, SearXNG + Postgres + Redis + API/Worker |
| **Recommended (Production)** | 8 vCPU | 16–32 GB | 500 GB NVMe | Concurrent Playwright, OpenSearch heap (4–8 GB), video keyframe storage |
| **Archive Scale** | 16+ vCPU | 64 GB | 2+ TB NVMe/S3-compat | Multi-million page corpus with MinIO object storage |

---

## 12-Step Deterministic Investigation Workflow

1. **Intake**: Accept public URL, text snippet, or local evidence file via authenticated API.
2. **Preserve Read-Only**: Write original bytes to immutable evidence storage; compute `SHA-256` before any parsing.
3. **Reference ID**: Assign sortable ID (`FYOP-INV-YYYYMMDD-XXXXXX`).
4. **Compliance Gate**: Fetch and evaluate target `robots.txt`; block private/loopback/link-local hosts (SSRF protection).
5. **Polite Fetch**: Respect per-domain rate limits, concurrency caps, and explicit `User-Agent`. Never bypass auth, paywalls, or CAPTCHAs.
6. **Extract Metadata**: Run ExifTool (images/docs) and FFmpeg (`ffprobe` + keyframe sampling) without altering originals.
7. **Fingerprint Content**: Compute text fingerprints (`normalized`, word n-grams, 64-bit SimHash, MinHash signature) and image fingerprints (`aHash`, `dHash`, `pHash`).
8. **Index**: Upsert structured records into PostgreSQL/PostGIS and full-text documents into OpenSearch.
9. **Correlate**: Match exact SHA-256, perceptual Hamming distance, MinHash LSH candidates, and RapidFuzz scores.
10. **Graph Build**: Generate deterministic `relationship_edges` (shared hash, shared domain, near-duplicate text, temporal window) via NetworkX.
11. **Report Assembly**: Rank matches with explicit numeric evidence, `HIGH`/`MEDIUM`/`LOW` confidence, and an **earliest observed ≠ guaranteed original creator** disclaimer.
12. **Audit Log**: Record investigator ID, action, target URL/hash, timestamp, and compliance result in `crawl_audit_logs`.

---

## Security, Privacy & Legal Safeguards

- **Public-Only & Consent Scope**: Crawl only publicly accessible pages. Never bypass logins, paywalls, CAPTCHAs, or private accounts. Location records are limited to embedded file metadata or publicly declared/consented coordinates — no covert tracking.
- **SSRF & Network Safety**: Validate every target URL and redirect target against loopback, RFC1918, IPv6 unique-local/link-local, and cloud metadata IPs (`169.254.169.254`).
- **Evidence Integrity**: Store original evidence files read-only; keep SHA-256 digests in PostgreSQL to verify chain of custody.
- **RBAC & Auditability**: Protect the FastAPI service behind JWT/OIDC or API tokens with role separation (`viewer`, `investigator`, `admin`) and append-only audit logs.
- **Attribution Honesty**: Always report the earliest *observed* timestamp in the index and state explicitly that it does not guarantee original authorship.

---

## Quick Incremental Deployment

```bash
cd osint-engine
cp .env.example .env   # set strong random POSTGRES_PASSWORD and OPENSEARCH_INITIAL_ADMIN_PASSWORD
docker compose up -d postgres redis searxng opensearch
docker compose exec postgres psql -U fyop -d fyop_osint -f /schema/schema.sql
docker compose up -d api worker beat
```

Then point Flick's server environment variable `SEARXNG_BASE_URL` at your self-hosted SearXNG URL (for example via a reverse proxy with TLS) to enable multi-engine zero-AI metasearch inside `/explore?tab=fyop`.
