"use client";

import clsx from "clsx";
import { ChevronDown, Eraser, Maximize2, Orbit, Plus, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CHAINS, type ChainKey } from "@/lib/chains";
import { ENTITY_TYPES } from "@/lib/entity-types";
import { formatUsd, isAddressLike } from "@/lib/format";
import { ErrorNote, Spinner } from "../ui";
import type { FlowFilters, GraphSettings } from "./useFlowGraph";

const DAY = 86_400_000;
export const TIME_WINDOWS = [
  { value: "all", label: "All loaded", ms: null },
  { value: "1d", label: "Last 24 hours", ms: DAY },
  { value: "7d", label: "Last 7 days", ms: 7 * DAY },
  { value: "30d", label: "Last 30 days", ms: 30 * DAY },
  { value: "90d", label: "Last 90 days", ms: 90 * DAY },
  { value: "1y", label: "Last year", ms: 365 * DAY },
] as const;
export type TimeWindow = (typeof TIME_WINDOWS)[number]["value"];

export interface DisplaySettings {
  group: boolean;
  labels: boolean;
}

function TokenPicker({
  tokens,
  selected,
  onChange,
}: {
  tokens: [string, number][];
  selected: string[] | null;
  onChange: (next: string[] | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  const shown = tokens.filter(([t]) => t.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 60);
  const toggle = (token: string) => {
    const set = new Set(selected ?? []);
    if (set.has(token)) set.delete(token);
    else set.add(token);
    onChange(set.size ? [...set] : null);
  };

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        className="input flex items-center justify-between py-1 text-left text-xs"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="truncate">
          {!selected ? "All tokens" : selected.length <= 2 ? selected.join(", ") : `${selected.length} tokens`}
        </span>
        <ChevronDown size={13} className="shrink-0 text-dim" />
      </button>
      {open ? (
        <div className="panel absolute top-full right-0 left-0 z-40 mt-1 w-[260px] shadow-2xl shadow-black/60">
          <div className="border-b border-line p-2">
            <input
              className="input py-1 text-xs"
              placeholder="Find token…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              autoFocus
            />
          </div>
          <div className="max-h-64 overflow-y-auto py-1">
            <button
              type="button"
              className={clsx("flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-panel-3", !selected && "text-accent")}
              onClick={() => onChange(null)}
            >
              All tokens
            </button>
            {shown.map(([token, usd]) => (
              <label key={token} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs hover:bg-panel-3">
                <input
                  type="checkbox"
                  className="accent-accent"
                  checked={!!selected?.includes(token)}
                  onChange={() => toggle(token)}
                />
                <span className="min-w-0 flex-1 truncate">{token}</span>
                <span className="font-mono text-dim">{formatUsd(usd)}</span>
              </label>
            ))}
            {!shown.length ? <div className="px-3 py-2 text-xs text-dim">No tokens loaded yet.</div> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function Controls({
  settings,
  onSettings,
  display,
  onDisplay,
  filters,
  window: timeWindow,
  onFilters,
  tokens,
  stats,
  busy,
  errors,
  onClearErrors,
  onAdd,
  onFit,
  onRelayout,
  onClear,
  aiOpen,
  onAskAi,
}: {
  settings: GraphSettings;
  onSettings: (s: GraphSettings) => void;
  display: DisplaySettings;
  onDisplay: (d: DisplaySettings) => void;
  filters: FlowFilters;
  window: TimeWindow;
  onFilters: (f: FlowFilters, window: TimeWindow) => void;
  tokens: [string, number][];
  stats: { nodes: number; links: number; transfers: number; shown: number };
  busy: boolean;
  errors: string[];
  onClearErrors: () => void;
  onAdd: (address: string) => void;
  onFit: () => void;
  onRelayout: () => void;
  onClear: () => void;
  aiOpen: boolean;
  onAskAi: () => void;
}) {
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const filtered = filters.chain !== "all" || !!filters.tokens || filters.since !== null;

  return (
    <div className="pointer-events-auto flex max-h-full w-[290px] flex-col gap-3 self-start overflow-y-auto">
      <section className="panel space-y-3 p-3 shadow-xl shadow-black/40">
        {!aiOpen ? (
          <button type="button" className="btn btn-primary w-full" onClick={onAskAi}>
            <Sparkles size={14} /> Investigate with AI
          </button>
        ) : null}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const v = input.trim();
            if (!isAddressLike(v)) {
              setInputError("Enter a full 0x address.");
              return;
            }
            setInput("");
            setInputError(null);
            onAdd(v);
          }}
        >
          <input
            className="input font-mono text-xs"
            placeholder="Add address 0x…"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <button type="submit" className="btn btn-primary shrink-0 px-2.5" title="Add to graph">
            <Plus size={15} />
          </button>
        </form>
        {inputError ? <p className="text-[11px] text-out">{inputError}</p> : null}

        {/* ---------------- filters: instant, over what's loaded */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium tracking-wider text-dim uppercase">Filter</span>
            {filtered ? (
              <button
                type="button"
                className="text-[11px] text-accent hover:underline"
                onClick={() => onFilters({ chain: "all", tokens: null, since: null }, "all")}
              >
                Reset
              </button>
            ) : null}
          </div>
          <TokenPicker
            tokens={tokens}
            selected={filters.tokens}
            onChange={(t) => onFilters({ ...filters, tokens: t }, timeWindow)}
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              className="input py-1 text-xs"
              value={timeWindow}
              onChange={(e) => {
                const w = TIME_WINDOWS.find((x) => x.value === e.target.value)!;
                onFilters({ ...filters, since: w.ms ? Date.now() - w.ms : null }, w.value);
              }}
            >
              {TIME_WINDOWS.map((w) => (
                <option key={w.value} value={w.value}>
                  {w.label}
                </option>
              ))}
            </select>
            <select
              className="input py-1 text-xs"
              value={filters.chain}
              onChange={(e) => onFilters({ ...filters, chain: e.target.value as ChainKey | "all" }, timeWindow)}
            >
              <option value="all">All chains</option>
              {CHAINS.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* ---------------- what each expansion shows */}
        <div className="grid grid-cols-3 gap-2 border-t border-line pt-3">
          <label className="space-y-1">
            <span className="text-[11px] text-dim">History</span>
            <select
              className="input py-1 text-xs"
              value={settings.pages}
              title="Transfers loaded per chain when an address is expanded"
              onChange={(e) => onSettings({ ...settings, pages: Number(e.target.value) })}
            >
              {[1, 2, 3, 4].map((p) => (
                <option key={p} value={p}>
                  {p * 50}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-dim">Show top</span>
            <select
              className="input py-1 text-xs"
              value={settings.limit}
              onChange={(e) => onSettings({ ...settings, limit: Number(e.target.value) })}
            >
              {[8, 15, 25, 40].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-dim">Min flow</span>
            <select
              className="input py-1 text-xs"
              value={settings.minUsd}
              onChange={(e) => onSettings({ ...settings, minUsd: Number(e.target.value) })}
            >
              {[0, 1, 1_000, 10_000, 100_000, 1_000_000].map((v) => (
                <option key={v} value={v}>
                  {v ? formatUsd(v) : "Any"}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-wrap gap-3 text-xs text-muted">
          <label className="flex cursor-pointer items-center gap-1.5 select-none">
            <input
              type="checkbox"
              className="accent-accent"
              checked={display.group}
              onChange={(e) => onDisplay({ ...display, group: e.target.checked })}
            />
            Group by entity
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 select-none">
            <input
              type="checkbox"
              className="accent-accent"
              checked={display.labels}
              onChange={(e) => onDisplay({ ...display, labels: e.target.checked })}
            />
            Show labels
          </label>
        </div>

        <div className="flex items-center justify-between border-t border-line pt-2.5 text-xs text-dim">
          <span className="flex items-center gap-2" title={`${stats.transfers} transfers loaded`}>
            {busy ? <Spinner /> : null}
            {stats.nodes} nodes · {stats.links} flows
            {filtered ? ` · ${stats.shown}/${stats.transfers} txs` : ""}
          </span>
          <span className="flex gap-1">
            <button type="button" className="btn btn-ghost px-2 py-1" title="Re-layout (unpin every node)" onClick={onRelayout}>
              <Orbit size={13} />
            </button>
            <button type="button" className="btn btn-ghost px-2 py-1" title="Fit to view" onClick={onFit}>
              <Maximize2 size={13} />
            </button>
            <button type="button" className="btn btn-ghost px-2 py-1" title="Clear graph" onClick={onClear}>
              <Eraser size={13} />
            </button>
          </span>
        </div>
      </section>

      {errors.length ? (
        <div className="space-y-1" onClick={onClearErrors} title="Dismiss">
          {errors.slice(-3).map((e, i) => (
            <ErrorNote key={i}>{e}</ErrorNote>
          ))}
        </div>
      ) : null}

      <section className="panel p-3 text-[11px] text-muted shadow-xl shadow-black/40">
        <div className="mb-1.5 font-medium text-dim uppercase">Legend</div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1">
          {ENTITY_TYPES.filter((t) => t.value !== "other").map((t) => (
            <span key={t.value} className="flex items-center gap-1.5">
              <span className="size-2 rounded-full" style={{ background: t.color }} />
              {t.label}
            </span>
          ))}
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-[#56627a]" /> Unlabeled
          </span>
        </div>
        <p className="mt-2 text-dim">
          Click a node or line to inspect · double-click a node to expand · drag to move
        </p>
      </section>
    </div>
  );
}
