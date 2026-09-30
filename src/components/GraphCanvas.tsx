"use client";

import { useEffect, useRef, useState } from "react";
import ForceGraph2D, { type ForceGraphMethods, type LinkObject, type NodeObject } from "react-force-graph-2d";
import { entityTypeMeta } from "@/lib/entity-types";
import { formatUsd } from "@/lib/format";
import { idOf, pinNodes, unpinNodes, type RenderLink, type RenderNode } from "./graph-model";

type GNode = NodeObject<RenderNode>;
type GLink = LinkObject<RenderNode, RenderLink>;

function radius(n: RenderNode) {
  const base = 5 + Math.min(9, Math.log10(1 + n.volume) * 0.9);
  return n.root ? Math.max(base, 11) : base;
}

/**
 * Zooms so every node fits the part of the canvas not covered by the floating
 * panels (zoomToFit would centre on the whole canvas, hiding nodes under them).
 */
function fitVisible(
  fg: ForceGraphMethods<GNode, GLink>,
  nodes: RenderNode[],
  width: number,
  height: number,
  inset: { left: number; right: number },
) {
  const placed = nodes.filter((n) => n.x !== undefined && n.y !== undefined);
  if (!placed.length) return;
  const xs = placed.map((n) => n.x!);
  const ys = placed.map((n) => n.y!);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const margin = 70;
  const availW = Math.max(120, width - inset.left - inset.right - margin * 2);
  const availH = Math.max(120, height - margin * 2);
  const k = Math.min(3, Math.max(0.15, Math.min(availW / Math.max(maxX - minX, 1), availH / Math.max(maxY - minY, 1))));
  // Put the graph's centre in the middle of the visible area, not of the canvas.
  const screenCenterX = inset.left + margin + availW / 2;
  const cx = (minX + maxX) / 2 - (screenCenterX - width / 2) / k;
  fg.zoom(k, 500);
  fg.centerAt(cx, (minY + maxY) / 2, 500);
}

/** Identity of the graph's shape: which nodes and links exist, not how they look. */
function structureKey(nodes: RenderNode[], links: RenderLink[]) {
  return `${nodes.map((n) => n.id).join(",")}|${links.map((l) => `${idOf(l.source)}>${idOf(l.target)}`).join(",")}`;
}

export function GraphCanvas({
  nodes,
  links,
  width,
  height,
  selected,
  selectedLink,
  hovered,
  showLabels,
  fitSignal,
  relayoutSignal,
  centerOn,
  inset,
  onSelect,
  onSelectLink,
  onHover,
  onExpand,
}: {
  nodes: RenderNode[];
  links: RenderLink[];
  width: number;
  height: number;
  selected: string | null;
  /** Key of the selected line ("<source>><target>"). */
  selectedLink: string | null;
  hovered: string | null;
  showLabels: boolean;
  /** Increment to zoom to fit (after the layout settles, if it's moving). */
  fitSignal: number;
  /** Increment to unpin every node and lay the graph out again. */
  relayoutSignal: number;
  /** Move the camera to this node (n changes on every request). */
  centerOn: { id: string; n: number } | null;
  /** Canvas width covered by floating panels on each side, in pixels. */
  inset: { left: number; right: number };
  onSelect: (id: string | null) => void;
  onSelectLink: (key: string | null) => void;
  onHover: (id: string | null) => void;
  onExpand: (id: string) => void;
}) {
  const fg = useRef<ForceGraphMethods<GNode, GLink> | undefined>(undefined);
  const lastClick = useRef<{ id: string; at: number } | null>(null);
  const pendingFit = useRef(false);
  const settling = useRef(true);
  // Latest size and insets for callbacks the graph library holds on to.
  const view = useRef({ width, height, inset });
  useEffect(() => {
    view.current = { width, height, inset };
  }, [width, height, inset]);
  const fit = () => {
    if (!fg.current) return;
    const v = view.current;
    fitVisible(fg.current, graphRef.current.nodes, v.width, v.height, v.inset);
  };

  // The library restarts its physics whenever graphData is a new object, so
  // only hand it a new one when nodes or links were added or removed. Label,
  // hover and loading changes live on the same objects and are just redrawn.
  const key = structureKey(nodes, links);
  const [data, setData] = useState({ key, graph: { nodes, links } });
  if (data.key !== key) setData({ key, graph: { nodes, links } });
  const graphRef = useRef(data.graph);

  useEffect(() => {
    graphRef.current = data.graph;
    settling.current = true;
  }, [data]);

  useEffect(() => {
    const g = fg.current;
    if (!g) return;
    g.d3Force("charge")?.strength(-220);
    (g.d3Force("link") as unknown as { distance: (d: number) => void } | undefined)?.distance(95);
  }, []);

  useEffect(() => {
    if (!fitSignal) return;
    if (settling.current) pendingFit.current = true;
    else fit();
  }, [fitSignal]);

  useEffect(() => {
    if (!relayoutSignal) return;
    unpinNodes(graphRef.current.nodes);
    settling.current = true;
    pendingFit.current = true;
    fg.current?.d3ReheatSimulation();
  }, [relayoutSignal]);

  // What to highlight: a hovered node, else the selected line's two ends, else the selected node.
  // Center on request; if the node is still loading, retry when the graph changes.
  const centered = useRef(0);
  useEffect(() => {
    if (!centerOn || centerOn.n === centered.current || !fg.current) return;
    const node = data.graph.nodes.find((n) => n.id === centerOn.id);
    if (node?.x === undefined || node.y === undefined) return;
    centered.current = centerOn.n;
    const k = Math.max(fg.current.zoom(), 1.2);
    // Centre in the visible gap between the floating panels, not the whole canvas.
    const { inset: i } = view.current;
    fg.current.zoom(k, 600);
    fg.current.centerAt(node.x - (i.left - i.right) / 2 / k, node.y, 600);
  }, [centerOn, data]);

  const focus = hovered ?? (selectedLink ? null : selected);
  const linkEnds = !hovered && selectedLink ? selectedLink.split(">") : null;
  const dimmed = (id: string) =>
    linkEnds ? !linkEnds.includes(id) : !!focus && focus !== id && !isNeighbor(links, focus, id);

  return (
    <ForceGraph2D<RenderNode, RenderLink>
      ref={fg}
      width={width}
      height={height}
      graphData={data.graph}
      backgroundColor="rgba(0,0,0,0)"
      // Keep drawing while idle so label/loading changes show without motion.
      autoPauseRedraw={false}
      cooldownTime={3000}
      d3AlphaDecay={0.035}
      d3VelocityDecay={0.45}
      onEngineStop={() => {
        settling.current = false;
        // Once settled, pin everything: later expansions only move the new nodes.
        pinNodes(graphRef.current.nodes);
        if (pendingFit.current) {
          pendingFit.current = false;
          fit();
        }
      }}
      nodeRelSize={1}
      nodeVal={(n) => radius(n) ** 2}
      nodeLabel={() => ""}
      nodeCanvasObject={(n, ctx, scale) => {
        const r = radius(n);
        const x = n.x ?? 0;
        const y = n.y ?? 0;
        const color = n.labeled ? entityTypeMeta(n.type).color : "#56627a";
        ctx.globalAlpha = dimmed(n.id) ? 0.25 : 1;
        if (n.id === selected) {
          ctx.beginPath();
          ctx.arc(x, y, r + 5 / scale + 2, 0, 2 * Math.PI);
          ctx.fillStyle = "rgba(79,140,255,0.25)";
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(x, y, r, 0, 2 * Math.PI);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = (n.root ? 2.5 : 1.2) / Math.sqrt(scale);
        ctx.strokeStyle = n.root ? "#e6e9ef" : n.expanded ? "rgba(230,233,239,0.55)" : "rgba(10,12,16,0.9)";
        if (!n.expanded && !n.root) ctx.setLineDash([2 / scale, 2 / scale]);
        ctx.stroke();
        ctx.setLineDash([]);

        if (n.members.length > 1) {
          // Grouped entity: small count badge.
          const bx = x + r * 0.75;
          const by = y - r * 0.75;
          ctx.beginPath();
          ctx.arc(bx, by, 5.5 / Math.sqrt(scale) + 1, 0, 2 * Math.PI);
          ctx.fillStyle = "#0e1218";
          ctx.fill();
          ctx.font = `600 ${7 / Math.sqrt(scale) + 1}px sans-serif`;
          ctx.fillStyle = "#e6e9ef";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(String(n.members.length), bx, by);
        }

        if (r * scale > 9 && (n.labeled || n.loading)) {
          ctx.font = `700 ${r * 0.95}px sans-serif`;
          ctx.fillStyle = "rgba(11,13,18,0.85)";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(n.loading ? "…" : n.name.replace(/^0x/i, "").slice(0, 1).toUpperCase(), x, y + 0.5);
        }

        const important = n.root || n.id === focus || n.labeled;
        if (showLabels && (scale > 1.1 || (important && scale > 0.45))) {
          const fontSize = Math.max(10 / scale, 2.5);
          ctx.font = `${n.labeled ? 600 : 400} ${fontSize}px sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          ctx.fillStyle = n.labeled ? "#e6e9ef" : "#8d97a8";
          ctx.fillText(n.name, x, y + r + 2 / scale);
          if (n.sub && scale > 1.4) {
            ctx.font = `${fontSize * 0.85}px sans-serif`;
            ctx.fillStyle = "#5b6577";
            ctx.fillText(n.sub, x, y + r + 2 / scale + fontSize * 1.15);
          }
        }
        ctx.globalAlpha = 1;
      }}
      nodePointerAreaPaint={(n, color, ctx) => {
        ctx.beginPath();
        ctx.arc(n.x ?? 0, n.y ?? 0, radius(n) + 3, 0, 2 * Math.PI);
        ctx.fillStyle = color;
        ctx.fill();
      }}
      linkCurvature={(l) => l.curvature}
      linkWidth={(l) =>
        Math.min(9, Math.max(0.5, Math.log10(1 + l.usd) - 2.3)) + (l.key === selectedLink ? 1.5 : 0)
      }
      linkColor={(l) => {
        if (linkEnds) return l.key === selectedLink ? "rgba(79,140,255,0.95)" : "rgba(141,151,168,0.08)";
        const s = idOf(l.source);
        const t = idOf(l.target);
        if (!focus) return "rgba(141,151,168,0.32)";
        if (s === focus) return "rgba(255,92,108,0.85)";
        if (t === focus) return "rgba(46,204,143,0.85)";
        return "rgba(141,151,168,0.08)";
      }}
      // Thin lines are hard to hit; widen the clickable area.
      linkHoverPrecision={8}
      linkDirectionalArrowLength={(l) => Math.min(9, Math.max(3, Math.log10(1 + l.usd) - 1))}
      linkDirectionalArrowRelPos={0.92}
      linkDirectionalParticles={(l) =>
        l.key === selectedLink || (focus && (idOf(l.source) === focus || idOf(l.target) === focus)) ? 3 : 0
      }
      linkDirectionalParticleWidth={(l) => Math.min(5, Math.max(1.5, Math.log10(1 + l.usd) - 3))}
      linkDirectionalParticleSpeed={0.006}
      linkLabel={(l) => {
        const s = l.source as RenderNode;
        const t = l.target as RenderNode;
        return `<div style="background:#0e1218;border:1px solid #2a3342;border-radius:8px;padding:6px 8px;font:12px sans-serif;color:#e6e9ef">
          <b>${escapeHtml(s.name)}</b> → <b>${escapeHtml(t.name)}</b><br/>
          ${formatUsd(l.usd)} · ${l.count} transfer${l.count === 1 ? "" : "s"}<br/>
          <span style="color:#8d97a8">${escapeHtml(l.tokens.slice(0, 5).join(", "))}${l.tokens.length > 5 ? "…" : ""}</span><br/>
          <span style="color:#5b6577">Click for the transfers</span>
        </div>`;
      }}
      onNodeHover={(n) => onHover(n ? n.id : null)}
      onNodeClick={(n) => {
        const now = Date.now();
        if (lastClick.current && lastClick.current.id === n.id && now - lastClick.current.at < 350) {
          onExpand(n.id);
          lastClick.current = null;
        } else {
          lastClick.current = { id: n.id, at: now };
        }
        onSelect(n.id);
      }}
      onLinkClick={(l) => onSelectLink(l.key)}
      onNodeDragEnd={(n) => {
        n.fx = n.x;
        n.fy = n.y;
      }}
      onBackgroundClick={() => {
        onSelect(null);
        onSelectLink(null);
      }}
    />
  );
}

function isNeighbor(links: RenderLink[], a: string, b: string) {
  return links.some((l) => {
    const s = idOf(l.source);
    const t = idOf(l.target);
    return (s === a && t === b) || (s === b && t === a);
  });
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
