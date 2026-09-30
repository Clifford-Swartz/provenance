"use client";

import clsx from "clsx";
import { Crosshair, Expand, ExternalLink, Route, Trash2, UserRound, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { formatDateTime, formatUsd } from "@/lib/format";
import type { LabelMap } from "@/lib/types";
import { AddressTag } from "../AddressTag";
import { ChainBadge, CopyButton, EntityAvatar, Spinner } from "../ui";
import type { RenderLink, RenderNode } from "../graph-model";
import type { TraceOptions, TraceProgress } from "./useFlowGraph";

export interface FlowRow {
  link: RenderLink;
  outgoing: boolean;
  other: RenderNode | undefined;
}

const MIN_OPTIONS = [1_000, 10_000, 100_000, 1_000_000];

export function NodeInspector({
  node,
  labels,
  rows,
  coverage,
  tracing,
  lastTrace,
  onClose,
  onExpand,
  onTrace,
  onMakeRoot,
  onRemove,
  onSelectNode,
  onSelectLink,
  onHover,
}: {
  node: RenderNode;
  labels: LabelMap;
  rows: FlowRow[];
  /** When this address's loaded history starts being complete (undefined: not loaded). */
  coverage: number | null | undefined;
  tracing: TraceProgress | null;
  lastTrace: string | null;
  onClose: () => void;
  onExpand: () => void;
  onTrace: (opts: TraceOptions) => void;
  onMakeRoot: () => void;
  onRemove: () => void;
  onSelectNode: (id: string) => void;
  onSelectLink: (key: string) => void;
  onHover: (id: string | null) => void;
}) {
  const [opts, setOpts] = useState<TraceOptions>({
    direction: "out",
    hops: 3,
    minUsd: 10_000,
    branches: 5,
    stopAtServices: true,
  });
  const inUsd = rows.filter((r) => !r.outgoing).reduce((s, r) => s + r.link.usd, 0);
  const outUsd = rows.filter((r) => r.outgoing).reduce((s, r) => s + r.link.usd, 0);
  const single = node.members.length === 1;

  return (
    <aside className="panel pointer-events-auto flex max-h-full w-[360px] flex-col self-start overflow-hidden shadow-xl shadow-black/40">
      <div className="space-y-2.5 border-b border-line p-4">
        <div className="flex items-start gap-2.5">
          <EntityAvatar name={node.name} type={node.type} size={34} />
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{node.name}</div>
            {node.sub ? <div className="truncate text-xs text-muted">{node.sub}</div> : null}
          </div>
          <button type="button" className="text-dim hover:text-fg" onClick={onClose} title="Close">
            <X size={15} />
          </button>
        </div>
        {single ? (
          <div className="flex items-center gap-2 font-mono text-[11px] text-muted">
            <span className="truncate">{node.members[0]}</span>
            <CopyButton value={node.members[0]} />
          </div>
        ) : (
          <ul className="max-h-24 space-y-1 overflow-y-auto">
            {node.members.map((a) => (
              <li key={a}>
                <AddressTag address={a} label={labels[a]} maxWidth={300} />
              </li>
            ))}
          </ul>
        )}
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg bg-panel-2 px-2.5 py-1.5">
            <div className="text-[10px] text-dim uppercase">Inflow in view</div>
            <div className="font-mono text-sm text-in">{formatUsd(inUsd)}</div>
          </div>
          <div className="rounded-lg bg-panel-2 px-2.5 py-1.5">
            <div className="text-[10px] text-dim uppercase">Outflow in view</div>
            <div className="font-mono text-sm text-out">{formatUsd(outUsd)}</div>
          </div>
        </div>
        {coverage !== undefined ? (
          <p className="text-[11px] text-dim">
            {coverage === null
              ? "Full history loaded."
              : `History loaded back to ${formatDateTime(coverage)}.`}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            className="btn btn-primary py-1 text-xs"
            disabled={node.expanded || node.loading}
            onClick={onExpand}
          >
            {node.loading ? <Spinner className="text-white" /> : <Expand size={13} />}
            {node.expanded ? "Expanded" : "Expand"}
          </button>
          {single ? (
            <Link href={`/address/${node.members[0]}`} className="btn py-1 text-xs">
              <UserRound size={13} /> Profile
            </Link>
          ) : null}
          {node.id.startsWith("entity:") ? (
            <Link href={`/entity/${node.id.slice(7)}`} className="btn py-1 text-xs">
              <ExternalLink size={13} /> Entity
            </Link>
          ) : null}
          <button type="button" className="btn py-1 text-xs" title="Keep as a starting point" onClick={onMakeRoot}>
            <Crosshair size={13} />
          </button>
          <button type="button" className="btn py-1 text-xs text-out" title="Remove from graph" onClick={onRemove}>
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {/* ------------------------------------------------ follow the money */}
      {single ? (
        <div className="space-y-2.5 border-b border-line p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-medium tracking-wider text-dim uppercase">
            <Route size={12} /> Follow the money
          </div>
          <div className="flex rounded-lg border border-line-2 p-0.5">
            {(["out", "in"] as const).map((d) => (
              <button
                key={d}
                type="button"
                disabled={!!tracing}
                onClick={() => setOpts({ ...opts, direction: d })}
                className={clsx(
                  "flex-1 rounded-md px-2 py-1 text-xs",
                  opts.direction === d ? "bg-panel-3 text-fg" : "text-muted hover:text-fg",
                )}
              >
                {d === "out" ? "Where did it go?" : "Where did it come from?"}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-dim">Hops</span>
              <select
                className="input py-1 text-xs"
                value={opts.hops}
                disabled={!!tracing}
                onChange={(e) => setOpts({ ...opts, hops: Number(e.target.value) })}
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-dim">Min / branch</span>
              <select
                className="input py-1 text-xs"
                value={opts.minUsd}
                disabled={!!tracing}
                onChange={(e) => setOpts({ ...opts, minUsd: Number(e.target.value) })}
              >
                {MIN_OPTIONS.map((v) => (
                  <option key={v} value={v}>
                    {formatUsd(v)}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-dim">Branches</span>
              <select
                className="input py-1 text-xs"
                value={opts.branches}
                disabled={!!tracing}
                onChange={(e) => setOpts({ ...opts, branches: Number(e.target.value) })}
              >
                {[3, 5, 8].map((n) => (
                  <option key={n} value={n}>
                    Top {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted select-none">
            <input
              type="checkbox"
              className="accent-accent"
              checked={opts.stopAtServices}
              disabled={!!tracing}
              onChange={(e) => setOpts({ ...opts, stopAtServices: e.target.checked })}
            />
            Stop at exchanges, DeFi, bridges &amp; mixers
          </label>
          <button
            type="button"
            className="btn btn-primary w-full py-1.5 text-xs"
            disabled={!!tracing}
            onClick={() => onTrace(opts)}
          >
            {tracing ? (
              <>
                <Spinner className="text-white" /> Hop {tracing.hop} of {tracing.hops} · {tracing.addresses} address
                {tracing.addresses === 1 ? "" : "es"}…
              </>
            ) : (
              <>
                <Route size={13} /> Trace {opts.direction === "out" ? "outflows" : "inflows"}
              </>
            )}
          </button>
          {lastTrace && !tracing ? <p className="text-[11px] text-muted">{lastTrace}</p> : null}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-4 pt-3 pb-1 text-[11px] font-medium tracking-wider text-dim uppercase">
          Flows in view — click to see transfers
        </div>
        <ul>
          {rows.map(({ link, outgoing, other }) => (
            <li key={link.key}>
              <button
                type="button"
                className="flex w-full items-center gap-2 px-4 py-1.5 text-left hover:bg-panel-2"
                onClick={() => onSelectLink(link.key)}
                onMouseEnter={() => other && onHover(other.id)}
                onMouseLeave={() => onHover(null)}
                onDoubleClick={() => other && onSelectNode(other.id)}
              >
                <span className={clsx("w-7 text-[10px] font-semibold", outgoing ? "text-out" : "text-in")}>
                  {outgoing ? "OUT" : "IN"}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm">{other?.name ?? "?"}</span>
                <span className="flex gap-0.5">
                  {link.chains.slice(0, 2).map((c) => (
                    <ChainBadge key={c} chain={c} compact />
                  ))}
                </span>
                <span className="font-mono text-xs">{formatUsd(link.usd)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
