"use client";

import clsx from "clsx";
import { X } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GraphAction } from "@/lib/ai/graph-actions";
import { fetcher } from "@/lib/fetcher";
import { formatUsd, shortAddress } from "@/lib/format";
import type { EntityAddress } from "@/lib/labels";
import type { Entity, LabelMap } from "@/lib/types";
import { AnalystChat, type GraphBridge } from "./ai/AnalystChat";
import { idOf } from "./graph-model";
import { Spinner } from "./ui";
import { Controls, TIME_WINDOWS, type DisplaySettings, type TimeWindow } from "./visualizer/Controls";
import { LayoutModel } from "./visualizer/layout-model";
import { LinkInspector } from "./visualizer/LinkInspector";
import { NodeInspector, type FlowRow } from "./visualizer/NodeInspector";
import {
  useFlowGraph,
  type FlowFilters,
  type GraphSettings,
  type TraceOptions,
  type TraceProgress,
} from "./visualizer/useFlowGraph";

const GraphCanvas = dynamic(() => import("./GraphCanvas").then((m) => m.GraphCanvas), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center">
      <Spinner />
    </div>
  ),
});

const DAY = 86_400_000;

/** Smallest time-window option that covers `days` (the filter menu has fixed choices). */
function windowForDays(days: number | null) {
  if (!days) return TIME_WINDOWS[0];
  return TIME_WINDOWS.find((w) => w.ms !== null && w.ms >= days * DAY) ?? TIME_WINDOWS[TIME_WINDOWS.length - 1];
}

const EXAMPLES = [
  { label: "Vitalik Buterin", address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045" },
  { label: "Bybit Exploiter", address: "0x47666Fab8bd0Ac7003bce3f5C3585383F09486E2" },
  { label: "Wintermute", address: "0x0000006daea1723962647b7e189d311d757Fb793" },
  { label: "Justin Sun", address: "0x3DdfA8eC3052539b6C9549F12cEA2C295cfF5296" },
];

export function Visualizer({
  initialAddresses,
  initialEntity,
  initialLabels = {},
}: {
  initialAddresses: string[];
  initialEntity: string | null;
  initialLabels?: LabelMap;
}) {
  const [settings, setSettings] = useState<GraphSettings>({ pages: 1, limit: 15, minUsd: 1 });
  const [display, setDisplay] = useState<DisplaySettings>({ group: false, labels: true });
  const [filters, setFilters] = useState<FlowFilters>({ chain: "all", tokens: null, since: null });
  const [timeWindow, setTimeWindow] = useState<TimeWindow>("all");
  const graph = useFlowGraph(settings, filters);
  const labels = useMemo(() => ({ ...initialLabels, ...graph.labels }), [initialLabels, graph.labels]);

  const [selected, setSelected] = useState<string | null>(null);
  const [selectedLink, setSelectedLink] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [fitSignal, setFitSignal] = useState(0);
  const [relayoutSignal, setRelayoutSignal] = useState(0);
  const [tracing, setTracing] = useState<TraceProgress | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  // With the AI open, the right column shows either the chat or the selection's details.
  const [panel, setPanel] = useState<"ai" | "details">("ai");
  const [centerOn, setCenterOn] = useState<{ id: string; n: number } | null>(null);
  const [lastTrace, setLastTrace] = useState<string | null>(null);

  // ------------------------------------------------------------ sizing
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 800, height: 600 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // New starting points re-frame the view; expanding a node keeps the camera still.
  const addRoots = (addresses: string[]) =>
    void graph.expand(addresses, { asRoot: true }).then(() => setFitSignal((s) => s + 1));

  // Initial roots from the URL.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (initialAddresses.length) {
      addRoots(initialAddresses);
    } else if (initialEntity) {
      void fetcher<{ entity: Entity; addresses: EntityAddress[] }>(`/api/entities/${initialEntity}`)
        .then((res) => {
          const top = res.addresses.slice(0, 6).map((a) => a.address);
          if (top.length) addRoots(top);
          setDisplay((d) => ({ ...d, group: true }));
        })
        .catch(() => {});
    }
  });

  // ------------------------------------------------------------ render model
  const [layout] = useState(() => new LayoutModel());
  const render = useMemo(
    () =>
      layout.build({
        addresses: graph.view.addresses,
        flows: graph.view.flows,
        labels,
        group: display.group,
        roots: graph.roots,
        expanded: graph.expanded,
        loading: graph.loading,
      }),
    [layout, graph.view, graph.roots, graph.expanded, graph.loading, labels, display.group],
  );

  // ------------------------------------------------------------ selection
  const selectedNode = render.nodes.find((n) => n.id === selected) ?? null;
  const selectedLinkObj = selectedLink ? (render.links.find((l) => l.key === selectedLink) ?? null) : null;

  const rows: FlowRow[] = selectedNode
    ? render.links
        .filter((l) => idOf(l.source) === selectedNode.id || idOf(l.target) === selectedNode.id)
        .map((l) => {
          // The graph library swaps link endpoints for node objects once it has them.
          const outgoing = idOf(l.source) === selectedNode.id;
          const otherId = idOf(outgoing ? l.target : l.source);
          return { link: l, outgoing, other: render.nodes.find((n) => n.id === otherId) };
        })
        .sort((a, b) => b.link.usd - a.link.usd)
    : [];

  // Clicking something yourself shows its details (the AI's own selections don't switch panels).
  const selectNode = (id: string | null) => {
    setSelected(id);
    setSelectedLink(null);
    if (id) setPanel("details");
  };
  const selectLink = (key: string | null) => {
    setSelectedLink(key);
    if (key) {
      setSelected(null);
      setPanel("details");
    }
  };

  function expandNode(id: string) {
    const node = render.nodes.find((n) => n.id === id);
    if (!node) return;
    const pending = node.members.filter((a) => graph.expanded.get(a) !== "any" && !graph.loading.has(a));
    if (pending.length) void graph.expand(pending.slice(0, 6));
  }

  async function runTrace(opts: TraceOptions) {
    if (!selectedNode || selectedNode.members.length !== 1) return;
    setLastTrace(null);
    const reached = await graph.trace(selectedNode.members[0], opts, setTracing);
    const filtered = !!filters.tokens || filters.since !== null || filters.chain !== "all";
    setLastTrace(
      reached
        ? `Followed ${reached} flow${reached === 1 ? "" : "s"} of at least ${formatUsd(opts.minUsd)}.`
        : `No ${opts.direction === "out" ? "outflows" : "inflows"} of ${formatUsd(opts.minUsd)} or more in the loaded history${filtered ? " with the current filters" : ""}.`,
    );
  }

  function clearAll() {
    graph.clear();
    layout.clear();
    setSelected(null);
    setSelectedLink(null);
    setLastTrace(null);
  }

  // ------------------------------------------------------------ AI driving the graph
  /** The node an address is drawn as (its entity group, when grouping is on). */
  const nodeIdFor = (address: string) => {
    const lower = address.toLowerCase();
    return render.nodes.find((n) => n.members.includes(lower))?.id ?? lower;
  };

  function applyAction(action: GraphAction) {
    switch (action.kind) {
      case "show":
        addRoots(action.addresses);
        break;
      case "expand":
        void graph.expand([action.address], { direction: action.direction });
        break;
      case "trace":
        void graph
          .trace(
            action.address,
            {
              direction: action.direction,
              hops: action.hops,
              minUsd: action.minUsd,
              branches: action.branches,
              stopAtServices: true,
            },
            setTracing,
            action.pages,
          )
          .then(() => setFitSignal((s) => s + 1));
        break;
      case "focus": {
        const id = nodeIdFor(action.address);
        setSelectedLink(null);
        setSelected(id);
        setCenterOn((c) => ({ id, n: (c?.n ?? 0) + 1 }));
        break;
      }
      case "highlight":
        setSelected(null);
        setSelectedLink(`${nodeIdFor(action.from)}>${nodeIdFor(action.to)}`);
        break;
      case "filter": {
        const w = windowForDays(action.days);
        setFilters((f) => ({ ...f, tokens: action.tokens, since: w.ms ? Date.now() - w.ms : null }));
        setTimeWindow(w.value);
        break;
      }
      case "clear":
        clearAll();
        break;
    }
  }

  const bridge: GraphBridge = {
    context: () => ({
      roots: [...graph.roots],
      visible: [...render.nodes]
        .sort((a, b) => b.volume - a.volume)
        .flatMap((n) => n.members)
        .slice(0, 40),
      nodeCount: render.nodes.length,
      selected: single,
      tokens: filters.tokens,
      days: (() => {
        const ms = TIME_WINDOWS.find((w) => w.value === timeWindow)?.ms;
        return ms ? Math.round(ms / DAY) : null;
      })(),
    }),
    onAction: applyAction,
  };

  const aiSuggestions = render.nodes.length
    ? [
        "Where did the money from the main address go?",
        "Who funded the main address here?",
        "Explain what this graph shows",
      ]
    : [
        "Trace where the Bybit exploiter (0x47666Fab8bd0Ac7003bce3f5C3585383F09486E2) sent funds",
        "Show Vitalik's wallet and who he pays",
        "Who funds Justin Sun's wallet?",
      ];

  // Floating panels cover the canvas edges: controls on the left, inspector or AI on the right.
  const wide = size.width >= 900;
  const inspectorOpen = !!selectedNode || !!selectedLinkObj;
  const rightWidth = aiOpen ? 440 : inspectorOpen ? 380 : 0;
  const inset = useMemo(() => ({ left: wide ? 310 : 0, right: wide ? rightWidth : 0 }), [wide, rightWidth]);
  const busy = graph.loading.size > 0 || !!tracing;
  const single = selectedNode?.members.length === 1 ? selectedNode.members[0] : null;

  const details = selectedLinkObj ? (
    <LinkInspector
      link={selectedLinkObj}
      nodes={render.nodes}
      transfers={graph.transfers}
      onClose={() => setSelectedLink(null)}
      onSelectNode={selectNode}
    />
  ) : selectedNode ? (
    <NodeInspector
      node={selectedNode}
      labels={labels}
      rows={rows}
      coverage={single && graph.coverage.has(single) ? graph.coverage.get(single) : undefined}
      tracing={tracing}
      lastTrace={lastTrace}
      onClose={() => setSelected(null)}
      onExpand={() => expandNode(selectedNode.id)}
      onTrace={(opts) => void runTrace(opts)}
      onMakeRoot={() => graph.makeRoot(selectedNode.members)}
      onRemove={() => {
        graph.hide(selectedNode.members);
        setSelected(null);
      }}
      onSelectNode={selectNode}
      onSelectLink={selectLink}
      onHover={setHovered}
    />
  ) : null;

  return (
    <div className="relative flex flex-1 overflow-hidden" style={{ height: "calc(100vh - 56px)" }}>
      <div ref={box} className="absolute inset-0 bg-[radial-gradient(circle_at_center,#0f1520_0%,#07090d_70%)]">
        {render.nodes.length ? (
          <GraphCanvas
            nodes={render.nodes}
            links={render.links}
            width={size.width}
            height={size.height}
            selected={selected}
            selectedLink={selectedLink}
            hovered={hovered}
            showLabels={display.labels}
            fitSignal={fitSignal}
            relayoutSignal={relayoutSignal}
            centerOn={centerOn}
            inset={inset}
            onSelect={selectNode}
            onSelectLink={selectLink}
            onHover={setHovered}
            onExpand={expandNode}
          />
        ) : null}
      </div>

      <div className="pointer-events-none absolute inset-0 flex justify-between gap-4 p-3">
        <Controls
          settings={settings}
          onSettings={(next) => {
            // Deeper history: reload what's already expanded, not just future expansions.
            const deeper = [...graph.expanded.keys()];
            if (next.pages > settings.pages && deeper.length) void graph.expand(deeper, { pages: next.pages });
            setSettings(next);
          }}
          display={display}
          onDisplay={setDisplay}
          filters={filters}
          window={timeWindow}
          onFilters={(f, w) => {
            setFilters(f);
            setTimeWindow(w);
          }}
          tokens={graph.view.tokens}
          stats={{
            nodes: render.nodes.length,
            links: render.links.length,
            transfers: graph.view.transferCount,
            shown: graph.view.shownTransfers,
          }}
          busy={busy}
          errors={graph.errors}
          onClearErrors={graph.clearErrors}
          onAdd={(a) => addRoots([a])}
          onFit={() => setFitSignal((s) => s + 1)}
          onRelayout={() => setRelayoutSignal((s) => s + 1)}
          onClear={clearAll}
          aiOpen={aiOpen}
          onAskAi={() => {
            setAiOpen(true);
            setPanel("ai");
          }}
        />

        {aiOpen ? (
          <div className="pointer-events-auto flex w-[420px] min-w-0 flex-col gap-2">
            <div className="flex items-center gap-1 self-end rounded-lg border border-line bg-panel p-0.5 shadow-xl shadow-black/40">
              {(["ai", "details"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={p === "details" && !inspectorOpen}
                  onClick={() => setPanel(p)}
                  className={clsx(
                    "rounded-md px-2.5 py-1 text-xs disabled:opacity-40",
                    panel === p ? "bg-panel-3 text-fg" : "text-muted hover:text-fg",
                  )}
                >
                  {p === "ai" ? "AI Analyst" : "Details"}
                </button>
              ))}
              <button
                type="button"
                className="px-1.5 text-dim hover:text-fg"
                title="Close the AI panel"
                onClick={() => setAiOpen(false)}
              >
                <X size={14} />
              </button>
            </div>
            {/* The chat stays mounted so an answer keeps streaming while details are shown. */}
            <AnalystChat
              className={clsx(
                "min-h-0 flex-1 shadow-xl shadow-black/40",
                panel === "details" && inspectorOpen && "hidden",
              )}
              subject={{ type: "graph", id: "visualizer", name: "this graph" }}
              graph={bridge}
              suggestions={aiSuggestions}
            />
            {panel === "details" && inspectorOpen ? <div className="flex min-h-0 flex-col">{details}</div> : null}
          </div>
        ) : (
          details
        )}
      </div>

      {!render.nodes.length && !busy && !aiOpen ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
          <div className="panel pointer-events-auto max-w-md space-y-4 p-6 text-center">
            <h1 className="text-lg font-semibold">Fund-flow visualizer</h1>
            <p className="text-sm text-muted">
              Add an address to map who it sends money to and receives money from. Double-click a node to follow
              the money further, or select it and use <b>Follow the money</b> to trace several hops at once — or let
              the AI investigate for you.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {EXAMPLES.map((ex) => (
                <button key={ex.address} type="button" className="btn text-xs" onClick={() => addRoots([ex.address])}>
                  {ex.label}
                  <span className="font-mono text-dim">{shortAddress(ex.address, 3)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
