import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { GitBranch, Hash, Server, User, X } from "lucide-react";
import type { FyopIndexedPost } from "@/lib/fyop/fyopEngine";

type NodeKind = "person" | "hashtag" | "host";

interface GraphNode {
  id: string;
  kind: NodeKind;
  label: string;
  count: number;
  x: number;
  y: number;
  samplePostId?: string;
}

interface GraphEdge {
  from: string;
  to: string;
  weight: number;
}

interface FyopCrossPostGraphProps {
  index: FyopIndexedPost[];
  onSelectToken?: (token: string) => void;
}

const NODE_STYLE: Record<NodeKind, { fill: string; stroke: string; text: string; badge: string }> = {
  person: {
    fill: "rgba(180,255,80,0.16)",
    stroke: "rgba(180,255,80,0.85)",
    text: "#d9ff9e",
    badge: "bg-snap/15 text-snap border-snap/30",
  },
  hashtag: {
    fill: "rgba(56,189,248,0.16)",
    stroke: "rgba(56,189,248,0.85)",
    text: "#7dd3fc",
    badge: "bg-sky-500/15 text-sky-400 border-sky-500/30",
  },
  host: {
    fill: "rgba(52,211,153,0.16)",
    stroke: "rgba(52,211,153,0.85)",
    text: "#6ee7b7",
    badge: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  },
};

export function FyopCrossPostGraph({ index, onSelectToken }: FyopCrossPostGraphProps) {
  const [filterKind, setFilterKind] = useState<"all" | NodeKind>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { nodes, edges } = useMemo(() => {
    const personCounts = new Map<string, { label: string; count: number; samplePostId: string }>();
    const tagCounts = new Map<string, number>();
    const hostCounts = new Map<string, number>();
    const edgeMap = new Map<string, number>();

    const bumpEdge = (a: string, b: string) => {
      const key = `${a}__${b}`;
      edgeMap.set(key, (edgeMap.get(key) || 0) + 1);
    };

    for (const p of index) {
      const pId = `p:${p.authorHandle}`;
      const cur = personCounts.get(pId);
      if (cur) cur.count += 1;
      else personCounts.set(pId, { label: `@${p.authorHandle}`, count: 1, samplePostId: p.postId });

      for (const h of p.hashtags.slice(0, 4)) {
        const hId = `h:${h}`;
        tagCounts.set(hId, (tagCounts.get(hId) || 0) + 1);
        bumpEdge(pId, hId);
        if (p.mediaHost) {
          bumpEdge(hId, `d:${p.mediaHost}`);
        }
      }
      if (p.mediaHost) {
        const dId = `d:${p.mediaHost}`;
        hostCounts.set(dId, (hostCounts.get(dId) || 0) + 1);
        bumpEdge(pId, dId);
      }
    }

    const topPeople = Array.from(personCounts.entries())
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 8);
    const topTags = Array.from(tagCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
    const topHosts = Array.from(hostCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);

    const cx = 360;
    const cy = 190;
    const builtNodes: GraphNode[] = [];

    // Inner ring: People
    topPeople.forEach(([id, info], i) => {
      const angle = (i / Math.max(1, topPeople.length)) * Math.PI * 2 - Math.PI / 2;
      const r = 74;
      builtNodes.push({
        id,
        kind: "person",
        label: info.label,
        count: info.count,
        x: cx + Math.cos(angle) * r,
        y: cy + Math.sin(angle) * r * 0.82,
        samplePostId: info.samplePostId,
      });
    });

    // Outer left-top-right arc: Hashtags
    topTags.forEach(([id, count], i) => {
      const angle = (i / Math.max(1, topTags.length)) * Math.PI * 2 - Math.PI / 3;
      const rx = 215;
      const ry = 136;
      builtNodes.push({
        id,
        kind: "hashtag",
        label: id.slice(2),
        count,
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
      });
    });

    // Outer wide ring: Media Hosts
    topHosts.forEach(([id, count], i) => {
      const angle = (i / Math.max(1, topHosts.length)) * Math.PI * 2 + Math.PI / 6;
      const rx = 295;
      const ry = 152;
      const shortHost = id.slice(2).length > 18 ? `${id.slice(2, 17)}…` : id.slice(2);
      builtNodes.push({
        id,
        kind: "host",
        label: shortHost,
        count,
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
      });
    });

    const nodeSet = new Set(builtNodes.map((n) => n.id));
    const builtEdges: GraphEdge[] = [];
    for (const [key, weight] of edgeMap.entries()) {
      const [from, to] = key.split("__");
      if (nodeSet.has(from) && nodeSet.has(to)) {
        builtEdges.push({ from, to, weight });
      }
    }

    return { nodes: builtNodes, edges: builtEdges };
  }, [index]);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = selectedId ? nodeMap.get(selectedId) || null : null;

  const connectedIds = useMemo(() => {
    const set = new Set<string>();
    if (!selectedId) return set;
    set.add(selectedId);
    for (const e of edges) {
      if (e.from === selectedId) set.add(e.to);
      if (e.to === selectedId) set.add(e.from);
    }
    return set;
  }, [edges, selectedId]);

  const visibleNodes = nodes.filter((n) => filterKind === "all" || n.kind === filterKind);
  const visibleNodeSet = new Set(visibleNodes.map((n) => n.id));
  const visibleEdges = edges.filter((e) => visibleNodeSet.has(e.from) && visibleNodeSet.has(e.to));

  if (nodes.length < 2) {
    return (
      <div className="rounded-2xl border border-border bg-card/60 p-6 text-center text-xs text-muted-foreground">
        Browse more flicks to populate the cross-post correlation graph linking people, hashtags, and media hosts.
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-border bg-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-snap/15 text-snap grid place-items-center shrink-0">
            <GitBranch className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-foreground">Cross-Post Correlation Graph</h3>
            <p className="text-[11px] font-mono text-muted-foreground">
              {visibleNodes.length} nodes · {visibleEdges.length} links across cached flicks
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 flex-wrap">
          {(["all", "person", "hashtag", "host"] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setFilterKind(k);
                setSelectedId(null);
              }}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold capitalize border transition cursor-pointer ${
                filterKind === k
                  ? "bg-snap text-snap-foreground border-snap"
                  : "bg-secondary/60 border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {k === "all" ? "All" : k === "person" ? "People" : k === "hashtag" ? "Tags" : "Hosts"}
            </button>
          ))}
        </div>
      </div>

      {/* SVG Graph Canvas */}
      <div className="rounded-xl border border-border bg-background/85 overflow-x-auto no-scrollbar">
        <svg viewBox="0 0 720 380" className="w-full min-w-[540px] h-[280px] sm:h-[320px]" role="img" aria-label="FYOP cross-post graph">
          {/* Subtle radial guide rings */}
          <ellipse cx="360" cy="190" rx="74" ry="60" fill="none" stroke="rgba(255,255,255,0.05)" strokeDasharray="3 5" />
          <ellipse cx="360" cy="190" rx="215" ry="136" fill="none" stroke="rgba(255,255,255,0.04)" strokeDasharray="3 5" />
          <ellipse cx="360" cy="190" rx="295" ry="152" fill="none" stroke="rgba(255,255,255,0.03)" strokeDasharray="2 6" />

          {/* Edges */}
          {visibleEdges.map((edge) => {
            const a = nodeMap.get(edge.from);
            const b = nodeMap.get(edge.to);
            if (!a || !b) return null;
            const highlighted = selectedId && (edge.from === selectedId || edge.to === selectedId);
            const dimmed = selectedId && !highlighted;
            return (
              <line
                key={`${edge.from}-${edge.to}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={highlighted ? "rgba(180,255,80,0.8)" : "rgba(148,163,184,0.28)"}
                strokeWidth={Math.min(3.2, 0.9 + edge.weight * 0.55)}
                opacity={dimmed ? 0.14 : highlighted ? 1 : 0.65}
              />
            );
          })}

          {/* Nodes */}
          {visibleNodes.map((node, idx) => {
            const style = NODE_STYLE[node.kind];
            const isSelected = selectedId === node.id;
            const isDimmed = selectedId !== null && !connectedIds.has(node.id);
            const radius = Math.min(26, Math.max(12, 11 + node.count * 2));
            return (
              <motion.g
                key={node.id}
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: isDimmed ? 0.25 : 1, scale: 1 }}
                transition={{ delay: idx * 0.015, duration: 0.22 }}
                onClick={() => setSelectedId(isSelected ? null : node.id)}
                style={{ cursor: "pointer" }}
              >
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={isSelected ? radius + 4 : radius}
                  fill={style.fill}
                  stroke={style.stroke}
                  strokeWidth={isSelected ? 2.5 : 1.4}
                />
                <text
                  x={node.x}
                  y={node.y + radius + 12}
                  textAnchor="middle"
                  fill={style.text}
                  fontSize="10"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fontWeight={isSelected ? "700" : "500"}
                >
                  {node.label}
                </text>
                <text
                  x={node.x}
                  y={node.y + 3.5}
                  textAnchor="middle"
                  fill={style.text}
                  fontSize="9"
                  fontWeight="700"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                >
                  {node.count}
                </text>
              </motion.g>
            );
          })}
        </svg>
      </div>

      {/* Selected Node Inspector Bar */}
      {selectedNode ? (
        <div className="rounded-xl border border-snap/30 bg-snap/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            {selectedNode.kind === "person" ? (
              <User className="w-3.5 h-3.5 text-snap shrink-0" />
            ) : selectedNode.kind === "hashtag" ? (
              <Hash className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            ) : (
              <Server className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            )}
            <span className="font-mono font-bold text-foreground truncate">{selectedNode.label}</span>
            <span className="text-muted-foreground">
              {selectedNode.count} cached {selectedNode.count === 1 ? "post" : "posts"} · {connectedIds.size - 1} links
            </span>
          </div>
          <div className="flex items-center gap-2">
            {onSelectToken && (
              <button
                type="button"
                onClick={() => onSelectToken(selectedNode.label)}
                className="px-2.5 py-1 rounded-lg bg-snap text-snap-foreground text-[11px] font-bold cursor-pointer"
              >
                Filter by node
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="p-1 rounded hover:bg-secondary text-muted-foreground hover:text-foreground cursor-pointer"
              aria-label="Clear selection"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground px-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-snap/60 border border-snap" /> People
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-sky-400/50 border border-sky-400" /> Hashtags
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400/50 border border-emerald-400" /> Media Hosts
          </span>
          <span className="ml-auto hidden sm:inline">Tap any node to trace cluster links</span>
        </div>
      )}
    </div>
  );
}
