"""
FYOP Deterministic OSINT & Digital Forensics Celery Tasks.

Strict guarantees:
- Zero AI / LLM / commercial API dependencies.
- Never modifies original evidence files; computes SHA-256 read-only.
- Blocks SSRF targets (loopback, RFC1918, link-local, metadata endpoints).
- Respects robots.txt before fetching public pages.
"""

from __future__ import annotations

import hashlib
import ipaddress
import json
import os
import re
import socket
import subprocess
import urllib.robotparser
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import imagehash
import networkx as nx
from celery import Celery
from datasketch import MinHash
from PIL import Image

REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379/0")
celery_app = Celery("fyop_osint", broker=REDIS_URL, backend=REDIS_URL)
celery_app.conf.update(task_serializer="json", accept_content=["json"], result_serializer="json")


def _assert_public_url(raw_url: str) -> str:
    parsed = urlparse(raw_url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("Only public http(s) URLs are permitted.")
    host = parsed.hostname.lower()
    if host in ("localhost", "0.0.0.0", "::1") or host.endswith((".local", ".internal")):
        raise ValueError(f"Blocked internal host: {host}")
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror as exc:
        raise ValueError(f"Could not resolve host {host}: {exc}") from exc
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise ValueError(f"Blocked non-public IP resolved for {host}: {ip}")
    return parsed.geturl()


@celery_app.task(name="fyop.hash_and_preserve_evidence")
def hash_and_preserve_evidence(file_path: str) -> dict[str, Any]:
    """Read-only SHA-256 preservation digest without altering the source file."""
    path = Path(file_path)
    if not path.is_file():
        raise FileNotFoundError(f"Evidence file not found: {file_path}")
    digest = hashlib.sha256()
    total_bytes = 0
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            digest.update(chunk)
            total_bytes += len(chunk)
    return {
        "file_path": str(path),
        "byte_size": total_bytes,
        "sha256": digest.hexdigest(),
        "read_only": True,
        "ai_used": False,
    }


@celery_app.task(name="fyop.extract_metadata_exiftool")
def extract_metadata_exiftool(file_path: str) -> dict[str, Any]:
    """Extract embedded EXIF/XMP/IPTC metadata via ExifTool without mutating the file."""
    path = Path(file_path)
    if not path.is_file():
        raise FileNotFoundError(f"Evidence file not found: {file_path}")
    proc = subprocess.run(
        ["exiftool", "-j", "-n", "--", str(path)],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    if proc.returncode != 0:
        return {"ok": False, "error": proc.stderr.strip()[:400], "metadata": {}}
    records = json.loads(proc.stdout or "[]")
    return {"ok": True, "metadata": records[0] if records else {}, "ai_used": False}


@celery_app.task(name="fyop.extract_video_keyframes_ffmpeg")
def extract_video_keyframes_ffmpeg(video_path: str, output_dir: str, interval_sec: int = 5) -> dict[str, Any]:
    """Extract deterministic periodic keyframes using FFmpeg for perceptual hashing & OCR."""
    src = Path(video_path)
    out = Path(output_dir)
    if not src.is_file():
        raise FileNotFoundError(f"Video evidence not found: {video_path}")
    out.mkdir(parents=True, exist_ok=True)
    interval = max(1, min(int(interval_sec), 60))
    pattern = str(out / "frame_%05d.jpg")
    proc = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(src),
            "-vf",
            f"fps=1/{interval}",
            "-q:v",
            "3",
            pattern,
        ],
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    if proc.returncode != 0:
        return {"ok": False, "error": proc.stderr.strip()[:400], "frames": []}
    frames = sorted(str(p) for p in out.glob("frame_*.jpg"))
    return {"ok": True, "interval_sec": interval, "frames": frames, "ai_used": False}


@celery_app.task(name="fyop.fingerprint_image")
def fingerprint_image(image_path: str) -> dict[str, Any]:
    """Compute deterministic aHash, dHash, and pHash perceptual fingerprints."""
    with Image.open(image_path) as img:
        return {
            "width": img.width,
            "height": img.height,
            "ahash_hex": str(imagehash.average_hash(img)),
            "dhash_hex": str(imagehash.dhash(img)),
            "phash_hex": str(imagehash.phash(img)),
            "ai_used": False,
        }


@celery_app.task(name="fyop.fingerprint_text")
def fingerprint_text(raw_text: str, num_perm: int = 64) -> dict[str, Any]:
    """Normalize text and compute SHA-256 + word n-gram MinHash signature."""
    normalized = re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]", " ", raw_text.lower())).strip()
    words = [w for w in normalized.split(" ") if len(w) >= 2]
    shingles = {" ".join(words[i : i + 3]) for i in range(max(0, len(words) - 2))}
    if not shingles and words:
        shingles = {" ".join(words)}

    mh = MinHash(num_perm=num_perm)
    for s in shingles:
        mh.update(s.encode("utf-8"))

    return {
        "normalized_sha256": hashlib.sha256(normalized.encode("utf-8")).hexdigest(),
        "word_count": len(words),
        "shingle_count": len(shingles),
        "minhash_sig": [int(v) for v in mh.hashvalues],
        "ai_used": False,
    }


@celery_app.task(name="fyop.check_robots_txt")
def check_robots_txt(target_url: str, user_agent: str = "FlickFYOP-OSINT/1.0") -> dict[str, Any]:
    """Verify crawl permission via target origin robots.txt with SSRF validation."""
    safe_url = _assert_public_url(target_url)
    parsed = urlparse(safe_url)
    robots_url = f"{parsed.scheme}://{parsed.netloc}/robots.txt"
    rp = urllib.robotparser.RobotFileParser()
    rp.set_url(robots_url)
    try:
        rp.read()
        allowed = rp.can_fetch(user_agent, safe_url)
        delay = rp.crawl_delay(user_agent)
        return {"ok": True, "robots_url": robots_url, "crawl_allowed": bool(allowed), "crawl_delay": delay}
    except Exception as exc:
        return {"ok": False, "robots_url": robots_url, "crawl_allowed": False, "error": str(exc)}


@celery_app.task(name="fyop.build_relationship_edges_networkx")
def build_relationship_edges_networkx(edges: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute deterministic centrality & connected components from observed entity edges."""
    g = nx.Graph()
    for e in edges:
        src = str(e.get("source", "")).strip()
        dst = str(e.get("target", "")).strip()
        if not src or not dst:
            continue
        g.add_edge(src, dst, relation=str(e.get("relation", "observed")), weight=float(e.get("weight", 1.0)))

    components = [sorted(c) for c in nx.connected_components(g)]
    degree = sorted(g.degree(), key=lambda pair: pair[1], reverse=True)[:25]
    return {
        "node_count": g.number_of_nodes(),
        "edge_count": g.number_of_edges(),
        "components": components,
        "top_degree_nodes": [{"node": n, "degree": d} for n, d in degree],
        "ai_used": False,
    }
