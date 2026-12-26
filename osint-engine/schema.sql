-- FYOP Autonomous Open-Source Intelligence Engine Schema
-- PostgreSQL 16 + PostGIS 3.4 (zero AI embeddings, deterministic fingerprints only)

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Immutable read-only evidence records preserved with SHA-256 chain of custody
CREATE TABLE IF NOT EXISTS evidence_items (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reference_id    TEXT UNIQUE NOT NULL,
    sha256          CHAR(64) NOT NULL,
    mime_type       TEXT NOT NULL,
    byte_size       BIGINT NOT NULL,
    original_name   TEXT,
    storage_uri     TEXT NOT NULL,
    source_url      TEXT,
    observed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    exif_json       JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_evidence_sha256 ON evidence_items (sha256);

-- Crawled public web pages with robots.txt compliance tracking
CREATE TABLE IF NOT EXISTS crawled_pages (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    url             TEXT UNIQUE NOT NULL,
    canonical_url   TEXT,
    domain          TEXT NOT NULL,
    title           TEXT,
    description     TEXT,
    author_claim    TEXT,
    published_at    TIMESTAMPTZ,
    first_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    http_status     INTEGER,
    content_sha256  CHAR(64),
    robots_allowed  BOOLEAN NOT NULL DEFAULT true,
    extracted_text  TEXT,
    media_urls      JSONB NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_crawled_domain ON crawled_pages (domain);
CREATE INDEX IF NOT EXISTS idx_crawled_sha256 ON crawled_pages (content_sha256);
CREATE INDEX IF NOT EXISTS idx_crawled_published ON crawled_pages (published_at);

-- Deterministic text fingerprints (SimHash + MinHash + normalized hash)
CREATE TABLE IF NOT EXISTS text_fingerprints (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_kind     TEXT NOT NULL CHECK (source_kind IN ('evidence', 'page', 'post')),
    source_id       UUID NOT NULL,
    normalized_hash CHAR(64) NOT NULL,
    simhash_hex     CHAR(16) NOT NULL,
    minhash_sig     BIGINT[] NOT NULL,
    word_count      INTEGER NOT NULL,
    shingle_count   INTEGER NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_text_fp_simhash ON text_fingerprints (simhash_hex);
CREATE INDEX IF NOT EXISTS idx_text_fp_normhash ON text_fingerprints (normalized_hash);

-- Deterministic perceptual image fingerprints (aHash / dHash / pHash)
CREATE TABLE IF NOT EXISTS media_fingerprints (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    evidence_id     UUID REFERENCES evidence_items(id) ON DELETE CASCADE,
    sha256          CHAR(64) NOT NULL,
    width           INTEGER,
    height          INTEGER,
    ahash_hex       CHAR(16) NOT NULL,
    dhash_hex       CHAR(16) NOT NULL,
    phash_hex       CHAR(16) NOT NULL,
    ocr_text        TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_media_fp_phash ON media_fingerprints (phash_hex);
CREATE INDEX IF NOT EXISTS idx_media_fp_sha256 ON media_fingerprints (sha256);

-- Sampled video keyframes linked to source evidence
CREATE TABLE IF NOT EXISTS video_keyframes (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    evidence_id     UUID NOT NULL REFERENCES evidence_items(id) ON DELETE CASCADE,
    timestamp_sec   DOUBLE PRECISION NOT NULL,
    frame_sha256    CHAR(64) NOT NULL,
    phash_hex       CHAR(16) NOT NULL,
    ocr_text        TEXT,
    storage_uri     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_keyframes_phash ON video_keyframes (phash_hex);

-- Auditable investigation reports (earliest observed is explicitly NOT guaranteed original creator)
CREATE TABLE IF NOT EXISTS investigation_reports (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reference_id        TEXT UNIQUE NOT NULL,
    query_text          TEXT,
    evidence_id         UUID REFERENCES evidence_items(id) ON DELETE SET NULL,
    earliest_observed_at TIMESTAMPTZ,
    earliest_source_url TEXT,
    disclaimer          TEXT NOT NULL DEFAULT 'Earliest observed publication is not guaranteed to be the original creator.',
    findings_json       JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by          TEXT NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Deterministic entity/media relationship graph edges (NetworkX export target)
CREATE TABLE IF NOT EXISTS relationship_edges (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_node     TEXT NOT NULL,
    target_node     TEXT NOT NULL,
    relation_type   TEXT NOT NULL,
    weight          DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    evidence_note   TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (source_node, target_node, relation_type)
);

-- Crawl job configuration & schedule state
CREATE TABLE IF NOT EXISTS crawl_jobs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    target_url      TEXT NOT NULL,
    allowed_domains TEXT[] NOT NULL DEFAULT '{}',
    max_depth       INTEGER NOT NULL DEFAULT 2 CHECK (max_depth BETWEEN 0 AND 5),
    rate_limit_sec  DOUBLE PRECISION NOT NULL DEFAULT 2.0 CHECK (rate_limit_sec >= 0.5),
    respect_robots  BOOLEAN NOT NULL DEFAULT true,
    status          TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'blocked', 'failed')),
    schedule_cron   TEXT,
    last_run_at     TIMESTAMPTZ,
    created_by      TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Append-only compliance and investigation audit log
CREATE TABLE IF NOT EXISTS crawl_audit_logs (
    id              BIGSERIAL PRIMARY KEY,
    actor           TEXT NOT NULL,
    action          TEXT NOT NULL,
    target          TEXT,
    robots_allowed  BOOLEAN,
    result_status   TEXT NOT NULL,
    details_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Geospatial observations derived ONLY from embedded EXIF GPS or publicly declared/consented data
CREATE TABLE IF NOT EXISTS geo_observations (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    evidence_id     UUID REFERENCES evidence_items(id) ON DELETE CASCADE,
    page_id         UUID REFERENCES crawled_pages(id) ON DELETE CASCADE,
    origin_kind     TEXT NOT NULL CHECK (origin_kind IN ('exif_gps', 'publicly_declared', 'consented_input')),
    geom            GEOGRAPHY(Point, 4326) NOT NULL,
    label           TEXT,
    observed_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_geo_obs_geom ON geo_observations USING GIST (geom);
