/**
 * Internal development-only dual-provider comparison dashboard.
 * Strictly gated behind `import.meta.env.DEV` so production users never see it.
 */

import { useState } from "react";
import { Activity, CheckCircle2, Loader2, Play, XCircle } from "lucide-react";
import { buildAudiusStreamUrl, searchAudiusCatalog } from "@/lib/music/audiusClient";
import {
  getAudiomackConfig,
  probeAudiomackPlaybackStatus,
  searchAudiomackCatalog,
} from "@/lib/music/audiomackClient";
import type { MusicTrack } from "@/lib/music/types";

const BENCHMARK_ARTISTS = [
  "Wizkid",
  "Davido",
  "Burna Boy",
  "Asake",
  "Rema",
  "Omah Lay",
  "Tems",
  "Drake",
  "Chris Brown",
  "Taylor Swift",
] as const;

interface ProviderArtistRow {
  ok: boolean;
  status: number;
  latencyMs: number;
  trackCount: number;
  topTitle: string;
  topArtist: string;
  verifiedTop: boolean;
  exactArtistMatch: boolean;
  likelyUnofficial: boolean;
  artworkRatePct: number;
  metadataRatePct: number;
  playbackAuthStatus: string;
  playbackSuccess: boolean | null;
  playbackError: string | null;
}

interface BenchmarkRow {
  artist: string;
  audius: ProviderArtistRow;
  audiomack: ProviderArtistRow;
}

function classifyRelevance(artistQuery: string, top: MusicTrack | undefined) {
  if (!top) {
    return { exactArtistMatch: false, likelyUnofficial: false };
  }
  const q = artistQuery.toLowerCase().trim();
  const titleLower = top.title.toLowerCase();
  const artistLower = top.artist.name.toLowerCase();
  const exactArtistMatch = artistLower === q || (artistLower.includes(q) && Boolean(top.artist.isVerified));
  const likelyUnofficial =
    !top.artist.isVerified &&
    /\b(remix|cover|demo|edit|type beat|flip|bootleg|slowed|reverb|mix|mashup)\b/i.test(titleLower);
  return { exactArtistMatch, likelyUnofficial };
}

function calcCompleteness(tracks: MusicTrack[]) {
  if (!tracks.length) return { artworkRatePct: 0, metadataRatePct: 0 };
  const withArt = tracks.filter((t) => Boolean(t.artworkUrl)).length;
  const withMeta = tracks.filter(
    (t) => Boolean(t.title && t.artist.name && t.durationSec > 0 && t.genre),
  ).length;
  return {
    artworkRatePct: Math.round((withArt / tracks.length) * 100),
    metadataRatePct: Math.round((withMeta / tracks.length) * 100),
  };
}

function summarizeProvider(rows: ProviderArtistRow[]) {
  if (!rows.length) return null;
  const okCount = rows.filter((r) => r.ok).length;
  const withTracks = rows.filter((r) => r.trackCount > 0).length;
  const exactCount = rows.filter((r) => r.exactArtistMatch).length;
  const unofficialCount = rows.filter((r) => r.likelyUnofficial).length;
  const avgLatency = Math.round(rows.reduce((s, r) => s + r.latencyMs, 0) / rows.length);
  const avgArt = Math.round(rows.reduce((s, r) => s + r.artworkRatePct, 0) / rows.length);
  const avgMeta = Math.round(rows.reduce((s, r) => s + r.metadataRatePct, 0) / rows.length);
  const playbackProbed = rows.filter((r) => r.playbackSuccess !== null);
  const playbackPassed = playbackProbed.filter((r) => r.playbackSuccess === true).length;
  const playbackErrors = rows.filter((r) => Boolean(r.playbackError)).length;
  return {
    total: rows.length,
    searchSuccessPct: Math.round((okCount / rows.length) * 100),
    artistAvailPct: Math.round((withTracks / rows.length) * 100),
    exactCount,
    unofficialCount,
    avgLatency,
    avgArt,
    avgMeta,
    playbackAuthStatus: rows[0]?.playbackAuthStatus || "unknown",
    playbackSummary:
      playbackProbed.length > 0 ? `${playbackPassed}/${playbackProbed.length}` : "Not probed",
    playbackErrors,
  };
}

export default function MusicDevCompare() {
  const [rows, setRows] = useState<BenchmarkRow[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState("");
  const [probePlayback, setProbePlayback] = useState(true);
  const [audiomackCfgNote, setAudiomackCfgNote] = useState<string | null>(null);

  if (!import.meta.env.DEV) {
    return (
      <div className="rounded-2xl bg-[#13161c] p-8 text-center text-sm text-zinc-400">
        This internal comparison tool is only available in development mode.
      </div>
    );
  }

  const runBenchmark = async () => {
    setRunning(true);
    setRows([]);
    setProgress("Checking Audiomack server config…");

    const amCfg = await getAudiomackConfig();
    setAudiomackCfgNote(
      `${amCfg.authorizationStatus} · consumer creds: ${amCfg.hasConsumerCreds ? "yes" : "no"} · playback authorized: ${amCfg.playbackAuthorized ? "yes" : "no"}`,
    );
    const amPlayProbe = probePlayback ? await probeAudiomackPlaybackStatus() : null;

    const collected: BenchmarkRow[] = [];

    for (const artist of BENCHMARK_ARTISTS) {
      setProgress(`Testing ${artist} (${collected.length + 1}/${BENCHMARK_ARTISTS.length})…`);

      // Audius search
      const auStart = performance.now();
      let audiusRow: ProviderArtistRow;
      try {
        const res = await searchAudiusCatalog(artist);
        const latencyMs = Math.round(performance.now() - auStart);
        const top = res.tracks[0];
        const rel = classifyRelevance(artist, top);
        const comp = calcCompleteness(res.tracks.slice(0, 5));

        let playbackSuccess: boolean | null = null;
        let playbackError: string | null = null;
        if (probePlayback && top?.streamable) {
          try {
            const headRes = await fetch(buildAudiusStreamUrl(top.id), { method: "HEAD" });
            playbackSuccess = headRes.ok;
            if (!headRes.ok) playbackError = `HTTP ${headRes.status}`;
          } catch (err) {
            playbackSuccess = false;
            playbackError = err instanceof Error ? err.message : "HEAD check failed";
          }
        }

        audiusRow = {
          ok: true,
          status: 200,
          latencyMs,
          trackCount: res.tracks.length,
          topTitle: top?.title || "—",
          topArtist: top?.artist.name || "—",
          verifiedTop: Boolean(top?.artist.isVerified),
          exactArtistMatch: rel.exactArtistMatch,
          likelyUnofficial: rel.likelyUnofficial,
          artworkRatePct: comp.artworkRatePct,
          metadataRatePct: comp.metadataRatePct,
          playbackAuthStatus: "open",
          playbackSuccess,
          playbackError,
        };
      } catch (err) {
        audiusRow = {
          ok: false,
          status: 0,
          latencyMs: Math.round(performance.now() - auStart),
          trackCount: 0,
          topTitle: "—",
          topArtist: "—",
          verifiedTop: false,
          exactArtistMatch: false,
          likelyUnofficial: false,
          artworkRatePct: 0,
          metadataRatePct: 0,
          playbackAuthStatus: "error",
          playbackSuccess: false,
          playbackError: err instanceof Error ? err.message : "Search error",
        };
      }

      // Audiomack search
      const amRes = await searchAudiomackCatalog(artist, 5);
      const amTop = amRes.results.tracks[0];
      const amRel = classifyRelevance(artist, amTop);
      const amComp = calcCompleteness(amRes.results.tracks.slice(0, 5));

      const audiomackRow: ProviderArtistRow = {
        ok: amRes.ok,
        status: amRes.status,
        latencyMs: amRes.latencyMs,
        trackCount: amRes.results.tracks.length,
        topTitle: amTop?.title || (amRes.error ? "Auth required" : "—"),
        topArtist: amTop?.artist.name || "—",
        verifiedTop: Boolean(amTop?.artist.isVerified),
        exactArtistMatch: amRel.exactArtistMatch,
        likelyUnofficial: amRel.likelyUnofficial,
        artworkRatePct: amComp.artworkRatePct,
        metadataRatePct: amComp.metadataRatePct,
        playbackAuthStatus: amCfg.authorizationStatus,
        playbackSuccess: amPlayProbe ? amPlayProbe.authorized : null,
        playbackError: amPlayProbe?.error || amRes.error || null,
      };

      collected.push({ artist, audius: audiusRow, audiomack: audiomackRow });
      setRows([...collected]);
    }

    setProgress("");
    setRunning(false);
  };

  const audiusSummary = summarizeProvider(rows.map((r) => r.audius));
  const audiomackSummary = summarizeProvider(rows.map((r) => r.audiomack));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5" />
            <span>Dev-only provider benchmark</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white mt-1">
            Audius vs Audiomack Comparison
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Runs live searches for the 10 benchmark artists independently against both providers.
            Hidden from production builds.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={probePlayback}
              onChange={(e) => setProbePlayback(e.target.checked)}
              className="accent-[#C5E863]"
            />
            <span>Probe playback auth</span>
          </label>
          <button
            type="button"
            disabled={running}
            onClick={() => void runBenchmark()}
            className="px-4 py-2.5 rounded-xl bg-[#C5E863] text-[#090a0c] text-sm font-bold flex items-center gap-2 disabled:opacity-50"
          >
            {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-current" />}
            <span>{running ? "Running…" : "Run 10-Artist Benchmark"}</span>
          </button>
        </div>
      </div>

      {progress && (
        <div className="rounded-xl bg-[#141820] border border-white/[0.08] px-4 py-2.5 text-xs text-zinc-300">
          {progress}
        </div>
      )}

      {audiomackCfgNote && (
        <div className="rounded-xl bg-[#141820] border border-white/[0.08] px-4 py-3 text-xs text-zinc-300">
          <span className="font-semibold text-white">Audiomack server status:</span> {audiomackCfgNote}
        </div>
      )}

      {audiusSummary && audiomackSummary && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[
            { name: "Audius", s: audiusSummary },
            { name: "Audiomack", s: audiomackSummary },
          ].map(({ name, s }) => (
            <div
              key={name}
              className="rounded-2xl bg-[#13161c] border border-white/[0.08] p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-white">{name}</h2>
                <span className="text-xs text-zinc-400 tabular-nums">{s.avgLatency} ms avg</span>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                <div>
                  <dt className="text-zinc-500">Search success rate</dt>
                  <dd className="text-white font-semibold tabular-nums">{s.searchSuccessPct}%</dd>
                </div>
                <div>
                  <dt className="text-zinc-500">Artist availability</dt>
                  <dd className="text-white font-semibold tabular-nums">{s.artistAvailPct}%</dd>
                </div>
                <div>
                  <dt className="text-zinc-500">Verified / exact top match</dt>
                  <dd className="text-white font-semibold tabular-nums">
                    {s.exactCount}/{s.total}
                  </dd>
                </div>
                <div>
                  <dt className="text-zinc-500">Likely remix/cover top hit</dt>
                  <dd className="text-white font-semibold tabular-nums">
                    {s.unofficialCount}/{s.total}
                  </dd>
                </div>
                <div>
                  <dt className="text-zinc-500">Metadata completeness</dt>
                  <dd className="text-white font-semibold tabular-nums">{s.avgMeta}%</dd>
                </div>
                <div>
                  <dt className="text-zinc-500">Artwork availability</dt>
                  <dd className="text-white font-semibold tabular-nums">{s.avgArt}%</dd>
                </div>
                <div>
                  <dt className="text-zinc-500">Playback authorization</dt>
                  <dd className="text-white font-semibold">{s.playbackAuthStatus}</dd>
                </div>
                <div>
                  <dt className="text-zinc-500">Actual playback check</dt>
                  <dd className="text-white font-semibold tabular-nums">
                    {s.playbackSummary} ({s.playbackErrors} err)
                  </dd>
                </div>
              </dl>
            </div>
          ))}
        </div>
      )}

      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#13161c]">
          <table className="w-full text-left text-xs min-w-[760px]">
            <thead className="border-b border-white/[0.08] text-zinc-400">
              <tr>
                <th className="px-4 py-3 font-semibold">Artist</th>
                <th className="px-4 py-3 font-semibold">Audius top result</th>
                <th className="px-4 py-3 font-semibold">Audius latency</th>
                <th className="px-4 py-3 font-semibold">Audiomack result</th>
                <th className="px-4 py-3 font-semibold">Audiomack latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {rows.map((r) => (
                <tr key={r.artist} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-3 font-semibold text-white">{r.artist}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-start gap-1.5">
                      {r.audius.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <div className="text-zinc-100 truncate max-w-[230px]">{r.audius.topTitle}</div>
                        <div className="text-zinc-500">
                          {r.audius.topArtist}
                          {r.audius.verifiedTop ? " · verified" : " · unverified"}
                          {r.audius.likelyUnofficial ? " · remix/cover" : ""}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-zinc-300">
                    {r.audius.latencyMs} ms
                    {r.audius.playbackSuccess !== null && (
                      <div className="text-[11px] text-zinc-500">
                        stream: {r.audius.playbackSuccess ? "ok" : r.audius.playbackError || "fail"}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-start gap-1.5">
                      {r.audiomack.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <div className="text-zinc-100 truncate max-w-[220px]">{r.audiomack.topTitle}</div>
                        <div className="text-zinc-500">
                          HTTP {r.audiomack.status} · {r.audiomack.playbackAuthStatus}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-zinc-300">{r.audiomack.latencyMs} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
